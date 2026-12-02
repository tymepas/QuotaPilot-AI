"use client";

import { LoaderCircle, PlugZap, Unplug } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

interface Health {
  ok: boolean;
  graft: { ok: boolean; remoteNodeVersion: string | null; latencyMs: number | null };
  mcp: { ok: boolean; toolCount: number };
}

type State =
  | { phase: "checking" }
  | { phase: "connected"; health: Health }
  | { phase: "degraded"; health: Health }
  | { phase: "unavailable" };

const REFRESH_MS = 30_000;

/**
 * Live backend connectivity, from /api/health. That route makes a real generated-Graft
 * call and a real MCP tools/list against the Gateway on every check, so this indicator
 * can only say "connected" when the Gateway actually answered.
 */
export function ConnectionStatus() {
  const [state, setState] = useState<State>({ phase: "checking" });

  const check = useCallback(async (signal?: AbortSignal) => {
    try {
      const res = await fetch("/api/health", { cache: "no-store", signal });
      const health = (await res.json()) as Health;
      if (health.graft?.ok && health.mcp?.ok) setState({ phase: "connected", health });
      else if (health.graft?.ok) setState({ phase: "degraded", health });
      else setState({ phase: "unavailable" });
    } catch (err) {
      if ((err as Error).name !== "AbortError") setState({ phase: "unavailable" });
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const first = setTimeout(() => void check(controller.signal), 0);
    const timer = setInterval(() => void check(controller.signal), REFRESH_MS);
    return () => {
      controller.abort();
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [check]);

  const base = "inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-xs font-medium ring-1 ring-inset";

  if (state.phase === "checking") {
    return (
      <span role="status" data-testid="connection-status" data-state="checking" className={`${base} bg-white text-slate-600 ring-slate-200`}>
        <LoaderCircle aria-hidden className="size-3.5 animate-spin" />
        Checking Gateway…
      </span>
    );
  }
  if (state.phase === "unavailable") {
    return (
      <span role="status" data-testid="connection-status" data-state="unavailable" className={`${base} bg-red-50 text-red-800 ring-red-200`}>
        <Unplug aria-hidden className="size-3.5" />
        Gateway unreachable
      </span>
    );
  }
  const { health } = state;
  const detail = `Generated Graft call answered by Node ${health.graft.remoteNodeVersion ?? "?"} in the Gateway (${health.graft.latencyMs ?? "?"} ms). `
    + (health.mcp.ok ? `MCP tools/list returned ${health.mcp.toolCount} tools.` : "MCP endpoint did not answer.");
  if (state.phase === "degraded") {
    return (
      <span role="status" title={detail} data-testid="connection-status" data-state="degraded" className={`${base} bg-amber-50 text-amber-900 ring-amber-200`}>
        <PlugZap aria-hidden className="size-3.5" />
        Graft connected · MCP unavailable
      </span>
    );
  }
  return (
    <span role="status" title={detail} data-testid="connection-status" data-state="connected" className={`${base} bg-emerald-50 text-emerald-800 ring-emerald-200`}>
      <PlugZap aria-hidden className="size-3.5" />
      <span>Gateway connected</span>
      <span className="hidden text-emerald-700 sm:inline">· Graft + MCP ({health.mcp.toolCount} tools)</span>
    </span>
  );
}
