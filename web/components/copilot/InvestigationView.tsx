// The result of one investigation, rendered from the validated response.
//
// Everything shown here is either evidence the application extracted from tool results, or
// content that passed validation against that evidence. Model text is rendered as plain
// text by React; no HTML from a model or from stored data is ever injected.

import {
  Bot, CircleAlert, CircleCheck, CircleHelp, CircleSlash, Database, FlaskConical, Info, ListChecks, ShieldCheck, ShieldQuestion, Wrench,
} from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { OutcomeBadge, SeverityBadge, severityBar } from "@/components/analytics/common";
import { Card, CardHeader } from "@/components/ui";
import { formatCount, formatDateTime, formatMoney, UNKNOWN } from "@/lib/format";
import type { Basis, EvidenceItem, EvidenceValue, InvestigationResponse, RecoveryOptionView, ToolInvocation } from "@/lib/copilot/types";
import type { OutcomeStatus } from "@/lib/schemas";

const BASIS: Record<Basis, { label: string; className: string }> = {
  OBSERVED: { label: "Observed fact", className: "bg-emerald-50 text-emerald-900" },
  RECORDED: { label: "Recorded", className: "bg-emerald-50 text-emerald-900" },
  CALCULATED: { label: "Deterministic calculation", className: "bg-sky-50 text-sky-900" },
  PROJECTION: { label: "Conditional projection", className: "bg-violet-50 text-violet-900" },
  HYPOTHESIS: { label: "Hypothesis", className: "bg-amber-50 text-amber-900" },
  MISSING_DATA: { label: "Missing information", className: "bg-slate-100 text-slate-700" },
};

export function BasisTag({ basis }: { basis: Basis }) {
  return <span data-basis={basis} className={`whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] font-medium ${BASIS[basis].className}`}>{BASIS[basis].label}</span>;
}

const ASSESSMENT_LABEL: Record<InvestigationResponse["assessment"], string> = {
  ON_TRACK: "On track", WATCH: "Watch", AT_RISK: "At risk", CRITICAL: "Critical", INSUFFICIENT_DATA: "Insufficient data", NOT_APPLICABLE: "Not applicable",
};

const RECOMMENDATION: Record<RecoveryOptionView["recommendation"], { label: string; className: string }> = {
  RECOMMEND: { label: "Supported by the evidence", className: "bg-emerald-50 text-emerald-900 ring-emerald-200" },
  RECOMMEND_CONDITIONAL: { label: "Conditional: needs the conditions below", className: "bg-violet-50 text-violet-900 ring-violet-200" },
  CONSIDER: { label: "To consider: not recommended as it stands", className: "bg-amber-50 text-amber-900 ring-amber-200" },
  NEEDS_EVIDENCE: { label: "Needs more evidence", className: "bg-slate-100 text-slate-700 ring-slate-300" },
  NOT_RECOMMENDED: { label: "Does not close the gap", className: "bg-red-50 text-red-800 ring-red-200" },
};

const showValue = (value: EvidenceValue, unit: string | null): string => {
  if (value === null) return "Not reported";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number") return unit === "%" ? `${value}%` : `${formatCount(value)}${unit ? ` ${unit}` : ""}`;
  return unit && unit !== "UTC" ? `${value} ${unit}` : value;
};

function EvidenceChips({ refs, evidence }: { refs: string[]; evidence: EvidenceItem[] }) {
  if (refs.length === 0) return null;
  return (
    <span className="flex flex-wrap gap-1">
      {refs.map((ref) => {
        const item = evidence.find((e) => e.ref === ref);
        return (
          <a key={ref} href={`#evidence-${ref}`} data-testid="evidence-chip" data-ref={ref} title={item ? `${item.label}: ${showValue(item.value, item.unit)} (${item.tool})` : ref}
            className="rounded border border-slate-300 bg-white px-1.5 py-0.5 font-mono text-[11px] text-teal-800 hover:border-teal-600 hover:bg-teal-50">
            {ref}
          </a>
        );
      })}
    </span>
  );
}

function ModeBanner({ r }: { r: InvestigationResponse }) {
  const mock = r.mode === "mock";
  return (
    <div data-testid="copilot-mode-banner" data-mode={r.mode} className={`flex flex-wrap items-start gap-x-3 gap-y-1 rounded-lg border px-3 py-2 text-xs ${mock ? "border-indigo-200 bg-indigo-50 text-indigo-900" : "border-teal-200 bg-teal-50 text-teal-900"}`}>
      <span className="inline-flex items-center gap-1.5 font-semibold">
        {mock ? <FlaskConical aria-hidden className="size-3.5" /> : <Bot aria-hidden className="size-3.5" />}
        {mock ? "Mock mode" : `Live AI mode · ${r.modelId}`}
      </span>
      <span className="min-w-0 flex-1">
        {mock
          ? "No language model was called. A deterministic planner ran the real fieldwork tools and filled fixed templates from their results. This is not model reasoning."
          : "A language model planned the tool calls and wrote the text. Every statement was validated against the tool evidence below before it was shown."}
      </span>
      <span data-testid="copilot-real-mcp" className="inline-flex items-center gap-1.5 font-semibold"><Database aria-hidden className="size-3.5" />Real native MCP tool calls: {r.tools.filter((t) => t.status === "OK" && !t.cached).length}</span>
    </div>
  );
}

function Findings({ r }: { r: InvestigationResponse }) {
  if (r.findings.length === 0) return <p data-testid="copilot-findings-empty" className="text-sm text-slate-500">No evidence-backed finding could be produced.</p>;
  return (
    <ul data-testid="copilot-findings" className="flex flex-col gap-2">
      {r.findings.map((f) => (
        <li key={f.id} data-testid="copilot-finding" data-basis={f.basis} data-severity={f.severity} className={`rounded-lg border border-slate-200 border-l-4 bg-white px-3 py-2.5 ${severityBar(f.severity)}`}>
          <div className="flex flex-wrap items-center gap-2">
            <SeverityBadge severity={f.severity} />
            <BasisTag basis={f.basis} />
            <h3 className="text-sm font-semibold text-slate-900">{f.title}</h3>
          </div>
          <p data-testid="finding-statement" className="mt-1.5 text-sm text-slate-800">{f.statement}</p>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <span>Evidence</span>
            <EvidenceChips refs={f.evidenceRefs} evidence={r.evidence} />
          </div>
        </li>
      ))}
    </ul>
  );
}

function Figure({ label, value, testId }: { label: string; value: ReactNode; testId?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] font-medium uppercase tracking-wide text-slate-500">{label}</dt>
      <dd data-testid={testId} className="text-sm font-semibold text-navy-900">{value}</dd>
    </div>
  );
}

function RecoveryOption({ o }: { o: RecoveryOptionView }) {
  const rec = RECOMMENDATION[o.recommendation];
  const count = (value: number | null) => (value === null ? UNKNOWN : formatCount(value));
  return (
    <li data-testid="recovery-option" data-status={o.status} data-recommendation={o.recommendation} data-simulation={o.simulationRef} data-candidate={o.candidateId ?? ""} className="rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-slate-900">{o.title}</h3>
          <p className="mt-0.5 text-xs text-slate-500">Deterministic simulation <a href={`#tool-${o.simulationRef}`} className="font-mono text-teal-800 hover:underline">{o.simulationRef}</a> · simulation only, nothing is changed</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <OutcomeBadge status={o.status as OutcomeStatus} conditions={o.conditions} />
          <span data-testid="option-recommendation" className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ring-inset ${rec.className}`}>{rec.label}</span>
        </div>
      </div>
      <p data-testid="option-rationale" className="mt-2 text-sm text-slate-800">{o.rationale}</p>
      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
        <Figure label="Net valid now" value={`${count(o.figures.netValidCompletes)} of ${formatCount(o.figures.targetSample)}`} testId="option-net-valid" />
        <Figure label="Baseline at scenario deadline" value={count(o.figures.baselineProjectedNet)} testId="option-baseline" />
        <Figure label="Confirmed incremental capacity" value={formatCount(o.figures.confirmedAdditional)} testId="option-confirmed-capacity" />
        <Figure label="Remaining shortfall (confirmed)" value={count(o.figures.remainingShortfallConfirmed)} testId="option-remaining-shortfall" />
        <Figure label="Conditional capacity" value={formatCount(o.figures.conditionalAdditional)} />
        <Figure label="Remaining shortfall (conditional)" value={count(o.figures.remainingShortfallConditional)} />
        <Figure label="Incremental cost" value={o.cost.status === "KNOWN" ? formatMoney(o.cost.totalCost, o.cost.currency) : o.cost.status === "NONE" ? "None" : "Not fully known"} testId="option-cost" />
        <Figure label="Budget" value={o.budget.status.replaceAll("_", " ").toLowerCase()} testId="option-budget" />
        {o.deadline.hypotheticalExtension ? <Figure label="Hypothetical extension" value={`${o.deadline.extensionHours} h, to ${formatDateTime(o.deadline.scenarioDeadlineAt)}`} testId="option-extension" /> : null}
        <Figure label="Hard quota coverage" value={o.quotaStatus.replaceAll("_", " ").toLowerCase()} testId="option-quota" />
      </dl>
      {o.conditions.length > 0 ? (
        <div className="mt-3">
          <p className="text-xs font-semibold text-slate-800">Outstanding conditions (all must be met)</p>
          <ul className="mt-1 flex flex-col gap-1">
            {o.conditions.map((c) => (
              <li key={c.code} data-testid="option-condition" data-code={c.code} className="flex items-start gap-1.5 text-xs text-slate-700"><ShieldQuestion aria-hidden className="mt-0.5 size-3.5 shrink-0 text-violet-700" />{c.message}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {o.approvals.length > 0 ? (
        <div className="mt-3">
          <p className="text-xs font-semibold text-slate-800">External approvals this would need (none has been given)</p>
          <ul className="mt-1 flex flex-col gap-1">
            {o.approvals.map((a) => <li key={`${a.kind}-${a.code}-${a.message}`} data-testid="option-approval" data-kind={a.kind} className="text-xs text-slate-700"><span className="font-semibold">{a.kind.toLowerCase()}:</span> {a.message}</li>)}
          </ul>
        </div>
      ) : null}
      {o.uncertainties.length > 0 || o.issues.length > 0 ? (
        <div className="mt-3">
          <p className="text-xs font-semibold text-slate-800">Unresolved uncertainties and issues</p>
          <ul className="mt-1 flex flex-col gap-1">
            {o.uncertainties.map((u) => <li key={`${u.code}-${u.message}`} data-testid="option-uncertainty" data-code={u.code} className="flex items-start gap-1.5 text-xs text-slate-700"><CircleHelp aria-hidden className="mt-0.5 size-3.5 shrink-0 text-amber-700" />{u.message}</li>)}
            {o.issues.map((i) => <li key={`${i.code}-${i.message}`} data-testid="option-issue" data-code={i.code} className="flex items-start gap-1.5 text-xs text-slate-700"><CircleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0 text-red-700" />{i.message}</li>)}
          </ul>
        </div>
      ) : null}
      <details className="mt-3 text-xs text-slate-600">
        <summary className="cursor-pointer font-medium text-slate-700">Limits of this simulation</summary>
        <ul className="mt-1 list-disc pl-5">{o.limitations.map((l) => <li key={l} data-testid="option-limitation">{l}</li>)}</ul>
      </details>
      {o.href ? <Link href={o.href} className="mt-3 inline-block text-xs font-semibold text-teal-700 hover:text-teal-800">Open the recovery simulator for this project</Link> : null}
    </li>
  );
}

const STATUS_TEXT: Record<ToolInvocation["status"], string> = {
  OK: "Completed", BACKEND_ERROR: "Backend refused", DENIED: "Denied", INVALID_ARGUMENTS: "Arguments refused", OUT_OF_SCOPE: "Out of scope",
  LIMIT_REACHED: "Limit reached", TIMEOUT: "Timed out", UNAVAILABLE: "Gateway unreachable", MALFORMED_RESPONSE: "Malformed response",
};

function ToolActivity({ r }: { r: InvestigationResponse }) {
  return (
    <div data-testid="tool-activity" className="overflow-x-auto">
      <table className="w-full min-w-[640px] border-collapse text-left text-xs">
        <thead>
          <tr className="border-b border-slate-200 text-slate-500">
            <th scope="col" className="px-2 py-1.5 font-medium">Call</th>
            <th scope="col" className="px-2 py-1.5 font-medium">What the application did</th>
            <th scope="col" className="px-2 py-1.5 font-medium">Native MCP tool</th>
            <th scope="col" className="px-2 py-1.5 font-medium">Arguments</th>
            <th scope="col" className="px-2 py-1.5 font-medium">Result</th>
            <th scope="col" className="px-2 py-1.5 text-right font-medium">Time</th>
            <th scope="col" className="px-2 py-1.5 text-right font-medium">Revision</th>
          </tr>
        </thead>
        <tbody>
          {r.tools.map((t) => (
            <tr key={t.invocationId} id={`tool-${t.invocationId}`} data-testid="tool-event" data-tool={t.tool} data-status={t.status} data-cached={t.cached} className="border-b border-slate-100 align-top">
              <td className="px-2 py-1.5 font-mono text-slate-700">{t.invocationId}</td>
              <td className="px-2 py-1.5 text-slate-900">{t.activity}</td>
              <td className="px-2 py-1.5 font-mono text-slate-700">{t.tool}</td>
              <td className="max-w-[260px] px-2 py-1.5 text-slate-600">{t.argumentSummary}</td>
              <td className="px-2 py-1.5">
                <span className={`inline-flex items-center gap-1 font-medium ${t.status === "OK" ? "text-emerald-800" : "text-amber-900"}`}>
                  {t.status === "OK" ? <CircleCheck aria-hidden className="size-3.5" /> : t.status === "DENIED" ? <CircleSlash aria-hidden className="size-3.5" /> : <CircleAlert aria-hidden className="size-3.5" />}
                  {STATUS_TEXT[t.status]}{t.cached ? " (reused)" : ""}
                </span>
                {t.errorMessage ? <p className="mt-0.5 text-slate-600">{t.errorMessage}</p> : null}
              </td>
              <td className="px-2 py-1.5 text-right text-slate-600">{t.durationMs} ms</td>
              <td className="px-2 py-1.5 text-right text-slate-600">{t.revision ?? UNKNOWN}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const TOOL_VIEW: Record<string, string> = {
  getProjectDetails: "", getProjectPerformance: "", getDeliveryForecast: "", getSurveyPerformance: "/performance", getQuotaIntelligence: "/quotas",
  getVendorIntelligence: "/vendors", getQualityIntelligence: "/quality", getRecoveryOptions: "/recovery", simulateRecoveryScenario: "/recovery",
};

function EvidenceExplorer({ r }: { r: InvestigationResponse }) {
  const used = new Set([...r.findings.flatMap((f) => f.evidenceRefs), ...r.nextSteps.flatMap((s) => s.evidenceRefs), ...r.proposals.flatMap((p) => p.evidenceRefs), ...r.drafts.flatMap((d) => d.evidenceRefs)]);
  const groups = r.tools.filter((t) => t.status === "OK" && !t.cached);
  return (
    <div data-testid="evidence-explorer" className="flex flex-col gap-3">
      {groups.map((t) => {
        const items = r.evidence.filter((e) => e.invocationId === t.invocationId);
        const page = t.projectId && TOOL_VIEW[t.tool] !== undefined ? `/projects/${t.projectId}${TOOL_VIEW[t.tool]}` : t.tool === "getPortfolioIntelligence" ? "/projects" : t.tool === "getVendorIntelligence" ? "/vendors" : null;
        const cited = items.filter((e) => used.has(e.ref)).length;
        return (
          <details key={t.invocationId} data-testid="evidence-group" data-tool={t.tool} open={cited > 0} className="rounded-lg border border-slate-200 bg-white">
            <summary className="flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-xs">
              <span className="font-mono font-semibold text-slate-800">{t.invocationId}</span>
              <span className="font-medium text-slate-900">{t.activity}</span>
              <span className="font-mono text-slate-500">{t.tool}</span>
              <span className="text-slate-500">{items.length} items · {cited} cited · revision {t.revision ?? UNKNOWN} · as of {formatDateTime(t.referenceTime)}</span>
              {page ? <Link href={page} className="font-semibold text-teal-700 hover:text-teal-800">Open the analytical view</Link> : null}
            </summary>
            <div className="overflow-x-auto border-t border-slate-100">
              <table className="w-full min-w-[720px] border-collapse text-left text-xs">
                <thead>
                  <tr className="text-slate-500">
                    <th scope="col" className="px-3 py-1.5 font-medium">Ref</th>
                    <th scope="col" className="px-3 py-1.5 font-medium">Evidence</th>
                    <th scope="col" className="px-3 py-1.5 font-medium">Value</th>
                    <th scope="col" className="px-3 py-1.5 font-medium">Kind</th>
                    <th scope="col" className="px-3 py-1.5 font-medium">Observed</th>
                    <th scope="col" className="px-3 py-1.5 font-medium">Definition and identifiers</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((e) => (
                    <tr key={e.ref} id={`evidence-${e.ref}`} data-testid="evidence-row" data-ref={e.ref} data-cited={used.has(e.ref)} className={`border-t border-slate-100 align-top target:bg-teal-50 ${used.has(e.ref) ? "" : "text-slate-500"}`}>
                      <td className="px-3 py-1.5 font-mono text-teal-800">{e.ref}</td>
                      <td className="px-3 py-1.5 text-slate-900">{e.label}{e.projectId && r.scope === "portfolio" ? <span className="ml-1 font-mono text-slate-500">{e.projectId}</span> : null}</td>
                      <td data-testid="evidence-value" className="max-w-[280px] px-3 py-1.5 font-medium text-slate-900">{showValue(e.value, e.unit)}</td>
                      <td className="px-3 py-1.5"><BasisTag basis={e.basis} /></td>
                      <td className="whitespace-nowrap px-3 py-1.5 text-slate-600">{e.observedAt ? formatDateTime(e.observedAt) : UNKNOWN}</td>
                      <td className="max-w-[320px] px-3 py-1.5 text-slate-600">
                        {e.definition}
                        {Object.entries(e.refs).length > 0 ? <span className="mt-0.5 block font-mono text-[11px] text-slate-500">{Object.entries(e.refs).map(([k, v]) => `${k}=${v}`).join(" · ")}</span> : null}
                        {e.code ? <span className="mt-0.5 block font-mono text-[11px] text-slate-500">{e.code}</span> : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        );
      })}
    </div>
  );
}

export function InvestigationView({ r, children }: { r: InvestigationResponse; children?: ReactNode }) {
  const stale = r.freshness.filter((f) => f.status === "STALE" || f.status === "NO_DATA" || f.status === "OVERDUE");
  return (
    <div
      data-testid="investigation" data-investigation-id={r.investigationId} data-status={r.status} data-mode={r.mode} data-assessment={r.assessment}
      data-validation={r.validation.status} data-abstained={r.abstained} data-consistent={r.store.consistent} className="flex flex-col gap-5"
    >
      <ModeBanner r={r} />

      {r.failure ? (
        <div role="alert" data-testid="investigation-failure" data-code={r.failure.code} className="rounded-xl border border-amber-300 bg-amber-50 p-4">
          <div className="flex items-start gap-2.5">
            <CircleAlert aria-hidden className="mt-0.5 size-5 shrink-0 text-amber-800" />
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-amber-950">{r.failure.title}</h2>
              <p className="mt-0.5 text-sm text-amber-900">{r.failure.message}</p>
              {r.status === "EVIDENCE_ONLY" ? <p className="mt-1 text-sm text-amber-900">Shown below: findings the application built directly from the tool evidence. No recovery recommendation, draft or action is offered from this investigation.</p> : null}
              {r.validation.problems.length > 0 ? (
                <ul data-testid="validation-problems" className="mt-2 list-disc pl-5 text-xs text-amber-900">
                  {r.validation.problems.slice(0, 6).map((p, i) => <li key={`${p.code}-${i}`} data-code={p.code}><span className="font-mono">{p.code}</span> · {p.message}</li>)}
                </ul>
              ) : null}
              <p className="mt-2 font-mono text-xs text-amber-800">Code: {r.failure.code}</p>
            </div>
          </div>
        </div>
      ) : null}

      {!r.store.consistent ? (
        <div role="alert" data-testid="investigation-stale" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900">
          <p className="font-semibold">The fieldwork data changed while this investigation ran</p>
          <p className="mt-0.5">Its tool results come from revisions {r.store.revisionsSeen.join(" and ")}. They are not combined into a recommendation, and no action can be prepared from it. Run the investigation again.</p>
        </div>
      ) : null}

      {r.status !== "FAILED" ? (
        <Card data-testid="investigation-summary-card">
          <CardHeader
            title={r.scope === "project" ? `${r.projectName ?? r.projectId} · ${r.projectId}` : "Portfolio investigation"}
            description={<span data-testid="investigation-question">Question: {r.question}</span>}
            action={
              <span data-testid="investigation-assessment" data-assessment={r.assessment} className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-800 ring-1 ring-inset ring-slate-300">
                {r.abstained ? <CircleHelp aria-hidden className="size-3.5" /> : <ShieldCheck aria-hidden className="size-3.5" />}
                Operational assessment: {ASSESSMENT_LABEL[r.assessment]}
              </span>
            }
          />
          <div className="flex flex-col gap-3 px-5 py-4">
            <p data-testid="investigation-summary" className="text-sm text-slate-900">{r.summary}</p>
            {r.abstained && r.abstainReason ? (
              <p data-testid="investigation-abstained" className="flex items-start gap-1.5 rounded-lg bg-slate-100 px-3 py-2 text-sm text-slate-800"><Info aria-hidden className="mt-0.5 size-4 shrink-0" />{r.abstainReason}</p>
            ) : null}
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs sm:grid-cols-4">
              <Figure label="Evidence as of" value={formatDateTime(r.store.referenceTime)} testId="investigation-reference-time" />
              <Figure label="Store revision" value={r.store.revision ?? UNKNOWN} testId="investigation-revision" />
              <Figure label="Validation" value={r.validation.status === "VALIDATED" ? "Validated against evidence" : r.validation.status === "REJECTED" ? "Draft rejected" : "Not run"} testId="investigation-validation" />
              <Figure label="Run" value={`${r.usage.toolCalls} tool calls · ${(r.durationMs / 1000).toFixed(1)} s`} testId="investigation-run" />
            </dl>
            {stale.length > 0 ? (
              <p data-testid="investigation-freshness-warning" className="text-xs font-medium text-amber-900">
                Stale or missing observations: {stale.map((f) => `${f.projectId} (${f.status.toLowerCase().replace("_", " ")}${f.ageHours !== null ? `, ${f.ageHours} h old` : ""})`).join(", ")}. A project is never treated as on track because its data is old.
              </p>
            ) : null}
          </div>
        </Card>
      ) : null}

      {r.status !== "FAILED" ? (
        <Card>
          <CardHeader title="Findings" description="Each finding states what kind of statement it is and cites the tool evidence it rests on." />
          <div className="px-5 py-4"><Findings r={r} /></div>
        </Card>
      ) : null}

      {r.recoveryOptions.length > 0 ? (
        <Card>
          <CardHeader title="Recovery options" description="Each option was evaluated by the deterministic simulator. Figures, conditions and uncertainties are the simulator's own. A favourable simulation is not a guarantee and is not an approval." />
          <ul data-testid="recovery-options" className="flex flex-col gap-3 px-5 py-4">{r.recoveryOptions.map((o) => <RecoveryOption key={o.id} o={o} />)}</ul>
        </Card>
      ) : null}

      {r.nextSteps.length > 0 || r.uncertainties.length > 0 ? (
        <div className="grid gap-5 lg:grid-cols-2">
          {r.nextSteps.length > 0 ? (
            <Card>
              <CardHeader title="Recommended next steps" description="For a person to carry out. The copilot does none of them." />
              <ul data-testid="next-steps" className="flex flex-col gap-2 px-5 py-4">
                {r.nextSteps.map((s) => (
                  <li key={s.action} data-testid="next-step" className="flex items-start gap-2 text-sm text-slate-800">
                    <ListChecks aria-hidden className="mt-0.5 size-4 shrink-0 text-teal-700" />
                    <span className="min-w-0"><span>{s.action}</span> <EvidenceChips refs={s.evidenceRefs} evidence={r.evidence} /></span>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
          {r.uncertainties.length > 0 ? (
            <Card>
              <CardHeader title="Material uncertainties" description="What the evidence does not establish." />
              <ul data-testid="uncertainties" className="flex flex-col gap-2 px-5 py-4">
                {r.uncertainties.map((u) => <li key={u} data-testid="uncertainty" className="flex items-start gap-2 text-sm text-slate-800"><CircleHelp aria-hidden className="mt-0.5 size-4 shrink-0 text-amber-700" />{u}</li>)}
              </ul>
            </Card>
          ) : null}
        </div>
      ) : null}

      {children}

      <Card>
        <CardHeader
          title="Tool activity"
          description={<span data-testid="tool-inventory">{r.inventory ? `The Gateway published ${r.inventory.discovered} tools (${r.inventory.read} read, ${r.inventory.preview} preview, ${r.inventory.mutation} mutation${r.inventory.unknown.length > 0 ? `, ${r.inventory.unknown.length} unrecognised` : ""}). The copilot was given ${r.inventory.aiExposed.length} read-only tools; every other tool is denied.` : "No tool inventory: the Gateway was not reached."}</span>}
          action={<span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600"><Wrench aria-hidden className="size-3.5" />Recorded by the application</span>}
        />
        <div className="px-3 py-3 sm:px-5">
          {r.tools.length > 0 ? <ToolActivity r={r} /> : <p data-testid="tool-activity-empty" className="text-sm text-slate-500">No tool was called.</p>}
          <p className="mt-2 text-xs text-slate-500">
            Limits of this run: {r.limits.maxToolCalls} tool calls, {r.limits.maxModelTurns} turns, {Math.round(r.limits.deadlineMs / 1000)} s. Used: {r.usage.toolCalls} tool calls, {r.usage.modelTurns} turns.
            {r.usage.totalTokens !== null ? ` Model tokens: ${r.usage.inputTokens} in, ${r.usage.outputTokens} out.` : r.mode === "mock" ? " No model tokens: no model was called." : ""}
          </p>
        </div>
      </Card>

      {r.evidence.length > 0 ? (
        <Card>
          <CardHeader title="Evidence explorer" description="Everything the tools returned for this investigation, grouped by call. Cited items are highlighted; open a group to see the rest." />
          <div className="px-3 py-3 sm:px-5"><EvidenceExplorer r={r} /></div>
        </Card>
      ) : null}
    </div>
  );
}
