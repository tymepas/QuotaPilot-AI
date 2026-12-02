#!/usr/bin/env node
// Starts, stops and inspects the native GraftCode Gateway (gg.exe) that hosts
// services/fieldwork. Works from PowerShell and with project paths that contain spaces.
//
//   node scripts/gateway.mjs start    start in the background and wait until it is ready
//   node scripts/gateway.mjs stop     stop the Gateway this script started (verified by pid, path and start time)
//   node scripts/gateway.mjs status   report whether it is running and reachable
//   node scripts/gateway.mjs run      run in the foreground (Ctrl+C stops it)
//
// Secret handling
// - GC_PROJECT_KEY is read from the root .env and placed ONLY in the Gateway process
//   environment. It is never put on a command line and never printed.
// - Gateway output is masked line by line before it is written to logs/gateway.log.
// - OPENAI_API_KEY is removed from the Gateway's environment: the Gateway does not need it.

import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ROOT, LOG_DIR, createMasker, gatewayConfig, readSecret } from "./lib/env.mjs";

const config = gatewayConfig();
const SELF = fileURLToPath(import.meta.url);
const READY_TIMEOUT_MS = 120_000;

function fail(message, code = 1) {
  console.error(`[gateway] ${message}`);
  process.exit(code);
}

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
        params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "quotapilot-gateway-script", version: "0.1.0" } },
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
      fail(`Port ${port} is already in use by another process. Stop that process yourself, or set QUOTAPILOT_GATEWAY_WS_PORT / QUOTAPILOT_GATEWAY_HTTP_PORT to free ports. Nothing was started or stopped.`, 2);
    }
  }

  fs.mkdirSync(LOG_DIR, { recursive: true });
  const mask = createMasker([key, readSecret("OPENAI_API_KEY")]);
  const log = fs.createWriteStream(config.logFile, { flags: "w" });
  const args = [`.\\${config.module}`, "--port", String(config.wsPort), "--httpPort", String(config.httpPort), "--gatewayName", config.name];

  const env = { ...process.env, GC_PROJECT_KEY: key };
  delete env.OPENAI_API_KEY;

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
      wsPort: config.wsPort,
      httpPort: config.httpPort,
      runnerPid: process.pid,
    }, null, 2)}\n`);
    console.log(`[gateway] started pid ${child.pid}: gg.exe ${args.join(" ")}`);
    console.log(`[gateway] masked log: ${config.logFile}`);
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
    console.log(`[gateway] gg.exe exited with code ${code}`);
    process.exit(code ?? 0);
  });
}

// -------------------------------------------------------------------- start
async function start() {
  if (runningGateway() && (await httpOk(config.statusUrl))) {
    console.log(`[gateway] already running (pid ${readPidFile().pid}). MCP: ${config.mcpUrl}`);
    return;
  }
  fs.mkdirSync(LOG_DIR, { recursive: true });
  const runner = spawn(process.execPath, [SELF, "run"], { cwd: ROOT, detached: true, windowsHide: true, stdio: "ignore" });
  runner.unref();
  let exited = null;
  runner.once("exit", (code) => { exited = code; });

  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (exited !== null) {
      const hint = exited === 2 ? "A required port is in use by another process." : "See the log tail below.";
      fail(`Gateway did not start (launcher exit code ${exited}). ${hint}\n${tailLog()}`);
    }
    if ((await httpOk(config.statusUrl)) && (await mcpReady()) && runningGateway()) {
      console.log(`[gateway] ready (pid ${readPidFile().pid})`);
      console.log(`[gateway] WebSocket ${config.wsUrl} | MCP ${config.mcpUrl} | Vision ${config.visionUrl}`);
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  fail(`Gateway was not ready within ${READY_TIMEOUT_MS / 1000}s.\n${tailLog()}`);
}

// --------------------------------------------------------------------- stop
async function stop() {
  const info = readPidFile();
  if (!info) { console.log("[gateway] no pid file; nothing to stop."); return; }
  const proc = describeProcess(info.pid);
  if (!proc) {
    fs.rmSync(config.pidFile, { force: true });
    console.log(`[gateway] process ${info.pid} is not running; removed the stale pid file.`);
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
  console.log(`[gateway] stopped pid ${info.pid}.`);
}

// ------------------------------------------------------------------- status
async function status() {
  const info = runningGateway();
  const reachable = await httpOk(config.statusUrl);
  const mcp = reachable && (await mcpReady());
  console.log(JSON.stringify({
    running: Boolean(info),
    pid: info ? info.pid : null,
    statusEndpoint: reachable,
    mcpEndpoint: mcp,
    wsUrl: config.wsUrl,
    mcpUrl: config.mcpUrl,
    visionUrl: config.visionUrl,
    gatewayName: config.name,
  }, null, 2));
  if (!(info && reachable && mcp)) process.exitCode = 1;
}

const command = process.argv[2];
const commands = { run, start, stop, status };
if (!commands[command]) fail("Usage: node scripts/gateway.mjs <start|stop|status|run>");
await commands[command]();
