// Minimal MCP client (Streamable HTTP, JSON-RPC 2.0) used by the integration and
// end-to-end tests to talk to the REAL GraftCode Gateway. It sends exactly what an MCP
// client sends: initialize, notifications/initialized, tools/list and tools/call.
// Nothing about the tools is assumed here; names and schemas come from tools/list.

export const MCP_URL = process.env.QUOTAPILOT_MCP_URL?.trim() || "http://127.0.0.1:81/mcp";
const REQUESTED_PROTOCOL_VERSION = "2025-06-18";

export interface McpTool {
  name: string;
  title?: string;
  description?: string;
  inputSchema: { type: string; properties?: Record<string, { type?: unknown; description?: string }>; required?: string[] };
  outputSchema?: unknown;
}

export interface McpResponse {
  status: number;
  contentType: string;
  json: { jsonrpc?: string; id?: number; result?: Record<string, unknown>; error?: { code: number; message: string } } | null;
  raw: string;
}

export class McpSession {
  private nextId = 1;
  private headers: Record<string, string> = {};
  protocolVersion: string | null = null;
  serverInfo: { name?: string; version?: string } | null = null;
  capabilities: Record<string, unknown> | null = null;
  sessionIdReturned = false;

  constructor(readonly url: string = MCP_URL) {}

  private async post(message: Record<string, unknown>): Promise<McpResponse> {
    const res = await fetch(this.url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...this.headers },
      body: JSON.stringify(message),
      signal: AbortSignal.timeout(20_000),
    });
    const raw = await res.text();
    const contentType = res.headers.get("content-type") ?? "";
    let json: McpResponse["json"] = null;
    if (raw) {
      const payload = contentType.includes("text/event-stream")
        ? (raw.split(/\r?\n/).find((line) => line.startsWith("data:"))?.slice(5) ?? "")
        : raw;
      try {
        json = JSON.parse(payload);
      } catch {
        json = null;
      }
    }
    const sessionId = res.headers.get("mcp-session-id");
    if (sessionId) {
      this.headers["Mcp-Session-Id"] = sessionId;
      this.sessionIdReturned = true;
    }
    return { status: res.status, contentType, json, raw };
  }

  request(method: string, params: Record<string, unknown> = {}): Promise<McpResponse> {
    return this.post({ jsonrpc: "2.0", id: this.nextId++, method, params });
  }

  /** initialize + notifications/initialized. Returns the initialize response. */
  async initialize(): Promise<McpResponse> {
    const init = await this.request("initialize", {
      protocolVersion: REQUESTED_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "quotapilot-tests", version: "0.1.0" },
    });
    const result = init.json?.result as { protocolVersion?: string; serverInfo?: McpSession["serverInfo"]; capabilities?: Record<string, unknown> } | undefined;
    this.protocolVersion = result?.protocolVersion ?? null;
    this.serverInfo = result?.serverInfo ?? null;
    this.capabilities = result?.capabilities ?? null;
    if (this.protocolVersion) this.headers["MCP-Protocol-Version"] = this.protocolVersion;
    await this.post({ jsonrpc: "2.0", method: "notifications/initialized" });
    return init;
  }

  async listTools(): Promise<McpTool[]> {
    const res = await this.request("tools/list");
    return ((res.json?.result as { tools?: McpTool[] } | undefined)?.tools ?? []) as McpTool[];
  }

  callTool(name: string, args: Record<string, unknown> = {}): Promise<McpResponse> {
    return this.request("tools/call", { name, arguments: args });
  }

  /** Calls a tool and returns the backend's JSON envelope. */
  async callEnvelope<T = unknown>(name: string, args: Record<string, unknown> = {}): Promise<Envelope<T>> {
    const res = await this.callTool(name, args);
    if (res.json?.error) throw new Error(`MCP error ${res.json.error.code}: ${res.json.error.message}`);
    return unwrapToolResult<T>(res.json?.result);
  }
}

export type Envelope<T = unknown> =
  | { ok: true; data: T; meta: Record<string, unknown> }
  | { ok: false; error: { code: string; message: string }; meta: Record<string, unknown> };

/**
 * Extracts the backend envelope from an MCP tools/call result.
 * Observed Gateway 1.5.1 behaviour: the method's string return value arrives as a text
 * content item holding a JSON-encoded string, so it is decoded twice.
 */
export function unwrapToolResult<T = unknown>(result: Record<string, unknown> | undefined): Envelope<T> {
  const content = (result?.content ?? []) as Array<{ type: string; text?: string }>;
  const text = content.find((item) => item.type === "text")?.text;
  if (typeof text !== "string") throw new Error("tools/call result has no text content");
  let value: unknown = JSON.parse(text);
  if (typeof value === "string") value = JSON.parse(value);
  return value as Envelope<T>;
}
