// Live-mode readiness, checked WITHOUT a provider request.
//
// A model substitute captures exactly what the OpenAI Agents SDK would hand to a model
// provider for an investigation: the instructions, the input, the tool definitions and the
// structured output type. These tests then check that payload against what a live run needs:
// only the ten allowlisted tools, schemas built from the structural subset of JSON Schema that
// strict structured outputs accept, the configured output-token limit, and no credential or
// fixture value anywhere in it.
//
// What this cannot show, and what only a real provider request can: that the configured model
// accepts these schemas, how it uses the tools, and what it writes.

import { Usage, type Model, type ModelRequest, type ModelResponse } from "@openai/agents";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LIMITS, baseDraft, inProcessGateway, newBackend, type AnyJson, type BackendHarness } from "../support/copilot-harness";
import { runInvestigation } from "../../web/lib/copilot/engine";
import { AI_TOOL_NAMES } from "../../web/lib/copilot/tools";
import { draftSchema } from "../../web/lib/copilot/types";

let h: BackendHarness;
beforeEach(() => { h = newBackend(); });
afterEach(() => { h.cleanup(); });

/** Runs one investigation with a model that records the request it was given and answers with an empty, valid draft. */
async function capture(mode: "mock" | "openai"): Promise<{ request: ModelRequest; text: string }> {
  let seen: ModelRequest | null = null;
  const model: Model = {
    async getResponse(request: ModelRequest): Promise<ModelResponse> {
      seen = request;
      const draft = baseDraft({ abstained: true, abstainReason: "Captured for the readiness check." });
      return { usage: new Usage(), output: [{ type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text: JSON.stringify(draft) }] }] };
    },
    async *getStreamedResponse(): AsyncIterable<never> { throw new Error("not used"); },
  };
  await runInvestigation({ scope: "project", projectId: "QP-2602", question: "Can this project recover without extending the deadline?" }, {
    connect: async () => inProcessGateway(),
    // The live configuration with a placeholder key. The substitute model is used, so no provider exists and nothing is sent.
    config: mode === "openai" ? { mode: "openai", model: "placeholder-model", apiKey: "placeholder-not-a-key" } : { mode: "mock", model: null },
    limits: LIMITS,
    model: () => model,
  });
  if (!seen) throw new Error("the model was never asked");
  return { request: seen, text: JSON.stringify(seen) };
}

/** Every JSON Schema node of a schema, depth first. */
function nodes(schema: unknown, found: AnyJson[] = []): AnyJson[] {
  if (!schema || typeof schema !== "object") return found;
  if (Array.isArray(schema)) { for (const item of schema) nodes(item, found); return found; }
  found.push(schema as AnyJson);
  for (const value of Object.values(schema as AnyJson)) nodes(value, found);
  return found;
}

// Keywords this project keeps out of everything it hands to a provider: sizes, patterns, formats, numeric bounds and
// composition. Some providers' strict modes accept some of them; by using none, the schemas do not depend on which.
const UNSUPPORTED = ["minLength", "maxLength", "pattern", "format", "minItems", "maxItems", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf", "allOf", "oneOf", "not", "if", "then", "else", "patternProperties", "$ref", "default"];

describe("what a model provider would receive", () => {
  it("only the ten allowlisted tools, each with a strict schema of plain string parameters", async () => {
    const { request } = await capture("openai");
    const tools = request.tools as AnyJson[];
    expect(tools.map((t) => t.name).sort()).toEqual([...AI_TOOL_NAMES].sort());
    for (const tool of tools) {
      expect(tool.type, tool.name).toBe("function");
      expect(tool.strict, tool.name).toBe(true);
      expect(tool.description.length, tool.name).toBeGreaterThan(20);
      const parameters = tool.parameters as AnyJson;
      expect(parameters.type, tool.name).toBe("object");
      expect(parameters.additionalProperties, tool.name).toBe(false);
      // Strict mode: every property is required.
      expect([...parameters.required].sort(), tool.name).toEqual(Object.keys(parameters.properties).sort());
      for (const [name, property] of Object.entries(parameters.properties as AnyJson)) {
        expect((property as AnyJson).type, `${tool.name}.${name}`).toBe("string");
        // No parameter could carry a credential, an address or a grant.
        expect(name, tool.name).not.toMatch(/grant|key|token|secret|password|url|host|endpoint/i);
      }
      for (const node of nodes(parameters)) for (const keyword of UNSUPPORTED) expect(node, `${tool.name}: ${keyword}`).not.toHaveProperty(keyword);
    }
    expect(request.handoffs).toEqual([]);
  });

  it("a structured output type made of structure only, with every field required and no size keyword", async () => {
    const { request } = await capture("openai");
    const output = request.outputType as AnyJson;
    expect(output.type).toBe("json_schema");
    expect(output.strict).toBe(true);
    const all = nodes(output.schema);
    for (const node of all) for (const keyword of UNSUPPORTED) expect(node, keyword).not.toHaveProperty(keyword);
    const objects = all.filter((node) => node.type === "object" && node.properties);
    expect(objects.length).toBeGreaterThan(5);
    for (const object of objects) {
      expect(object.additionalProperties).toBe(false);
      expect([...object.required].sort()).toEqual(Object.keys(object.properties).sort());
    }
    // The top level is the draft: the same fields the bounded schema validates afterwards.
    expect(Object.keys(output.schema.properties).sort()).toEqual(Object.keys(draftSchema.shape).sort());
    // Sizes are enforced by the application instead: the bounded schema refuses what the output type allows.
    expect(draftSchema.safeParse(baseDraft({ summary: "x".repeat(701) })).success).toBe(false);
    expect(draftSchema.safeParse(baseDraft({ uncertainties: Array.from({ length: 11 }, () => "u") })).success).toBe(false);
  });

  it("the configured limits, and nothing that identifies a secret, a path or a fixture", async () => {
    const { request, text } = await capture("openai");
    expect(request.modelSettings.maxTokens).toBe(LIMITS.maxOutputTokens);
    expect(request.modelSettings.parallelToolCalls).toBe(true);
    // Tracing is off for the model call as well.
    expect(request.tracing).toBe(false);
    expect(request.systemInstructions).toContain("TRUSTED POLICY");
    expect(String(JSON.stringify(request.input))).toContain("Can this project recover without extending the deadline?");
    // No credential, signing material, local path or environment detail is in the request.
    expect(text).not.toMatch(/placeholder-not-a-key|BEGIN [A-Z ]*PRIVATE KEY|grant-signing-key|session-secret|operator-access|GC_PROJECT_KEY|OPENAI_API_KEY/);
    expect(text).not.toContain(h.dir);
    expect(text).not.toContain(h.dir.replaceAll("\\", "\\\\"));
    expect(text).not.toMatch(/\bv1\.[A-Za-z0-9_-]{40,}\./);
    // Nothing about the data is given in advance: the first request carries no figure of the project.
    expect(`${request.systemInstructions} ${JSON.stringify(request.input)}`).not.toMatch(/\b475\b|\b231\b|CM-2602|Voltaris|EV Purchase/);
  });

  it("mock and live mode hand the model the same tools, instructions and output type", async () => {
    const live = await capture("openai");
    const mock = await capture("mock");
    expect(mock.request.tools).toEqual(live.request.tools);
    expect(mock.request.outputType).toEqual(live.request.outputType);
    expect(mock.request.systemInstructions).toBe(live.request.systemInstructions);
    expect(mock.request.input).toEqual(live.request.input);
  });
});

// The live provider itself (the SDK's OpenAI Responses model and the OpenAI client), driven over a
// fake HTTP transport. Nothing reaches OpenAI: the transport answers every request itself.
describe("the live provider's HTTP behaviour, observed without a provider", () => {
  interface Sent { url: string; method: string; headers: Record<string, string>; body: AnyJson }
  function fakeTransport(status: number, extraHeaders: Record<string, string> = {}): { fetch: typeof fetch; sent: Sent[] } {
    const sent: Sent[] = [];
    const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers: Record<string, string> = {};
      new Headers(init?.headers).forEach((value, name) => { headers[name.toLowerCase()] = value; });
      sent.push({ url: String(input instanceof Request ? input.url : input), method: init?.method ?? "GET", headers, body: JSON.parse(String(init?.body ?? "null")) });
      return new Response(JSON.stringify({ error: { message: "simulated provider failure", type: "server_error", code: null } }), { status, headers: { "content-type": "application/json", ...extraHeaders } });
    }) as typeof fetch;
    return { fetch: fakeFetch, sent };
  }
  const live = (transport: { fetch: typeof fetch }) => runInvestigation({ scope: "project", projectId: "QP-2602", question: "Can this project recover without extending the deadline?" }, {
    connect: async () => inProcessGateway(),
    config: { mode: "openai", model: "placeholder-model", apiKey: "placeholder-not-a-key" },
    limits: LIMITS,
    providerFetch: transport.fetch,
  });

  it.each([[500, {}], [429, { "retry-after": "0" }], [503, {}]] as Array<[number, Record<string, string>]>)("a failed model request (HTTP %i) is sent once: the provider client makes no automatic retry", async (status, headers) => {
    const transport = fakeTransport(status, headers);
    const response = await live(transport);
    expect(transport.sent).toHaveLength(1);
    expect(response).toMatchObject({ status: "FAILED", failure: { code: "MODEL_REQUEST_FAILED" }, recoveryOptions: [], proposals: [], drafts: [] });
    expect(response.usage.modelTurns).toBe(0);
    expect(JSON.stringify(response)).not.toMatch(/simulated provider failure|placeholder-not-a-key/);
  });

  it("the HTTP request it would send: the Responses endpoint, the named model, ten strict tools, strict structured output, the output-token limit, and the key only in the authorization header", async () => {
    const transport = fakeTransport(500);
    await live(transport);
    const [request] = transport.sent;
    expect(request.method).toBe("POST");
    expect(request.url).toBe("https://api.openai.com/v1/responses");
    expect(request.headers.authorization).toBe("Bearer placeholder-not-a-key");
    const body = request.body;
    expect(body.model).toBe("placeholder-model");
    expect(body.max_output_tokens).toBe(LIMITS.maxOutputTokens);
    expect(body.parallel_tool_calls).toBe(true);
    expect((body.tools as AnyJson[]).map((t) => t.name).sort()).toEqual([...AI_TOOL_NAMES].sort());
    for (const t of body.tools as AnyJson[]) expect(t).toMatchObject({ type: "function", strict: true });
    expect(body.text.format).toMatchObject({ type: "json_schema", strict: true });
    // No temperature or sampling setting is sent (some reasoning models refuse them), and no streaming.
    expect(body).not.toHaveProperty("temperature");
    expect(body).not.toHaveProperty("top_p");
    expect(body.stream ?? false).toBe(false);
    // The key, signing material and local paths are not in the body.
    const text = JSON.stringify(body);
    expect(text).not.toMatch(/placeholder-not-a-key|BEGIN [A-Z ]*PRIVATE KEY|OPENAI_API_KEY|GC_PROJECT_KEY/);
    expect(text).not.toContain(h.dir.replaceAll("\\", "\\\\"));
  });
});
