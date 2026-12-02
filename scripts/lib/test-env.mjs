// Isolated environment for automated tests that use the real Gateway.
//
// Every run gets its own temporary folder holding
//   - a MARKED test data store built from the synthetic seed, with a dataset ID unique to
//     the run (so a test can prove which store answered without any file system detail),
//   - its own throw-away security material (operator record, session secret, grant keys).
// The test Gateway instance runs on its own ports with its own pid file and log.
// The demo workspace (services/fieldwork/data/) and the demo Gateway are never touched.

import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ROOT, gatewayConfig } from "./env.mjs";
import { ensureSecurityMaterial, FILES } from "./security.mjs";

const MARKER = ".quotapilot-test-store";
const node = process.execPath;

/** Reference clock injected into the test Gateway: the seed's own reference time. */
export const TEST_NOW = "2026-12-03T09:00:00Z";

/**
 * Creates the temporary folder, the marked test store and the security material.
 * @param {string} label short name used in the folder name, e.g. "integration"
 */
export function createTestEnvironment(label) {
  const runId = `${label}-${crypto.randomBytes(6).toString("hex")}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `quotapilot-${label}-`));
  fs.writeFileSync(path.join(dir, MARKER), `QuotaPilot AI isolated test store. Run ${runId}. Safe to delete.\n`);
  const dataFile = path.join(dir, "fieldwork.json");
  const securityDir = path.join(dir, "security");
  ensureSecurityMaterial(securityDir, { operatorId: "test-operator" });
  const environment = { runId, dir, dataFile, securityDir, datasetId: `quotapilot-test-${runId}` };
  try {
    resetTestStore(environment);
  } catch (err) {
    // Never leave a half-made folder behind.
    destroyTestEnvironment(environment);
    throw err;
  }
  return environment;
}

/** Variables a process needs to work on this environment's store and security material. */
export function environmentVariables(environment) {
  return {
    QUOTAPILOT_MODE: "test",
    QUOTAPILOT_DATA_FILE: environment.dataFile,
    QUOTAPILOT_TEST_RUN_ID: environment.runId,
    QUOTAPILOT_TEST_NOW: TEST_NOW,
    QUOTAPILOT_SECURITY_DIR: environment.securityDir,
  };
}

/** Restores the run's store to the seed. Fails closed: the tool refuses anything but a marked test store. */
export function resetTestStore(environment) {
  execFileSync(node, [path.join(ROOT, "services", "fieldwork", "tools", "reset-data.js")], {
    cwd: ROOT, stdio: "pipe", env: { ...process.env, ...environmentVariables(environment) },
  });
}

/** The access code of the run's throw-away operator. Test-only. */
export function testOperatorAccessCode(environment) {
  return fs.readFileSync(path.join(environment.securityDir, FILES.accessCode), "utf8").trim();
}

function gateway(environment, args, stdio = "inherit") {
  return execFileSync(node, [path.join(ROOT, "scripts", "gateway.mjs"), ...args, "--instance", "test"], {
    cwd: ROOT, stdio, encoding: "utf8", env: { ...process.env, ...environmentVariables(environment) },
  });
}

/** Starts the isolated test Gateway. `readOnly` keeps the write surface off regardless of the firewall state. */
export function startTestGateway(environment, { readOnly = false } = {}) {
  gateway(environment, ["start", ...(readOnly ? ["--read-only"] : [])]);
  const config = gatewayConfig("test");
  const info = JSON.parse(fs.readFileSync(config.pidFile, "utf8"));
  return { wsUrl: config.wsUrl, mcpUrl: config.mcpUrl, statusUrl: config.statusUrl, changesEnabled: Boolean(info.writes?.enabled), changesNote: info.writes?.reason ?? "" };
}

export function stopTestGateway(environment) {
  gateway(environment, ["stop"]);
}

/** True when a test Gateway instance is currently running (from this or an earlier run). */
export function testGatewayRunning() {
  try {
    execFileSync(node, [path.join(ROOT, "scripts", "gateway.mjs"), "status", "--instance", "test"], { cwd: ROOT, stdio: "pipe" });
    return true;
  } catch {
    return false;
  }
}

/** Removes the temporary folder. Refuses anything that is not a marked folder under the OS temp directory. */
export function destroyTestEnvironment(environment) {
  const dir = path.resolve(environment.dir);
  const insideTemp = dir.toLowerCase().startsWith(path.resolve(os.tmpdir()).toLowerCase() + path.sep);
  if (!insideTemp || !fs.existsSync(path.join(dir, MARKER))) return false;
  fs.rmSync(dir, { recursive: true, force: true });
  return true;
}

/**
 * Fingerprint of the demo workspace: every file in services/fieldwork/data with its content
 * hash. Tests take it before and after a run to prove they did not alter demo data.
 */
export function demoWorkspaceFingerprint() {
  const dir = path.join(ROOT, "services", "fieldwork", "data");
  const entries = fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name).sort() : [];
  const hash = crypto.createHash("sha256");
  for (const name of entries) {
    hash.update(`${name}\n`);
    hash.update(crypto.createHash("sha256").update(fs.readFileSync(path.join(dir, name))).digest("hex"));
    hash.update("\n");
  }
  return { files: entries, sha256: hash.digest("hex") };
}
