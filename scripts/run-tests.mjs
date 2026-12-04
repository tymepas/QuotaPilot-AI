#!/usr/bin/env node
// Runs the tests that need the REAL GraftCode Gateway, in an isolated environment.
//
//   node scripts/run-tests.mjs integration             Vitest against the Gateway
//   node scripts/run-tests.mjs e2e [--skip-build]      Playwright against the built app
//
// What one run does
//   1. Takes a fingerprint of the demo workspace (services/fieldwork/data).
//   2. Creates a temporary, marked test store and throw-away security material with a run
//      ID of its own (scripts/lib/test-env.mjs). The demo workspace and the demo Gateway
//      (ports 80 / 81) are never used.
//   3. Phase "read-only": starts the test Gateway (ports 8090 / 8091) with changes OFF and
//      runs every test that needs no saved change, including the negative tests that prove
//      a mutation is refused.
//   4. Phases "writes" and "persistence": ONLY when the Gateway's network isolation is
//      verified (scripts/lib/network.mjs). The store is reset, the Gateway is started with
//      changes on, the write tests run, the Gateway is restarted WITHOUT a reset, and the
//      persistence tests check that what was saved survived the restart.
//      When isolation is not verified these phases are reported as BLOCKED. They are never
//      skipped silently and the gate is never bypassed.
//   5. Always: stops the test Gateway, deletes the temporary folder and compares the demo
//      workspace fingerprint with the one taken in step 1.
//
// Exit code: 0 every phase ran and passed · 1 a failure · 2 everything that could run
// passed, but the write phases were BLOCKED by the network gate.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { LOG_DIR, ROOT, gatewayConfig } from "./lib/env.mjs";
import { checkIsolation } from "./lib/network.mjs";
import {
  TEST_NOW, createTestEnvironment, demoWorkspaceFingerprint, destroyTestEnvironment, resetTestStore,
  startTestGateway, stopTestGateway, testGatewayRunning,
} from "./lib/test-env.mjs";

const kind = process.argv[2];
const skipBuild = process.argv.includes("--skip-build");

const SUITES = {
  integration: {
    "read-only": "npx vitest run --project integration",
    // Recovery actions first, on the freshly reset store; then the ingestion changes, whose last
    // test records the state that the persistence phase compares after the restart.
    writes: "npx vitest run --project integration-actions && npx vitest run --project integration-writes",
    persistence: "npx vitest run --project integration-persistence",
  },
  e2e: {
    "read-only": "npx playwright test --project=desktop --project=mobile --project=gateway-down",
    // "changes" depends on "copilot-actions", so the two never run at the same time on the one store.
    // "copilot-actions" depends on "demo-rehearsal" (which records nothing) and runs after it.
    writes: "npx playwright test --project=demo-rehearsal --project=copilot-actions --project=changes",
    persistence: "npx playwright test --project=persistence",
  },
};

if (!SUITES[kind]) {
  console.error("Usage: node scripts/run-tests.mjs <integration|e2e> [--skip-build]");
  process.exit(1);
}
const suite = SUITES[kind];
const tag = `[tests:${kind}]`;
const phases = [];
let failed = false;

function shell(command, env) {
  return spawnSync(command, { cwd: ROOT, stdio: "inherit", shell: true, env: { ...process.env, ...env } }).status ?? 1;
}

function runPhase(name, environment, gateway, extraEnv = {}) {
  console.log(`\n${tag} === phase "${name}" (changes ${gateway.changesEnabled ? "ENABLED" : "disabled"}) ===`);
  const startedAt = Date.now();
  const status = shell(suite[name], {
    QUOTAPILOT_GRAFT_HOST: gateway.wsUrl,
    QUOTAPILOT_MCP_URL: gateway.mcpUrl,
    QUOTAPILOT_SECURITY_DIR: environment.securityDir,
    QUOTAPILOT_TEST_RUN_ID: environment.runId,
    QUOTAPILOT_TEST_DATASET_ID: environment.datasetId,
    QUOTAPILOT_TEST_STORE_DIR: environment.dir,
    QUOTAPILOT_TEST_NOW: TEST_NOW,
    QUOTAPILOT_TEST_PHASE: name,
    // Tests never call a model, whatever the shell or .env says: mock mode, no key, no live approval.
    AI_MODE: "mock",
    OPENAI_API_KEY: "",
    OPENAI_MODEL: "",
    AI_LIVE_CONFIRM: "",
    ...extraEnv,
  });
  const passed = status === 0;
  phases.push({ phase: name, status: passed ? "passed" : "failed", seconds: Math.round((Date.now() - startedAt) / 100) / 10 });
  if (!passed) failed = true;
  return passed;
}

if (kind === "e2e" && !skipBuild) {
  console.log(`${tag} building the web app`);
  if (shell("npm run build", {}) !== 0) {
    console.error(`${tag} the build failed; no browser test was run.`);
    process.exit(1);
  }
}
if (kind === "e2e") {
  fs.rmSync(path.join(ROOT, "test-results", "screenshots"), { recursive: true, force: true });
  fs.mkdirSync(path.join(ROOT, "test-results", "screenshots"), { recursive: true });
}

const fingerprintBefore = demoWorkspaceFingerprint();
const isolation = checkIsolation(gatewayConfig("test").exe);
let environment = null;
let gatewayUp = false;
let blockedReason = null;

try {
  if (testGatewayRunning()) {
    // Only a test instance this project started can be here (the stop command verifies pid, path and start time).
    console.log(`${tag} a test Gateway from an earlier run is still running; stopping it.`);
    spawnSync(process.execPath, [path.join(ROOT, "scripts", "gateway.mjs"), "stop", "--instance", "test"], { cwd: ROOT, stdio: "inherit" });
  }
  environment = createTestEnvironment(kind);
  console.log(`${tag} isolated run ${environment.runId} (dataset ${environment.datasetId}); demo workspace untouched.`);
  const demoFingerprint = { QUOTAPILOT_DEMO_FINGERPRINT: fingerprintBefore.sha256 };

  // ---- Phase "read-only"
  let gateway = startTestGateway(environment, { readOnly: true });
  gatewayUp = true;
  runPhase("read-only", environment, gateway, demoFingerprint);
  stopTestGateway(environment);
  gatewayUp = false;

  // ---- Phases "writes" and "persistence": only behind the verified network gate
  if (!isolation.verified) {
    blockedReason = `network isolation is not verified: ${isolation.reasons.join(" ")}`;
  } else if (failed) {
    blockedReason = null;
    phases.push({ phase: "writes", status: "skipped", seconds: 0, note: "the read-only phase failed" });
    phases.push({ phase: "persistence", status: "skipped", seconds: 0, note: "the read-only phase failed" });
  } else {
    resetTestStore(environment);
    gateway = startTestGateway(environment);
    gatewayUp = true;
    if (!gateway.changesEnabled) {
      blockedReason = `the test Gateway did not enable changes: ${gateway.changesNote}`;
      stopTestGateway(environment);
      gatewayUp = false;
    } else {
      const wrote = runPhase("writes", environment, gateway, demoFingerprint);
      stopTestGateway(environment);
      gatewayUp = false;
      if (wrote) {
        // Restart on the same store, no reset: what was saved must still be there.
        gateway = startTestGateway(environment);
        gatewayUp = true;
        runPhase("persistence", environment, gateway, demoFingerprint);
        stopTestGateway(environment);
        gatewayUp = false;
      } else {
        phases.push({ phase: "persistence", status: "skipped", seconds: 0, note: "the writes phase failed" });
      }
    }
  }
  if (blockedReason) {
    phases.push({ phase: "writes", status: "blocked", seconds: 0, note: blockedReason });
    phases.push({ phase: "persistence", status: "blocked", seconds: 0, note: blockedReason });
  }
} catch (err) {
  failed = true;
  console.error(`${tag} the run could not be completed: ${err instanceof Error ? err.message : "unknown error"}`);
} finally {
  if (environment) {
    if (gatewayUp || testGatewayRunning()) {
      try { stopTestGateway(environment); } catch { failed = true; console.error(`${tag} the test Gateway could not be stopped.`); }
    }
    if (!destroyTestEnvironment(environment)) console.error(`${tag} the temporary test folder was not removed (it is not a marked test folder).`);
  }
}

const fingerprintAfter = demoWorkspaceFingerprint();
const demoUnchanged = fingerprintBefore.sha256 === fingerprintAfter.sha256;
if (!demoUnchanged) {
  failed = true;
  console.error(`${tag} THE DEMO WORKSPACE CHANGED DURING THE RUN. Tests must never touch it.`);
}

const blocked = phases.some((p) => p.status === "blocked");
const outcome = failed ? "FAILED" : blocked ? "PARTIAL" : "PASSED";
console.log(`\n${tag} === summary ===`);
for (const p of phases) console.log(`  ${p.status.toUpperCase().padEnd(8)} ${p.phase.padEnd(12)} ${String(p.seconds).padStart(6)}s${p.note ? `  (${p.note})` : ""}`);
console.log(`  demo workspace unchanged: ${demoUnchanged ? "yes (fingerprint identical before and after)" : "NO"}`);
console.log(`  temporary test store removed: ${environment && !fs.existsSync(environment.dir) ? "yes" : "no"}`);
console.log(`${tag} ${outcome}${blocked && !failed ? ": the write phases need the Gateway's network isolation. Run \"npm run network:check\"." : ""}`);

const evidenceDir = path.join(LOG_DIR, "evidence");
fs.mkdirSync(evidenceDir, { recursive: true });
fs.writeFileSync(path.join(evidenceDir, `test-run-${kind}.json`), `${JSON.stringify({
  finishedAt: new Date().toISOString(),
  kind,
  outcome,
  phases,
  networkIsolation: { verified: isolation.verified, binding: isolation.binding, method: isolation.method, independentProbe: isolation.independentProbe },
  demoWorkspace: { unchanged: demoUnchanged, files: fingerprintAfter.files.length },
  testStoreRemoved: Boolean(environment && !fs.existsSync(environment.dir)),
}, null, 2)}\n`);

process.exit(failed ? 1 : blocked ? 2 : 0);
