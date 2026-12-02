// Shared, secret-safe helpers for the project scripts.
// Nothing here prints, logs or returns a secret value except readSecret(), whose
// result must only ever be placed in a child process environment.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const ENV_FILE = path.join(ROOT, ".env");
export const LOG_DIR = path.join(ROOT, "logs");

/** Parses the root .env into a Map without touching process.env. */
function parseEnvFile() {
  const values = new Map();
  if (!fs.existsSync(ENV_FILE)) return values;
  for (const line of fs.readFileSync(ENV_FILE, "utf8").split(/\r?\n/)) {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    let value = match[2].trim();
    if (value.length >= 2 && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))) {
      value = value.slice(1, -1);
    }
    values.set(match[1], value);
  }
  return values;
}

/** True when the variable is set to a non-empty value in .env or the process environment. */
export function hasEnv(name) {
  return Boolean((process.env[name] ?? parseEnvFile().get(name) ?? "").trim());
}

/** Non-secret setting from the process environment, then .env, then the fallback. */
export function setting(name, fallback) {
  const value = (process.env[name] ?? parseEnvFile().get(name) ?? "").trim();
  return value || fallback;
}

/** Secret value for a child process environment only. Never print the result. */
export function readSecret(name) {
  return (process.env[name] ?? parseEnvFile().get(name) ?? "").trim();
}

const JWT_PATTERN = /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g;

/** Returns a function that masks the given secrets, and anything JWT-shaped, in a line of text. */
export function createMasker(secrets) {
  const variants = [];
  for (const secret of secrets) {
    if (!secret || secret.length < 8) continue;
    variants.push(secret);
    // A project key can be "environment:token"; mask the bare token too.
    const bare = /^[^:.]+:(.+)$/.exec(secret);
    if (bare && bare[1].length >= 20) variants.push(bare[1]);
  }
  return (text) => {
    let out = text;
    for (const v of variants) out = out.split(v).join("***MASKED***");
    return out.replace(JWT_PATTERN, "***JWT-MASKED***");
  };
}

export function gatewayConfig() {
  const wsPort = Number(setting("QUOTAPILOT_GATEWAY_WS_PORT", "80"));
  const httpPort = Number(setting("QUOTAPILOT_GATEWAY_HTTP_PORT", "81"));
  return {
    exe: path.join(ROOT, "gg.exe"),
    module: path.join("services", "fieldwork", "package.json"),
    name: setting("QUOTAPILOT_GATEWAY_NAME", "quotapilot-ai"),
    wsPort,
    httpPort,
    statusUrl: `http://127.0.0.1:${httpPort}/status`,
    mcpUrl: `http://127.0.0.1:${httpPort}/mcp`,
    wsUrl: `ws://127.0.0.1:${wsPort}/ws`,
    visionUrl: `http://localhost:${httpPort}/GV`,
    logFile: path.join(LOG_DIR, "gateway.log"),
    pidFile: path.join(LOG_DIR, "gateway.pid.json"),
  };
}
