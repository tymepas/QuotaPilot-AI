// Server-only configuration. Nothing here is exposed through NEXT_PUBLIC_ variables,
// and no secret is read by the web app in Phase 0.

/** Runtime host of the GraftCode Gateway for generated Graft calls (WebSocket). */
export function graftHost(): string {
  return process.env.QUOTAPILOT_GRAFT_HOST?.trim() || "ws://127.0.0.1:80/ws";
}

/** Native MCP endpoint of the same Gateway (Streamable HTTP). */
export function mcpUrl(): string {
  return process.env.QUOTAPILOT_MCP_URL?.trim() || "http://127.0.0.1:81/mcp";
}

export const GRAFT_TIMEOUT_MS = 8_000;
export const MCP_TIMEOUT_MS = 5_000;
