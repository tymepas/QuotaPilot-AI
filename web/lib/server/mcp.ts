// Minimal native MCP probe (Streamable HTTP, JSON-RPC) against the Gateway.
//
// Phase 0 uses it only to report genuine MCP connectivity: it runs `initialize` and
// `tools/list` and returns what the Gateway itself advertises. Nothing here defines a
// tool. The AI agent that will use these tools arrives in a later phase.

import { MCP_TIMEOUT_MS, mcpUrl } from "./config";

export interface McpStatus {
  ok: boolean;
  protocolVersion: string | null;
  serverName: string | null;
  tools: string[];
}

async function rpc(body: unknown, headers: Record<string, string>): Promise<{ res: Response; json: unknown }> {
  const res = await fetch(mcpUrl(), {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(MCP_TIMEOUT_MS),
    cache: "no-store",
  });
  const text = await res.text();
  let json: unknown = null;
  if (text) {
    const payload = (res.headers.get("content-type") ?? "").includes("text/event-stream")
      ? (text.split(/\r?\n/).find((line) => line.startsWith("data:"))?.slice(5) ?? "")
      : text;
    try {
      json = JSON.parse(payload);
    } catch {
      json = null;
    }
  }
  return { res, json };
}

/** Initialises an MCP session and lists the tools the Gateway exposes. Never throws. */
export async function probeMcp(): Promise<McpStatus> {
  const failed: McpStatus = { ok: false, protocolVersion: null, serverName: null, tools: [] };
  try {
    const init = await rpc({
      jsonrpc: "2.0", id: 1, method: "initialize",
      params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "quotapilot-web", version: "0.1.0" } },
    }, {});
    const initResult = (init.json as { result?: { protocolVersion?: string; serverInfo?: { name?: string } } } | null)?.result;
    if (!init.res.ok || !initResult?.protocolVersion) return failed;

    const session: Record<string, string> = { "MCP-Protocol-Version": initResult.protocolVersion };
    const sessionId = init.res.headers.get("mcp-session-id");
    if (sessionId) session["Mcp-Session-Id"] = sessionId;

    await rpc({ jsonrpc: "2.0", method: "notifications/initialized" }, session);
    const list = await rpc({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }, session);
    const tools = (list.json as { result?: { tools?: Array<{ name?: unknown }> } } | null)?.result?.tools;
    if (!list.res.ok || !Array.isArray(tools)) return failed;

    return {
      ok: true,
      protocolVersion: initResult.protocolVersion,
      serverName: initResult.serverInfo?.name ?? null,
      tools: tools.map((tool) => String(tool.name)),
    };
  } catch {
    return failed;
  }
}
