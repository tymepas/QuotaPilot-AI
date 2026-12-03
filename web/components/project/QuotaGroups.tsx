import { formatCount, formatDateTime, formatDecimal, formatPct } from "@/lib/format";
import type { Performance, QuotaGroupView } from "@/lib/schemas";
import { ProgressBar } from "../ui";

const kindLabel = (group: QuotaGroupView) =>
  group.kind === "INTERLOCKED" ? `Interlocked: ${group.dimensions.join(" × ")}` : `Marginal: ${group.dimensions.join(", ")}`;

function reconciliationText(group: QuotaGroupView): string {
  const { reconciliation } = group;
  if (!reconciliation.applicable) return reconciliation.reason ?? "Not reconciled with the project total.";
  const targets = reconciliation.targetsMatchProject === null ? "cell targets not compared"
    : reconciliation.targetsMatchProject ? `cell targets sum to the project target (${formatCount(reconciliation.cellTargetTotal)})`
      : `cell targets sum to ${formatCount(reconciliation.cellTargetTotal)}, which differs from the project target`;
  const completes = reconciliation.completesMatchProject === null ? "cell completes not compared with the project"
    : reconciliation.completesMatchProject ? `cell completes sum to the project's net valid completes (${formatCount(reconciliation.cellCompletesTotal)})`
      : `cell completes sum to ${formatCount(reconciliation.cellCompletesTotal)}, which differs from the project's net valid completes at the same time`;
  return `Non-overlapping and exhaustive, so it is reconciled: ${targets}; ${completes}.`;
}

/**
 * Quota groups exactly as the backend returned them. Each group stands alone: a marginal
 * group and an interlocked group over the same respondents overlap, so nothing is ever
 * totalled across groups here.
 */
export function QuotaGroups({ quota }: { quota: Performance["quota"] }) {
  if (!quota.tracked) {
    return <p data-testid="quota-not-tracked" className="text-sm text-slate-500">Quota data is not tracked for this project. Unknown, not zero.</p>;
  }
  return (
    <div data-testid="quota-cells" className="flex flex-col gap-6">
      {!quota.reported ? (
        <p data-testid="quota-not-reported" className="text-sm text-slate-600">
          Quota groups are registered, but no quota observation has been reported yet. Cell figures are unknown, not zero.
        </p>
      ) : null}
      {quota.groups.map((group) => (
        <section key={group.groupId} data-testid={`quota-group-${group.groupId}`} data-kind={group.kind} aria-label={`Quota group ${group.name}`}>
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h3 className="text-sm font-semibold text-slate-900">{group.name}</h3>
            <p className="text-xs text-slate-500">
              <span data-testid="quota-group-kind" className="rounded bg-slate-100 px-1.5 py-0.5 font-medium text-slate-700">{kindLabel(group)}</span>
              {" "}· {group.cellsReported} of {group.cellCount} cells reported
              {group.observedAt ? ` · observed ${formatDateTime(group.observedAt)}` : ""}
            </p>
          </div>
          <ul className="mt-3 flex flex-col gap-3.5">
            {group.cells.map((cell) => (
              <li key={cell.cellId} data-testid={`quota-cell-${cell.cellId}`}>
                <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
                  <span className="font-medium text-slate-900">
                    {cell.label}
                    <span className={`ml-2 rounded border px-1 py-px text-[10px] font-semibold uppercase tracking-wide ${cell.enforcement === "HARD" ? "border-slate-400 text-slate-700" : "border-dashed border-slate-400 text-slate-600"}`}>
                      {cell.enforcement === "HARD" ? "Hard" : "Soft"}
                    </span>
                  </span>
                  <span className="text-slate-600">
                    {cell.netValidCompletes === null ? "Not reported" : formatCount(cell.netValidCompletes)} / {formatCount(cell.target)}
                    {" "}· <span className="font-semibold text-slate-900">{formatPct(cell.completionPct)}</span>
                  </span>
                </div>
                <ProgressBar pct={cell.completionPct} label={`${cell.label} completion`} />
                <p className="mt-1 text-xs text-slate-500">
                  {cell.remainingSample === null ? "Outstanding unknown" : `${formatCount(cell.remainingSample)} outstanding`}
                  {cell.overDelivery ? ` · ${formatCount(cell.overDelivery)} over the cell target` : ""}
                  {cell.lagPoints !== null && cell.lagPoints > 0 ? ` · ${formatDecimal(cell.lagPoints)} points behind overall completion` : ""}
                </p>
              </li>
            ))}
          </ul>
          <p data-testid="quota-reconciliation" data-applicable={group.reconciliation.applicable ? "true" : "false"} className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
            {reconciliationText(group)}
          </p>
          {group.note ? <p className="mt-2 text-xs text-slate-500">{group.note}</p> : null}
        </section>
      ))}
      {quota.note ? <p className="text-xs text-slate-500">{quota.note}</p> : null}
    </div>
  );
}
