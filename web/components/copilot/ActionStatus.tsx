// Presentation of an internal recovery action's status and its pending external decisions.
// Status is always icon + label, never colour alone. An internal status never says that
// anything happened outside this product.

import { CircleCheck, CircleDot, CirclePlay, CircleSlash, Hourglass, type LucideIcon } from "lucide-react";
import type { ActionStatus } from "@/lib/schemas";

const STATUS: Record<ActionStatus, { label: string; icon: LucideIcon; className: string }> = {
  OPEN: { label: "Open", icon: CircleDot, className: "bg-sky-50 text-sky-900 ring-sky-200" },
  IN_PROGRESS: { label: "In progress", icon: CirclePlay, className: "bg-indigo-50 text-indigo-900 ring-indigo-200" },
  COMPLETED: { label: "Completed (internal task)", icon: CircleCheck, className: "bg-emerald-50 text-emerald-900 ring-emerald-200" },
  CANCELLED: { label: "Cancelled", icon: CircleSlash, className: "bg-slate-100 text-slate-700 ring-slate-300" },
};

export const ACTION_STATUS_LABELS: Record<ActionStatus, string> = { OPEN: "Open", IN_PROGRESS: "In progress", COMPLETED: "Completed", CANCELLED: "Cancelled" };

export function ActionStatusBadge({ status }: { status: ActionStatus }) {
  const s = STATUS[status];
  const Icon = s.icon;
  return (
    <span data-testid="action-status" data-status={status} className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset ${s.className}`}>
      <Icon aria-hidden className="size-3.5 shrink-0" />
      {s.label}
    </span>
  );
}

export function PendingDecisions({ decisions, compact = false }: { decisions: Array<{ kind: string; code: string; message: string; status: string }>; compact?: boolean }) {
  if (decisions.length === 0) return <span data-testid="external-decisions" data-pending="0" className="text-xs text-slate-500">None: internal task only</span>;
  return (
    <ul data-testid="external-decisions" data-pending={decisions.length} className="flex flex-col gap-1">
      {decisions.map((d) => (
        <li key={`${d.kind}-${d.code}`} data-testid="external-decision" data-kind={d.kind} data-code={d.code} className="flex items-start gap-1.5 text-xs text-slate-800">
          <Hourglass aria-hidden className="mt-0.5 size-3.5 shrink-0 text-amber-700" />
          <span><span className="font-semibold text-amber-900">Pending · {d.kind.toLowerCase()}</span>{compact ? ` · ${d.code.replaceAll("_", " ").toLowerCase()}` : `: ${d.message}`}</span>
        </li>
      ))}
    </ul>
  );
}
