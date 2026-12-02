import {
  CheckCheck, CircleCheck, CircleDashed, CircleHelp, CircleMinus, CircleSlash, Clock, Eye, FlaskConical, OctagonAlert, TriangleAlert, type LucideIcon,
} from "lucide-react";
import { formatAge, STAGE_LABELS } from "@/lib/format";
import type { AvailabilityStatus, FreshnessStatus, RiskLevel, Stage } from "@/lib/schemas";

interface RiskStyle {
  icon: LucideIcon;
  /** Badge classes: text colours chosen for contrast on the tinted background. */
  badge: string;
  /** Solid fill for chart segments. */
  fill: string;
}

/** Status is always icon + label + colour, never colour alone. */
export const RISK_STYLES: Record<RiskLevel, RiskStyle> = {
  CRITICAL: { icon: OctagonAlert, badge: "bg-red-50 text-red-800 ring-red-200", fill: "bg-status-critical" },
  AT_RISK: { icon: TriangleAlert, badge: "bg-orange-50 text-orange-900 ring-orange-200", fill: "bg-status-atrisk" },
  INSUFFICIENT_DATA: { icon: CircleHelp, badge: "bg-slate-100 text-slate-700 ring-slate-300", fill: "bg-status-nodata" },
  SOFT_LAUNCH_REVIEW: { icon: FlaskConical, badge: "bg-indigo-50 text-indigo-800 ring-indigo-200", fill: "bg-status-softlaunch" },
  WATCH: { icon: Eye, badge: "bg-amber-50 text-amber-900 ring-amber-200", fill: "bg-status-watch" },
  ON_TRACK: { icon: CircleCheck, badge: "bg-emerald-50 text-emerald-800 ring-emerald-200", fill: "bg-status-ontrack" },
  COMPLETED: { icon: CheckCheck, badge: "bg-white text-slate-600 ring-slate-300", fill: "bg-status-completed" },
};

export function RiskBadge({ level, label }: { level: RiskLevel; label: string }) {
  const style = RISK_STYLES[level];
  const Icon = style.icon;
  return (
    <span
      data-testid="risk-badge"
      data-risk={level}
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset ${style.badge}`}
    >
      <Icon aria-hidden className="size-3.5 shrink-0" />
      {label}
    </span>
  );
}

const FRESHNESS: Record<FreshnessStatus, { label: string; dot: string; text: string }> = {
  FRESH: { label: "Fresh", dot: "bg-emerald-500", text: "text-slate-700" },
  OVERDUE: { label: "Update overdue", dot: "bg-amber-500", text: "text-amber-900" },
  STALE: { label: "Stale", dot: "bg-red-500", text: "text-red-800" },
  NO_DATA: { label: "No data", dot: "bg-slate-400", text: "text-slate-600" },
  NOT_APPLICABLE: { label: "Closed", dot: "bg-slate-300", text: "text-slate-500" },
};

/** Data freshness of the latest snapshot, with its age as reported by the backend. */
/** `stacked` puts the age on a second line, for narrow table cells. */
export function FreshnessBadge({ status, ageHours, stacked = false, hideAge = false }: { status: FreshnessStatus; ageHours: number | null; stacked?: boolean; hideAge?: boolean }) {
  const style = FRESHNESS[status];
  const showAge = !hideAge && status !== "NOT_APPLICABLE" && status !== "NO_DATA";
  return (
    <span data-testid="freshness" data-freshness={status} className={`inline-flex whitespace-nowrap text-xs font-medium ${stacked ? "flex-col items-start gap-0.5" : "items-center gap-1.5"} ${style.text}`}>
      <span className="inline-flex items-center gap-1.5">
        {status === "STALE" || status === "OVERDUE" ? <Clock aria-hidden className="size-3.5" /> : <span aria-hidden className={`size-2 rounded-full ${style.dot}`} />}
        {style.label}
      </span>
      {showAge ? <span className="font-normal text-slate-500">{stacked ? "" : "· "}{formatAge(ageHours)}</span> : null}
    </span>
  );
}

export function StageBadge({ stage }: { stage: Stage }) {
  return (
    <span className="inline-flex items-center whitespace-nowrap rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
      {STAGE_LABELS[stage] ?? stage}
    </span>
  );
}

const AVAILABILITY: Record<AvailabilityStatus, { label: string; icon: LucideIcon; text: string }> = {
  AVAILABLE: { label: "Available", icon: CircleCheck, text: "text-emerald-800" },
  PARTIAL: { label: "Partly reported", icon: CircleDashed, text: "text-amber-900" },
  NOT_REPORTED: { label: "Not reported", icon: CircleMinus, text: "text-slate-600" },
  NOT_TRACKED: { label: "Not tracked", icon: CircleSlash, text: "text-slate-500" },
  NOT_PROVIDED: { label: "Not provided", icon: CircleMinus, text: "text-slate-500" },
};

/** Whether a kind of data exists for a project. Missing data is stated, never shown as zero. */
export function AvailabilityBadge({ status }: { status: AvailabilityStatus }) {
  const style = AVAILABILITY[status];
  const Icon = style.icon;
  return (
    <span data-availability={status} className={`inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-medium ${style.text}`}>
      <Icon aria-hidden className="size-3.5 shrink-0" />
      {style.label}
    </span>
  );
}
