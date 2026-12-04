// Mock mode: a deterministic stand-in for the language model.
//
// It calls no model and reasons about nothing. It is a fixed planner (which read-only tools to
// call for which kind of question) and a fixed composer (templates filled from the evidence
// those calls returned). It runs behind the same OpenAI Agents SDK runner, the same native
// MCP tools, the same invocation guard and the same output validation as live mode, so those
// paths are exercised without a paid call. Its output is always labelled as mock mode.
//
// Every number it writes is copied from an evidence item of the investigation. It derives no
// figure and remembers no fixture value.

import type { InvestigationSession, StoredResult } from "./guard";
import type { ActionTypeName, Basis, Draft, EvidenceItem, EvidenceValue, Scope } from "./types";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = Record<string, any>;

export type Intent =
  | "PORTFOLIO_ATTENTION" | "PORTFOLIO_DEADLINES" | "PORTFOLIO_QUOTAS" | "PORTFOLIO_VENDORS" | "PORTFOLIO_FRESHNESS"
  | "PROJECT_RISK" | "PROJECT_QUOTAS" | "PROJECT_INCIDENCE" | "PROJECT_LOI" | "PROJECT_TRAFFIC" | "PROJECT_QUALITY" | "PROJECT_VENDORS" | "PROJECT_RECOVERY";

/** Which kind of question this is, by fixed keyword rules. Unrecognised questions get the general investigation. */
export function classifyIntent(scope: Scope, question: string): Intent {
  const q = question.toLowerCase();
  const has = (pattern: RegExp) => pattern.test(q);
  if (scope === "portfolio") {
    if (has(/\bquota/)) return "PORTFOLIO_QUOTAS";
    if (has(/\bvendor|supplier|follow[- ]?up/)) return "PORTFOLIO_VENDORS";
    if (has(/\bstale|insufficient|fresh|observation|out of date|missing data/)) return "PORTFOLIO_FRESHNESS";
    if (has(/\bdeadline|miss\b|late\b/)) return "PORTFOLIO_DEADLINES";
    return "PORTFOLIO_ATTENTION";
  }
  if (has(/\breject|quality|replacement/)) return "PROJECT_QUALITY";
  if (has(/\bquota|\bcell|specification|aggregate/)) return "PROJECT_QUOTAS";
  if (has(/\bincidence|\bir\b/)) return "PROJECT_INCIDENCE";
  if (has(/\bloi\b|length of interview|interview length/)) return "PROJECT_LOI";
  if (has(/\btraffic|drop[- ]?out|terminate|screen[- ]?out|outcomes/)) return "PROJECT_TRAFFIC";
  if (has(/\brecover|extension|extend|commitment|capacity|\bcost|scenario|approval|achievable|without extending|ask the client|confirm/)) return "PROJECT_RECOVERY";
  if (has(/\bvendor|supplier/)) return "PROJECT_VENDORS";
  return "PROJECT_RISK";
}

export interface PlannedCall { tool: string; args: Record<string, string> }

const project = (tool: string, projectId: string): PlannedCall => ({ tool, args: { projectId } });

/** First round: the reads that the kind of question needs. */
export function planFirstRound(scope: Scope, projectId: string | null, intent: Intent): PlannedCall[] {
  if (scope === "portfolio" || !projectId) {
    const calls: PlannedCall[] = [{ tool: "getPortfolioIntelligence", args: { filtersJson: "{}" } }];
    if (intent === "PORTFOLIO_VENDORS") calls.push(project("getVendorIntelligence", "ALL"));
    return calls;
  }
  const calls = [project("getProjectDetails", projectId), project("getProjectPerformance", projectId), project("getDeliveryForecast", projectId)];
  const add = (...tools: string[]) => { for (const tool of tools) calls.push(project(tool, projectId)); };
  if (intent === "PROJECT_QUOTAS") add("getQuotaIntelligence", "getRecoveryOptions");
  else if (intent === "PROJECT_INCIDENCE" || intent === "PROJECT_LOI" || intent === "PROJECT_TRAFFIC") add("getSurveyPerformance");
  else if (intent === "PROJECT_QUALITY") add("getQualityIntelligence", "getVendorIntelligence");
  else if (intent === "PROJECT_VENDORS") add("getVendorIntelligence", "getRecoveryOptions");
  else if (intent === "PROJECT_RECOVERY") add("getQuotaIntelligence", "getVendorIntelligence", "getRecoveryOptions");
  else add("getQuotaIntelligence", "getRecoveryOptions");
  return calls;
}

const SIMULATING: Intent[] = ["PROJECT_RISK", "PROJECT_RECOVERY", "PROJECT_QUOTAS", "PROJECT_VENDORS"];

/** True when the evidence gathered so far says the project's data cannot support a delivery assessment. */
function insufficientData(session: InvestigationSession): boolean {
  const values = (metric: string) => session.evidence.filter((item) => item.metric === metric).map((item) => item.value);
  return values("evidence.level").includes("INSUFFICIENT") || values("freshness.status").some((v) => v === "STALE" || v === "NO_DATA");
}

/** Second round: what the first round's results call for. */
export function planSecondRound(session: InvestigationSession, intent: Intent, budget: number): PlannedCall[] {
  const calls: PlannedCall[] = [];
  if (session.scope === "project") {
    // Candidates come from the backend's own recovery options; each is evaluated by the simulator.
    // With stale or insufficient observations nothing is simulated: the answer is to get current data.
    if (!SIMULATING.includes(intent) || insufficientData(session)) return calls;
    for (const options of session.resultsOf("getRecoveryOptions")) {
      if (options.data.applicable === false) continue;
      for (const candidate of (options.digest.candidates ?? []) as Json[]) {
        if (!candidate.scenario) continue;
        calls.push({ tool: "simulateRecoveryScenario", args: { scenarioJson: JSON.stringify(candidate.scenario) } });
      }
    }
    return calls.slice(0, Math.max(0, Math.min(budget, 5)));
  }
  const portfolio = session.resultsOf("getPortfolioIntelligence")[0];
  if (!portfolio) return calls;
  const rows: Json[] = Array.isArray(portfolio.data.projects) ? portfolio.data.projects : [];
  if (intent === "PORTFOLIO_QUOTAS") {
    const ids: string[] = [...new Set<string>(portfolio.data.kpis?.criticalQuotaCells?.projectIds ?? [])];
    const flagged = rows.filter((p) => (p.hardQuotaCellsFlagged ?? 0) > 0 && !ids.includes(p.projectId)).map((p) => String(p.projectId));
    for (const id of [...ids, ...flagged].slice(0, 3)) calls.push(project("getQuotaIntelligence", id));
  } else if (intent === "PORTFOLIO_ATTENTION" || intent === "PORTFOLIO_DEADLINES") {
    const urgent = rows.filter((p) => ["CRITICAL", "AT_RISK"].includes(p.riskLevel)).slice(0, 3);
    for (const p of urgent) calls.push(project("getDeliveryForecast", String(p.projectId)));
  }
  return calls.slice(0, Math.max(0, budget));
}

// ---------------------------------------------------------------------------------------
// Composition
// ---------------------------------------------------------------------------------------

type Finding = Draft["findings"][number];
type Severity = Finding["severity"];

const SEVERITY_ORDER: Severity[] = ["CRITICAL", "AT_RISK", "WATCH", "INFO"];
const severityOf = (value: string | null): Severity => (SEVERITY_ORDER.includes(value as Severity) ? (value as Severity) : "INFO");
const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const show = (value: EvidenceValue) => (value === null ? "not reported" : String(value));

class Evidence {
  constructor(private readonly session: InvestigationSession) {}
  /** The first item with this metric from this tool (and project, when given). */
  of(tool: string, metric: string, projectId?: string | null): EvidenceItem | undefined {
    return this.session.evidence.find((item) => item.tool === tool && item.metric === metric && (projectId === undefined || item.projectId === projectId));
  }
  any(metric: string, tools: string[]): EvidenceItem | undefined {
    for (const tool of tools) { const item = this.of(tool, metric); if (item) return item; }
    return undefined;
  }
  signals(tools?: string[]): EvidenceItem[] {
    return this.session.evidence.filter((item) => item.kind === "SIGNAL" && (!tools || tools.includes(item.tool)));
  }
  all(tool: string, metric: string): EvidenceItem[] {
    return this.session.evidence.filter((item) => item.tool === tool && item.metric === metric);
  }
}

/** A finding whose every figure is tied to the evidence item it was read from. */
function finding(title: string, statement: string, basis: Basis, severity: Severity, items: Array<EvidenceItem | undefined>): Finding | null {
  const cited = items.filter((item): item is EvidenceItem => Boolean(item)).slice(0, 8);
  if (cited.length === 0) return null;
  return {
    title: clip(title, 140), statement: clip(statement, 600), basis, severity,
    evidenceRefs: cited.map((item) => item.ref),
    facts: cited.filter((item) => item.kind === "FACT").map((item) => ({ evidenceRef: item.ref, value: item.value })),
  };
}

const signalFinding = (item: EvidenceItem, prefix = ""): Finding => ({
  title: clip(`${prefix}${item.label.charAt(0).toUpperCase()}${item.label.slice(1)}`, 140),
  statement: clip(String(item.value), 600),
  basis: item.basis, severity: severityOf(item.severity), evidenceRefs: [item.ref], facts: [],
});

const RISK_ASSESSMENT: Record<string, Draft["assessment"]> = {
  CRITICAL: "CRITICAL", AT_RISK: "AT_RISK", WATCH: "WATCH", ON_TRACK: "ON_TRACK", INSUFFICIENT_DATA: "INSUFFICIENT_DATA",
  SOFT_LAUNCH_REVIEW: "WATCH", COMPLETED: "NOT_APPLICABLE",
};
const RISK_WORDS: Record<string, string> = {
  CRITICAL: "Critical", AT_RISK: "At risk", WATCH: "Watch", ON_TRACK: "On track", INSUFFICIENT_DATA: "Insufficient data", SOFT_LAUNCH_REVIEW: "Soft launch review", COMPLETED: "Completed",
};
const OUTCOME_WORDS: Record<string, string> = {
  FEASIBLE: "feasible within its recorded assumptions", FEASIBLE_PENDING_BUDGET: "covered for delivery with the budget not confirmed",
  FEASIBLE_IF_APPROVED: "feasible only if approved", CONDITIONAL: "conditional", INDETERMINATE: "indeterminate on the recorded evidence",
  INFEASIBLE: "not enough to close the gap", CONSTRAINT_VIOLATION: "in breach of a recorded constraint", NOT_APPLICABLE: "not applicable",
};
const CONDITION_WORDS: Record<string, string> = {
  CLIENT_APPROVAL: "client approval", BUDGET_CONFIRMATION: "budget confirmation", CAPACITY_CONFIRMATION: "written confirmation of capacity",
  NON_OVERLAP_EVIDENCE: "evidence that one vendor's overlapping commitments are different respondents",
};

const STANDING_LIMITS = {
  baseline: "The baseline is an illustrative constant-pace estimate, not a forecast. Vendor capacity is never part of it.",
  vendors: "Capacity from different vendors is treated as additive; the recorded data does not establish that their respondents are distinct.",
  quota: "Quota groups that are not mutually exclusive are interpreted conservatively, and joint quota feasibility is never inferred from marginal counts.",
  heuristic: "Candidate scenarios are generated by fixed, greedy rules. They are heuristics to evaluate, not globally optimal plans.",
  conditional: "A simulated outcome is a conditional projection. It is not a commitment, and conditional delivery is not guaranteed delivery.",
};

interface OptionPlan { stored: StoredResult; title: string; recommendation: Draft["recoveryOptions"][number]["recommendation"]; rationale: string; closes: boolean }

function planOptions(session: InvestigationSession): OptionPlan[] {
  const candidates: Json[] = session.resultsOf("getRecoveryOptions").flatMap((r) => (Array.isArray(r.digest.candidates) ? r.digest.candidates : []));
  const same = (a: unknown, b: unknown) => {
    const strip = (s: unknown) => { const { expectedRevision: _e, label: _l, ...rest } = (s ?? {}) as Json; return JSON.stringify(Object.keys(rest).sort().map((k) => [k, rest[k]])); };
    return strip(a) === strip(b);
  };
  let conditionalGiven = false;
  return session.resultsOf("simulateRecoveryScenario").slice(0, 5).map((stored) => {
    const d = stored.data;
    const status = String(d.outcome?.status);
    const conditions: string[] = (d.outcome?.conditions ?? []).map((c: Json) => String(c.code));
    const uncertain = (d.uncertainties ?? []).length > 0;
    const candidate = candidates.find((c) => c.scenario && same(c.scenario, stored.args));
    const closes = ["FEASIBLE", "FEASIBLE_PENDING_BUDGET", "FEASIBLE_IF_APPROVED", "CONDITIONAL"].includes(status);
    let recommendation: OptionPlan["recommendation"];
    if (["INFEASIBLE", "CONSTRAINT_VIOLATION", "NOT_APPLICABLE"].includes(status)) recommendation = "NOT_RECOMMENDED";
    else if (status === "INDETERMINATE") recommendation = "NEEDS_EVIDENCE";
    else if (status === "FEASIBLE" && conditions.length === 0 && !uncertain && session.consistent) recommendation = "RECOMMEND";
    else if (!uncertain && status !== "CONDITIONAL" && !conditionalGiven) { recommendation = "RECOMMEND_CONDITIONAL"; conditionalGiven = true; }
    else recommendation = "CONSIDER";
    const a: Json = d.aggregate ?? {};
    const parts: string[] = [];
    parts.push(`Deterministic simulation result: ${status}.`);
    // The simulator's own reason comes first: the status alone does not say why.
    const reasons: string[] = (d.outcome?.reasons ?? []).map((r: unknown) => String(r));
    if (reasons.length > 0) parts.push(reasons[0]);
    if (d.quota?.status && !["NO_HARD_QUOTAS", "COVERED_BY_CONFIRMED"].includes(String(d.quota.status))) parts.push(`Hard quota coverage in this scenario: ${String(d.quota.status)}.`);
    if (a.remainingShortfallConfirmed !== null && a.remainingShortfallConfirmed !== undefined) {
      parts.push(`Counting ${a.confirmedAdditional} confirmed incremental completes, the remaining shortfall against the total target is ${a.remainingShortfallConfirmed}${a.remainingShortfallConditional !== a.remainingShortfallConfirmed && a.remainingShortfallConditional !== null ? ` (${a.remainingShortfallConditional} if conditional capacity is also delivered)` : ""}.`);
    }
    if (d.deadline?.hypotheticalExtension) parts.push(`It assumes a hypothetical ${d.deadline.extensionHours}-hour deadline extension, which only the client can approve.`);
    if (d.cost?.status === "KNOWN" && d.cost.totalCost !== null) parts.push(`Known incremental cost: ${d.cost.currency} ${d.cost.totalCost}; budget status ${d.budget?.status}.`);
    else if (d.cost?.status && d.cost.status !== "NONE" && d.cost.status !== "KNOWN") parts.push("The incremental cost is not fully known, and unknown cost is not zero.");
    if (conditions.length > 0) parts.push(`Outstanding before it could be relied on: ${conditions.join(", ")}.`);
    if (uncertain) parts.push("The simulation reports unresolved uncertainties, listed with this option.");
    return { stored, title: clip(candidate ? String(candidate.title) : "Simulated scenario", 140), recommendation, rationale: clip(parts.join(" "), 600), closes };
  });
}

function composeProject(session: InvestigationSession, intent: Intent, evidenceOnly: boolean): Draft {
  const ev = new Evidence(session);
  const P = "getProjectPerformance";
  const F = "getDeliveryForecast";
  const findings: Finding[] = [];
  const push = (item: Finding | null) => { if (item && findings.length < 10) findings.push(item); };
  const name = ev.of("getProjectDetails", "project.projectName");
  const insufficient = insufficientData(session);
  const risk = ev.of(P, "risk.level");

  // Delivery position, pace and the baseline projection: read, never derived.
  const nv = ev.any("observed.netValidCompletes", [P, F]);
  const target = ev.any("observed.targetSample", [P, F]);
  const remaining = ev.any("observed.remainingSample", [P, F]);
  const completion = ev.of(P, "observed.completionPct");
  if (nv && target && nv.value !== null) {
    push(finding("Delivery position", `Net valid completes are ${show(nv.value)} of ${show(target.value)}${completion && completion.value !== null ? ` (${show(completion.value)}% complete)` : ""}${remaining && remaining.value !== null ? `, with ${show(remaining.value)} still to deliver` : ""}. Net valid is gross completes minus confirmed rejections.`, "CALCULATED", "INFO", [nv, target, completion, remaining]));
  }
  const required = ev.any("pace.requiredPerDay", [P, F]);
  const observed = ev.any("pace.observedPerDay", [P, F]);
  const days = ev.any("schedule.remainingDays", [P]) ?? ev.of(F, "time.remainingDays");
  if (required && observed && required.value !== null && observed.value !== null && !insufficient) {
    const behind = typeof required.value === "number" && typeof observed.value === "number" && observed.value < required.value;
    push(finding("Pace against the deadline", `The observed pace is ${show(observed.value)} net valid completes per day against ${show(required.value)} per day required${days && days.value !== null ? `, with ${show(days.value)} days to the fieldwork deadline` : ""}.`, "CALCULATED", behind ? severityOf(risk?.value === "CRITICAL" ? "CRITICAL" : "AT_RISK") : "INFO", [observed, required, days]));
  }
  const projected = ev.of(F, "baseline.rawProjectedNetAtDeadline") ?? ev.of(P, "projection.projectedNetAtDeadline");
  const shortfall = ev.of(F, "baseline.projectedShortfall") ?? ev.of(P, "projection.projectedShortfall");
  const level = ev.of(F, "evidence.level");
  const freshness = ev.any("freshness.status", [P, F]);
  if (projected && shortfall && projected.value !== null && shortfall.value !== null) {
    push(finding("Baseline projection", `At the observed pace the baseline projects ${show(projected.value)} net valid completes at the deadline, a shortfall of ${show(shortfall.value)} against the target. This is an illustrative constant-pace estimate, not a forecast, and it includes no vendor capacity.`, "PROJECTION", typeof shortfall.value === "number" && shortfall.value > 0 ? severityOf(String(risk?.value) === "CRITICAL" ? "CRITICAL" : "AT_RISK") : "INFO", [projected, shortfall]));
  } else if (level || freshness) {
    push(finding("No delivery projection is available", `No baseline projection is made for this project${level?.definition ? `: ${level.definition}` : freshness?.definition ? `: ${freshness.definition}` : "."} Delivery and recovery feasibility cannot be assessed from the current evidence.`, "MISSING_DATA", "WATCH", [level, freshness, projected, shortfall]));
  }

  // What the question is about.
  if (intent === "PROJECT_QUOTAS" || intent === "PROJECT_RISK" || intent === "PROJECT_RECOVERY") {
    const Q = "getQuotaIntelligence";
    const hard = ev.of(Q, "summary.hardCells");
    const unmet = ev.of(Q, "summary.hardCellsUnmet");
    const joint = ev.of(Q, "jointFeasibility.status") ?? ev.of(F, "quota.jointFeasibility.status");
    if (hard && unmet && typeof hard.value === "number" && hard.value > 0) {
      push(finding("Aggregate delivery is not delivery against the specification", `${show(unmet.value)} of ${show(hard.value)} hard quota cells are not yet met${nv && target ? ` while the total stands at ${show(nv.value)} of ${show(target.value)}` : ""}. Reaching the total sample would not by itself deliver the mandatory quota requirements, and capacity recorded for the whole project cannot be assumed to fill a particular cell.`, "CALCULATED", typeof unmet.value === "number" && unmet.value > 0 ? "AT_RISK" : "INFO", [unmet, hard, nv, target]));
    }
    if (joint && joint.value !== null && joint.value !== "NOT_APPLICABLE") {
      push(finding("Joint quota feasibility", `Joint feasibility across quota groups is ${show(joint.value)}${joint.definition ? `: ${joint.definition}` : "."}`, joint.value === "OBSERVED" ? "OBSERVED" : "MISSING_DATA", joint.value === "NOT_ESTABLISHED" ? "WATCH" : "INFO", [joint]));
    }
    if (intent === "PROJECT_QUOTAS") {
      const cells = ev.all(Q, "cell.projectedShortfall").filter((item) => typeof item.value === "number" && item.value > 0).slice(0, 3);
      for (const cell of cells) {
        const id = cell.refs.quotaCellId;
        const valid = session.evidence.find((item) => item.tool === Q && item.metric === "cell.validCompletes" && item.refs.quotaCellId === id);
        const cellTarget = session.evidence.find((item) => item.tool === Q && item.metric === "cell.target" && item.refs.quotaCellId === id);
        push(finding(clip(cell.label.replace(": baseline projected shortfall", ""), 120), `This hard cell has ${show(valid?.value ?? null)} of ${show(cellTarget?.value ?? null)} valid completes and a baseline projected shortfall of ${show(cell.value)} at the deadline (illustrative, at the cell's recent pace).`, "PROJECTION", "AT_RISK", [valid, cellTarget, cell]));
      }
    }
  }
  if (intent === "PROJECT_INCIDENCE" || intent === "PROJECT_TRAFFIC") {
    const S = "getSurveyPerformance";
    const recent = ev.of(S, "incidence.recent.pct");
    const cumulative = ev.of(S, "incidence.cumulative.pct");
    const expected = ev.of(S, "incidence.expectedPct");
    const compatible = ev.of(S, "incidence.comparability.compatible");
    if (cumulative && expected) {
      push(finding("Incidence against expectation", `Cumulative incidence is ${show(cumulative.value)}%${recent && recent.value !== null ? ` and ${show(recent.value)}% in the recent window` : ""}, against ${show(expected.value)}% expected. ${cumulative.definition ?? ""}${compatible?.value === false ? " The definition changed during fieldwork, so the values are not drawn as one trend." : ""}`.trim(), "CALCULATED", typeof cumulative.value === "number" && typeof expected.value === "number" && cumulative.value < expected.value ? "WATCH" : "INFO", [cumulative, recent, expected, compatible]));
    }
    const starts = ev.of(S, "traffic.starts");
    const conversion = ev.of(S, "conversion.pct");
    const complete = ev.of(S, "traffic.complete");
    if (intent === "PROJECT_TRAFFIC" && starts) {
      push(finding("Survey traffic outcomes", `${show(starts.value)} survey starts are recorded, with a conversion of ${show(conversion?.value ?? null)}% (gross completes over starts).${complete?.value === false ? ` Not every outcome count is reported: ${complete.definition ?? "some counts are missing"}` : ""}`, "OBSERVED", "INFO", [starts, conversion, complete]));
    }
  }
  if (intent === "PROJECT_LOI") {
    const S = "getSurveyPerformance";
    const observedLoi = ev.of(S, "loi.observedMinutes");
    const expectedLoi = ev.of(S, "loi.expectedMinutes");
    const ratio = ev.of(S, "loi.ratioToExpected");
    const above = ev.of(S, "loi.aboveTolerance");
    if (observedLoi && expectedLoi) {
      push(finding("LOI against expectation", `The observed median LOI is ${show(observedLoi.value)} minutes against ${show(expectedLoi.value)} minutes expected${ratio && ratio.value !== null ? ` (ratio ${show(ratio.value)})` : ""}. ${above?.value === true ? "This is above the provisional tolerance." : above?.value === false ? "This is within the provisional tolerance." : "Tolerance could not be assessed."}`, "OBSERVED", above?.value === true ? "WATCH" : "INFO", [observedLoi, expectedLoi, ratio, above]));
    }
  }
  if (intent === "PROJECT_QUALITY") {
    const Q = "getQualityIntelligence";
    const rate = ev.of(Q, "position.rejectionRatePct");
    const rejected = ev.of(Q, "position.confirmedRejections");
    const gross = ev.of(Q, "position.grossCompletes");
    const replacement = ev.of(Q, "position.replacementRequirement");
    const pending = ev.of(Q, "position.pendingReview");
    if (rate && rejected && gross) {
      push(finding("Quality position", `${show(rejected.value)} of ${show(gross.value)} gross completes are confirmed rejections (${show(rate.value)}%), a replacement requirement of ${show(replacement?.value ?? null)}.${pending && pending.value !== null ? ` ${show(pending.value)} completes are pending review; they are shown separately and not deducted.` : ""}`, "CALCULATED", "AT_RISK", [rejected, gross, rate, replacement, pending]));
    }
  }
  if (intent === "PROJECT_RECOVERY" || intent === "PROJECT_VENDORS" || intent === "PROJECT_RISK" || intent === "PROJECT_QUOTAS") {
    const R = "getRecoveryOptions";
    for (const eligibility of ev.all(R, "commitment.eligibility").slice(0, 4)) {
      const id = eligibility.refs.commitmentId;
      const amount = session.evidence.find((item) => item.tool === R && item.metric === "commitment.additionalValidCompletes" && item.refs.commitmentId === id);
      const status = session.evidence.find((item) => item.tool === R && item.metric === "commitment.status" && item.refs.commitmentId === id);
      const basis = session.evidence.find((item) => item.tool === R && item.metric === "commitment.capacityBasis" && item.refs.commitmentId === id);
      const label = eligibility.label.replace(": eligibility for a recovery scenario", "");
      if (eligibility.value === "CONFIRMED_ELIGIBLE") {
        push(finding(clip(`${label}: confirmed incremental capacity`, 140), `${label} is recorded as ${show(status?.value ?? null)} with capacity basis ${show(basis?.value ?? null)} for ${show(amount?.value ?? null)} additional valid completes. It can be counted in a recovery scenario; it is not part of the baseline.`, "RECORDED", "INFO", [amount, status, basis, eligibility]));
      } else if (basis?.value === "INCLUDED_IN_BASELINE") {
        push(finding(clip(`${label}: already in the baseline`, 140), `${label} is ${show(status?.value ?? null)} for ${show(amount?.value ?? null)} completes, but its capacity basis is INCLUDED_IN_BASELINE. ${eligibility.definition ?? "It is already part of the baseline projection."} It cannot be added to the projection a second time.`, "RECORDED", "WATCH", [amount, status, basis, eligibility]));
      } else {
        push(finding(clip(`${label}: not yet countable as confirmed`, 140), `${label} has status ${show(status?.value ?? null)} and capacity basis ${show(basis?.value ?? null)}${amount && amount.value !== null ? ` for ${show(amount.value)} completes` : " with no capacity figure recorded"}. Eligibility: ${show(eligibility.value)}. ${eligibility.definition ?? ""}`.trim(), "RECORDED", "WATCH", [amount, status, basis, eligibility]));
      }
    }
  }

  // Rule-based findings of the backend, most severe first, each quoted as the backend states it.
  const relevant: Record<Intent, string[]> = {
    PROJECT_RISK: [P, F, "getQuotaIntelligence"], PROJECT_RECOVERY: [P, "getQuotaIntelligence", "getVendorIntelligence"], PROJECT_QUOTAS: ["getQuotaIntelligence", P],
    PROJECT_INCIDENCE: ["getSurveyPerformance", P], PROJECT_LOI: ["getSurveyPerformance", P], PROJECT_TRAFFIC: ["getSurveyPerformance", P],
    PROJECT_QUALITY: ["getQualityIntelligence", "getVendorIntelligence", P], PROJECT_VENDORS: ["getVendorIntelligence", P],
    PORTFOLIO_ATTENTION: [], PORTFOLIO_DEADLINES: [], PORTFOLIO_QUOTAS: [], PORTFOLIO_VENDORS: [], PORTFOLIO_FRESHNESS: [],
  };
  const seen = new Set<string>();
  const signals = ev.signals(relevant[intent]).filter((item) => item.tool !== "simulateRecoveryScenario")
    .sort((a, b) => SEVERITY_ORDER.indexOf(severityOf(a.severity)) - SEVERITY_ORDER.indexOf(severityOf(b.severity)));
  for (const item of signals) {
    const key = `${item.code}|${item.value}`;
    if (seen.has(key)) continue;
    seen.add(key);
    push(signalFinding(item));
  }
  // Possible causes are hypotheses to investigate, never established causes.
  for (const result of session.resultsOf("getSurveyPerformance")) {
    for (const h of ((result.digest.hypotheses ?? []) as Json[]).slice(0, 2)) {
      const source = session.evidence.find((item) => item.kind === "SIGNAL" && item.invocationId === result.invocationId && item.code === h.code);
      if (!source || !["PROJECT_INCIDENCE", "PROJECT_LOI", "PROJECT_TRAFFIC"].includes(intent)) continue;
      push({ title: clip(`Possible causes to investigate: ${source.label}`, 140), statement: clip(`Hypotheses, not established causes: ${(h.hypotheses as string[]).join("; ")}`, 600), basis: "HYPOTHESIS", severity: "INFO", evidenceRefs: [source.ref], facts: [] });
    }
  }

  // Recovery options: only what the deterministic simulator evaluated.
  const options = evidenceOnly ? [] : planOptions(session);
  // The mock, like a model, names the simulation and gives its stance and reasoning; the application takes the result from the simulation.
  const recoveryOptions: Draft["recoveryOptions"] = options.map((o) => ({
    title: o.title, simulationRef: o.stored.invocationId, recommendation: o.recommendation, rationale: o.rationale,
  }));

  const uncertainties: string[] = [];
  const note = (text: string) => { if (!uncertainties.includes(text) && uncertainties.length < 10) uncertainties.push(clip(text, 360)); };
  for (const item of session.evidence.filter((e) => e.kind === "SIGNAL" && e.tool === "simulateRecoveryScenario")) note(String(item.value));
  if (projected && projected.value !== null) note(STANDING_LIMITS.baseline);
  if (options.length > 0) { note(STANDING_LIMITS.conditional); note(STANDING_LIMITS.heuristic); note(STANDING_LIMITS.vendors); }
  if (ev.of("getQuotaIntelligence", "summary.hardCells")?.value) note(STANDING_LIMITS.quota);
  for (const item of session.invocations.filter((i) => i.status !== "OK" && i.status !== "DENIED")) note(`Evidence unavailable: ${item.activity.toLowerCase()} (${item.errorCode}). This says nothing about the underlying figure.`);
  if (!session.consistent) note("The fieldwork data changed while this investigation ran, so its tool results come from different revisions. Run it again before acting on it.");

  const nextSteps: Draft["nextSteps"] = [];
  const step = (action: string, items: Array<EvidenceItem | undefined>) => {
    const refs = items.filter((i): i is EvidenceItem => Boolean(i)).map((i) => i.ref);
    if (refs.length > 0 && nextSteps.length < 8 && !nextSteps.some((s) => s.action === action)) nextSteps.push({ action: clip(action, 320), evidenceRefs: refs.slice(0, 6) });
  };
  if (insufficient) step("Obtain a current fieldwork observation (project snapshot and quota counts) before assessing delivery or recovery.", [freshness, level]);
  const best = options.find((o) => o.recommendation === "RECOMMEND" || o.recommendation === "RECOMMEND_CONDITIONAL") ?? options.find((o) => o.recommendation === "CONSIDER");
  if (best) {
    for (const condition of session.evidence.filter((e) => e.invocationId === best.stored.invocationId && e.metric.startsWith("condition."))) step(condition.label.replace("Outstanding condition: ", "Obtain: "), [condition]);
  }
  for (const item of signals) if (item.nextStep) step(item.nextStep, [item]);

  // Internal follow-ups to propose. The operator reviews and approves; nothing here records anything.
  const proposedActions: Draft["proposedActions"] = [];
  const propose = (actionType: ActionTypeName, description: string, items: Array<EvidenceItem | undefined>, extra: Partial<Draft["proposedActions"][number]> = {}) => {
    const refs = items.filter((i): i is EvidenceItem => Boolean(i)).map((i) => i.ref).slice(0, 8);
    if (refs.length === 0 || proposedActions.length >= 3 || proposedActions.some((p) => p.actionType === actionType)) return;
    proposedActions.push({ actionType, description: clip(description, 400), simulationRef: null, evidenceRefs: refs, vendorId: null, commitmentId: null, quotaCellId: null, completes: null, ...extra });
  };
  if (!evidenceOnly) {
    if (insufficient) {
      propose("REQUEST_UPDATED_OBSERVATIONS", "Ask the fieldwork source for a current project snapshot and quota counts; delivery and recovery cannot be assessed on the stale observations.", [freshness, level]);
    } else {
      if (best) {
        const simFacts = (metric: string) => session.evidence.find((e) => e.invocationId === best.stored.invocationId && e.metric === metric);
        const outcome = simFacts("outcome.status");
        const remainingAfter = simFacts("aggregate.remainingShortfallConfirmed");
        const extension = simFacts("deadline.extensionHours");
        if (best.stored.data.deadline?.hypotheticalExtension && extension) {
          propose("REQUEST_DEADLINE_EXTENSION", `Ask the client whether the fieldwork deadline can be extended by ${show(extension.value)} hours. The simulated outcome with this extension is ${show(outcome?.value ?? null)}; the extension is hypothetical until the client approves it.`, [extension, outcome, remainingAfter, shortfall], { simulationRef: best.stored.invocationId });
        }
        const cost = simFacts("cost.totalCost");
        const budget = simFacts("budget.status");
        if (cost && cost.value !== null && budget && budget.value !== "WITHIN_BUDGET") {
          propose("REQUEST_BUDGET_APPROVAL", `Request commercial confirmation of the incremental cost of ${cost.unit ?? ""} ${show(cost.value)} for this scenario; the budget status is ${show(budget.value)}.`.replace("  ", " "), [cost, budget, outcome], { simulationRef: best.stored.invocationId });
        }
      }
      const R = "getRecoveryOptions";
      const pendingCommitment = ev.all(R, "commitment.eligibility").find((e) => e.value !== "CONFIRMED_ELIGIBLE" && session.evidence.some((x) => x.tool === R && x.metric === "commitment.capacityBasis" && x.refs.commitmentId === e.refs.commitmentId && x.value !== "INCLUDED_IN_BASELINE"));
      if (pendingCommitment) {
        const status = session.evidence.find((x) => x.tool === R && x.metric === "commitment.status" && x.refs.commitmentId === pendingCommitment.refs.commitmentId);
        propose("REQUEST_VENDOR_CAPACITY_CONFIRMATION", `Ask the vendor to confirm in writing the capacity, delivery date and whether it is additional to normal delivery for commitment ${pendingCommitment.refs.commitmentId} (currently ${show(status?.value ?? null)}, eligibility ${show(pendingCommitment.value)}).`, [pendingCommitment, status], { vendorId: pendingCommitment.refs.vendorId ?? null, commitmentId: pendingCommitment.refs.commitmentId ?? null });
      }
      const worstCell = ev.all("getQuotaIntelligence", "cell.projectedShortfall").find((item) => typeof item.value === "number" && item.value > 0);
      if (worstCell && intent === "PROJECT_QUOTAS") {
        propose("REQUEST_TARGETED_QUOTA_RECOVERY", `Ask allocated vendors which of them can deliver into ${worstCell.label.replace(": baseline projected shortfall", "")}, where the baseline projects a shortfall of ${show(worstCell.value)}.`, [worstCell], { quotaCellId: worstCell.refs.quotaCellId ?? null });
      }
      const signalOf = (pattern: RegExp) => signals.find((item) => pattern.test(item.code ?? ""));
      if (intent === "PROJECT_INCIDENCE" && signalOf(/INCIDENCE/)) propose("INVESTIGATE_LOW_INCIDENCE", "Compare incidence by vendor and review the screening criteria against the audience definition.", [signalOf(/INCIDENCE/)]);
      if (intent === "PROJECT_LOI" && signalOf(/LOI/)) propose("INVESTIGATE_LOI_DEVIATION", "Review the questionnaire length and device mix against the expected LOI.", [signalOf(/LOI/)]);
      if (intent === "PROJECT_QUALITY" && signalOf(/REJECTION/)) propose("REVIEW_QUALITY_REJECTIONS", "Review the confirmed rejections by vendor and reason, and confirm the replacement plan.", [signalOf(/REJECTION/)]);
      if (options.length > 0 && options.every((o) => o.recommendation === "NOT_RECOMMENDED") && shortfall) {
        propose("ESCALATE_DELIVERY_RISK", "Escalate: no scenario built from the recorded evidence closes the delivery gap. New capacity, a client-approved extension or a revised specification would be needed.", [shortfall, ...options.slice(0, 2).map((o) => session.evidence.find((e) => e.invocationId === o.stored.invocationId && e.metric === "outcome.status"))]);
      }
    }
  }

  const riskValue = String(risk?.value ?? "");
  const label = `${name?.value ? `${name.value} (${session.projectId})` : session.projectId}`;
  const reason = signals.find((item) => item.tool === P) ?? signals[0];
  let summary: string;
  if (insufficient) {
    summary = `${label}: the latest observations are stale or insufficient, so delivery and recovery feasibility cannot be assessed. ${freshness?.definition ?? level?.definition ?? ""} Updated observations are needed first.`;
  } else {
    // Plain words for the simulator's own status and condition codes; the code stays in brackets so it
    // can be traced to the option card. Nothing here is decided by the template: it repeats the simulator.
    const status = String(best?.stored.data.outcome?.status ?? "");
    const conditions = ((best?.stored.data.outcome?.conditions ?? []) as Json[]).map((c) => CONDITION_WORDS[String(c.code)] ?? String(c.code));
    const realOptions = options.filter((o) => !o.stored.data.outcome?.hypothetical);
    const onlyHypothetical = best && best.stored.data.outcome?.hypothetical && realOptions.length > 0 && realOptions.every((o) => o.recommendation === "NOT_RECOMMENDED")
      ? " No simulated scenario without a hypothetical change (a deadline extension or quota relaxation) closes the gap on the recorded evidence."
      : "";
    const optionLine = best
      ? `${onlyHypothetical} Of the simulated scenarios, "${best.title}" is ${OUTCOME_WORDS[status] ?? status.toLowerCase()} (${status})${conditions.length > 0 ? `: it needs ${conditions.join(" and ")}, which have not been given` : ""}.`
      : options.length > 0 ? " None of the simulated scenarios closes the delivery gap on the recorded evidence." : "";
    summary = `${label} is rated ${RISK_WORDS[riskValue] ?? "unrated"} by the rule-based assessment.${reason ? ` ${String(reason.value)}` : ""}${optionLine}`;
  }

  return {
    summary: clip(summary.replace(/\s+/g, " ").trim(), 700),
    assessment: insufficient ? "INSUFFICIENT_DATA" : RISK_ASSESSMENT[riskValue] ?? "WATCH",
    findings,
    nextSteps,
    recoveryOptions,
    uncertainties,
    proposedActions,
    communicationDrafts: [],
    abstained: insufficient || findings.length === 0,
    abstainReason: insufficient
      ? "The evidence is stale or insufficient for a delivery or recovery assessment. Updated observations are required."
      : findings.length === 0 ? "No evidence could be retrieved for this project, so nothing can be assessed." : null,
  };
}

function composePortfolio(session: InvestigationSession, intent: Intent): Draft {
  const ev = new Evidence(session);
  const T = "getPortfolioIntelligence";
  const findings: Finding[] = [];
  const push = (item: Finding | null) => { if (item && findings.length < 10) findings.push(item); };
  const k = (metric: string) => ev.of(T, `kpis.${metric}`);
  const active = k("activeProjects");
  const critical = k("critical");
  const atRisk = k("atRisk");
  const watch = k("watch");
  const insufficient = k("insufficientData");
  if (active && critical) {
    push(finding("Portfolio position", `Active projects: ${show(active.value)}. Critical: ${show(critical.value)}. At risk: ${show(atRisk?.value ?? null)}. Watch: ${show(watch?.value ?? null)}. Insufficient data: ${show(insufficient?.value ?? null)}. These are rule-based ratings from the latest recorded observations.`, "CALCULATED", typeof critical.value === "number" && critical.value > 0 ? "CRITICAL" : "INFO", [active, critical, atRisk, watch, insufficient]));
  }
  const signals = ev.signals([T]);
  const pick = (pattern: RegExp | null) => signals.filter((item) => !pattern || pattern.test(item.code ?? ""));
  if (intent === "PORTFOLIO_FRESHNESS") {
    const stale = k("freshness.STALE");
    push(finding("Stale observations", `${show(stale?.value ?? null)} active project(s) have stale observations. A project is never treated as on track because its data is missing or old.`, "CALCULATED", "WATCH", [stale, insufficient]));
    for (const item of ev.all(T, "freshness.status").filter((f) => f.value === "STALE" || f.value === "NO_DATA" || f.value === "OVERDUE").slice(0, 5)) {
      push(finding(`${item.projectId}: ${show(item.value)} data`, `${item.projectId} data freshness is ${show(item.value)}. ${item.definition ?? ""} Updated observations are needed before its delivery can be assessed.`, "MISSING_DATA", "WATCH", [item]));
    }
    for (const item of pick(/STALE|NO_DATA|OVERDUE|INSUFFICIENT/).slice(0, 4)) push(signalFinding(item, `${item.projectId}: `));
  } else if (intent === "PORTFOLIO_QUOTAS") {
    const cells = k("criticalQuotaCells");
    push(finding("Critical mandatory quota cells", `${show(cells?.value ?? null)} hard quota cell(s) are at Critical status across the portfolio. Quota cells are never summed across quota groups.`, "PROJECTION", "AT_RISK", [cells]));
    for (const item of pick(/QUOTA|CELL/).slice(0, 5)) push(signalFinding(item, `${item.projectId}: `));
    for (const result of session.resultsOf("getQuotaIntelligence")) {
      const unmet = session.evidence.find((e) => e.invocationId === result.invocationId && e.metric === "summary.hardCellsUnmet");
      const hard = session.evidence.find((e) => e.invocationId === result.invocationId && e.metric === "summary.hardCells");
      push(finding(`${result.projectId}: hard quota requirements`, `${result.projectId} has ${show(unmet?.value ?? null)} of ${show(hard?.value ?? null)} hard quota cells not yet met.`, "CALCULATED", "AT_RISK", [unmet, hard]));
    }
  } else if (intent === "PORTFOLIO_VENDORS") {
    const V = "getVendorIntelligence";
    for (const item of pick(/VENDOR|COMMITMENT|CAPACITY|REJECTION/).slice(0, 5)) push(signalFinding(item, `${item.projectId}: `));
    for (const rate of ev.all(V, "vendor.totals.pooledRejectionRatePct").slice(0, 4)) {
      const valid = session.evidence.find((e) => e.tool === V && e.metric === "vendor.totals.validCompletes" && e.refs.vendorId === rate.refs.vendorId);
      const count = session.evidence.find((e) => e.tool === V && e.metric === "vendor.projectCount" && e.refs.vendorId === rate.refs.vendorId);
      push(finding(rate.label.replace(": pooled confirmed rejection rate", ""), `Supplies ${show(count?.value ?? null)} project(s) with ${show(valid?.value ?? null)} valid completes in total and a pooled confirmed rejection rate of ${show(rate.value)}%. Audiences differ between projects, so this is context, not a performance score.`, "CALCULATED", "INFO", [count, valid, rate]));
    }
  } else {
    const deadlines = k("upcomingDeadlines");
    const intervention = k("projectsRequiringIntervention");
    if (intent === "PORTFOLIO_DEADLINES" && deadlines) push(finding("Upcoming deadlines", `${show(deadlines.value)} project(s) have a fieldwork deadline inside the reporting horizon, and ${show(intervention?.value ?? null)} project(s) need intervention by the rule-based definition.`, "CALCULATED", "WATCH", [deadlines, intervention]));
    const list = intent === "PORTFOLIO_DEADLINES" ? pick(/SHORTFALL|DEADLINE|PACE/) : signals;
    for (const item of list.slice(0, 6)) push(signalFinding(item, `${item.projectId}: `));
    for (const result of session.resultsOf("getDeliveryForecast")) {
      const projected = session.evidence.find((e) => e.invocationId === result.invocationId && e.metric === "baseline.rawProjectedNetAtDeadline");
      const shortfall = session.evidence.find((e) => e.invocationId === result.invocationId && e.metric === "baseline.projectedShortfall");
      if (projected && shortfall && projected.value !== null && shortfall.value !== null) {
        push(finding(`${result.projectId}: baseline projection`, `${result.projectId}: the baseline projects ${show(projected.value)} net valid completes at the deadline, a shortfall of ${show(shortfall.value)}. Illustrative constant-pace estimate, not a forecast; no vendor capacity is included.`, "PROJECTION", typeof shortfall.value === "number" && shortfall.value > 0 ? "AT_RISK" : "INFO", [projected, shortfall]));
      }
    }
  }
  const nextSteps: Draft["nextSteps"] = [];
  for (const item of signals) {
    if (!item.nextStep || nextSteps.length >= 6) continue;
    const action = clip(`${item.projectId}: ${item.nextStep}`, 320);
    if (!nextSteps.some((s) => s.action === action)) nextSteps.push({ action, evidenceRefs: [item.ref] });
  }
  const uncertainties = [
    "Portfolio totals add each active project's latest cumulative observation; projects are observed at different times.",
    STANDING_LIMITS.baseline,
    "This is a portfolio overview. Recovery feasibility is assessed per project with the deterministic simulator.",
  ];
  for (const item of session.invocations.filter((i) => i.status !== "OK" && i.status !== "DENIED")) uncertainties.push(clip(`Evidence unavailable: ${item.activity.toLowerCase()} (${item.errorCode}). This says nothing about the underlying figure.`, 360));
  const criticalCount = typeof critical?.value === "number" ? critical.value : 0;
  const atRiskCount = typeof atRisk?.value === "number" ? atRisk.value : 0;
  const top = signals[0];
  return {
    summary: clip(findings.length === 0
      ? "No portfolio evidence could be retrieved, so nothing can be assessed."
      : `Critical: ${show(critical?.value ?? null)}. At risk: ${show(atRisk?.value ?? null)}. Active projects: ${show(active?.value ?? null)}.${top ? ` Highest priority: ${top.projectId}. ${String(top.value)}` : ""}`, 700),
    assessment: findings.length === 0 ? "INSUFFICIENT_DATA" : criticalCount > 0 ? "CRITICAL" : atRiskCount > 0 ? "AT_RISK" : "WATCH",
    findings, nextSteps, recoveryOptions: [], uncertainties: uncertainties.slice(0, 10), proposedActions: [], communicationDrafts: [],
    abstained: findings.length === 0,
    abstainReason: findings.length === 0 ? "No evidence could be retrieved." : null,
  };
}

/**
 * Composes the draft from the evidence collected so far.
 * @param evidenceOnly leave out recovery options and proposals (the fallback when a model's draft was rejected)
 */
export function composeDraft(session: InvestigationSession, intent: Intent, evidenceOnly = false): Draft {
  return session.scope === "project" ? composeProject(session, intent, evidenceOnly) : composePortfolio(session, intent);
}
