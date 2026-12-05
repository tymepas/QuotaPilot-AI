import { ChevronDown, CircleHelp } from "lucide-react";
import Link from "next/link";
import { CellStatusBadge } from "@/components/analytics/common";
import { RiskBadge } from "@/components/status";
import { findingTitle } from "@/lib/findings";
import { formatCount } from "@/lib/format";
import type { CellStatus, RiskLevel, RiskReason } from "@/lib/schemas";

/** A hard quota cell the backend assessed on its own (quota intelligence). */
export type CellAlert = { cellId: string; label: string; groupName: string; status: CellStatus; projectedShortfall: number | null };

const CELL_ALERT_STATUSES: CellStatus[] = ["CRITICAL", "AT_RISK", "CLOSED_UNMET"];

/** Only the cells whose own assessment is serious enough to mention next to the overall classification. */
export const cellAlertsFrom = (cells: CellAlert[]) => cells.filter((c) => CELL_ALERT_STATUSES.includes(c.status));

const SEVERITY_LABEL: Record<RiskReason["severity"], string> = { CRITICAL: "Critical", AT_RISK: "At risk", WATCH: "Watch", INFO: "Information" };

/** Observed value against the rule's threshold, when the backend attached both as evidence. */
export function reasonEvidence(reason: RiskReason): string | null {
  const evidence = reason.evidence;
  if (!evidence || evidence.observed === undefined || evidence.threshold === undefined || evidence.observed === null || evidence.threshold === null) return null;
  const unit = typeof evidence.unit === "string" ? ` ${evidence.unit}` : "";
  return `Observed ${evidence.observed}${unit} against a threshold of ${evidence.threshold}${unit}.`;
}

/**
 * The risk badge as an explicit, keyboard-accessible disclosure: why the project has its overall
 * classification, from the backend's own rule reasons and evidence. Nothing is recalculated here.
 * A native <details> element: it opens with Enter or Space, works without script and on touch.
 */
export function RiskExplainer({
  level, label, reasons, rulesVersion, cellAlerts = [], moreHref, align = "right",
}: {
  level: RiskLevel;
  label: string;
  reasons: RiskReason[];
  rulesVersion?: string | null;
  cellAlerts?: CellAlert[];
  moreHref?: string;
  align?: "left" | "right";
}) {
  const cellsMoreSevere = cellAlerts.length > 0;
  return (
    <details data-testid="risk-explainer" data-risk={level} className="group relative">
      <summary
        data-testid="risk-explainer-toggle"
        aria-label={`${label}: why this project has this risk classification`}
        className="inline-flex cursor-pointer list-none items-center gap-1 rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600 [&::-webkit-details-marker]:hidden"
      >
        <RiskBadge level={level} label={label} />
        <span className="inline-flex items-center gap-0.5 text-xs font-semibold text-teal-700 group-hover:text-teal-800">
          <CircleHelp aria-hidden className="size-3.5" />Why?
          <ChevronDown aria-hidden className="size-3 transition-transform group-open:rotate-180" />
        </span>
      </summary>
      <div
        data-testid="risk-explanation"
        className={`z-30 mt-2 w-[min(24rem,calc(100vw-2.5rem))] rounded-lg border border-slate-200 bg-white p-3 text-left text-sm text-slate-700 shadow-lg sm:absolute sm:top-full ${align === "right" ? "sm:right-0" : "sm:left-0"}`}
      >
        <p className="font-semibold text-navy-900">Overall classification: <span data-testid="risk-explanation-level">{label}</span></p>
        <p className="mt-0.5 text-xs text-slate-600">Set by the most severe project-level rule that fired. Each rule is listed with the value it observed and its threshold.</p>
        {reasons.length === 0 ? (
          <p className="mt-2 text-xs text-slate-600">No rule reason was reported.</p>
        ) : (
          <ul data-testid="risk-explanation-reasons" className="mt-2 flex flex-col gap-1.5">
            {reasons.map((reason) => {
              const evidence = reasonEvidence(reason);
              return (
                <li key={reason.code} data-reason={reason.code} className="rounded-md bg-slate-50 px-2.5 py-1.5">
                  <p className="text-xs font-semibold text-slate-900">{findingTitle(reason.code)} <span className="font-normal text-slate-500">· {SEVERITY_LABEL[reason.severity]}</span></p>
                  <p className="text-xs">{reason.message}</p>
                  {evidence ? <p className="mt-0.5 text-[11px] text-slate-500">{evidence}</p> : null}
                </li>
              );
            })}
          </ul>
        )}
        {cellsMoreSevere ? (
          <div data-testid="risk-explanation-cells" className="mt-2 rounded-md border border-red-200 bg-red-50 px-2.5 py-2">
            <p className="text-xs font-semibold text-red-900">Mandatory quota cells assessed separately</p>
            <ul className="mt-1 flex flex-col gap-1">
              {cellAlerts.map((cell) => (
                <li key={cell.cellId} data-cell={cell.cellId} className="flex flex-wrap items-center gap-1.5 text-xs text-red-950">
                  <CellStatusBadge status={cell.status} />
                  <span>{cell.label} ({cell.groupName}){cell.projectedShortfall !== null && cell.projectedShortfall > 0 ? `: projected ${formatCount(cell.projectedShortfall)} short at the deadline` : ""}</span>
                </li>
              ))}
            </ul>
            <p className="mt-1 text-[11px] text-red-900">Each quota cell has its own status. A cell can be more severe than the overall classification, which compares the cell with overall progress. Both need attention.</p>
          </div>
        ) : null}
        <p className="mt-2 text-[11px] text-slate-500">Thresholds are provisional project settings{rulesVersion ? ` (rules ${rulesVersion})` : ""}, not industry standards.</p>
        {moreHref ? <Link href={moreHref} className="mt-1 inline-block text-xs font-semibold text-teal-700 hover:text-teal-800">See every finding and next step</Link> : null}
      </div>
    </details>
  );
}
