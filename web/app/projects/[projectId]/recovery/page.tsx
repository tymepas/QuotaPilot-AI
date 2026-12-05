import { FlaskConical, Play, RotateCcw } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { capacityBasisLabel, CellStatusBadge, Note, OutcomeBadge, OutcomeConditions, QuotaCellRef, TableWrap, td, th } from "@/components/analytics/common";
import { findingTitle } from "@/lib/findings";
import { quotaCellNames, type QuotaCellNames } from "@/lib/quotas";
import { loadProject, ProjectFailure, ProjectFrame } from "@/components/analytics/ProjectFrame";
import { inputClass, primaryButton, secondaryButton } from "@/components/forms";
import { Card, CardHeader, ErrorPanel } from "@/components/ui";
import { formatCount, formatDateTime, formatMoney, formatPace, UNKNOWN } from "@/lib/format";
import { EXTENSION_HOURS, field, fields, paramsFromActions, REQUEST_ROWS, scenarioFromParams, wantsSimulation, type Params } from "@/lib/scenario";
import { BackendError, toErrorView, type ErrorView } from "@/lib/server/errors";
import { getDeliveryForecast, getRecoveryOptions, simulateRecoveryScenario } from "@/lib/server/fieldwork";
import type { RecoveryOptions, Simulation } from "@/lib/schemas";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Recovery simulator" };

const NOTICE = "Simulation only. No operational changes have been applied.";
const TIER: Record<string, { label: string; style: string }> = {
  CONFIRMED: { label: "Confirmed", style: "bg-emerald-50 text-emerald-800 ring-emerald-200" },
  CONDITIONAL: { label: "Conditional (not yet confirmed)", style: "bg-amber-50 text-amber-900 ring-amber-200" },
  NOT_COUNTED: { label: "Not counted", style: "bg-slate-100 text-slate-700 ring-slate-300" },
};
const ELIGIBILITY: Record<string, string> = { CONFIRMED_ELIGIBLE: "Confirmed incremental, before the deadline", CONDITIONAL: "Conditional", NOT_COUNTABLE: "Not countable" };
const BUDGET_LABEL: Record<string, string> = { NOT_PROVIDED: "Budget not given: unknown, not unlimited", WITHIN_BUDGET: "Within the stated budget", OVER_BUDGET: "Over the stated budget", NOT_ASSESSABLE: "Cannot be assessed" };
const COST_LABEL: Record<string, string> = { NONE: "No incremental completes", KNOWN: "Known", PARTIAL: "Partly unknown", UNKNOWN: "Unknown", MIXED_CURRENCY: "Several currencies, not added" };
const SPEC_LABEL: Record<string, string> = {
  BASELINE_SUFFICIENT: "Baseline sufficient", COVERED_BY_CONFIRMED: "Covered by confirmed capacity", COVERED_IF_CONDITIONS_MET: "Covered only if conditions are met",
  SHORTFALL_REMAINS: "Shortfall remains", INDETERMINATE: "Cannot be determined", TARGET_ALREADY_COVERED: "Target already covered", NOT_APPLICABLE: "Not applicable",
  MET: "Met", CLOSED_UNMET: "Closed unmet", NO_HARD_QUOTAS: "No hard quotas", ALL_MET: "All met", NOT_ESTABLISHED: "Not established",
};

/** Plain-language summary of each candidate strategy. The backend's own method text stays available beneath it. */
const PLAIN_CANDIDATE: Record<string, string> = {
  BASELINE: "Expected delivery if current performance continues, with no action.",
  CONFIRMED_CAPACITY: "Adds only vendor sample that is confirmed in writing and additional to normal delivery.",
  LOWEST_KNOWN_COST: "Lowest known cost using recorded commitments. Not proven to be the cheapest possible plan.",
  HIGHEST_SUPPORTED_DELIVERY: "The most sample the recorded evidence supports, including sample that is not yet confirmed.",
  DEADLINE_EXTENSION: "What a later deadline would allow. Needs client approval; nothing is extended.",
  ESCALATION_REQUIRED: "No recorded option closes the gap: a decision outside the recorded options is needed.",
  DATA_REQUIRED: "More evidence is needed before any option can be assessed.",
};

/** Terms the simulator uses, in plain language. Limits stay attached to each one. */
const TERMS: Array<{ term: string; meaning: string }> = [
  { term: "Baseline pace", meaning: "Expected delivery if current performance continues. An illustrative constant-pace estimate, not a forecast or guarantee." },
  { term: "Incremental capacity", meaning: "Additional sample beyond normal delivery. Capacity already inside normal delivery is not counted twice." },
  { term: "Conditional capacity", meaning: "Additional sample that is not yet confirmed. It is never counted as confirmed sample." },
  { term: "Lowest known cost", meaning: "The cheapest plan using recorded commitments with a known cost. Not proven to be the cheapest possible plan; capacity with an unknown cost is left out." },
  { term: "Mandatory quota cell", meaning: "A hard quota cell that must reach its own target, separately from the total sample." },
];

type ShortfallInput = Pick<Simulation, "aggregate" | "quota">;

/**
 * Total sample and mandatory quota cells are separate tests, so both are shown: a total with no
 * shortfall never hides a quota cell that is still short. Every figure is the backend's; cells
 * are listed one by one and never added together across groups.
 */
function ShortfallSummary({ result, testId, compact = false }: { result: ShortfallInput; testId: string; compact?: boolean }) {
  const total = result.aggregate.remainingShortfallConfirmed;
  const totalConditional = result.aggregate.remainingShortfallConditional;
  const cells = result.quota.cells;
  const gaps = cells.filter((c) => c.remainingShortfallConfirmed === null || c.remainingShortfallConfirmed > 0);
  const overall =
    total === null ? "The total shortfall cannot be determined from the evidence."
      : total > 0 && gaps.length > 0 ? "Both the total sample and mandatory quotas remain short."
        : total > 0 ? "The total sample remains short."
          : gaps.length > 0 ? "Total sample is covered, but mandatory quota recovery is still required."
            : cells.length > 0 ? "No remaining shortfall in the total or any mandatory quota cell on these figures. Not proof of delivery: the outcome states what is still needed."
              : "No remaining shortfall in the total sample on these figures. Not proof of delivery: the outcome states what is still needed.";
  const listed = compact ? gaps.slice(0, 3) : gaps;
  return (
    <div data-testid={testId} data-quota-gaps={gaps.length} className={`rounded-md border px-3 py-2 ${gaps.length > 0 || (total ?? 1) > 0 ? "border-red-200 bg-red-50/60" : "border-slate-200 bg-slate-50"}`}>
      <dl className={`grid gap-x-4 gap-y-1 ${compact ? "grid-cols-1 text-xs sm:grid-cols-2" : "grid-cols-1 text-sm sm:grid-cols-2"}`}>
        <div>
          <dt className="text-slate-600">Total sample shortfall</dt>
          <dd data-testid={`${testId}-total`} className="font-semibold text-navy-900">
            {total === null ? UNKNOWN : formatCount(total)}
            {totalConditional !== null && totalConditional !== total ? <span className="block text-[11px] font-normal text-slate-600">{formatCount(totalConditional)} if unconfirmed sample arrives</span> : null}
          </dd>
        </div>
        <div>
          <dt className="text-slate-600">Mandatory quota gaps</dt>
          <dd data-testid={`${testId}-quota`} className="font-semibold text-navy-900">
            {cells.length === 0 ? <span className="font-normal text-slate-600">No mandatory quota cells tracked</span> : gaps.length === 0 ? "None" : (
              <ul className="flex flex-col">
                {listed.map((c) => (
                  <li key={c.cellId} data-testid={`${testId}-gap-${c.cellId}`}>
                    {c.label} <span className="font-normal text-slate-600">({c.groupName})</span>: {c.remainingShortfallConfirmed === null ? "unknown" : `${formatCount(c.remainingShortfallConfirmed)} short`}
                    {c.remainingShortfallConditional !== null && c.remainingShortfallConditional !== c.remainingShortfallConfirmed ? <span className="block text-[11px] font-normal text-slate-600">{formatCount(c.remainingShortfallConditional)} if unconfirmed sample arrives</span> : null}
                  </li>
                ))}
                {gaps.length > listed.length ? <li className="font-normal text-slate-600">and {gaps.length - listed.length} more cell(s): load into the simulator to see each</li> : null}
              </ul>
            )}
          </dd>
        </div>
      </dl>
      <p data-testid={`${testId}-overall`} className={`mt-1.5 font-semibold ${compact ? "text-xs" : "text-sm"} ${gaps.length > 0 || (total ?? 1) > 0 ? "text-red-900" : "text-slate-800"}`}>{overall}</p>
    </div>
  );
}

type SimResult ={ kind: "none" } | { kind: "ok"; sim: Simulation } | { kind: "refused"; code: string; message: string; problems: Array<{ field: string; code: string; message: string }> } | { kind: "error"; error: ErrorView };

async function runSimulation(projectId: string, params: Params): Promise<SimResult> {
  if (!wantsSimulation(params)) return { kind: "none" };
  try {
    const result = await simulateRecoveryScenario(JSON.stringify(scenarioFromParams(projectId, params)));
    return { kind: "ok", sim: result.data };
  } catch (err) {
    if (err instanceof BackendError && (err.code === "INVALID_SCENARIO" || err.code === "STALE_REVISION" || err.code === "INVALID_INPUT")) {
      const details = err.details as { errors?: Array<{ field: string; code: string; message: string }> } | undefined;
      return { kind: "refused", code: err.code, message: err.message, problems: details?.errors ?? [] };
    }
    return { kind: "error", error: toErrorView(err) };
  }
}

/** Baseline versus scenario as aligned bars, all on one scale. Figures are the backend's. */
function DeliveryBars({ agg }: { agg: Simulation["aggregate"] }) {
  const rows: Array<{ key: string; label: string; value: number | null; tone: string }> = [
    { key: "current", label: "Net valid now", value: agg.netValidCompletes, tone: "bg-slate-400" },
    { key: "baseline", label: "At deadline, current pace", value: agg.baselineProjectedNet, tone: "bg-navy-700" },
    { key: "confirmed", label: "Scenario: confirmed", value: agg.scenarioProjectedNetConfirmed, tone: "bg-teal-600" },
    { key: "conditional", label: "Scenario: incl. unconfirmed", value: agg.scenarioProjectedNetConditional, tone: "bg-amber-400" },
  ];
  const scale = Math.max(agg.targetSample, ...rows.map((r) => r.value ?? 0)) || 1;
  const targetPct = (agg.targetSample / scale) * 100;
  return (
    <div data-testid="delivery-bars" className="flex flex-col gap-2">
      {rows.map((r) => (
        <div key={r.key} className="grid grid-cols-[10rem_1fr_4.5rem] items-center gap-3 text-sm">
          <span className="text-slate-700">{r.label}</span>
          <div className="relative h-4 rounded bg-slate-100" role="img" aria-label={`${r.label}: ${r.value === null ? "unknown" : r.value} of ${agg.targetSample} target`}>
            {r.value !== null ? <div className={`h-full rounded ${r.tone}`} style={{ width: `${(r.value / scale) * 100}%` }} /> : null}
            <div aria-hidden className="absolute inset-y-[-3px] w-0.5 bg-red-600" style={{ left: `${targetPct}%` }} />
          </div>
          <span data-testid={`bar-${r.key}`} className="text-right font-semibold tabular-nums text-navy-900">{r.value === null ? UNKNOWN : formatCount(r.value)}</span>
        </div>
      ))}
      <p className="text-[11px] text-slate-500"><span className="mr-1 inline-block h-2 w-0.5 bg-red-600 align-middle" />Target {formatCount(agg.targetSample)} (unchanged by any scenario). Projections are illustrative constant-pace estimates.</p>
    </div>
  );
}

function SimulationResult({ sim, cellNames, jointNote }: { sim: Simulation; cellNames: QuotaCellNames; jointNote: string | null }) {
  const a = sim.aggregate;
  const blocking = sim.issues.filter((i) => i.blocking);
  return (
    <Card data-testid="simulation-result" data-outcome={sim.outcome.status}>
      <CardHeader title="Simulation result" description={<span data-testid="simulation-notice" className="font-semibold text-navy-900">{sim.notice}</span>} />
      <div className="flex flex-col gap-5 p-5">
        <div className="flex flex-wrap items-center gap-3">
          <OutcomeBadge status={sim.outcome.status} conditions={sim.outcome.conditions} large />
          {sim.outcome.status === "CONSTRAINT_VIOLATION" ? <span className="text-xs text-slate-600">Delivery on counted amounts: <OutcomeBadge status={sim.outcome.delivery as Simulation["outcome"]["status"]} /></span> : null}
        </div>
        <OutcomeConditions conditions={sim.outcome.conditions} />
        {sim.outcome.reasons.length > 0 ? <ul data-testid="outcome-reasons" className="list-disc pl-5 text-sm text-slate-700">{sim.outcome.reasons.map((r) => <li key={r}>{r}</li>)}</ul> : null}
        <ShortfallSummary result={sim} testId="sim-shortfall" />
        {sim.quota.cells.length > 1 && jointNote ? <p data-testid="sim-joint-feasibility" className="-mt-3 text-xs text-slate-600">{jointNote}</p> : null}

        <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
          <section aria-label="Aggregate delivery">
            <h3 className="mb-2 text-sm font-semibold text-slate-900">Total sample: {SPEC_LABEL[a.status] ?? a.status}</h3>
            <DeliveryBars agg={a} />
            <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-sm" data-testid="aggregate-figures">
              <dt className="text-slate-600">Shortfall at current pace</dt><dd data-testid="agg-baseline-shortfall" className="text-right font-semibold">{formatCount(a.baselineShortfall)}</dd>
              <dt className="text-slate-600">Additional, confirmed</dt><dd data-testid="agg-confirmed" className="text-right font-semibold">+{formatCount(a.confirmedAdditional)}</dd>
              <dt className="text-slate-600">Additional incl. unconfirmed</dt><dd data-testid="agg-conditional" className="text-right font-semibold">+{formatCount(a.conditionalAdditional)}</dd>
              <dt className="text-slate-600">Total still short, confirmed only</dt><dd data-testid="agg-remaining-confirmed" className="text-right font-semibold">{formatCount(a.remainingShortfallConfirmed)}</dd>
              <dt className="text-slate-600">Total still short, incl. unconfirmed</dt><dd data-testid="agg-remaining-conditional" className="text-right font-semibold">{formatCount(a.remainingShortfallConditional)}</dd>
            </dl>
          </section>
          <section aria-label="Hard quota cells" data-testid="sim-quota" data-status={sim.quota.status}>
            <h3 className="mb-2 text-sm font-semibold text-slate-900">Mandatory (hard) quota cells: {SPEC_LABEL[sim.quota.status] ?? sim.quota.status}</h3>
            {sim.quota.cells.length === 0 ? <p className="text-sm text-slate-600">No hard quota cells are tracked.</p> : (
              <TableWrap label="Hard quota cells in the scenario">
                <thead><tr><th className={th}>Cell</th><th className={th}>Target</th><th className={th}>Current pace</th><th className={th}>+ Cell capacity</th><th className={th}>Still short</th><th className={th}>Status</th></tr></thead>
                <tbody>
                  {sim.quota.cells.map((c) => (
                    <tr key={c.cellId} data-testid={`sim-cell-${c.cellId}`} data-status={c.status}>
                      <td className={td}><QuotaCellRef cellId={c.cellId} names={cellNames} /></td>
                      <td className={td}>{c.relaxed ? <><s className="text-slate-400">{formatCount(c.target)}</s> {formatCount(c.effectiveTarget)}<span className="block text-[11px] text-amber-800">hypothetical</span></> : formatCount(c.target)}</td>
                      <td className={td}>{formatCount(c.baselineProjected)}</td>
                      <td className={td}>+{formatCount(c.confirmedAdditional)}{c.conditionalAdditional > c.confirmedAdditional ? <span className="block text-[11px] text-slate-500">+{formatCount(c.conditionalAdditional)} incl. unconfirmed</span> : null}</td>
                      <td className={`${td} font-semibold`}>{formatCount(c.remainingShortfallConfirmed)}{c.remainingShortfallConditional !== c.remainingShortfallConfirmed ? <span className="block text-[11px] font-normal text-slate-500">{formatCount(c.remainingShortfallConditional)} incl. unconfirmed</span> : null}</td>
                      <td className={`${td} text-xs`}>{SPEC_LABEL[c.status] ?? c.status}</td>
                    </tr>
                  ))}
                </tbody>
              </TableWrap>
            )}
            {sim.quota.currentSpecification ? <Note testId="current-specification">{sim.quota.currentSpecification.message}</Note> : null}
            <p className="mt-2 text-[11px] text-slate-500">{sim.quota.note}</p>
          </section>
        </div>

        {sim.contributions.length > 0 ? (
          <TableWrap label="Contributions" testId="contributions">
            <thead><tr><th className={th}>Source</th><th className={th}>Scope</th><th className={th}>Requested</th><th className={th}>Counted</th><th className={th}>Tier</th><th className={th}>Cost</th></tr></thead>
            <tbody>
              {sim.contributions.map((c) => (
                <tr key={c.actionIndex} data-testid={`contribution-${c.commitmentId ?? `request-${c.actionIndex}`}`} data-tier={c.tier}>
                  <td className={td}>{c.commitmentId ? <span className="font-mono text-xs">{c.commitmentId}</span> : "Request"}<span className="block text-xs text-slate-500">{c.vendorName}{c.vendorRelation === "NOT_ALLOCATED" ? " · additional supplier" : ""}</span>{c.source === "RECORDED_COMMITMENT" ? <span className="block text-[11px] text-slate-600">{capacityBasisLabel(c.capacityBasisDeclared ? c.incrementality : null)}</span> : null}{c.notes.map((n) => <span key={n} className="block text-[11px] text-slate-500">{n}</span>)}</td>
                  <td className={`${td} text-xs`}>{c.scope === "QUOTA_CELL" && c.quotaCellId ? <QuotaCellRef cellId={c.quotaCellId} names={cellNames} /> : "Whole project"}</td>
                  <td className={td}>{formatCount(c.requested)}{c.recordedCapacity !== null ? <span className="block text-[11px] text-slate-500">recorded {formatCount(c.recordedCapacity)}</span> : null}</td>
                  <td className={`${td} font-semibold`}>{formatCount(c.counted)}</td>
                  <td className={td}><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ring-inset ${TIER[c.tier].style}`}>{TIER[c.tier].label}</span></td>
                  <td className={`${td} text-xs`}>{c.cost.status === "KNOWN" ? <>{formatMoney(c.cost.cost, c.cost.currency)}{c.cost.grossCompletesNeeded !== null ? <span className="block text-slate-500">{formatCount(c.cost.grossCompletesNeeded)} gross completes</span> : null}</> : c.cost.status === "NONE" ? "—" : <span className="text-amber-800">Unknown ({(c.cost.reason ?? "").toLowerCase().replaceAll("_", " ")})</span>}</td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
        ) : null}

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <section data-testid="sim-cost" data-status={sim.cost.status} className="rounded-lg border border-slate-200 p-3">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Incremental cost</h3>
            <p data-testid="sim-cost-total" className="mt-1 text-lg font-semibold text-navy-900">{sim.cost.totalCost !== null ? formatMoney(sim.cost.totalCost, sim.cost.currency) : sim.cost.knownSubtotal !== null ? `at least ${formatMoney(sim.cost.knownSubtotal, sim.cost.currency)}` : COST_LABEL[sim.cost.status]}</p>
            <p className="text-xs text-slate-500">{sim.cost.status === "UNKNOWN" ? `${sim.cost.unknownItems} item(s) without a known cost; not taken as zero` : COST_LABEL[sim.cost.status]}{sim.cost.note ? `. ${sim.cost.note}` : ""}</p>
          </section>
          <section data-testid="sim-budget" data-status={sim.budget.status} className="rounded-lg border border-slate-200 p-3">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Budget</h3>
            <p className="mt-1 text-lg font-semibold text-navy-900">{BUDGET_LABEL[sim.budget.status]}</p>
            <p className="text-xs text-slate-500">{sim.budget.available !== null ? `Available ${formatMoney(sim.budget.available, sim.budget.currency)}` : ""}{sim.budget.remaining !== null ? ` · remaining ${formatMoney(sim.budget.remaining, sim.budget.currency)}` : ""}{sim.budget.overBy !== null ? ` · over by ${formatMoney(sim.budget.overBy, sim.budget.currency)}` : ""}{sim.budget.note ? ` ${sim.budget.note}` : ""}</p>
          </section>
          <section data-testid="sim-deadline" className="rounded-lg border border-slate-200 p-3">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Deadline</h3>
            <p className="mt-1 text-sm font-semibold text-navy-900">{formatDateTime(sim.deadline.scenarioDeadlineAt)}{sim.deadline.hypotheticalExtension ? " (hypothetical)" : ""}</p>
            <p className="text-xs text-slate-500">Current deadline {formatDateTime(sim.deadline.originalDeadlineAt)}{sim.deadline.extensionHours > 0 ? ` · +${sim.deadline.extensionHours} h` : ""} · {sim.deadline.remainingDays} days to go{sim.deadline.clientDeliveryAt ? ` · client delivery ${formatDateTime(sim.deadline.clientDeliveryAt)}` : ""}</p>
          </section>
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <section aria-label="Constraints">
            <h3 className="text-sm font-semibold text-slate-900">Constraint checks</h3>
            {sim.issues.length === 0 ? <p data-testid="constraints-ok" className="mt-1 text-sm text-emerald-800">No constraint is broken.</p> : (
              <ul data-testid="constraint-issues" className="mt-1 flex flex-col gap-1.5">
                {sim.issues.map((i) => (
                  <li key={`${i.code}-${i.message}`} data-testid="constraint-issue" data-code={i.code} data-blocking={i.blocking ? "true" : "false"} className={`rounded-md border px-2.5 py-1.5 text-sm ${i.blocking ? "border-red-200 bg-red-50 text-red-900" : "border-slate-200 bg-slate-50 text-slate-700"}`}>
                    <span className="font-semibold">{findingTitle(i.code)}.</span> {i.message}
                    <span className="ml-1 font-mono text-[10px] opacity-60">{i.code}</span>
                  </li>
                ))}
              </ul>
            )}
            {blocking.length > 0 ? <p className="mt-1 text-xs text-slate-600">Amounts above the recorded capacity, declined capacity and late delivery are not counted in the figures above.</p> : null}
          </section>
          <section aria-label="Approvals">
            <h3 className="text-sm font-semibold text-slate-900">External approvals this plan would need</h3>
            {sim.approvals.length === 0 ? <p className="mt-1 text-sm text-slate-600">None beyond normal operations.</p> : (
              <ul data-testid="approvals" className="mt-1 flex flex-col gap-1 text-sm text-slate-700">
                {sim.approvals.map((ap) => <li key={`${ap.code}-${ap.message}`} data-code={ap.code}><span className="mr-1 rounded bg-navy-50 px-1.5 py-0.5 text-[11px] font-semibold text-navy-800">{ap.kind.toLowerCase()}</span>{ap.message}</li>)}
              </ul>
            )}
            <p className="mt-1 text-xs text-slate-500">Recording or carrying out any action is not part of this simulation.</p>
          </section>
        </div>

        {/* Material uncertainties are never collapsed: they qualify every figure above. */}
        <section aria-label="Uncertainties" className={`rounded-lg border p-3 text-sm ${sim.uncertainties.length > 0 ? "border-amber-200 bg-amber-50" : "border-slate-200"}`}>
          <h3 className="text-sm font-semibold text-slate-900">Uncertainties{sim.uncertainties.length > 0 ? ` (${sim.uncertainties.length})` : ""}</h3>
          {sim.uncertainties.length === 0 ? <p className="mt-1 text-slate-600">None stated.</p> : <ul data-testid="uncertainties" className="mt-1 list-disc pl-5 text-amber-950">{sim.uncertainties.map((u) => <li key={u.message} data-code={u.code}>{u.message}</li>)}</ul>}
        </section>
        <section aria-label="Assumptions" data-testid="sim-assumptions" className="rounded-lg border border-slate-200 p-3 text-sm">
          <h3 className="text-sm font-semibold text-slate-900">Assumptions this result rests on</h3>
          <ul className="mt-1 list-disc pl-5 text-slate-700">{sim.assumptions.map((x) => <li key={x}>{x}</li>)}</ul>
        </section>
        <details className="rounded-lg border border-slate-200 p-3 text-sm" data-testid="sim-evidence">
          <summary className="cursor-pointer font-semibold text-slate-900">Evidence and versions</summary>
          <p className="text-slate-700">Latest snapshot {sim.evidence.latestSnapshotId ?? UNKNOWN} ({formatDateTime(sim.evidence.latestSnapshotAt)}); pace {formatPace(sim.evidence.observedPerDay)} from {sim.evidence.paceFromSnapshotId ?? UNKNOWN} to {sim.evidence.paceToSnapshotId ?? UNKNOWN}; required {formatPace(sim.evidence.requiredPerDay)}; commitments {sim.evidence.commitmentIds.join(", ") || "none"}; quota observations {sim.evidence.quotaObservationIds.join(", ") || "none"}. Rules {sim.context.rulesVersion}, analytics {sim.context.analyticsVersion}, revision {sim.context.revision}.</p>
        </details>
      </div>
    </Card>
  );
}

function ScenarioForm({ options, params }: { options: RecoveryOptions; params: Params }) {
  const used = new Set(fields(params, "use"));
  const cells = options.quotaCells.filter((c) => c.enforcement === "HARD");
  const currencies = [...new Set(options.commitments.map((c) => c.currency).filter((c): c is string => Boolean(c)))];
  return (
    <form method="get" data-testid="scenario-form" className="flex flex-col gap-5 p-5">
      <input type="hidden" name="run" value="1" />
      <input type="hidden" name="rev" value={String(options.context.revision)} />
      <fieldset className="min-w-0">
        <legend className="text-sm font-semibold text-slate-900">Recorded vendor commitments</legend>
        <p className="text-xs text-slate-500">Tick a commitment to include it; the amount defaults to the recorded capacity. Asking for more than recorded is flagged as a constraint violation.</p>
        {options.commitments.length === 0 ? <p className="mt-2 text-sm text-slate-600">No commitment is recorded for this project.</p> : (
          <TableWrap label="Recorded commitments" testId="commitment-inputs">
            <thead><tr><th className={th}>Use</th><th className={th}>Commitment</th><th className={th}>Status</th><th className={th}>Recorded</th><th className={th}>Deliver by</th><th className={th}>Cost basis</th><th className={th}>Completes</th></tr></thead>
            <tbody>
              {options.commitments.map((c) => (
                <tr key={c.commitmentId} data-testid={`commitment-input-${c.commitmentId}`} data-eligibility={c.eligibility}>
                  <td className={td}><input type="checkbox" name="use" value={c.commitmentId} defaultChecked={used.has(c.commitmentId)} aria-label={`Use ${c.commitmentId}`} className="size-4 accent-teal-700" /></td>
                  <td className={td}><span className="font-mono text-xs">{c.commitmentId}</span><span className="block text-xs text-slate-500">{c.vendorName} · {c.scope === "QUOTA_CELL" && c.quotaCellId ? <QuotaCellRef cellId={c.quotaCellId} names={quotaCellNames([], options.quotaCells)} /> : "whole project"}</span></td>
                  <td className={`${td} text-xs`}>{c.status.charAt(0) + c.status.slice(1).toLowerCase()}<span data-testid="capacity-basis" className="block font-medium text-slate-700">{capacityBasisLabel(c.capacityBasis)}</span><span className="block text-slate-500">{ELIGIBILITY[c.eligibility]}</span>{c.reasons.map((r) => <span key={r} className="block text-slate-500">{r}</span>)}</td>
                  <td className={td}>{c.additionalValidCompletes === null ? "Unknown" : `+${formatCount(c.additionalValidCompletes)}`}</td>
                  <td className={`${td} text-xs`}>{c.deliverBy ? formatDateTime(c.deliverBy) : "Not stated"}</td>
                  <td className={`${td} text-xs`}>{c.cpi === null ? "CPI not known" : `${formatMoney(c.cpi, c.currency)} ${c.cpiBasis === "VALID_COMPLETE" ? "per valid" : c.cpiBasis === "GROSS_COMPLETE" ? "per gross" : "(basis not declared)"}`}</td>
                  <td className={td}><input type="number" min={0} step={1} name={`n_${c.commitmentId}`} defaultValue={field(params, `n_${c.commitmentId}`) || (c.additionalValidCompletes ?? "")} aria-label={`Completes from ${c.commitmentId}`} className={`${inputClass} w-24`} /></td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
        )}
      </fieldset>

      <fieldset className="min-w-0">
        <legend className="text-sm font-semibold text-slate-900">Request additional sample (hypothetical, not recorded capacity)</legend>
        <p className="text-xs text-slate-500">A request is never counted as confirmed sample: it counts only in the &ldquo;incl. unconfirmed&rdquo; figure until the vendor confirms it, and a vendor not allocated to this project is an additional supplier that needs commercial approval. Leave CPI empty if unknown: the cost then stays unknown.</p>
        <p data-testid="request-timing-note" className="mt-1 text-xs text-slate-500">
          <span className="font-semibold text-slate-700">Delivery by (UTC):</span> give the vendor&rsquo;s requested delivery date to test it against the deadline. A date after the deadline is not counted, and one already passed is not counted as future delivery. Without a date, the request cannot establish delivery before the deadline: the simulator assumes it arrives in time and lists that as an uncertainty.
        </p>
        <div className="mt-2 flex flex-col gap-2">
          {REQUEST_ROWS.map((row) => (
            <div key={row} data-testid={`request-row-${row}`} className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-7">
              <select name={`rv_${row}`} defaultValue={field(params, `rv_${row}`)} aria-label={`Request ${row} vendor`} className={inputClass}>
                <option value="">Vendor…</option>
                {options.vendors.map((v) => <option key={v.vendorId} value={v.vendorId}>{v.vendorName}{v.relation === "NOT_ALLOCATED" ? " (additional supplier)" : ""}</option>)}
              </select>
              <input type="number" min={1} step={1} name={`rn_${row}`} defaultValue={field(params, `rn_${row}`)} placeholder="Completes" aria-label={`Request ${row} completes`} className={inputClass} />
              <select name={`rq_${row}`} defaultValue={field(params, `rq_${row}`)} aria-label={`Request ${row} quota cell`} className={inputClass}>
                <option value="">Whole project</option>
                {cells.map((c) => <option key={c.cellId} value={c.cellId}>{c.label}</option>)}
              </select>
              <input type="number" min={0} step="0.01" name={`rc_${row}`} defaultValue={field(params, `rc_${row}`)} placeholder="CPI" aria-label={`Request ${row} CPI`} className={inputClass} />
              <input type="text" maxLength={3} name={`rcur_${row}`} defaultValue={field(params, `rcur_${row}`)} placeholder="Currency" aria-label={`Request ${row} currency`} className={inputClass} />
              <select name={`rb_${row}`} defaultValue={field(params, `rb_${row}`)} aria-label={`Request ${row} CPI basis`} className={inputClass}>
                <option value="">CPI basis…</option>
                <option value="VALID_COMPLETE">Per valid complete</option>
                <option value="GROSS_COMPLETE">Per gross complete</option>
              </select>
              <input type="datetime-local" name={`rd_${row}`} defaultValue={field(params, `rd_${row}`)} aria-label={`Request ${row} delivery by (UTC)`} title="Requested delivery date and time, in UTC" className={`${inputClass} col-span-2 md:col-span-1`} />
            </div>
          ))}
        </div>
      </fieldset>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <fieldset className="min-w-0">
          <legend className="text-sm font-semibold text-slate-900">Hypothetical deadline extension</legend>
          <select name="ext" defaultValue={field(params, "ext") || "0"} aria-label="Deadline extension" className={`${inputClass} mt-1`}>
            {EXTENSION_HOURS.map((h) => <option key={h} value={String(h)}>{h === 0 ? "None" : h % 24 === 0 ? `${h / 24} day${h === 24 ? "" : "s"}` : `${h} hours`}</option>)}
          </select>
          <p className="mt-1 text-xs text-slate-500">Needs client approval; nothing is extended.</p>
        </fieldset>
        <fieldset className="min-w-0">
          <legend className="text-sm font-semibold text-slate-900">Hypothetical quota relaxation</legend>
          <div className="mt-1 grid grid-cols-2 gap-2">
            <select name="rx" defaultValue={field(params, "rx")} aria-label="Quota cell to relax" className={inputClass} disabled={cells.length === 0}>
              <option value="">No relaxation</option>
              {cells.map((c) => <option key={c.cellId} value={c.cellId}>{c.label} ({c.target})</option>)}
            </select>
            <input type="number" min={1} step={1} name="rt" defaultValue={field(params, "rt")} placeholder="New target" aria-label="Relaxed cell target" className={inputClass} disabled={cells.length === 0} />
          </div>
          <p className="mt-1 text-xs text-slate-500">Needs client approval; the project target is never changed.</p>
        </fieldset>
        <fieldset className="min-w-0">
          <legend className="text-sm font-semibold text-slate-900">Available incremental budget</legend>
          <div className="mt-1 grid grid-cols-2 gap-2">
            <input type="number" min={0} step="0.01" name="budget" defaultValue={field(params, "budget")} placeholder="Unknown" aria-label="Available budget" className={inputClass} />
            <input type="text" maxLength={3} name="bcur" defaultValue={field(params, "bcur") || currencies[0] || ""} placeholder="Currency" aria-label="Budget currency" className={inputClass} />
          </div>
          <p className="mt-1 text-xs text-slate-500">Leave empty when unknown: it is then not treated as unlimited.</p>
        </fieldset>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" data-testid="run-simulation" className={primaryButton}><Play aria-hidden className="size-4" />Run simulation</button>
        <Link href={`/projects/${encodeURIComponent(options.context.projectId)}/recovery`} data-testid="reset-simulation" className={secondaryButton}><RotateCcw aria-hidden className="size-4" />Clear</Link>
        <span className="text-xs text-slate-500">{NOTICE}</span>
      </div>
    </form>
  );
}

export default async function RecoveryPage({ params, searchParams }: { params: Promise<{ projectId: string }>; searchParams: Promise<Params> }) {
  const [{ projectId }, query] = await Promise.all([params, searchParams]);
  const id = decodeURIComponent(projectId);
  const result = await loadProject(async () => {
    const [options, forecast, sim] = await Promise.all([getRecoveryOptions(id), getDeliveryForecast(id), runSimulation(id, query)]);
    return { options: options.data, risk: forecast.data.risk, sim };
  });
  if (!result.ok) return <ProjectFailure result={result} title="Recovery simulator" />;
  const { options, risk, sim } = result.data;
  const base = options.baseline;
  const href = `/projects/${encodeURIComponent(options.context.projectId)}/recovery`;

  return (
    <ProjectFrame
      project={{ ...options.context, risk, cellAlerts: options.quota.outstandingHardRequirements }}
      view="recovery"
      title="Recovery simulator"
      description="Evaluate ways to recover this project before its deadline, against observed data and recorded commitments. Deterministic and read-only: deadlines, quotas, CPIs, allocations and commitments are never changed here."
    >
      <div role="note" data-testid="recovery-notice" className="flex items-center gap-2 rounded-lg border border-teal-200 bg-teal-50 px-4 py-2.5 text-sm font-semibold text-teal-900">
        <FlaskConical aria-hidden className="size-4" />{NOTICE}
      </div>

      {!options.applicable ? <Note testId="recovery-not-applicable">{options.notApplicableReason}</Note> : (
        <>
          <section aria-label="Baseline" className="grid grid-cols-2 gap-3 lg:grid-cols-5" data-testid="recovery-baseline" data-state={base.state}>
            {[
              { k: "Net valid now", v: `${formatCount(base.observed.netValidCompletes)} / ${formatCount(base.observed.targetSample)}`, id: "rb-net" },
              { k: "Required pace", v: formatPace(base.pace.requiredPerDay), id: "rb-required" },
              { k: "Observed pace", v: formatPace(base.pace.observedPerDay), id: "rb-observed" },
              { k: "Expected at deadline (current pace)", v: base.baseline.rawProjectedNetAtDeadline === undefined ? "Not projected" : formatCount(base.baseline.rawProjectedNetAtDeadline), id: "rb-projected" },
              { k: "Total shortfall at current pace", v: base.baseline.projectedShortfall === undefined ? UNKNOWN : formatCount(base.baseline.projectedShortfall), id: "rb-shortfall" },
            ].map((x) => (
              <Card key={x.k} className="p-4"><p className="text-xs font-medium uppercase tracking-wide text-slate-500">{x.k}</p><p data-testid={x.id} className="mt-1 text-xl font-semibold text-navy-900">{x.v}</p></Card>
            ))}
          </section>
          {base.baseline.reason ? <Note>No baseline projection: {base.baseline.reason}</Note> : null}
          <details data-testid="recovery-terms" className="rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm">
            <summary className="cursor-pointer font-semibold text-navy-900">Terms used here, in plain language</summary>
            <dl className="mt-2 grid grid-cols-1 gap-x-6 gap-y-2 md:grid-cols-2">
              {TERMS.map((t) => (
                <div key={t.term}><dt className="font-semibold text-slate-800">{t.term}</dt><dd className="text-slate-600">{t.meaning}</dd></div>
              ))}
            </dl>
          </details>
          <Note>Deadline {formatDateTime(base.time.deadlineAt)} ({base.time.remainingDays} days, elapsed UTC time). Evidence: {base.evidence.level.toLowerCase()}{base.evidence.reasons.length > 0 ? `: ${base.evidence.reasons.join(" ")}` : "."} {options.quota.jointFeasibility.status === "NOT_ESTABLISHED" ? options.quota.jointFeasibility.message : ""}</Note>

          {options.quota.outstandingHardRequirements.length > 0 ? (
            <Card>
              <CardHeader title="Outstanding hard quota requirements" description="Only capacity recorded for a cell is applied to that cell." />
              <TableWrap label="Outstanding hard requirements" testId="recovery-hard-cells">
                <thead><tr><th className={th}>Cell</th><th className={th}>Valid / target</th><th className={th}>Projected shortfall</th><th className={th}>Status</th></tr></thead>
                <tbody>{options.quota.outstandingHardRequirements.map((c) => (
                  <tr key={c.cellId}><td className={td}>{c.label}<span className="block text-xs text-slate-500">{c.groupName}</span></td><td className={td}>{formatCount(c.validCompletes)} / {formatCount(c.target)}</td><td className={td}>{c.projectedShortfall === null ? "Not projected" : formatCount(c.projectedShortfall)}</td><td className={td}><CellStatusBadge status={c.status} /></td></tr>
                ))}</tbody>
              </TableWrap>
            </Card>
          ) : null}

          <Card>
            <CardHeader
              title="Candidate scenarios"
              description="Each option uses only recorded evidence. Projected delivery is not guaranteed, unconfirmed sample is never counted as confirmed, and approvals stay outstanding until a person obtains them."
            />
            {options.quota.outstandingHardRequirements.length > 0 ? (
              <p data-testid="candidates-quota-note" className="mx-5 mt-4 rounded-md bg-slate-50 px-3 py-2 text-xs text-slate-600">
                Each option is checked twice: the total sample and every mandatory quota cell on its own. Covering the total does not cover a quota cell, and meeting each cell&rsquo;s own target does not establish that all cells can be met together.
              </p>
            ) : null}
            <ul data-testid="candidates" className="grid grid-cols-1 gap-3 p-5 lg:grid-cols-2">
              {options.candidates.map((c) => (
                <li key={c.candidateId} data-testid={`candidate-${c.candidateId}`} data-outcome={c.result.outcome.status} className="flex flex-col gap-2 rounded-lg border border-slate-200 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-navy-900">{c.title}</h3>
                    <OutcomeBadge status={c.result.outcome.status} conditions={c.result.outcome.conditions} />
                  </div>
                  {c.result.outcome.conditions.length > 0 ? <p data-testid={`candidate-conditions-${c.candidateId}`} className="text-xs font-medium text-amber-900">Needs: {c.result.outcome.conditions.map((x) => x.code.toLowerCase().replaceAll("_", " ")).join(" + ")}</p> : null}
                  <p data-testid={`candidate-plain-${c.candidateId}`} className="text-xs text-slate-700">{PLAIN_CANDIDATE[c.candidateId] ?? c.description}</p>
                  <ShortfallSummary result={c.result} testId={`candidate-shortfall-${c.candidateId}`} compact />
                  <dl className="grid grid-cols-2 gap-2 text-xs">
                    <div><dt className="text-slate-500">Projected total (confirmed sample)</dt><dd className="font-semibold text-navy-900">{formatCount(c.result.aggregate.scenarioProjectedNetConfirmed)}</dd></div>
                    <div><dt className="text-slate-500">Incremental cost</dt><dd className="font-semibold text-navy-900">{c.result.cost.totalCost !== null ? formatMoney(c.result.cost.totalCost, c.result.cost.currency) : COST_LABEL[c.result.cost.status]}</dd></div>
                  </dl>
                  <details className="text-[11px] text-slate-500">
                    <summary className="cursor-pointer select-none">How this option is worked out</summary>
                    <p className="mt-1">{c.description}</p>
                  </details>
                  {c.gap ? <p className="text-xs text-red-800">Gap after every recorded option: {formatCount(c.gap.aggregateShortfall)} in total{c.gap.hardCellsShort.length > 0 ? `; ${c.gap.hardCellsShort.map((g) => `${g.label} ${g.shortfall}`).join(", ")}` : ""}.</p> : null}
                  {c.scenario ? <Link href={`${href}?${paramsFromActions(c.scenario.actions, options.context.revision)}`} data-testid={`load-${c.candidateId}`} className="self-start text-xs font-semibold text-teal-700 hover:text-teal-800">Load into the simulator</Link> : null}
                </li>
              ))}
            </ul>
            <details className="border-t border-slate-100 px-5 py-3 text-xs text-slate-500">
              <summary className="cursor-pointer select-none">How the options are chosen and ordered</summary>
              <p className="mt-1">{options.candidateOrdering}</p>
            </details>
          </Card>

          <Card>
            <CardHeader title="Build a scenario" description="Choose recorded commitments, requests, a hypothetical extension or relaxation, and a budget. The backend validates and simulates; nothing is calculated in the browser." />
            {/* Keyed on the query so that loading a candidate re-applies every field's value. */}
            <ScenarioForm key={JSON.stringify(query)} options={options} params={query} />
          </Card>

          {sim.kind === "ok" ? (
            <SimulationResult
              sim={sim.sim}
              cellNames={quotaCellNames([], options.quotaCells)}
              jointNote={options.quota.jointFeasibility.status === "NOT_ESTABLISHED" ? options.quota.jointFeasibility.message : "Meeting each quota cell's own target does not by itself establish that all cells can be met together."}
            />
          ) : null}
          {sim.kind === "refused" ? (
            <div role="alert" data-testid="scenario-refused" data-code={sim.code} className="rounded-xl border border-orange-200 bg-orange-50 p-5">
              <h2 className="text-sm font-semibold text-orange-900">The scenario was not simulated</h2>
              <p className="mt-1 text-sm text-orange-900">{sim.message}</p>
              {sim.problems.length > 0 ? <ul className="mt-2 list-disc pl-5 text-sm text-orange-900">{sim.problems.map((p, i) => <li key={i}><span className="font-mono text-xs">{p.field}</span>: {p.message}</li>)}</ul> : null}
            </div>
          ) : null}
          {sim.kind === "error" ? <ErrorPanel error={sim.error} /> : null}
        </>
      )}
    </ProjectFrame>
  );
}
