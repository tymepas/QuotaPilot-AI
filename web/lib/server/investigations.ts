// The investigation register of this web server process. Server-side only.
//
// An investigation runs in the background of the request that started it, so the page can
// show real progress (the tool calls as the application records them) while it runs. The
// finished, validated response is kept here for a while: the page renders it from this
// record, and an action is prepared from this record, never from anything a browser sends.
//
// In memory, bounded, not persisted: a restart forgets investigations (recorded actions live
// in the fieldwork store). Usage control for live mode is local to this process as well:
// one live request at a time, a cap on live runs per process, and an identical request that
// is still running is joined instead of being started twice.

import { aiModeView, liveUsageLimits, resolveAiConfig } from "../copilot/config";
import { newInvestigationId, runInvestigation, type InvestigationRequest } from "../copilot/engine";
import type { InvestigationSession } from "../copilot/guard";
import { connectGatewayMcp } from "../copilot/mcp";
import type { ExecutionMode, InvestigationProgress, InvestigationResponse } from "../copilot/types";

interface Entry {
  id: string;
  request: InvestigationRequest;
  mode: ExecutionMode;
  startedAtMs: number;
  state: "RUNNING" | "DONE";
  session: InvestigationSession | null;
  response: InvestigationResponse | null;
}

interface Register {
  entries: Map<string, Entry>;
  liveRunsStarted: number;
}

const MAX_ENTRIES = 40;
const KEEP_MS = 90 * 60_000;
const MAX_RUNNING = 4;

// One register for every bundle of this server (pages and actions are bundled separately).
const KEY = Symbol.for("quotapilot.investigations");
type Holder = typeof globalThis & { [KEY]?: Register };
const register = (): Register => ((globalThis as Holder)[KEY] ??= { entries: new Map<string, Entry>(), liveRunsStarted: 0 });

function prune(nowMs: number): void {
  const { entries } = register();
  for (const [id, entry] of entries) if (entry.state === "DONE" && nowMs - entry.startedAtMs > KEEP_MS) entries.delete(id);
  const done = [...entries.values()].filter((e) => e.state === "DONE").sort((a, b) => a.startedAtMs - b.startedAtMs);
  while (entries.size > MAX_ENTRIES && done.length > 0) entries.delete(done.shift()!.id);
}

export type StartResult =
  | { ok: true; investigationId: string; joined: boolean }
  | { ok: false; code: string; title: string; message: string };

/**
 * Starts an investigation and returns at once. The caller has already checked the request
 * (same origin, and an operator session for live mode).
 */
export function startInvestigation(request: InvestigationRequest): StartResult {
  const nowMs = Date.now();
  prune(nowMs);
  const state = register();
  const config = resolveAiConfig();
  if (!config.ok) return { ok: false, code: config.code, title: "AI mode is not configured", message: config.message };
  const mode = config.config.mode;

  const running = [...state.entries.values()].filter((e) => e.state === "RUNNING");
  // A double submission joins the run that is already in flight: never a second (paid) request.
  const same = running.find((e) => e.mode === mode && e.request.scope === request.scope && e.request.projectId === request.projectId && e.request.question === request.question);
  if (same) return { ok: true, investigationId: same.id, joined: true };
  if (running.length >= MAX_RUNNING) return { ok: false, code: "TOO_MANY_INVESTIGATIONS", title: "Investigations are already running", message: "Wait for a running investigation to finish, then start this one." };
  if (mode === "openai") {
    const limits = liveUsageLimits();
    if (running.filter((e) => e.mode === "openai").length >= limits.maxConcurrent) {
      return { ok: false, code: "LIVE_REQUEST_IN_PROGRESS", title: "A live investigation is already running", message: "Live AI requests run one at a time. Wait for it to finish." };
    }
    if (state.liveRunsStarted >= limits.maxRunsPerProcess) {
      return { ok: false, code: "LIVE_RUN_LIMIT_REACHED", title: "Live run limit reached", message: `This server has started ${state.liveRunsStarted} live investigations, its configured limit. Restart the dashboard to continue, or use mock mode.` };
    }
    state.liveRunsStarted += 1;
  }

  const id = newInvestigationId();
  const entry: Entry = { id, request, mode, startedAtMs: nowMs, state: "RUNNING", session: null, response: null };
  state.entries.set(id, entry);
  void runInvestigation(request, { connect: connectGatewayMcp, config: config.config, investigationId: id, onSession: (session) => { entry.session = session; } })
    .then((response) => { entry.response = response; })
    .catch(() => { entry.response = null; })
    .finally(() => { entry.state = "DONE"; });
  return { ok: true, investigationId: id, joined: false };
}

const ID = /^inv_[A-Za-z0-9_-]{8,40}$/;

/** The finished investigation, or null when it is unknown, still running or was forgotten. */
export function getInvestigation(id: unknown): InvestigationResponse | null {
  if (typeof id !== "string" || !ID.test(id)) return null;
  const entry = register().entries.get(id);
  return entry && entry.state === "DONE" ? entry.response : null;
}

/** Progress from real application events: the tool calls recorded so far and those in flight. */
export function investigationProgress(id: unknown): InvestigationProgress {
  const unknown: InvestigationProgress = { investigationId: typeof id === "string" ? id.slice(0, 60) : "", state: "UNKNOWN", elapsedMs: 0, mode: aiModeView().mode ?? "mock", events: [], phase: "Not found" };
  if (typeof id !== "string" || !ID.test(id)) return unknown;
  const entry = register().entries.get(id);
  if (!entry) return unknown;
  const nowMs = Date.now();
  const session = entry.session;
  const finished = (session?.invocations ?? []).map((i) => ({ seq: i.seq, activity: i.activity, tool: i.tool, status: i.status, durationMs: i.durationMs, argumentSummary: i.argumentSummary }));
  const inFlight = [...(session?.running.values() ?? [])].map((r) => ({ seq: r.seq, activity: r.activity, tool: r.tool, status: "RUNNING" as const, durationMs: null, argumentSummary: r.argumentSummary }));
  const events = [...finished, ...inFlight].sort((a, b) => a.seq - b.seq);
  const phase = entry.state === "DONE" ? "Finished"
    : !session ? "Connecting to the Gateway's native MCP endpoint"
      : inFlight.length > 0 ? "Retrieving evidence through native MCP tools"
        : entry.mode === "openai" ? "Waiting for the model" : "Composing and validating the result";
  return { investigationId: entry.id, state: entry.state, elapsedMs: (entry.response ? Date.parse(entry.response.completedAt) : nowMs) - entry.startedAtMs, mode: entry.mode, events, phase };
}
