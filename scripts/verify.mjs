// Unified verification: one command, non-zero exit on any failure.
//   npm run verify
// Order: lint, type-check, unit tests, production build, integration tests against the real
// Gateway, Playwright end-to-end tests, then the secret scan (last, so it also covers the fresh
// browser bundle and the evidence the tests produced).
// The Gateway is started if it is not already running, and stopped again only if this run started it.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { LOG_DIR, ROOT } from "./lib/env.mjs";

const node = process.execPath;
const gatewayScript = path.join(ROOT, "scripts", "gateway.mjs");

const STEPS = [
  { name: "lint", command: "npm run lint" },
  { name: "typecheck", command: "npm run typecheck" },
  { name: "unit tests", command: "npm run test:unit" },
  { name: "build", command: "npm run build" },
  { name: "integration tests (real Gateway)", command: "npm run test:integration", needsGateway: true },
  { name: "e2e tests (Playwright)", command: "npx playwright test", needsGateway: true, needs: "build" },
  { name: "security scan", command: "npm run security:scan" },
];

const results = [];
const failed = (name) => results.some((r) => r.name === name && r.status !== "passed");

const gatewayWasRunning = spawnSync(node, [gatewayScript, "status"], { cwd: ROOT, stdio: "ignore" }).status === 0;
let gatewayReady = gatewayWasRunning;
let gatewayStartedHere = false;

function ensureGateway() {
  if (gatewayReady) return true;
  console.log("\n=== start Gateway ===");
  const started = spawnSync(node, [gatewayScript, "start"], { cwd: ROOT, stdio: "inherit" });
  gatewayReady = started.status === 0;
  gatewayStartedHere = gatewayReady;
  return gatewayReady;
}

for (const step of STEPS) {
  if (step.needs && failed(step.needs)) {
    results.push({ name: step.name, status: "skipped", seconds: 0, note: `${step.needs} failed` });
    continue;
  }
  if (step.needsGateway && !ensureGateway()) {
    results.push({ name: step.name, status: "failed", seconds: 0, note: "Gateway did not start" });
    continue;
  }
  console.log(`\n=== ${step.name}: ${step.command} ===`);
  const startedAt = Date.now();
  const run = spawnSync(step.command, { cwd: ROOT, stdio: "inherit", shell: true });
  results.push({ name: step.name, status: run.status === 0 ? "passed" : "failed", seconds: Math.round((Date.now() - startedAt) / 100) / 10, exitCode: run.status });
}

if (gatewayStartedHere) {
  console.log("\n=== stop Gateway (started by this run) ===");
  spawnSync(node, [gatewayScript, "stop"], { cwd: ROOT, stdio: "inherit" });
}

const ok = results.every((r) => r.status === "passed");
console.log("\n=== verification summary ===");
for (const r of results) {
  console.log(`  ${r.status.toUpperCase().padEnd(8)} ${r.name.padEnd(36)} ${String(r.seconds).padStart(6)}s${r.note ? `  (${r.note})` : ""}`);
}
console.log(ok ? "\nVERIFY PASSED" : "\nVERIFY FAILED");

const evidenceDir = path.join(LOG_DIR, "evidence");
fs.mkdirSync(evidenceDir, { recursive: true });
fs.writeFileSync(
  path.join(evidenceDir, "verify-summary.json"),
  `${JSON.stringify({ finishedAt: new Date().toISOString(), ok, gatewayWasRunning, results }, null, 2)}\n`,
);
process.exit(ok ? 0 : 1);
