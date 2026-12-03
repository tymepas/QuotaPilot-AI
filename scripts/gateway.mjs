#!/usr/bin/env node
// Starts, stops and inspects the native GraftCode Gateway (gg.exe) that hosts
// services/fieldwork. Works from PowerShell and with project paths that contain spaces.
//
//   node scripts/gateway.mjs start    start in the background and wait until it is ready
//   node scripts/gateway.mjs stop     stop the Gateway this script started (verified by pid, path and start time)
//   node scripts/gateway.mjs status   report whether it is running and reachable
//   node scripts/gateway.mjs run      run in the foreground (Ctrl+C stops it)
//
// Options
//   --instance demo|test   demo (default): the workspace instance on ports 80 / 81.
//                          test: an isolated instance for automated tests, on its own ports,
//                          pid file and log, always in test runtime mode. It needs
//                          QUOTAPILOT_DATA_FILE to name a marked, temporary test store.
//   --read-only            never enable changes on this instance.
//
// Runtime mode (QUOTAPILOT_MODE for the demo instance: demo | operational; default demo)
// is always passed to the backend explicitly, so it never has to guess.
//
// Changes (the write surface) are enabled ONLY when all of these hold:
//   1. inbound access to this gg.exe from other machines is verifiably blocked on every
//      Windows Firewall profile (the Gateway has no authentication and listens on all
//      interfaces), and
//   2. a grant verification key exists (npm run operator:set-code), and
//   3. --read-only was not given.
// Otherwise the backend runs read-only and refuses every mutation.
// QUOTAPILOT_WRITES and QUOTAPILOT_GRANT_PUBLIC_KEY inherited from the shell are discarded:
// only this decision sets them.
//
// Secret handling
// - GC_PROJECT_KEY is read from the root .env and placed ONLY in the Gateway process
//   environment. It is never put on a command line and never printed.
// - Gateway output is masked line by line before it is written to the log.
// - OPENAI_API_KEY is removed from the Gateway's environment: the Gateway does not need it.
// - The Gateway receives the grant PUBLIC key only. The signing key never leaves the web server.

import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ROOT, LOG_DIR, createMasker, gatewayConfig, readSecret, securityDir, setting } from "./lib/env.mjs";
import { checkIsolation } from "./lib/network.mjs";
import { readPublicKey } from "./lib/security.mjs";

const argv = process.argv.slice(2);
const command = argv[0];
const option = (name) => { const index = argv.indexOf(name); return index >= 0 ? argv[index + 1] : undefined; };
const instance = option("--instance") ?? "demo";
const readOnlyRequested = argv.includes("--read-only");

function fail(message, code = 1) {
  console.error(`[gateway] ${message}`);
  process.exit(code);
}

let config;
try {
  config = gatewayConfig(instance);
} catch (err) {
  fail(err.message);
}
const SELF = fileURLToPath(import.meta.url);
const READY_TIMEOUT_MS = 120_000;
const tag = instance === "demo" ? "[gateway]" : `[gateway:${instance}]`;

function isPortListening(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: "127.0.0.1", port });
    socket.setTimeout(1500);
    socket.once("connect", () => { socket.destroy(); resolve(true); });
    socket.once("timeout", () => { socket.destroy(); resolve(false); });
    socket.once("error", () => resolve(false));
  });
}

async function httpOk(url) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(3000) });
    return res.ok;
  } catch {
    return false;
  }
}

/** True when the MCP endpoint answers `initialize`, i.e. the hosted module is loaded. */
async function mcpReady() {
  try {
    const res = await fetch(config.mcpUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({
        jsonrpc: "2.0", id: 1, method: "initialize",
        params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "quotapilot-gateway-script", version: "0.2.0" } },
      }),
      signal: AbortSignal.timeout(5000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

function readPidFile() {
  try {
    return JSON.parse(fs.readFileSync(config.pidFile, "utf8"));
  } catch {
    return null;
  }
}

/** Looks a process up by pid. Returns its executable path and start time, or null if it is not running. */
function describeProcess(pid) {
  try {
    const out = execFileSync("powershell.exe", [
      "-NoProfile", "-NonInteractive", "-Command",
      `$p = Get-Process -Id ${Number(pid)} -ErrorAction SilentlyContinue; if ($p) { $p.Path; $p.StartTime.ToUniversalTime().ToString('o') }`,
    ], { encoding: "utf8", windowsHide: true }).trim().split(/\r?\n/);
    return out.length >= 2 && out[0] ? { path: out[0].trim(), startTimeUtc: out[1].trim() } : null;
  } catch {
    return null;
  }
}

/** The recorded Gateway, only if that exact process is still running. */
function runningGateway() {
  const info = readPidFile();
  if (!info) return null;
  const proc = describeProcess(info.pid);
  if (!proc) return null;
  const same = proc.path.toLowerCase() === String(info.exe).toLowerCase() && proc.startTimeUtc === info.startTimeUtc;
  return same ? info : null;
}

function tailLog(lines = 25) {
  try {
    return fs.readFileSync(config.logFile, "utf8").split(/\r?\n/).filter(Boolean).slice(-lines).join("\n");
  } catch {
    return "(no gateway log)";
  }
}

/** Runtime mode and data store of this instance. Explicit, validated, never guessed. */
function runtimeSettings() {
  if (instance === "test") {
    const dataFile = (process.env.QUOTAPILOT_DATA_FILE ?? "").trim();
    if (!dataFile) fail("The test instance needs QUOTAPILOT_DATA_FILE: an isolated, temporary test store. It never uses the demo workspace.", 4);
    const resolved = path.resolve(dataFile);
    if (!fs.existsSync(path.join(path.dirname(resolved), ".quotapilot-test-store"))) {
      fail("The test store folder has no .quotapilot-test-store marker. Refusing to start a test instance on an unmarked store.", 4);
    }
    return { mode: "test", dataFile: resolved, testNow: (process.env.QUOTAPILOT_TEST_NOW ?? "").trim() };
  }
  const mode = setting("QUOTAPILOT_MODE", "demo").toLowerCase();
  if (!["demo", "operational"].includes(mode)) fail(`QUOTAPILOT_MODE must be demo or operational for this instance (found "${mode}"). Use --instance test for test mode.`, 4);
  const dataFile = (process.env.QUOTAPILOT_DATA_FILE ?? "").trim();
  return { mode, dataFile: dataFile ? path.resolve(dataFile) : "", testNow: "" };
}

/** Decides whether this instance may accept changes. Fails closed. */
function decideWrites() {
  if (readOnlyRequested || setting("QUOTAPILOT_WRITES", "auto").toLowerCase() === "disabled") {
    return { enabled: false, reason: "read-only was requested", publicKey: null, isolation: null };
  }
  const isolation = checkIsolation(config.exe);
  if (!isolation.verified) {
    return { enabled: false, reason: `network isolation is not verified (${isolation.reasons.join(" ")}) Run "npm run network:check" for the remediation.`, publicKey: null, isolation };
  }
  const publicKey = readPublicKey(securityDir());
  if (!publicKey) return { enabled: false, reason: 'no grant verification key was found. Set up operator access first: "npm run operator:set-code".', publicKey: null, isolation };
  return { enabled: true, reason: "network isolation verified and a grant verification key is present", publicKey, isolation };
}

// ---------------------------------------------------------------------- run
async function run() {
  if (!fs.existsSync(config.exe)) {
    fail(`gg.exe not found at ${config.exe}. Install the native Windows Gateway into the project root (see docs/GRAFTCODE_INTEGRATION.md).`);
  }
  if (!fs.existsSync(path.join(ROOT, config.module))) fail(`Hosted module not found: ${config.module}`);
  const key = readSecret("GC_PROJECT_KEY");
  if (key.length < 20) fail("GC_PROJECT_KEY is missing or too short in .env. Copy .env.example to .env and set your GraftCode project key.");
  for (const port of [config.wsPort, config.httpPort]) {
    if (await isPortListening(port)) {
      fail(`Port ${port} is already in use by another process. Stop that process yourself, or choose free ports (see .env.example). Nothing was started or stopped.`, 2);
    }
  }
  const runtime = runtimeSettings();
  const writes = decideWrites();

  fs.mkdirSync(LOG_DIR, { recursive: true });
  const mask = createMasker([key, readSecret("OPENAI_API_KEY")]);
  const log = fs.createWriteStream(config.logFile, { flags: "w" });
  const args = [`.\\${config.module}`, "--port", String(config.wsPort), "--httpPort", String(config.httpPort), "--gatewayName", config.name];

  const env = { ...process.env, GC_PROJECT_KEY: key };
  // Nothing inherited from the shell may switch the write surface on, change the clock or redirect the store.
  for (const name of ["OPENAI_API_KEY", "QUOTAPILOT_WRITES", "QUOTAPILOT_GRANT_PUBLIC_KEY", "QUOTAPILOT_CLOCK", "QUOTAPILOT_TEST_NOW", "QUOTAPILOT_DATA_FILE", "QUOTAPILOT_MODE"]) delete env[name];
  env.QUOTAPILOT_MODE = runtime.mode;
  if (runtime.dataFile) env.QUOTAPILOT_DATA_FILE = runtime.dataFile;
  if (runtime.testNow) env.QUOTAPILOT_TEST_NOW = runtime.testNow;
  if (writes.enabled) {
    env.QUOTAPILOT_WRITES = "enabled";
    env.QUOTAPILOT_GRANT_PUBLIC_KEY = writes.publicKey;
  }

  const child = spawn(config.exe, args, { cwd: ROOT, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  const pump = (stream) => {
    let buffer = "";
    stream.setEncoding("utf8");
    stream.on("data", (chunk) => {
      buffer += chunk;
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? "";
      for (const line of lines) log.write(`${mask(line)}\n`);
    });
    stream.on("end", () => { if (buffer) log.write(`${mask(buffer)}\n`); });
  };
  pump(child.stdout);
  pump(child.stderr);

  child.once("spawn", () => {
    const proc = describeProcess(child.pid);
    fs.writeFileSync(config.pidFile, `${JSON.stringify({
      pid: child.pid,
      exe: config.exe,
      startTimeUtc: proc ? proc.startTimeUtc : null,
      args: args.join(" "),
      instance,
      mode: runtime.mode,
      wsPort: config.wsPort,
      httpPort: config.httpPort,
      writes: { enabled: writes.enabled, reason: writes.reason },
      networkIsolationVerified: writes.isolation ? writes.isolation.verified : null,
      runnerPid: process.pid,
    }, null, 2)}\n`);
    console.log(`${tag} started pid ${child.pid}: gg.exe ${args.join(" ")}`);
    console.log(`${tag} runtime mode: ${runtime.mode}`);
    console.log(`${tag} changes: ${writes.enabled ? "ENABLED" : "DISABLED (read-only)"} - ${writes.reason}`);
    console.log(`${tag} masked log: ${config.logFile}`);
  });
  child.once("error", (err) => fail(`Could not start gg.exe: ${err.message}`));

  const stop = () => { if (!child.killed) child.kill(); };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  process.on("SIGBREAK", stop);

  child.once("exit", (code) => {
    log.end(`[launcher] gg.exe exited with code ${code}\n`);
    const info = readPidFile();
    if (info && info.pid === child.pid) fs.rmSync(config.pidFile, { force: true });
    console.log(`${tag} gg.exe exited with code ${code}`);
    process.exit(code ?? 0);
  });
}

// -------------------------------------------------------------------- start
async function start() {
  if (runningGateway() && (await httpOk(config.statusUrl))) {
    const info = readPidFile();
    console.log(`${tag} already running (pid ${info.pid}, mode ${info.mode ?? "unknown"}, changes ${info.writes?.enabled ? "enabled" : "disabled"}). MCP: ${config.mcpUrl}`);
    return;
  }
  fs.mkdirSync(LOG_DIR, { recursive: true });
  const passThrough = ["--instance", instance, ...(readOnlyRequested ? ["--read-only"] : [])];
  const runner = spawn(process.execPath, [SELF, "run", ...passThrough], { cwd: ROOT, detached: true, windowsHide: true, stdio: "ignore" });
  runner.unref();
  let exited = null;
  runner.once("exit", (code) => { exited = code; });

  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (exited !== null) {
      const hint = exited === 2 ? "A required port is in use by another process."
        : exited === 4 ? "The runtime mode or data store setting was refused. Run the same command with \"run\" instead of \"start\" to see why."
          : "See the log tail below.";
      fail(`Gateway did not start (launcher exit code ${exited}). ${hint}\n${tailLog()}`);
    }
    if ((await httpOk(config.statusUrl)) && (await mcpReady()) && runningGateway()) {
      const info = readPidFile();
      console.log(`${tag} ready (pid ${info.pid})`);
      console.log(`${tag} WebSocket ${config.wsUrl} | MCP ${config.mcpUrl} | Vision ${config.visionUrl}`);
      console.log(`${tag} runtime mode: ${info.mode} | changes: ${info.writes?.enabled ? "ENABLED" : "DISABLED (read-only)"} - ${info.writes?.reason ?? ""}`);
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  fail(`Gateway was not ready within ${READY_TIMEOUT_MS / 1000}s.\n${tailLog()}`);
}

// --------------------------------------------------------------------- stop
async function stop() {
  const info = readPidFile();
  if (!info) { console.log(`${tag} no pid file; nothing to stop.`); return; }
  const proc = describeProcess(info.pid);
  if (!proc) {
    fs.rmSync(config.pidFile, { force: true });
    console.log(`${tag} process ${info.pid} is not running; removed the stale pid file.`);
    return;
  }
  const samePath = proc.path.toLowerCase() === String(info.exe).toLowerCase();
  const sameStart = proc.startTimeUtc === info.startTimeUtc;
  if (!(samePath && sameStart)) {
    fail(`pid ${info.pid} is not the Gateway this script started (path match ${samePath}, start time match ${sameStart}). Nothing was stopped.`, 3);
  }
  process.kill(info.pid);
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline && describeProcess(info.pid)) await new Promise((resolve) => setTimeout(resolve, 300));
  if (describeProcess(info.pid)) fail(`Gateway pid ${info.pid} did not exit within 15s.`);
  fs.rmSync(config.pidFile, { force: true });
  console.log(`${tag} stopped pid ${info.pid}.`);
}

// ------------------------------------------------------------------- status
async function status() {
  const info = runningGateway();
  const reachable = await httpOk(config.statusUrl);
  const mcp = reachable && (await mcpReady());
  console.log(JSON.stringify({
    instance,
    running: Boolean(info),
    pid: info ? info.pid : null,
    mode: info ? info.mode ?? null : null,
    changesEnabled: info ? Boolean(info.writes?.enabled) : null,
    changesNote: info ? info.writes?.reason ?? null : null,
    statusEndpoint: reachable,
    mcpEndpoint: mcp,
    wsUrl: config.wsUrl,
    mcpUrl: config.mcpUrl,
    visionUrl: config.visionUrl,
    gatewayName: config.name,
  }, null, 2));
  if (!(info && reachable && mcp)) process.exitCode = 1;
}

const commands = { run, start, stop, status };
if (!commands[command]) fail("Usage: node scripts/gateway.mjs <start|stop|status|run> [--instance demo|test] [--read-only]");
await commands[command]();
