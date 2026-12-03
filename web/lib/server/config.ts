// Server-only configuration. Nothing here is exposed through NEXT_PUBLIC_ variables.
// The only secrets the web server reads are its own local security material
// (see ./security.ts); they never leave the server process.

import path from "node:path";

/** Runtime host of the GraftCode Gateway for generated Graft calls (WebSocket). */
export function graftHost(): string {
  return process.env.QUOTAPILOT_GRAFT_HOST?.trim() || "ws://127.0.0.1:80/ws";
}

/** Native MCP endpoint of the same Gateway (Streamable HTTP). */
export function mcpUrl(): string {
  return process.env.QUOTAPILOT_MCP_URL?.trim() || "http://127.0.0.1:81/mcp";
}

/**
 * Folder holding this installation's security material (operator record, session secret,
 * grant signing key). Created by "npm run operator:init"; git-ignored.
 */
export function securityDir(): string {
  const configured = process.env.QUOTAPILOT_SECURITY_DIR?.trim();
  if (configured) return path.resolve(configured);
  const cwd = process.cwd();
  // The web workspace runs from <root>/web; the folder lives in the repository root.
  return path.basename(cwd).toLowerCase() === "web" ? path.resolve(cwd, "..", ".quotapilot") : path.resolve(cwd, ".quotapilot");
}

/**
 * Host names the dashboard answers state-changing requests on. The dashboard is bound to
 * loopback; anything else (for example a DNS-rebinding name) is refused.
 * QUOTAPILOT_ALLOWED_HOSTS may add comma-separated host names for a reviewed deployment.
 */
export function allowedHosts(): string[] {
  const extra = (process.env.QUOTAPILOT_ALLOWED_HOSTS ?? "").split(",").map((host) => host.trim().toLowerCase()).filter(Boolean);
  return ["localhost", "127.0.0.1", "[::1]", ...extra];
}

export const GRAFT_TIMEOUT_MS = 8_000;
/** Changes rewrite the data file under a lock; give them longer than a read. */
export const GRAFT_WRITE_TIMEOUT_MS = 20_000;
export const MCP_TIMEOUT_MS = 5_000;

export const SESSION_COOKIE = "qp_session";
export const SESSION_HOURS = 8;
/** Lifetime of one operation grant. The backend refuses anything longer than 120 seconds. */
export const GRANT_LIFETIME_SECONDS = 60;
/** How long a preview may be confirmed after it was made. After that it must be previewed again. */
export const PREVIEW_LIFETIME_SECONDS = 600;
