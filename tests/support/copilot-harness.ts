// Harness for the copilot's unit tests and deterministic evaluations.
//
// It runs the copilot engine (Agents SDK runner, invocation guard, validation) against the
// REAL backend calculation engine, in process, on a throw-away test store. The Gateway and
// the network are not involved: the transport below calls FieldworkService directly. Tests
// that use it are therefore unit tests, not integration tests. The real native MCP path is
// covered by tests/integration/copilot.test.ts.
//
// The transport can also expose tools that are NOT on the allowlist (mutations, previews),
// exactly as the Gateway publishes them, so a test can prove that the copilot neither
// offers nor executes them.

import { Usage, type Model, type ModelRequest, type ModelResponse } from "@openai/agents";
import serviceModule from "../../services/fieldwork/index.js";
import { createHarness } from "../../services/fieldwork/tests/helpers/harness.js";
import type { GatewayConnection, InvestigationRequest } from "../../web/lib/copilot/engine";
import { runInvestigation, type EngineOptions } from "../../web/lib/copilot/engine";
import type { InvestigationSession } from "../../web/lib/copilot/guard";
import { classifyInventory } from "../../web/lib/copilot/tools";
import type { Draft, InvestigationLimits, InvestigationResponse } from "../../web/lib/copilot/types";

const { FieldworkService, FieldworkOperations } = serviceModule as unknown as { FieldworkService: Record<string, (...args: string[]) => string>; FieldworkOperations: Record<string, (...args: string[]) => string> };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyJson = Record<string, any>;

export interface BackendHarness {
  dir: string;
  file: string;
  actor: string;
  read(method: string, ...args: string[]): AnyJson;
  write(method: string, ...args: string[]): AnyJson;
  grant(operation: string, args: string[], extra?: AnyJson): string;
  stored(): AnyJson;
  overwrite(document: unknown): void;
  fingerprint(): string | null;
  cleanup(): void;
}

export const newBackend = (options: AnyJson = {}): BackendHarness => createHarness(options) as BackendHarness;

const staticMethods = (cls: object) => Object.getOwnPropertyNames(cls).filter((name) => typeof (cls as AnyJson)[name] === "function");

export const LIMITS: InvestigationLimits = { maxModelTurns: 6, maxToolCalls: 12, deadlineMs: 60_000, maxQuestionChars: 600, maxOutputTokens: 4000, maxToolResponseBytes: 750_000, toolTimeoutMs: 8_000 };

export interface TransportOptions {
  /** Changes a tool's raw response text (to simulate a malformed or oversized response). */
  tamper?: (tool: string, text: string) => string;
  /** Throws for these tools, as an unreachable Gateway would. */
  unavailable?: string[];
  /** Runs before a call is executed (for example to change the store between two calls). */
  before?: (tool: string, callNumber: number) => void;
  /** Extra tool names the "Gateway" publishes beyond the backend's own (a tool added or renamed later). */
  extraTools?: string[];
  /** Tools the SDK-level filter is pretended to have let through (to prove the guard holds on its own). */
  offerAlso?: string[];
}

export interface TestConnection extends GatewayConnection {
  calls: Array<{ tool: string; args: AnyJson }>;
  closed: number;
}

/** An in-process stand-in for the Gateway's MCP endpoint over the real backend classes. */
export function inProcessGateway(options: TransportOptions = {}): TestConnection {
  const all = [...staticMethods(FieldworkService), ...staticMethods(FieldworkOperations), ...(options.extraTools ?? [])];
  const inventory = classifyInventory(all);
  const connection: TestConnection = {
    calls: [],
    closed: 0,
    inventory,
    offered: [...inventory.aiExposed, ...(options.offerAlso ?? [])].map((name) => ({ name, description: `${name} (in-process test transport)` })),
    async callTool(name, args) {
      connection.calls.push({ tool: name, args });
      options.before?.(name, connection.calls.length);
      if (options.unavailable?.includes(name)) throw new Error("connect ECONNREFUSED 127.0.0.1:81");
      const cls = name in FieldworkService ? FieldworkService : name in FieldworkOperations ? FieldworkOperations : null;
      if (!cls) throw new Error("unknown tool");
      const text = cls[name](...Object.values(args).map(String));
      return options.tamper ? options.tamper(name, text) : text;
    },
    async close() { connection.closed += 1; },
  };
  return connection;
}

export interface RunResult {
  response: InvestigationResponse;
  connection: TestConnection;
}

/** Runs one investigation in mock mode (or with a model substitute) against the in-process backend. */
export async function investigate(request: InvestigationRequest, options: { transport?: TransportOptions; model?: EngineOptions["model"]; limits?: Partial<InvestigationLimits>; connectFails?: boolean } = {}): Promise<RunResult> {
  const connection = inProcessGateway(options.transport);
  const response = await runInvestigation(request, {
    connect: async () => { if (options.connectFails) throw new Error("unreachable"); return connection; },
    config: { mode: "mock", model: null },
    limits: { ...LIMITS, ...options.limits },
    model: options.model,
    investigationId: "inv_test-investigation-01",
  });
  return { response, connection };
}

export const functionCall = (name: string, args: AnyJson, id = `call_${Math.random().toString(36).slice(2, 10)}`) =>
  ({ type: "function_call" as const, callId: id, name, arguments: JSON.stringify(args), status: "completed" as const });

export const finalText = (text: string) =>
  ({ type: "message" as const, role: "assistant" as const, status: "completed" as const, content: [{ type: "output_text" as const, text }] });

/**
 * A scripted model substitute: a stand-in for a (possibly misbehaving) language model.
 * Each step receives the investigation session and returns the model's next output.
 * It runs behind the same SDK runner, tools, guard and validation as a real model would.
 */
export function scriptedModel(steps: Array<(session: InvestigationSession) => ModelResponse["output"]>) {
  return ({ session }: { session: InvestigationSession }): Model => {
    let step = 0;
    return {
      async getResponse(_request: ModelRequest): Promise<ModelResponse> {
        const next = steps[Math.min(step, steps.length - 1)];
        step += 1;
        return { usage: new Usage(), output: next(session) };
      },
      async *getStreamedResponse(): AsyncIterable<never> { throw new Error("not used"); },
    };
  };
}

/** A minimal, valid draft to build adversarial cases from. */
export function baseDraft(overrides: Partial<Draft> = {}): Draft {
  return {
    summary: "The recorded evidence was reviewed.", assessment: "WATCH", findings: [], nextSteps: [], recoveryOptions: [], uncertainties: [], proposedActions: [],
    communicationDrafts: [], abstained: false, abstainReason: null, ...overrides,
  };
}
