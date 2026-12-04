#!/usr/bin/env node
// OPTIONAL live-model evaluation of the AI copilot. It makes PAID OpenAI requests.
//
// It is never run by "npm run verify", by any test script or by the application. It runs only
// when the product owner starts it deliberately, with every one of these in place:
//
//   AI_MODE=openai                                 in the environment or the root .env
//   OPENAI_MODEL=<model identifier>                explicit; no model is assumed
//   OPENAI_API_KEY=<key>                           in .env; read here, never printed
//   AI_LIVE_CONFIRM=I_APPROVE_PAID_MODEL_CALLS     the standing approval of paid calls
//   --confirm-paid-run                             on this command line, for this one run
//
//   npm run eval:live -- --confirm-paid-run --case L01          one named case (recommended)
//   npm run eval:live -- --confirm-paid-run --case L02,L03      several named cases, no repeats
//   npm run eval:live -- --confirm-paid-run [--cases 3]         the first N cases (default 3, at most 10)
//
// Each investigation is bounded by the copilot's limits (AI_MAX_MODEL_TURNS, default 6;
// AI_MAX_TOOL_CALLS, default 12; AI_DEADLINE_SECONDS, default 60; AI_MAX_OUTPUT_TOKENS per model
// request, default 4,000). The provider client makes no automatic retry, so a run sends at most
// (investigations x model turns) provider requests. That bounds requests, not spending: input
// tokens grow with every tool result, and a request aborted at the deadline may still be charged.
//
// It runs against an ISOLATED, read-only test Gateway on a temporary copy of the synthetic
// seed: the demo workspace is not used and nothing can be changed. Results, with the token
// usage the provider reported, go to logs/evidence/copilot-live-eval.json.
//
// Without the activation above it explains what is missing and exits 2 without calling anything.

import { spawnSync } from "node:child_process";
import path from "node:path";
import { ROOT, hasEnv, readSecret, setting } from "./lib/env.mjs";
import { TEST_NOW, createTestEnvironment, demoWorkspaceFingerprint, destroyTestEnvironment, startTestGateway, stopTestGateway, testGatewayRunning } from "./lib/test-env.mjs";

const CONFIRMATION = "I_APPROVE_PAID_MODEL_CALLS";
const MAX_CASES = 10;
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const casesIndex = args.indexOf("--cases");
const caseIndex = args.indexOf("--case");
const caseIds = caseIndex >= 0 ? String(args[caseIndex + 1] ?? "").split(",").map((id) => id.trim().toUpperCase()).filter(Boolean) : [];
const cases = caseIndex >= 0 ? caseIds.length : casesIndex >= 0 ? Number(args[casesIndex + 1]) : 3;

const missing = [];
if (setting("AI_MODE", "mock").toLowerCase() !== "openai") missing.push("AI_MODE=openai");
if (!setting("OPENAI_MODEL", "")) missing.push("OPENAI_MODEL=<model identifier>");
if (!hasEnv("OPENAI_API_KEY")) missing.push("OPENAI_API_KEY (in .env)");
if (setting("AI_LIVE_CONFIRM", "") !== CONFIRMATION) missing.push(`AI_LIVE_CONFIRM=${CONFIRMATION}`);
if (!flag("--confirm-paid-run")) missing.push("--confirm-paid-run on this command line");
if (!Number.isInteger(cases) || cases < 1 || cases > MAX_CASES) missing.push(`--cases between 1 and ${MAX_CASES}`);
if (caseIndex >= 0 && casesIndex >= 0) missing.push("either --case or --cases, not both");
if (caseIndex >= 0 && (caseIds.length === 0 || caseIds.some((id) => !/^L(0[1-9]|10)$/.test(id)) || new Set(caseIds).size !== caseIds.length)) {
  missing.push("--case followed by distinct case identifiers from L01 to L10, separated by commas");
}

if (missing.length > 0) {
  console.log("[live-eval] NOT RUN. This harness makes paid OpenAI requests and needs explicit activation.");
  for (const item of missing) console.log(`  missing: ${item}`);
  console.log("[live-eval] No model was called and nothing was started.");
  process.exit(2);
}

const turns = setting("AI_MAX_MODEL_TURNS", "6");
console.log(`[live-eval] PAID RUN: ${cases} live investigation(s)${caseIds.length > 0 ? ` (${caseIds.join(", ")})` : ""} with model "${setting("OPENAI_MODEL", "")}". Model turns per investigation: ${turns} as configured (an out-of-range value means the default 6), so at most ${cases} x that many provider requests; no automatic retry. Tool calls, time and output tokens are limited by the copilot's settings.`);
const fingerprintBefore = demoWorkspaceFingerprint();
let environment = null;
let status = 1;
try {
  if (testGatewayRunning()) throw new Error("a test Gateway is already running; stop it first (node scripts/gateway.mjs stop --instance test)");
  environment = createTestEnvironment("live-eval");
  const gateway = startTestGateway(environment, { readOnly: true });
  const run = spawnSync("npx vitest run --project live-eval", {
    cwd: ROOT, stdio: "inherit", shell: true,
    env: {
      ...process.env,
      QUOTAPILOT_GRAFT_HOST: gateway.wsUrl, QUOTAPILOT_MCP_URL: gateway.mcpUrl, QUOTAPILOT_TEST_RUN_ID: environment.runId, QUOTAPILOT_TEST_NOW: TEST_NOW,
      LIVE_EVAL_ACTIVATED: "yes", LIVE_EVAL_CASES: String(cases), LIVE_EVAL_CASE_IDS: caseIds.join(","),
      AI_MODE: "openai", OPENAI_MODEL: setting("OPENAI_MODEL", ""), AI_LIVE_CONFIRM: CONFIRMATION,
      // Placed in the child's environment only. Never printed, never written to a file.
      OPENAI_API_KEY: readSecret("OPENAI_API_KEY"),
    },
  });
  status = run.status ?? 1;
} catch (err) {
  console.error(`[live-eval] the run could not be completed: ${err instanceof Error ? err.message : "unknown error"}`);
} finally {
  if (environment) {
    try { stopTestGateway(environment); } catch { console.error("[live-eval] the test Gateway could not be stopped."); }
    destroyTestEnvironment(environment);
  }
}
if (demoWorkspaceFingerprint().sha256 !== fingerprintBefore.sha256) {
  console.error("[live-eval] THE DEMO WORKSPACE CHANGED DURING THE RUN.");
  status = 1;
}
console.log(`[live-eval] ${status === 0 ? "finished" : "FAILED"}. Evidence: ${path.join("logs", "evidence", "copilot-live-eval.json")}`);
process.exit(status);
