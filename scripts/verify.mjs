// Unified verification: one command.
//   npm run verify
//
// Order: lint, type-check, unit tests, production build, integration tests against a real
// Gateway, Playwright end-to-end tests, then the secret scan (last, so it also covers the fresh
// browser bundle and the evidence the tests produced).
//
// The integration and end-to-end steps run through scripts/run-tests.mjs: an isolated TEST
// Gateway on its own ports, on a throw-away test store. The demo Gateway and the demo
// workspace are not started, stopped or touched.
//
// Outcome and exit code:
//   VERIFY PASSED   0  every step passed, including the write and persistence phases
//   VERIFY PARTIAL  2  nothing failed, but the write and persistence phases could not run
//                      because the Gateway's network isolation is not verified
//                      (npm run network:check). They are never run on an exposed Gateway.
//   VERIFY FAILED   1  at least one step failed

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { LOG_DIR, ROOT } from "./lib/env.mjs";

const STEPS = [
  { name: "lint", command: "npm run lint" },
  { name: "typecheck", command: "npm run typecheck" },
  { name: "unit tests", command: "npm run test:unit", tests: true },
  { name: "build", command: "npm run build" },
  { name: "integration tests (real Gateway)", command: "node scripts/run-tests.mjs integration", phased: "integration", tests: true },
  { name: "e2e tests (Playwright)", command: "node scripts/run-tests.mjs e2e --skip-build", phased: "e2e", needs: "build", tests: true },
  { name: "security scan", command: "npm run security:scan" },
];

/** The AI settings of every test step: mock mode, and nothing that could enable a live model. */
const MOCK_AI = { AI_MODE: "mock", OPENAI_API_KEY: "", OPENAI_MODEL: "", AI_LIVE_CONFIRM: "" };

const evidenceDir = path.join(LOG_DIR, "evidence");

/** The phase results the test runner wrote for its last run, or null. */
function phasesOf(kind) {
  try {
    return JSON.parse(fs.readFileSync(path.join(evidenceDir, `test-run-${kind}.json`), "utf8"));
  } catch {
    return null;
  }
}

const results = [];
const failed = (name) => results.some((r) => r.name === name && r.status !== "passed" && r.status !== "partial");

for (const step of STEPS) {
  if (step.needs && failed(step.needs)) {
    results.push({ name: step.name, status: "skipped", seconds: 0, note: `${step.needs} failed` });
    continue;
  }
  console.log(`\n=== ${step.name}: ${step.command} ===`);
  const startedAt = Date.now();
  // Every test step runs in mock mode with no model, key or live approval, whatever the shell or .env
  // says: verification can never make a paid model call. The secret scan keeps the real environment,
  // because it has to know the secret values it looks for.
  const env = step.tests ? { ...process.env, ...MOCK_AI } : process.env;
  const run = spawnSync(step.command, { cwd: ROOT, stdio: "inherit", shell: true, env });
  const seconds = Math.round((Date.now() - startedAt) / 100) / 10;
  // The test runner exits 2 when every phase that ran passed but gated phases were blocked.
  const status = run.status === 0 ? "passed" : step.phased && run.status === 2 ? "partial" : "failed";
  const result = { name: step.name, status, seconds, exitCode: run.status };
  if (step.phased) {
    const evidence = phasesOf(step.phased);
    if (evidence) result.phases = evidence.phases;
    if (status === "partial") result.note = "write and persistence phases blocked: network isolation not verified";
  }
  results.push(result);
}

const anyFailed = results.some((r) => r.status === "failed" || r.status === "skipped");
const anyPartial = results.some((r) => r.status === "partial");
const outcome = anyFailed ? "FAILED" : anyPartial ? "PARTIAL" : "PASSED";

console.log("\n=== verification summary ===");
for (const r of results) {
  console.log(`  ${r.status.toUpperCase().padEnd(8)} ${r.name.padEnd(36)} ${String(r.seconds).padStart(6)}s${r.note ? `  (${r.note})` : ""}`);
  for (const phase of r.phases ?? []) {
    console.log(`             - ${String(phase.phase).padEnd(12)} ${String(phase.status).toUpperCase()}${phase.note ? `: ${phase.note}` : ""}`);
  }
}
console.log(`\nVERIFY ${outcome}`);
if (outcome === "PARTIAL") {
  console.log("Everything that could run passed. The write and persistence tests did not run, because");
  console.log("changes are enabled only on a Gateway whose network isolation is verified.");
  console.log("Run \"npm run network:check\" for the current state and the one-time fix, then verify again.");
}

fs.mkdirSync(evidenceDir, { recursive: true });
fs.writeFileSync(
  path.join(evidenceDir, "verify-summary.json"),
  `${JSON.stringify({ finishedAt: new Date().toISOString(), outcome, ok: outcome === "PASSED", results }, null, 2)}\n`,
);
process.exit(outcome === "PASSED" ? 0 : outcome === "PARTIAL" ? 2 : 1);
