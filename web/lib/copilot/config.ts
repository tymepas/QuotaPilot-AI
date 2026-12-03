// Execution mode and limits of the AI copilot. Server-side only: nothing here is exposed
// to a browser, and no variable has a NEXT_PUBLIC_ prefix.
//
//   AI_MODE=mock    (default) no model is called. A deterministic planner runs the same
//                   read-only native MCP tools and the same validation as live mode.
//   AI_MODE=openai  the live OpenAI path. It runs only when ALL of these are set in the web
//                   server's environment: OPENAI_MODEL (the model identifier, never assumed),
//                   OPENAI_API_KEY, and AI_LIVE_CONFIRM=I_APPROVE_PAID_MODEL_CALLS.
//
// There is no fallback in either direction: a misconfigured live mode fails with a clear
// message, it never runs mock under a live label and never calls a model under a mock label.

import type { ExecutionMode, InvestigationLimits } from "./types";

export const LIVE_CONFIRMATION = "I_APPROVE_PAID_MODEL_CALLS";

export type AiConfig =
  | { mode: "mock"; model: null }
  | { mode: "openai"; model: string; apiKey: string };

export type AiConfigResult =
  | { ok: true; config: AiConfig }
  | { ok: false; requestedMode: string; code: "AI_MODE_INVALID" | "AI_LIVE_NOT_CONFIGURED"; message: string };

type Env = Record<string, string | undefined>;

/** Resolves the execution mode from explicit configuration. The API key is read, never logged or returned to a caller outside the server. */
export function resolveAiConfig(env: Env = process.env): AiConfigResult {
  const raw = (env.AI_MODE ?? "").trim().toLowerCase();
  if (raw === "" || raw === "mock") return { ok: true, config: { mode: "mock", model: null } };
  if (raw !== "openai") {
    return { ok: false, requestedMode: raw, code: "AI_MODE_INVALID", message: "AI_MODE must be \"mock\" or \"openai\". Nothing was run." };
  }
  const missing: string[] = [];
  const model = (env.OPENAI_MODEL ?? "").trim();
  const apiKey = (env.OPENAI_API_KEY ?? "").trim();
  if (!model) missing.push("OPENAI_MODEL (the model identifier; none is assumed)");
  if (!apiKey) missing.push("OPENAI_API_KEY");
  if ((env.AI_LIVE_CONFIRM ?? "").trim() !== LIVE_CONFIRMATION) missing.push(`AI_LIVE_CONFIRM=${LIVE_CONFIRMATION} (the product owner's explicit approval of paid model calls)`);
  if (missing.length > 0) {
    return {
      ok: false, requestedMode: "openai", code: "AI_LIVE_NOT_CONFIGURED",
      message: `Live AI mode is selected but not fully configured, so nothing was run and no model was called. Missing: ${missing.join("; ")}. Mock mode is never substituted silently: set AI_MODE=mock to use it.`,
    };
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{1,80}$/.test(model)) {
    return { ok: false, requestedMode: "openai", code: "AI_LIVE_NOT_CONFIGURED", message: "OPENAI_MODEL is not a valid model identifier. Nothing was run." };
  }
  return { ok: true, config: { mode: "openai", model, apiKey } };
}

/** What a page may show about the mode: never the key. */
export interface AiModeView {
  mode: ExecutionMode | null;
  model: string | null;
  configured: boolean;
  label: string;
  description: string;
  problem: string | null;
}

export function aiModeView(env: Env = process.env): AiModeView {
  const result = resolveAiConfig(env);
  if (!result.ok) {
    return { mode: null, model: null, configured: false, label: "AI mode not configured", description: "No investigation can run until the configuration is corrected.", problem: result.message };
  }
  if (result.config.mode === "mock") {
    return {
      mode: "mock", model: null, configured: true, label: "Mock mode",
      description: "No language model is called. A deterministic planner runs the real read-only fieldwork tools through the Gateway's native MCP endpoint and fills fixed templates from their results.",
      problem: null,
    };
  }
  return {
    mode: "openai", model: result.config.model, configured: true, label: "Live AI mode",
    description: `Model ${result.config.model} through the OpenAI Agents SDK, with the same read-only tools and the same validation. Each investigation is a paid model request.`,
    problem: null,
  };
}

const bounded = (value: string | undefined, fallback: number, min: number, max: number): number => {
  const parsed = Number((value ?? "").trim());
  return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
};

/** Limits of one investigation. Defaults are the documented ones; the environment can only move them inside fixed bounds. */
export function investigationLimits(env: Env = process.env): InvestigationLimits {
  return {
    maxModelTurns: bounded(env.AI_MAX_MODEL_TURNS, 6, 1, 12),
    maxToolCalls: bounded(env.AI_MAX_TOOL_CALLS, 12, 1, 24),
    deadlineMs: bounded(env.AI_DEADLINE_SECONDS, 60, 5, 180) * 1000,
    maxOutputTokens: bounded(env.AI_MAX_OUTPUT_TOKENS, 4000, 256, 8000),
    maxQuestionChars: 600,
    maxToolResponseBytes: 750_000,
    toolTimeoutMs: 8_000,
  };
}

/** Live requests in flight at once, and live runs one server process will start. A local usage control, not a billing system. */
export function liveUsageLimits(env: Env = process.env): { maxConcurrent: number; maxRunsPerProcess: number } {
  return { maxConcurrent: 1, maxRunsPerProcess: bounded(env.AI_LIVE_MAX_RUNS, 20, 1, 200) };
}

/** The Gateway's native MCP endpoint. Fixed server configuration: never taken from a model, a tool result or a browser. */
export function gatewayMcpUrl(env: Env = process.env): string {
  const url = (env.QUOTAPILOT_MCP_URL ?? "").trim() || "http://127.0.0.1:81/mcp";
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("QUOTAPILOT_MCP_URL is not a valid URL.");
  }
  // The Gateway is local and has no authentication: the copilot never follows it anywhere else.
  if (!["http:", "https:"].includes(parsed.protocol) || !["127.0.0.1", "localhost", "[::1]"].includes(parsed.hostname)) {
    throw new Error("QUOTAPILOT_MCP_URL must be the local Gateway (a loopback address). The copilot does not connect to other MCP servers.");
  }
  return parsed.toString();
}
