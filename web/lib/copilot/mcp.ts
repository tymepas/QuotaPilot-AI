// The copilot's connection to the Gateway's native MCP endpoint, through the OpenAI Agents
// SDK's own MCP client (Streamable HTTP). Server-side only.
//
// One fixed endpoint: the local Gateway from server configuration. A model, a tool result or
// a browser can never name another server. The SDK's static tool filter is set to the
// allowlist, so the SDK itself offers nothing else; the invocation guard checks every call
// again. The full inventory the Gateway publishes is visible to this trusted service only,
// to report it and to prove that everything outside the allowlist is withheld.

import { MCPServerStreamableHttp, createMCPToolStaticFilter, getAllMcpTools } from "@openai/agents";
import { gatewayMcpUrl } from "./config";
import type { ToolTransport } from "./guard";
import { AI_TOOL_NAMES, classifyInventory, type ToolInventory } from "./tools";

export interface DiscoveredTool {
  name: string;
  description: string;
}

export interface GatewayMcp extends ToolTransport {
  /** Everything the Gateway published, as discovered (names and first-sentence descriptions). */
  discovered: DiscoveredTool[];
  /** What the SDK's static filter leaves: the tools a model may be offered. */
  offered: DiscoveredTool[];
  inventory: ToolInventory;
  close(): Promise<void>;
}

export class GatewayMcpError extends Error {
  constructor(readonly code: "GATEWAY_UNAVAILABLE" | "MCP_DISCOVERY_FAILED", message: string) {
    super(message);
    this.name = "GatewayMcpError";
  }
}

const CONNECT_TIMEOUT_MS = 6_000;

function withDeadline<T>(work: Promise<T>, ms: number, signal?: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("deadline")), ms);
    const onAbort = () => reject(new Error("aborted"));
    signal?.addEventListener("abort", onAbort, { once: true });
    work.then(resolve, reject).finally(() => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    });
  });
}

/**
 * Opens an MCP session with the local Gateway, discovers its tools and returns a transport
 * for the invocation guard. The caller must close() it, whatever happens.
 */
export async function connectGatewayMcp(): Promise<GatewayMcp> {
  const server = new MCPServerStreamableHttp({
    url: gatewayMcpUrl(),
    name: "quotapilot-gateway",
    cacheToolsList: true,
    clientSessionTimeoutSeconds: 10,
    timeout: 10_000,
    // SDK-level filtering: only allowlisted tools are ever turned into model tools.
    toolFilter: createMCPToolStaticFilter({ allowed: [...AI_TOOL_NAMES] }),
  });
  let connected = false;
  const close = async () => {
    if (!connected) return;
    connected = false;
    try {
      await withDeadline(server.close(), 3_000);
    } catch {
      // Closing is best effort; the session is abandoned either way.
    }
  };
  try {
    await withDeadline(server.connect(), CONNECT_TIMEOUT_MS);
    connected = true;
  } catch (err) {
    // Diagnostics for an operator: the error's class and code only (its message can carry request details).
    const code = err && typeof err === "object" && "code" in err ? String((err as { code: unknown }).code).slice(0, 40) : "none";
    console.error(`[copilot] MCP connect failed (${err instanceof Error ? err.name : "unknown error"}, code ${code})`);
    throw new GatewayMcpError("GATEWAY_UNAVAILABLE", "The Gateway's MCP endpoint is not reachable.");
  }
  try {
    const listed = await withDeadline(server.listTools(), CONNECT_TIMEOUT_MS);
    const discovered: DiscoveredTool[] = listed.map((tool) => ({ name: String(tool.name), description: typeof tool.description === "string" ? tool.description : "" }));
    const filtered = await withDeadline(getAllMcpTools({ mcpServers: [server], convertSchemasToStrict: false }), CONNECT_TIMEOUT_MS);
    const offeredNames = new Set(filtered.map((tool) => tool.name));
    // Belt and braces: whatever the SDK filter returned, only allowlisted names are offered.
    const offered = discovered.filter((tool) => offeredNames.has(tool.name) && AI_TOOL_NAMES.includes(tool.name));
    return {
      discovered,
      offered,
      inventory: classifyInventory(discovered.map((tool) => tool.name)),
      async callTool(name, args, signal) {
        const content = await withDeadline(server.callTool(name, args, undefined, { signal }), 15_000, signal);
        const parts = Array.isArray(content) ? content : [];
        const text = parts.find((part) => part && typeof part === "object" && (part as { type?: unknown }).type === "text") as { text?: unknown } | undefined;
        if (!text || typeof text.text !== "string") throw new Error("no text content");
        return text.text;
      },
      close,
    };
  } catch {
    await close();
    throw new GatewayMcpError("MCP_DISCOVERY_FAILED", "The Gateway's MCP tools could not be listed.");
  }
}
