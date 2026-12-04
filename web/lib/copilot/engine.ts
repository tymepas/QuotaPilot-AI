// Runs one investigation: user interface -> trusted server -> OpenAI Agents SDK runner ->
// native GraftCode MCP tools (through the invocation guard) -> deterministic backend.
//
// Mock and live mode share this path. Only the model differs: in mock mode the SDK runner
// drives a deterministic substitute (./mock.ts) and no model is called; in live mode it
// drives the configured OpenAI model. Tools, guard, limits, validation and the response are
// the same.
//
// An investigation changes nothing. It holds no credential, grant or signing key and has no
// tool that could use one. What it returns has passed ./validate.ts, or is replaced by an
// evidence-only response that recommends and proposes nothing.

import { Agent, MaxTurnsExceededError, ModelBehaviorError, OpenAIProvider, Runner, Usage, setTracingDisabled, tool, type Model, type ModelRequest, type ModelResponse } from "@openai/agents";
import crypto from "node:crypto";
import OpenAI from "openai";
import { z } from "zod";
import { resolveAiConfig, investigationLimits, type AiConfig } from "./config";
import { buildDrafts } from "./drafts";
import { cleanText } from "./evidence";
import { InvestigationSession, type ToolTransport } from "./guard";
import { AGENT_NAME, agentInstructions, investigationInput } from "./instructions";
import { classifyIntent, composeDraft, planFirstRound, planSecondRound, type Intent } from "./mock";
import { AI_TOOLS, AI_TOOL_NAMES, type ToolInventory } from "./tools";
import { draftOutputType, type EvidenceItem, type ExecutionMode, type InvestigationLimits, type InvestigationResponse, type Scope, type ValidationProblem } from "./types";
import { validateDraft, withEverySimulation, type ValidatedDraft } from "./validate";

// Agents SDK tracing would export run data to OpenAI. It is switched off for the whole
// process here, and again on every runner below.
setTracingDisabled(true);

const PROJECT_ID = /^[A-Z]{2,4}-\d{3,6}$/;

export interface InvestigationRequest {
  scope: Scope;
  projectId: string | null;
  question: string;
}

/** What the engine needs from the Gateway connection (see ./mcp.ts). */
export interface GatewayConnection extends ToolTransport {
  offered: Array<{ name: string; description: string }>;
  inventory: ToolInventory;
  close(): Promise<void>;
}

export interface EngineOptions {
  connect: () => Promise<GatewayConnection>;
  config?: AiConfig;
  limits?: InvestigationLimits;
  /** A model substitute for tests and evaluations. It runs behind the same runner, tools, guard and validation. */
  model?: (context: { session: InvestigationSession; request: InvestigationRequest; intent: Intent }) => Model;
  /** Receives the live session as soon as it exists, so progress can be read while the investigation runs. */
  onSession?: (session: InvestigationSession) => void;
  investigationId?: string;
  now?: () => number;
  /** Tests only: the HTTP transport of the live provider, so its requests can be observed without reaching OpenAI. */
  providerFetch?: typeof fetch;
}

/**
 * The live model provider. The OpenAI client is built here rather than by the SDK so that
 * two of its defaults are explicit: it makes NO automatic retry (the client's default is two
 * retries of a failed request, so one model turn could otherwise be up to three paid HTTP
 * requests), and one request may not outlive the investigation's deadline.
 */
export function createLiveProvider(apiKey: string, limits: InvestigationLimits, fetchImpl?: typeof fetch): OpenAIProvider {
  const client = new OpenAI({ apiKey, maxRetries: 0, timeout: limits.deadlineMs, ...(fetchImpl ? { fetch: fetchImpl } : {}) });
  return new OpenAIProvider({ openAIClient: client });
}

export const newInvestigationId = (): string => `inv_${crypto.randomBytes(12).toString("base64url")}`;

/** Cleans and bounds the operator's question. It is carried as data and never becomes policy. */
export function normaliseRequest(input: { scope?: unknown; projectId?: unknown; question?: unknown }, limits: InvestigationLimits):
  { ok: true; request: InvestigationRequest } | { ok: false; code: string; message: string } {
  const scope = input.scope === "project" || input.scope === "portfolio" ? input.scope : null;
  if (!scope) return { ok: false, code: "INVALID_SCOPE", message: "Choose a portfolio or a project investigation." };
  const question = typeof input.question === "string" ? input.question.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim() : "";
  if (question.length < 3) return { ok: false, code: "QUESTION_REQUIRED", message: "Enter a question, or choose one of the guided questions." };
  if (question.length > limits.maxQuestionChars) return { ok: false, code: "QUESTION_TOO_LONG", message: `A question may be at most ${limits.maxQuestionChars} characters.` };
  let projectId: string | null = null;
  if (scope === "project") {
    projectId = typeof input.projectId === "string" ? input.projectId.trim().toUpperCase() : "";
    if (!PROJECT_ID.test(projectId)) return { ok: false, code: "PROJECT_REQUIRED", message: "Choose the project to investigate." };
  }
  return { ok: true, request: { scope, projectId, question } };
}

/**
 * The deterministic model substitute of mock mode. It implements the SDK's Model interface,
 * so the runner treats it exactly like a model: it asks for tool calls, receives their
 * results through the guard, and returns a final structured output that is then validated.
 */
export class DeterministicModel implements Model {
  private round = 0;
  turns = 0;

  constructor(private readonly session: InvestigationSession, private readonly request: InvestigationRequest, private readonly intent: Intent) {}

  async getResponse(modelRequest: ModelRequest): Promise<ModelResponse> {
    this.turns += 1;
    // Only tools that were actually offered are requested. A missing tool is never substituted.
    const offered = new Set(modelRequest.tools.map((t) => ("name" in t ? String(t.name) : "")));
    while (this.round < 2) {
      const planned = this.round === 0
        ? planFirstRound(this.request.scope, this.request.projectId, this.intent)
        : planSecondRound(this.session, this.intent, this.session.limits.maxToolCalls - this.session.toolCalls);
      this.round += 1;
      const calls = planned.filter((call) => offered.has(call.tool));
      if (calls.length > 0) {
        return {
          usage: new Usage(),
          output: calls.map((call, index) => ({ type: "function_call" as const, callId: `mock_${this.round}_${index + 1}`, name: call.tool, arguments: JSON.stringify(call.args), status: "completed" as const })),
        };
      }
    }
    const draft = composeDraft(this.session, this.intent);
    return { usage: new Usage(), output: [{ type: "message" as const, role: "assistant" as const, status: "completed" as const, content: [{ type: "output_text" as const, text: JSON.stringify(draft) }] }] };
  }

  async *getStreamedResponse(): AsyncIterable<never> {
    throw new Error("The deterministic model substitute does not stream.");
  }
}

function freshnessOf(evidence: EvidenceItem[]): InvestigationResponse["freshness"] {
  const seen = new Map<string, InvestigationResponse["freshness"][number]>();
  for (const item of evidence) {
    if (item.metric !== "freshness.status" || !item.projectId || seen.has(item.projectId)) continue;
    const age = /(\d+(?:\.\d+)?) hours old/.exec(item.definition ?? "");
    seen.set(item.projectId, { projectId: item.projectId, status: String(item.value ?? "UNKNOWN"), latestSnapshotAt: item.observedAt, ageHours: age ? Number(age[1]) : null });
  }
  return [...seen.values()];
}

interface Outcome {
  status: InvestigationResponse["status"];
  failure: InvestigationResponse["failure"];
  validation: InvestigationResponse["validation"];
  value: ValidatedDraft | null;
}

const EMPTY: Pick<InvestigationResponse, "summary" | "assessment" | "abstained" | "abstainReason" | "findings" | "nextSteps" | "recoveryOptions" | "uncertainties" | "outstandingConditions" | "drafts" | "proposals"> = {
  summary: "", assessment: "INSUFFICIENT_DATA", abstained: true, abstainReason: null, findings: [], nextSteps: [], recoveryOptions: [], uncertainties: [],
  outstandingConditions: [], drafts: [], proposals: [],
};

/** A response for an investigation that could not start. Nothing was called and nothing is claimed. */
export function failedResponse(investigationId: string, request: InvestigationRequest | null, mode: ExecutionMode, modelId: string | null, limits: InvestigationLimits, failure: NonNullable<InvestigationResponse["failure"]>, startedAtMs: number, nowMs: number): InvestigationResponse {
  return {
    investigationId, scope: request?.scope ?? "portfolio", projectId: request?.projectId ?? null, projectName: null, question: request?.question ?? "", mode, modelId,
    status: "FAILED", failure, validation: { status: "NOT_RUN", problems: [] }, ...EMPTY, abstainReason: failure.message,
    tools: [], evidence: [], freshness: [],
    store: { revision: null, storeGeneration: null, referenceTime: null, mode: null, storeKind: null, consistent: true, revisionsSeen: [] },
    inventory: null, limits, usage: { modelTurns: 0, toolCalls: 0, inputTokens: null, outputTokens: null, totalTokens: null },
    startedAt: new Date(startedAtMs).toISOString(), completedAt: new Date(nowMs).toISOString(), durationMs: Math.max(0, nowMs - startedAtMs),
  };
}

/** Runs an investigation to completion. Never throws: every failure is a described response. */
export async function runInvestigation(input: InvestigationRequest, options: EngineOptions): Promise<InvestigationResponse> {
  const now = options.now ?? Date.now;
  const startedAtMs = now();
  const limits = options.limits ?? investigationLimits();
  const investigationId = options.investigationId ?? newInvestigationId();

  let config: AiConfig;
  if (options.config) config = options.config;
  else {
    const resolved = resolveAiConfig();
    if (!resolved.ok) {
      const mode: ExecutionMode = resolved.requestedMode === "openai" ? "openai" : "mock";
      return failedResponse(investigationId, input, mode, null, limits, { code: resolved.code, title: "AI mode is not configured", message: resolved.message }, startedAtMs, now());
    }
    config = resolved.config;
  }
  const modelId = config.mode === "openai" ? config.model : null;
  const fail = (code: string, title: string, message: string) => failedResponse(investigationId, input, config.mode, modelId, limits, { code, title, message }, startedAtMs, now());

  let gateway: GatewayConnection;
  try {
    gateway = await options.connect();
  } catch {
    return fail("GATEWAY_UNAVAILABLE", "Fieldwork backend is not reachable", "The Gateway's native MCP endpoint did not respond, so no evidence could be retrieved and nothing is assessed. Start it with \"npm run gateway:start\" and run the investigation again.");
  }

  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), limits.deadlineMs);
  const session = new InvestigationSession(input.scope, input.projectId, gateway, limits, abort.signal, now);
  options.onSession?.(session);
  const intent = classifyIntent(input.scope, input.question);
  let outcome: Outcome;
  let modelTurns = 0;
  let tokens: { input: number | null; output: number | null; total: number | null } = { input: null, output: null, total: null };
  let provider: OpenAIProvider | null = null;

  try {
    // The model is offered what the SDK-filtered discovery returned, and only if it is on the
    // allowlist. Descriptions are the Gateway's own; execution goes through the guard.
    const tools = gateway.offered.filter((t) => AI_TOOL_NAMES.includes(t.name)).map((offeredTool) => tool({
      name: offeredTool.name,
      description: cleanText(offeredTool.description, 900),
      parameters: z.object(Object.fromEntries(Object.keys(AI_TOOLS[offeredTool.name].args.shape).map((key) => [key, z.string()]))),
      strict: true,
      execute: async (args: unknown) => session.invoke(offeredTool.name, args),
    }));

    const substitute = options.model ? options.model({ session, request: input, intent }) : config.mode === "mock" ? new DeterministicModel(session, input, intent) : null;
    if (config.mode === "openai" && !substitute) provider = createLiveProvider(config.apiKey, limits, options.providerFetch);
    const agent = new Agent({
      name: AGENT_NAME,
      instructions: agentInstructions(limits),
      model: substitute ?? (config.mode === "openai" ? config.model : "unused"),
      modelSettings: { maxTokens: limits.maxOutputTokens, parallelToolCalls: true },
      tools,
      // The structure only. Sizes and everything else are enforced by validateDraft, not by the provider.
      outputType: draftOutputType,
    });
    const runner = new Runner({ tracingDisabled: true, traceIncludeSensitiveData: false, workflowName: "quotapilot-investigation", ...(provider ? { modelProvider: provider } : {}) });

    let finalOutput: unknown;
    let runError: { code: string; title: string; message: string } | null = null;
    try {
      const result = await runner.run(agent, investigationInput(input.scope, input.projectId, input.question), { maxTurns: limits.maxModelTurns, signal: abort.signal });
      finalOutput = result.finalOutput;
      const usage = result.state.usage;
      modelTurns = usage.requests;
      if (config.mode === "openai" && !options.model) tokens = { input: usage.inputTokens, output: usage.outputTokens, total: usage.totalTokens };
    } catch (err) {
      if (abort.signal.aborted) runError = { code: "INVESTIGATION_TIMEOUT", title: "The investigation ran out of time", message: `The investigation did not finish within ${Math.round(limits.deadlineMs / 1000)} seconds and was stopped.${config.mode === "openai" ? " A model request that was already sent may still have been processed and charged by the provider." : ""}` };
      else if (err instanceof MaxTurnsExceededError) runError = { code: "TURN_LIMIT_REACHED", title: "The investigation reached its turn limit", message: `The investigation used its ${limits.maxModelTurns} model turns without producing a result.` };
      else if (err instanceof ModelBehaviorError) runError = { code: "INVALID_MODEL_OUTPUT", title: "The model's output was not usable", message: "The model returned output that is not a valid investigation result, or asked for a tool that is not available to it." };
      // Provider and transport messages are not shown: they can carry request details.
      else runError = { code: "MODEL_REQUEST_FAILED", title: "The model request failed", message: "The model provider did not return a result. No recommendation was produced." };
      if (!(err instanceof MaxTurnsExceededError) && !(err instanceof ModelBehaviorError) && !abort.signal.aborted) console.error(`[copilot] investigation failed (${err instanceof Error ? err.name : "unknown error"})`);
    }
    if (substitute instanceof DeterministicModel) modelTurns = substitute.turns;

    let problems: ValidationProblem[] = [];
    let validated: ValidatedDraft | null = null;
    if (!runError) {
      const check = validateDraft(finalOutput, session);
      if (check.ok) validated = check.value;
      else problems = check.problems;
    }
    if (validated) {
      // The cards are the application's: every simulation that ran is shown with its conditions and
      // uncertainties, including any the draft left out.
      outcome = { status: "COMPLETED", failure: null, validation: { status: "VALIDATED", problems: [] }, value: { ...validated, recoveryOptions: withEverySimulation(validated.recoveryOptions, session) } };
    } else {
      // Evidence-only fallback: application-built content from the evidence actually collected,
      // with no recovery recommendation and no proposal. It is validated like any other draft.
      const failure = runError ?? { code: "OUTPUT_REJECTED", title: "The result did not pass validation", message: "The draft result was rejected because it was not fully supported by this investigation's evidence. Only evidence-derived findings are shown; no recommendation or action is proposed." };
      const fallback = session.evidence.length > 0 ? validateDraft(composeDraft(session, intent, true), session) : null;
      outcome = fallback && fallback.ok
        ? { status: "EVIDENCE_ONLY", failure, validation: { status: runError ? "NOT_RUN" : "REJECTED", problems }, value: { ...fallback.value, recoveryOptions: [], proposals: [], modelDrafts: [] } }
        : { status: "FAILED", failure, validation: { status: runError ? "NOT_RUN" : "REJECTED", problems }, value: null };
    }
  } finally {
    clearTimeout(timer);
    await gateway.close().catch(() => undefined);
    if (provider) await provider.close().catch(() => undefined);
  }

  const completedAtMs = now();
  const value = outcome.value;
  const meta = session.meta;
  const drafts = value && outcome.status === "COMPLETED" ? [...value.modelDrafts, ...buildDrafts(session, value).filter((t) => !value.modelDrafts.some((m) => m.kind === t.kind))].map((d, i) => ({ ...d, id: `draft-${i + 1}` })) : [];
  const name = session.evidence.find((item) => item.metric === "project.projectName");
  return {
    investigationId, scope: input.scope, projectId: input.projectId, projectName: typeof name?.value === "string" ? name.value : null, question: input.question,
    mode: config.mode, modelId,
    status: outcome.status, failure: outcome.failure, validation: outcome.validation,
    summary: value?.summary ?? "", assessment: value?.assessment ?? "INSUFFICIENT_DATA", abstained: value?.abstained ?? true, abstainReason: value?.abstainReason ?? outcome.failure?.message ?? null,
    findings: value?.findings ?? [], nextSteps: value?.nextSteps ?? [], recoveryOptions: value?.recoveryOptions ?? [], uncertainties: value?.uncertainties ?? [],
    outstandingConditions: (value?.recoveryOptions ?? []).flatMap((o) => o.conditions.map((c) => ({ ...c, optionId: o.id }))),
    drafts,
    // A proposal can be reviewed only from a completed, validated investigation on consistent data.
    proposals: (outcome.status === "COMPLETED" ? value?.proposals ?? [] : []).map((p) => (session.consistent ? p : { ...p, approvable: false, blockedReason: "The data changed while this investigation ran. Run it again before preparing an action." })),
    tools: session.invocations, evidence: session.evidence, freshness: freshnessOf(session.evidence),
    store: {
      revision: meta?.revision ?? null, storeGeneration: meta?.storeGeneration ?? null, referenceTime: meta?.referenceTime ?? null, mode: meta?.mode ?? null, storeKind: meta?.storeKind ?? null,
      consistent: session.consistent, revisionsSeen: session.revisionsSeen,
    },
    inventory: {
      discovered: gateway.inventory.discovered, aiExposed: gateway.offered.map((t) => t.name).filter((n) => AI_TOOL_NAMES.includes(n)),
      mutation: gateway.inventory.mutation.length, preview: gateway.inventory.preview.length, read: gateway.inventory.read.length, unknown: gateway.inventory.unknown,
    },
    limits,
    usage: { modelTurns, toolCalls: session.toolCalls, inputTokens: tokens.input, outputTokens: tokens.output, totalTokens: tokens.total },
    startedAt: new Date(startedAtMs).toISOString(), completedAt: new Date(completedAtMs).toISOString(), durationMs: Math.max(0, completedAtMs - startedAtMs),
  };
}
