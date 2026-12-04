import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { SeverityBadge, severityBar } from "@/components/analytics/common";
import { formatDateTime, formatRemaining } from "@/lib/format";
import type { AttentionItem } from "@/lib/schemas";

/** Evidence of an attention item as one readable line, when the rule attached a value and a threshold. */
function evidenceLine(evidence: unknown): string | null {
  if (!evidence || typeof evidence !== "object") return null;
  const e = evidence as Record<string, unknown>;
  if (e.observed === undefined || e.observed === null) return null;
  // Formatting only: the backend's values are shown as they are. A percentage gets a "%" sign; a
  // descriptive unit ("ratio of projected shortfall to target sample") is named once, after both values.
  const unit = typeof e.unit === "string" ? e.unit.trim() : "";
  const percentage = /^percentage\b/.test(unit);
  const descriptive = / of /.test(unit);
  const value = (v: unknown) => `${String(v)}${percentage ? "%" : unit && !descriptive ? ` ${unit}` : ""}`;
  const threshold = e.threshold === undefined || e.threshold === null ? "" : ` · threshold ${value(e.threshold)}`;
  return `Observed ${value(e.observed)}${threshold}${descriptive ? ` (${unit})` : ""}`;
}

/** The rule-based priority queue. Deterministic findings, not AI-generated analysis. */
export function AttentionQueue({ items, limit, note }: { items: AttentionItem[]; limit?: number; note: string }) {
  const shown = limit ? items.slice(0, limit) : items;
  if (items.length === 0) return <p data-testid="attention-empty" className="p-5 text-sm text-slate-600">No operational issue in this scope. Missing or stale data would be listed here, never hidden.</p>;
  return (
    <div>
      <ol data-testid="attention-queue" className="divide-y divide-slate-100">
        {shown.map((item) => {
          const evidence = evidenceLine(item.evidence);
          return (
            <li key={item.itemId} data-testid="attention-item" data-project={item.projectId} data-code={item.code} data-severity={item.severity} className={`border-l-4 px-5 py-3 ${severityBar(item.severity)}`}>
              <div className="flex flex-wrap items-center gap-2">
                <SeverityBadge severity={item.severity} />
                <Link href={`/projects/${encodeURIComponent(item.projectId)}`} className="text-sm font-semibold text-navy-900 hover:underline">{item.projectName}</Link>
                <span className="font-mono text-[11px] text-slate-400">{item.projectId}</span>
                <span className="ml-auto text-xs text-slate-500">{formatRemaining(item.remainingDays, item.remainingDays <= 0)}</span>
              </div>
              <p className="mt-1 text-sm font-medium text-slate-900">{item.title}</p>
              <p className="text-sm text-slate-700">{item.message}</p>
              {evidence ? <p data-testid="attention-evidence" className="text-xs text-slate-500">{evidence}</p> : null}
              <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                <span className="text-slate-500">Observed {formatDateTime(item.observedAt)}</span>
                <span className="text-slate-600"><span className="font-semibold">Next step:</span> {item.nextStep}</span>
                <Link href={item.link.href} data-testid="attention-link" className="inline-flex items-center gap-1 font-semibold text-teal-700 hover:text-teal-800">Investigate <ArrowRight aria-hidden className="size-3.5" /></Link>
              </div>
            </li>
          );
        })}
      </ol>
      <p className="border-t border-slate-100 px-5 py-2.5 text-xs text-slate-500">
        {limit && items.length > limit ? `Showing ${limit} of ${items.length}. ` : ""}{note}
      </p>
    </div>
  );
}
