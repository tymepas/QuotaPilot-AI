// Connectivity report for the status indicator and for test readiness checks.
// A thin transport route: it performs one real generated-Graft call and one real MCP
// discovery against the Gateway and reports what happened. No business logic, no secrets.

import { NextResponse } from "next/server";
import { getServiceHealth } from "@/lib/server/fieldwork";
import { probeMcp } from "@/lib/server/mcp";

export const dynamic = "force-dynamic";

export async function GET() {
  const started = Date.now();
  const [graftResult, mcp] = await Promise.all([
    getServiceHealth().then(
      (result) => ({ ok: true as const, result, latencyMs: Date.now() - started }),
      () => ({ ok: false as const }),
    ),
    probeMcp(),
  ]);

  const graft = graftResult.ok
    ? {
      ok: true,
      transport: "generated Graft client over WebSocket",
      latencyMs: graftResult.latencyMs,
      // The backend reports the process that executed the call. It differs from this
      // web server's process, which shows the call ran remotely inside the Gateway.
      remotePid: graftResult.result.data.runtime.pid,
      remoteNodeVersion: graftResult.result.data.runtime.nodeVersion,
      executedRemotely: graftResult.result.data.runtime.pid !== process.pid,
      service: graftResult.result.data.service,
      serviceVersion: graftResult.result.data.serviceVersion,
      datasetSource: graftResult.result.data.dataset.source,
      referenceTime: graftResult.result.meta.referenceTime,
      clockMode: graftResult.result.meta.clockMode,
    }
    : { ok: false, transport: "generated Graft client over WebSocket", latencyMs: null, remotePid: null, remoteNodeVersion: null, executedRemotely: false };

  const body = {
    ok: graft.ok && mcp.ok,
    checkedAt: new Date().toISOString(),
    webServer: { pid: process.pid, nodeVersion: process.version },
    graft,
    mcp: { ok: mcp.ok, transport: "native MCP (Streamable HTTP)", protocolVersion: mcp.protocolVersion, toolCount: mcp.tools.length, tools: mcp.tools },
  };
  return NextResponse.json(body, { status: graft.ok ? 200 : 503, headers: { "Cache-Control": "no-store" } });
}
