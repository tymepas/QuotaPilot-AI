import {
  CircleCheck, CircleDashed, CircleHelp, CircleSlash, Eye, Info, Lightbulb, OctagonAlert, ShieldCheck, ShieldQuestion, TriangleAlert, type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import type { CellStatus, Finding, OutcomeStatus, Severity } from "@/lib/schemas";
import { findingTitle } from "@/lib/findings";
import { quotaCellText, type QuotaCellNames } from "@/lib/quotas";

/** Status is always icon + label, never colour alone. */
const SEVERITY: Record<Severity, { label: string; icon: LucideIcon; badge: string; bar: string }> = {
  CRITICAL: { label: "Critical", icon: OctagonAlert, badge: "bg-red-50 text-red-800 ring-red-200", bar: "border-l-red-600" },
  AT_RISK: { label: "At risk", icon: TriangleAlert, badge: "bg-orange-50 text-orange-900 ring-orange-200", bar: "border-l-orange-500" },
  WATCH: { label: "Watch", icon: Eye, badge: "bg-amber-50 text-amber-900 ring-amber-200", bar: "border-l-amber-400" },
  INFO: { label: "Information", icon: Info, badge: "bg-slate-100 text-slate-700 ring-slate-300", bar: "border-l-slate-300" },
};

export function SeverityBadge({ severity }: { severity: Severity }) {
  const s = SEVERITY[severity];
  const Icon = s.icon;
  return (
    <span data-testid="severity-badge" data-severity={severity} className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ring-inset ${s.badge}`}>
      <Icon aria-hidden className="size-3.5 shrink-0" />
      {s.label}
    </span>
  );
}

export const severityBar = (severity: Severity) => SEVERITY[severity].bar;

const BASIS_LABELS: Record<Finding["basis"], string> = {
  OBSERVED: "Observed fact",
  CALCULATED: "Deterministic calculation",
  PROJECTION: "Conditional projection",
  MISSING_DATA: "Missing information",
  HUMAN_DECISION: "Human decision required",
};

export function BasisChip({ basis }: { basis: Finding["basis"] }) {
  return <span data-basis={basis} className="whitespace-nowrap rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600">{BASIS_LABELS[basis]}</span>;
}

/** Rule-based findings with their evidence. Hypotheses are labelled as possibilities, never as causes. */
export function FindingList({ findings, testId = "findings", empty = "No findings: no rule fired on the data available." }: { findings: Finding[]; testId?: string; empty?: string }) {
  if (findings.length === 0) return <p data-testid={`${testId}-empty`} className="text-sm text-slate-500">{empty}</p>;
  return (
    <ul data-testid={testId} className="flex flex-col gap-2">
      {findings.map((f, i) => (
        <li key={`${f.code}-${i}`} data-testid="finding" data-code={f.code} className={`rounded-lg border border-slate-200 border-l-4 bg-white px-3 py-2.5 ${severityBar(f.severity)}`}>
          <div className="flex flex-wrap items-center gap-2">
            <SeverityBadge severity={f.severity} />
            <BasisChip basis={f.basis} />
          </div>
          <p data-testid="finding-title" className="mt-1.5 text-sm font-semibold text-navy-900">{findingTitle(f.code)}</p>
          <p className="mt-0.5 text-sm text-slate-800">{f.message}</p>
          {f.hypotheses && f.hypotheses.length > 0 ? (
            <details className="mt-1.5 text-xs text-slate-600">
              <summary className="inline-flex cursor-pointer items-center gap-1 font-medium text-slate-700"><Lightbulb aria-hidden className="size-3.5" />Possible factors to investigate (not established causes)</summary>
              <ul className="mt-1 list-disc pl-5">{f.hypotheses.map((h) => <li key={h}>{h}</li>)}</ul>
              {f.hypothesisNote ? <p className="mt-1 italic">{f.hypothesisNote}</p> : null}
            </details>
          ) : null}
          {f.nextStep ? <p className="mt-1 text-xs text-slate-600"><span className="font-semibold">Next step:</span> {f.nextStep}</p> : null}
          <TechnicalCode code={f.code} />
        </li>
      ))}
    </ul>
  );
}

/** A quota cell by its human-readable name, with the technical identifier as secondary text. */
export function QuotaCellRef({ cellId, names }: { cellId: string; names: QuotaCellNames }) {
  const known = Boolean(names[cellId]);
  return (
    <span data-testid="quota-cell-ref" data-cell={cellId}>
      {known ? quotaCellText(cellId, names) : "Quota cell (label not found)"}
      {" "}<span className="font-mono text-[10px] text-slate-400">{cellId}</span>
    </span>
  );
}

/** The backend's technical code, kept for diagnosis but out of the way of the plain-language finding. */
export function TechnicalCode({ code }: { code: string }) {
  return (
    <details className="mt-1 text-[11px] text-slate-500">
      <summary className="cursor-pointer select-none">Technical details</summary>
      <span data-testid="finding-code" className="font-mono">{code}</span>
    </details>
  );
}

const CELL_STATUS: Record<CellStatus, { label: string; icon: LucideIcon; text: string; fill: string }> = {
  MET: { label: "Met", icon: CircleCheck, text: "text-emerald-800", fill: "bg-emerald-50 ring-emerald-200" },
  ON_TRACK: { label: "On track", icon: CircleCheck, text: "text-emerald-800", fill: "bg-emerald-50 ring-emerald-200" },
  WATCH: { label: "Watch", icon: Eye, text: "text-amber-900", fill: "bg-amber-50 ring-amber-200" },
  AT_RISK: { label: "At risk", icon: TriangleAlert, text: "text-orange-900", fill: "bg-orange-50 ring-orange-200" },
  CRITICAL: { label: "Critical", icon: OctagonAlert, text: "text-red-800", fill: "bg-red-50 ring-red-200" },
  INSUFFICIENT_DATA: { label: "No data", icon: CircleHelp, text: "text-slate-700", fill: "bg-slate-100 ring-slate-300" },
  CLOSED_UNMET: { label: "Closed unmet", icon: CircleSlash, text: "text-red-800", fill: "bg-red-50 ring-red-200" },
  NOT_PROJECTED: { label: "Not projected", icon: CircleDashed, text: "text-slate-600", fill: "bg-slate-50 ring-slate-200" },
};

export function CellStatusBadge({ status }: { status: CellStatus }) {
  const s = CELL_STATUS[status];
  const Icon = s.icon;
  return (
    <span data-testid="cell-status" data-status={status} className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ring-inset ${s.fill} ${s.text}`}>
      <Icon aria-hidden className="size-3.5 shrink-0" />
      {s.label}
    </span>
  );
}

export const cellFill = (status: CellStatus) => CELL_STATUS[status].fill;

const OUTCOME: Record<OutcomeStatus, { label: string; icon: LucideIcon; style: string }> = {
  FEASIBLE: { label: "Feasible within recorded assumptions", icon: ShieldCheck, style: "bg-emerald-50 text-emerald-900 ring-emerald-200" },
  FEASIBLE_PENDING_BUDGET: { label: "Delivery covered; budget not confirmed", icon: ShieldQuestion, style: "bg-teal-50 text-teal-900 ring-teal-200" },
  FEASIBLE_IF_APPROVED: { label: "Feasible only if approved", icon: ShieldQuestion, style: "bg-teal-50 text-teal-900 ring-teal-200" },
  CONDITIONAL: { label: "Conditional on unconfirmed or non-incremental capacity", icon: CircleDashed, style: "bg-amber-50 text-amber-900 ring-amber-200" },
  INFEASIBLE: { label: "Shortfall remains", icon: OctagonAlert, style: "bg-red-50 text-red-900 ring-red-200" },
  INDETERMINATE: { label: "Cannot be determined", icon: CircleHelp, style: "bg-slate-100 text-slate-800 ring-slate-300" },
  CONSTRAINT_VIOLATION: { label: "Breaks a constraint", icon: TriangleAlert, style: "bg-orange-50 text-orange-900 ring-orange-200" },
  NOT_APPLICABLE: { label: "Not applicable", icon: CircleSlash, style: "bg-slate-100 text-slate-700 ring-slate-300" },
};

/** Conditions the backend says must still be met; they shape the label so no single approval reads as sufficient. */
export type OutcomeCondition = { code: string; message: string };

export function OutcomeBadge({ status, large = false, conditions = [] }: { status: OutcomeStatus; large?: boolean; conditions?: OutcomeCondition[] }) {
  const needsBudget = conditions.some((c) => c.code === "BUDGET_CONFIRMATION");
  const base = OUTCOME[status];
  const o = status === "FEASIBLE_IF_APPROVED" && needsBudget ? { ...base, label: "Feasible only with client approval and budget confirmation" } : base;
  const Icon = o.icon;
  return (
    <span data-testid="outcome-badge" data-outcome={status} className={`inline-flex items-center gap-1.5 rounded-full font-semibold ring-1 ring-inset ${o.style} ${large ? "px-3 py-1.5 text-sm" : "px-2 py-0.5 text-xs"}`}>
      <Icon aria-hidden className={large ? "size-4" : "size-3.5"} />
      {o.label}
    </span>
  );
}

export const PROJECT_TABS = [
  { view: "overview", label: "Overview", suffix: "" },
  { view: "performance", label: "Survey performance", suffix: "/performance" },
  { view: "quotas", label: "Quotas", suffix: "/quotas" },
  { view: "vendors", label: "Vendors", suffix: "/vendors" },
  { view: "quality", label: "Quality and history", suffix: "/quality" },
  { view: "recovery", label: "Recovery", suffix: "/recovery" },
] as const;

export type ProjectView = (typeof PROJECT_TABS)[number]["view"];

/** Navigation between a project's analytical views. Plain links: keyboard accessible and server rendered. */
export function ProjectTabs({ projectId, active }: { projectId: string; active: ProjectView }) {
  const base = `/projects/${encodeURIComponent(projectId)}`;
  return (
    <nav aria-label="Project views" data-testid="project-tabs" className="-mx-1 overflow-x-auto">
      <ul className="flex min-w-max gap-1 border-b border-slate-200 px-1">
        {PROJECT_TABS.map((tab) => {
          const current = tab.view === active;
          return (
            <li key={tab.view}>
              <Link
                href={`${base}${tab.suffix}`}
                data-testid={`tab-${tab.view}`}
                aria-current={current ? "page" : undefined}
                className={`-mb-px inline-flex border-b-2 px-3 py-2 text-sm font-medium ${current ? "border-teal-600 text-navy-900" : "border-transparent text-slate-500 hover:border-slate-300 hover:text-slate-800"}`}
              >
                {tab.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** A compact two-column fact list. Values are backend figures, already formatted. */
export function Facts({ items, testId }: { items: Array<{ label: string; value: ReactNode; hint?: ReactNode; testId?: string }>; testId?: string }) {
  return (
    <dl data-testid={testId} className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
      {items.map((item) => (
        <div key={item.label} className="min-w-0">
          <dt className="text-xs font-medium text-slate-500">{item.label}</dt>
          <dd data-testid={item.testId} className="text-sm font-semibold text-navy-900">{item.value}</dd>
          {item.hint ? <p className="text-xs text-slate-500">{item.hint}</p> : null}
        </div>
      ))}
    </dl>
  );
}

export const CAPACITY_BASIS_LABELS: Record<string, string> = {
  INCREMENTAL: "Incremental to normal delivery",
  INCLUDED_IN_BASELINE: "Already in normal delivery",
  UNKNOWN: "Incrementality unknown",
};
const CONDITION_LABELS: Record<string, string> = {
  CLIENT_APPROVAL: "Client approval",
  BUDGET_CONFIRMATION: "Budget confirmation",
  CAPACITY_CONFIRMATION: "Capacity confirmation",
  NON_OVERLAP_EVIDENCE: "Evidence of no overlap",
};

/** Every condition still outstanding, shown together: none of them alone makes a plan feasible. */
export function OutcomeConditions({ conditions, testId = "outcome-conditions" }: { conditions: OutcomeCondition[]; testId?: string }) {
  if (conditions.length === 0) return null;
  return (
    <div data-testid={testId} className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">
      <p className="font-semibold">{conditions.length > 1 ? `All ${conditions.length} conditions must be met; none is enough on its own:` : "Condition that must still be met:"}</p>
      <ul className="mt-1 flex flex-col gap-0.5">
        {conditions.map((c) => (
          <li key={c.code} data-code={c.code}><span className="font-semibold">{CONDITION_LABELS[c.code] ?? c.code}:</span> {c.message}</li>
        ))}
      </ul>
    </div>
  );
}

/** Label of a commitment's capacity basis; a record that does not declare one is unknown, never incremental. */
export const capacityBasisLabel = (basis: string | null | undefined) => (basis ? CAPACITY_BASIS_LABELS[basis] ?? basis : "Incrementality not declared");

/** A short, factual note box (assumptions, conventions). */
export function Note({ children, testId }: { children: ReactNode; testId?: string }) {
  return <p data-testid={testId} className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">{children}</p>;
}

export function TableWrap({ children, testId, label }: { children: ReactNode; testId?: string; label: string }) {
  return (
    <div className="overflow-x-auto" role="region" aria-label={label} tabIndex={0}>
      <table data-testid={testId} className="w-full min-w-[640px] text-left text-sm">{children}</table>
    </div>
  );
}

export const th = "whitespace-nowrap border-b border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold uppercase tracking-wide text-slate-500";
export const td = "border-b border-slate-100 px-3 py-2 align-top text-slate-700";

/** Horizontal share bar for a value that is a share of a known whole. Unknown shares are not drawn. */
export function ShareBar({ pct, label, tone = "bg-teal-600" }: { pct: number | null; label: string; tone?: string }) {
  if (pct === null) return <span className="text-xs text-slate-400">Not drawn: share unknown</span>;
  return (
    <div role="img" aria-label={`${label}: ${pct}%`} className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
      <div className={`h-full rounded-full ${tone}`} style={{ width: `${Math.min(100, Math.max(0, pct))}%` }} />
    </div>
  );
}
