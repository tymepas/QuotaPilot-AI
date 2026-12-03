import { CircleCheck, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { CellStatusBadge, Note } from "@/components/analytics/common";
import { Card, CardHeader } from "@/components/ui";
import { formatCount, formatDateTime, formatPace, UNKNOWN } from "@/lib/format";
import type { DeliveryForecast } from "@/lib/schemas";

const STATE_LABELS: Record<DeliveryForecast["state"], string> = {
  BASELINE: "Baseline projection available",
  NO_HISTORY: "No observations yet",
  INSUFFICIENT_HISTORY: "Too few observations to observe pace",
  STALE_DATA: "Latest observation is stale: not projected",
  SOFT_LAUNCH: "Soft launch: not projected",
  COMPLETED: "Fieldwork closed",
  DEADLINE_PASSED: "Deadline passed",
  TARGET_MET: "Target already met",
};

const QUOTA_LABELS: Record<DeliveryForecast["quota"]["hardQuotaFeasibility"], string> = {
  NO_HARD_QUOTAS: "No hard quotas tracked",
  SOME_PROJECTED_SHORT: "Some hard cells projected short",
  NOT_ESTABLISHED: "Not established from the data",
  ALL_PROJECTED_MET: "All hard cells projected to be met",
};

/** The explainable baseline forecast, step by step. Figures are the backend's. */
export function ForecastCard({ forecast }: { forecast: DeliveryForecast }) {
  const b = forecast.baseline;
  const href = `/projects/${encodeURIComponent(forecast.context.projectId)}`;
  return (
    <Card data-testid="forecast-card" data-state={forecast.state} data-evidence={forecast.evidence.level}>
      <CardHeader
        title="Explainable delivery forecast"
        description={`${STATE_LABELS[forecast.state]}. Illustrative constant-pace estimate, not a guarantee; vendor capacity is not part of it. Evidence: ${forecast.evidence.level.toLowerCase()}.`}
        action={<Link href={`${href}/recovery`} data-testid="forecast-recovery-link" className="text-xs font-semibold text-teal-700 hover:text-teal-800">Open recovery simulator</Link>}
      />
      <div
        data-testid="forecast-outlook"
        data-status={forecast.deliveryOutlook.status}
        data-mandatory-quota-risk={forecast.deliveryOutlook.mandatoryQuotaRisk ? "true" : "false"}
        className={`mx-5 mt-4 flex items-start gap-2 rounded-lg border px-3 py-2 text-sm ${forecast.deliveryOutlook.status === "ON_TRACK" ? "border-emerald-200 bg-emerald-50 text-emerald-900" : forecast.deliveryOutlook.mandatoryQuotaRisk || forecast.deliveryOutlook.status !== "NOT_PROJECTED" ? "border-orange-200 bg-orange-50 text-orange-900" : "border-slate-200 bg-slate-50 text-slate-800"}`}
      >
        {forecast.deliveryOutlook.status === "ON_TRACK" ? <CircleCheck aria-hidden className="mt-0.5 size-4 shrink-0" /> : <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />}
        <span>
          <span className="font-semibold">Delivery outlook: </span>{forecast.deliveryOutlook.message}
          {forecast.deliveryOutlook.criticalHardCells.length > 0 ? (
            <span data-testid="mandatory-quota-risk" className="mt-0.5 block text-xs">
              Mandatory quota risk: {forecast.deliveryOutlook.criticalHardCells.map((c) => `${c.label} (${c.groupName})${c.projectedShortfall !== null ? `, projected ${c.projectedShortfall} short` : c.remainingSample !== null ? `, ${c.remainingSample} short` : ""}`).join("; ")}.
            </span>
          ) : null}
        </span>
      </div>
      <div className="grid grid-cols-1 gap-5 p-5 lg:grid-cols-3">
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm lg:col-span-1">
          <dt className="text-slate-600">Raw projection at deadline</dt><dd data-testid="forecast-raw" className="text-right font-semibold text-navy-900">{b.rawProjectedNetAtDeadline === undefined ? UNKNOWN : formatCount(b.rawProjectedNetAtDeadline)}</dd>
          <dt className="text-slate-600">Target-capped attainment</dt><dd data-testid="forecast-capped" className="text-right font-semibold text-navy-900">{b.targetCappedAttainment === undefined ? UNKNOWN : `${formatCount(b.targetCappedAttainment)} / ${formatCount(forecast.observed.targetSample)}`}</dd>
          <dt className="text-slate-600">Projected shortfall</dt><dd data-testid="forecast-shortfall" className="text-right font-semibold text-navy-900">{b.projectedShortfall === undefined ? UNKNOWN : formatCount(b.projectedShortfall)}</dd>
          <dt className="text-slate-600">Projected excess</dt><dd className="text-right font-semibold text-navy-900">{b.projectedExcess === undefined ? UNKNOWN : formatCount(b.projectedExcess)}</dd>
          <dt className="text-slate-600">Observed / required pace</dt><dd className="text-right font-semibold text-navy-900">{formatPace(forecast.pace.observedPerDay)} / {formatPace(forecast.pace.requiredPerDay)}</dd>
          <dt className="text-slate-600">Illustrative target date</dt><dd className="text-right font-semibold text-navy-900">{forecast.timeToTarget.illustrativeTargetReachedAt ? formatDateTime(forecast.timeToTarget.illustrativeTargetReachedAt) : UNKNOWN}</dd>
        </dl>
        <div className="lg:col-span-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">How it is calculated</h3>
          <ol data-testid="forecast-explanation" className="mt-1 list-decimal pl-5 text-sm text-slate-700">
            {forecast.explanation.map((line) => <li key={line}>{line}</li>)}
          </ol>
          <div data-testid="forecast-quota" data-feasibility={forecast.quota.hardQuotaFeasibility} className="mt-3 text-sm">
            <span className="font-semibold text-slate-900">Hard quotas: {QUOTA_LABELS[forecast.quota.hardQuotaFeasibility]}.</span>{" "}
            {forecast.quota.hardCellsProjectedShort.map((c) => (
              <span key={c.cellId} className="mr-2 inline-flex items-center gap-1">{c.label} {formatCount(c.projectedShortfall)} short <CellStatusBadge status={c.status} /></span>
            ))}
            <p className="mt-1 text-xs text-slate-500">{forecast.quota.note}</p>
          </div>
          {forecast.evidence.reasons.length > 0 ? <Note>{forecast.evidence.reasons.join(" ")} {forecast.evidence.note}</Note> : null}
        </div>
      </div>
    </Card>
  );
}
