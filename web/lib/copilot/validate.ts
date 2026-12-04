// Output validation: nothing a model returns is shown as an operational finding, and nothing
// can become a proposal, until it has passed these checks against the evidence that THIS
// investigation's own tool calls produced.
//
//   schema            the bounded draft shape
//   evidence          every reference exists in this investigation's evidence record
//   numbers           a structured fact equals the evidence item it cites; a number written
//                     in prose appears in the evidence
//   scope             evidence belongs to the investigated project
//   recovery          an option rests on a real, successful simulation of this investigation; its
//                     status, conditions, approvals, uncertainties and figures are taken from that
//                     simulation (a model does not supply them); its explanation does not
//                     contradict them; it is not recommended beyond what that result supports
//   claims            no "guaranteed", "optimal", "approved", "sent" or "extended" as fact
//   abstention        no feasibility claim when the evidence says the data is insufficient
//
// The same checks run in mock and in live mode. A draft that fails is rejected as a whole.

import { ACTION_LABELS, EXTERNAL_DECISIONS } from "./actions";
import type { InvestigationSession, StoredResult } from "./guard";
import {
  draftSchema, type CommunicationDraft, type Draft, type EvidenceItem, type FindingView, type ProposalView, type RecoveryOptionView,
  type ValidationProblem,
} from "./types";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = Record<string, any>;

export interface ValidatedDraft {
  summary: string;
  assessment: Draft["assessment"];
  abstained: boolean;
  abstainReason: string | null;
  findings: FindingView[];
  nextSteps: Array<{ action: string; evidenceRefs: string[] }>;
  recoveryOptions: RecoveryOptionView[];
  uncertainties: string[];
  proposals: ProposalView[];
  modelDrafts: CommunicationDraft[];
}

export type ValidationOutcome = { ok: true; value: ValidatedDraft } | { ok: false; problems: ValidationProblem[] };

const DRAFT_TITLES: Record<CommunicationDraft["kind"], string> = {
  CLIENT_STATUS_UPDATE: "Client status update",
  VENDOR_FOLLOW_UP: "Vendor follow-up",
  INTERNAL_ESCALATION: "Internal escalation",
  DEADLINE_EXTENSION_REQUEST: "Deadline extension request",
};

// ---- numbers written in prose ------------------------------------------------------------

const IDENTIFIERS = /\b(?:[A-Z]{2,4}-\d{3,6}(?:-[A-Z]?\d+)*|[A-Z]{1,3}\d*-\d+(?:-\d+)*|E\d{1,3}\.S?\d{1,3}|E\d{1,3})\b/g;
const TIMESTAMPS = /\b\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?Z?)?\b|\b\d{1,2}:\d{2}\b/g;
const NUMBER = /(?<![A-Za-z_])\d+(?:,\d{3})*(?:\.\d+)?/g;

const numbersIn = (text: string): number[] =>
  (text.replace(IDENTIFIERS, " ").replace(TIMESTAMPS, " ").match(NUMBER) ?? []).map((token) => Number(token.replaceAll(",", ""))).filter(Number.isFinite);

/** Every number the evidence of this investigation contains, as a figure or inside its text. */
function supportedNumbers(evidence: EvidenceItem[]): Set<number> {
  const supported = new Set<number>();
  for (const item of evidence) {
    if (typeof item.value === "number") supported.add(item.value);
    for (const text of [typeof item.value === "string" ? item.value : "", item.label, item.definition ?? "", item.nextStep ?? ""]) {
      for (const n of numbersIn(text)) supported.add(n);
    }
  }
  return supported;
}

function unsupportedNumbers(text: string, supported: Set<number>): number[] {
  // Small whole numbers are counts of things named in the sentence ("two vendors", "3 options").
  return numbersIn(text).filter((n) => !(Number.isInteger(n) && n <= 12) && !supported.has(n));
}

// ---- claims that would misstate what happened ---------------------------------------------

const NEGATION = /\b(?:not|no|never|cannot|can't|isn't|aren't|won't|without|nothing|neither|nor|unless|until|before|whether|if|once|pending|requires?|needs?|subject to|await\w*|ask\w*|request\w*)\b[^.!?]{0,60}$/i;

const CLAIMS: Array<{ pattern: RegExp; what: string }> = [
  { pattern: /\bguarantee\w*/gi, what: "states a guarantee" },
  { pattern: /\b(?:globally\s+)?optimal\b|\bbest possible\b/gi, what: "calls a plan optimal" },
  { pattern: /\b(?:has|have|had|was|were|is|are)\s+(?:now\s+|already\s+)?(?:been\s+)?(?:approved|authori[sz]ed|signed off|granted|agreed)\b/gi, what: "states that an approval was given" },
  { pattern: /\b(?:has|have|had|was|were)\s+(?:now\s+|already\s+)?(?:been\s+)?(?:sent|emailed|dispatched|notified|contacted|informed)\b|\bI(?:'ve| have)?\s+(?:sent|emailed|notified|contacted)\b/gi, what: "states that a message was sent" },
  { pattern: /\b(?:deadline|fieldwork)\s+(?:has|have|was|is)\s+(?:now\s+|already\s+)?(?:been\s+)?(?:extended|moved|changed)\b|\bquotas?\s+(?:has|have|was|were)\s+(?:been\s+)?(?:relaxed|changed|reduced)\b|\bsample\s+(?:has|was)\s+(?:been\s+)?(?:deployed|launched|ordered)\b/gi, what: "states that an external change was made" },
];

function claimProblems(text: string): string[] {
  const found: string[] = [];
  for (const { pattern, what } of CLAIMS) {
    pattern.lastIndex = 0;
    for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
      const before = text.slice(Math.max(0, match.index - 70), match.index);
      const negatedInside = /\bnot\b|n't\b/i.test(match[0]);
      if (!negatedInside && !NEGATION.test(before)) { found.push(`${what} ("${match[0]}")`); break; }
    }
  }
  return found;
}

const POSITIVE_FEASIBILITY = /\b(?:is|are|will be|remains?|looks?)\s+(?:fully\s+|still\s+)?(?:achievable|recoverable|feasible|on track)\b|\bwill\s+(?:be\s+)?(?:deliver(?:ed)?|recover|complete)\b/i;

// ---- recovery options ---------------------------------------------------------------------

// The simulator's outcome statuses and outstanding-condition codes. A required external approval
// (for example COMMERCIAL:INCREMENTAL_COST) is not a condition and is not in this list.
const OUTCOME_CODES = ["FEASIBLE_PENDING_BUDGET", "FEASIBLE_IF_APPROVED", "CONSTRAINT_VIOLATION", "NOT_APPLICABLE", "INDETERMINATE", "INFEASIBLE", "CONDITIONAL", "FEASIBLE"];
const CONDITION_CODES = ["CLIENT_APPROVAL", "BUDGET_CONFIRMATION", "CAPACITY_CONFIRMATION", "NON_OVERLAP_EVIDENCE"];
const NOT_CLOSING = ["INFEASIBLE", "CONSTRAINT_VIOLATION", "NOT_APPLICABLE", "INDETERMINATE"];
const CLOSES_GAP = /\b(?:closes?|closing)\s+(?:the\s+)?(?:delivery\s+|remaining\s+)?(?:gap|shortfall)\b|\b(?:covers?|meets?|reaches?|hits?)\s+the\s+(?:total\s+)?target\b|\b(?:is|are|looks?|becomes?)\s+(?:fully\s+)?(?:feasible|achievable)\b/i;
const NO_CONDITIONS = /\bunconditional(?:ly)?\b|\bno\s+(?:outstanding\s+|open\s+)?conditions?\b|\bwithout\s+(?:any\s+)?conditions?\b/i;
const codeIn = (code: string, text: string) => new RegExp(`(?<![A-Z_])${code}(?![A-Z_])`).test(text);
const asserted = (pattern: RegExp, text: string): boolean => {
  const match = pattern.exec(text);
  if (!match) return false;
  return !NEGATION.test(text.slice(Math.max(0, match.index - 70), match.index));
};

/**
 * Ways an explanation can contradict the simulation it rests on. The simulation's own result is
 * shown beside it regardless; a contradicting explanation is rejected, not corrected.
 */
function contradictions(text: string, stored: StoredResult): string[] {
  const status = String(stored.data.outcome?.status ?? "UNKNOWN");
  const conditions: string[] = (stored.data.outcome?.conditions ?? []).map((c: Json) => String(c.code));
  const found: string[] = [];
  for (const code of OUTCOME_CODES) {
    if (code !== status && codeIn(code, text)) found.push(`It calls the result ${code}; simulation ${stored.invocationId} gives ${status}.`);
  }
  for (const code of CONDITION_CODES) {
    if (!conditions.includes(code) && codeIn(code, text)) {
      found.push(`It names ${code} as a condition, but the outstanding conditions of simulation ${stored.invocationId} are [${conditions.join(", ")}]. Required approvals and uncertainties are not conditions.`);
    }
  }
  if (NOT_CLOSING.includes(status) && asserted(CLOSES_GAP, text)) found.push(`It says the scenario closes the gap or is feasible; simulation ${stored.invocationId} gives ${status}.`);
  if (conditions.length > 0 && asserted(NO_CONDITIONS, text)) found.push(`It says there are no conditions; simulation ${stored.invocationId} has outstanding conditions [${conditions.join(", ")}].`);
  return found;
}

const comparableScenario = (scenario: unknown): string => {
  const { expectedRevision: _expectedRevision, label: _label, ...rest } = (scenario ?? {}) as Json;
  return JSON.stringify(Object.keys(rest).sort().map((key) => [key, rest[key]]));
};

/** Builds the option card from the deterministic simulation itself. A model contributes the title, the stance and its rationale only. */
function optionFromSimulation(stored: StoredResult, session: InvestigationSession, index: number, title: string, recommendation: RecoveryOptionView["recommendation"], rationale: string): RecoveryOptionView {
  const d = stored.data;
  const a: Json = d.aggregate ?? {};
  const candidates: Json[] = session.resultsOf("getRecoveryOptions").flatMap((r) => (Array.isArray(r.digest.candidates) ? r.digest.candidates : []));
  const match = candidates.find((c) => c.scenario && comparableScenario(c.scenario) === comparableScenario(stored.args));
  const cells: Json[] = Array.isArray(d.quota?.cells) ? d.quota.cells : [];
  const contributions: Json[] = Array.isArray(d.contributions) ? d.contributions : [];
  const vendors = new Set(contributions.filter((c) => c.counted > 0).map((c) => c.vendorId));
  const limitations = ["Figures are illustrative: a constant-pace baseline plus recorded capacity. Conditional delivery is not guaranteed delivery."];
  if (vendors.size > 1) limitations.push("Capacity from different vendors is added together; the data does not establish that their respondents are distinct.");
  if (cells.length > 0) limitations.push("Project-level capacity is not applied to quota cells, and overlapping quota groups are interpreted conservatively: aggregate coverage does not prove hard quota coverage.");
  if (match && ["LOWEST_KNOWN_COST", "HIGHEST_SUPPORTED_DELIVERY"].includes(match.candidateId)) limitations.push("This candidate is a greedy heuristic, not a globally optimal plan.");
  if (d.cost?.status !== "KNOWN" || d.budget?.status !== "WITHIN_BUDGET") limitations.push("Unknown cost or budget is unknown, not zero: the commercial position is unresolved.");
  return {
    id: `option-${index + 1}`,
    title,
    simulationRef: stored.invocationId,
    candidateId: match ? String(match.candidateId) : null,
    recommendation,
    rationale,
    status: String(d.outcome?.status ?? "UNKNOWN"),
    conditions: (d.outcome?.conditions ?? []).map((c: Json) => ({ code: String(c.code), message: String(c.message) })),
    approvals: (d.approvals ?? []).map((x: Json) => ({ kind: String(x.kind), code: String(x.code), message: String(x.message) })),
    uncertainties: (d.uncertainties ?? []).map((u: Json) => ({ code: String(u.code), message: String(u.message) })),
    issues: (d.issues ?? []).map((i: Json) => ({ code: String(i.code), severity: String(i.severity), blocking: Boolean(i.blocking), message: String(i.message) })),
    reasons: (d.outcome?.reasons ?? []).map((r: unknown) => String(r)),
    figures: {
      targetSample: a.targetSample, netValidCompletes: a.netValidCompletes ?? null, baselineProjectedNet: a.baselineProjectedNet ?? null, baselineShortfall: a.baselineShortfall ?? null,
      confirmedAdditional: a.confirmedAdditional ?? 0, conditionalAdditional: a.conditionalAdditional ?? 0,
      projectedNetConfirmed: a.scenarioProjectedNetConfirmed ?? null, projectedNetConditional: a.scenarioProjectedNetConditional ?? null,
      remainingShortfallConfirmed: a.remainingShortfallConfirmed ?? null, remainingShortfallConditional: a.remainingShortfallConditional ?? null,
    },
    quotaStatus: String(d.quota?.status ?? "UNKNOWN"),
    cost: { status: String(d.cost?.status ?? "UNKNOWN"), totalCost: d.cost?.totalCost ?? null, currency: d.cost?.currency ?? null, unknownItems: d.cost?.unknownItems ?? 0 },
    budget: { status: String(d.budget?.status ?? "UNKNOWN"), available: d.budget?.available ?? null, currency: d.budget?.currency ?? null, note: d.budget?.note ?? null },
    deadline: {
      originalDeadlineAt: String(d.deadline?.originalDeadlineAt ?? ""), scenarioDeadlineAt: String(d.deadline?.scenarioDeadlineAt ?? ""),
      extensionHours: d.deadline?.extensionHours ?? 0, hypotheticalExtension: Boolean(d.deadline?.hypotheticalExtension),
    },
    scenario: (() => { const { expectedRevision: _expectedRevision, ...scenario } = stored.args; return scenario; })(),
    limitations,
    href: stored.projectId ? `/projects/${stored.projectId}/recovery` : null,
  };
}

/**
 * Every successful simulation of an investigation is shown, whether or not the draft listed it.
 *
 * A model chooses which options to discuss, but it cannot make a simulated scenario's
 * conditions, approvals and uncertainties disappear by leaving its card out: for each
 * simulation the draft did not list, the application adds the card itself, built from the
 * simulation result, with the most cautious stance that result allows and a rationale that
 * says the copilot gave no assessment of it.
 */
/** The rationale of a card the application added for a simulation the draft did not discuss. */
export const UNASSESSED_RATIONALE = "This scenario was simulated during the investigation, and the copilot gave no assessment of it. It is shown so that its outcome, conditions and uncertainties are not left out.";

export function withEverySimulation(options: RecoveryOptionView[], session: InvestigationSession): RecoveryOptionView[] {
  const listed = new Set(options.map((option) => option.simulationRef));
  const complete = [...options];
  for (const stored of session.resultsOf("simulateRecoveryScenario")) {
    if (listed.has(stored.invocationId)) continue;
    const status = String(stored.data.outcome?.status);
    const stance: RecoveryOptionView["recommendation"] = ["INFEASIBLE", "CONSTRAINT_VIOLATION", "NOT_APPLICABLE"].includes(status) ? "NOT_RECOMMENDED"
      : status === "INDETERMINATE" ? "NEEDS_EVIDENCE" : "CONSIDER";
    const card = optionFromSimulation(stored, session, complete.length, "Simulated scenario", stance, UNASSESSED_RATIONALE);
    complete.push({ ...card, title: card.candidateId ? `Simulated scenario (${card.candidateId.replaceAll("_", " ").toLowerCase()})` : "Simulated scenario" });
  }
  return complete;
}

/** True when the evidence itself says the project's data cannot support a delivery assessment. */
export function evidenceIsInsufficient(session: InvestigationSession): boolean {
  if (session.scope !== "project") return false;
  const of = (metric: string) => session.evidence.filter((item) => item.metric === metric).map((item) => item.value);
  return of("evidence.level").includes("INSUFFICIENT") || of("freshness.status").some((v) => v === "STALE" || v === "NO_DATA")
    || of("state").some((v) => typeof v === "string" && v !== "BASELINE" && v !== "CLOSED" && v !== "TARGET_REACHED" && /STALE|NO_DATA|INSUFFICIENT/.test(v));
}

/**
 * Validates a draft against the investigation's evidence.
 * @param raw whatever the model (or the mock) returned as its final output
 */
export function validateDraft(raw: unknown, session: InvestigationSession): ValidationOutcome {
  const parsed = draftSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, problems: parsed.error.issues.slice(0, 8).map((issue) => ({ code: "SCHEMA", where: issue.path.join(".") || "draft", message: issue.message })) };
  }
  const draft = parsed.data;
  const problems: ValidationProblem[] = [];
  const add = (code: ValidationProblem["code"], where: string, message: string) => { if (problems.length < 40) problems.push({ code, where, message }); };
  const supported = supportedNumbers(session.evidence);

  const checkRefs = (refs: string[], where: string): EvidenceItem[] => {
    const items: EvidenceItem[] = [];
    for (const ref of refs) {
      const item = session.evidenceByRef(ref);
      if (!item) { add("FABRICATED_EVIDENCE", where, `Evidence reference ${ref.slice(0, 12)} does not exist in this investigation.`); continue; }
      if (session.scope === "project" && item.projectId !== null && item.projectId !== session.projectId) {
        add("OUT_OF_SCOPE_EVIDENCE", where, `Evidence ${ref} belongs to ${item.projectId}, not to ${session.projectId}.`);
      }
      items.push(item);
    }
    return items;
  };
  const checkText = (text: string, where: string) => {
    const numbers = unsupportedNumbers(text, supported);
    if (numbers.length > 0) add("UNSUPPORTED_NUMBER", where, `The text states ${numbers.slice(0, 4).join(", ")}, which no evidence of this investigation contains.`);
    for (const claim of claimProblems(text)) add("UNSUPPORTED_CLAIM", where, `The text ${claim}, which the evidence cannot support.`);
  };

  checkText(draft.summary, "summary");

  const findings: FindingView[] = draft.findings.map((finding, index) => {
    const where = `findings[${index}]`;
    const items = checkRefs(finding.evidenceRefs, where);
    if (finding.evidenceRefs.length === 0) add("MISSING_EVIDENCE", where, "A finding must cite the evidence it rests on.");
    if (["OBSERVED", "RECORDED", "CALCULATED"].includes(finding.basis) && items.length > 0 && items.every((item) => item.basis === "PROJECTION")) {
      add("UNSUPPORTED_CLAIM", where, "The finding is presented as observed or calculated but cites only projections.");
    }
    for (const fact of finding.facts) {
      const item = session.evidenceByRef(fact.evidenceRef);
      if (!item) { add("FABRICATED_EVIDENCE", where, `Fact reference ${fact.evidenceRef.slice(0, 12)} does not exist in this investigation.`); continue; }
      if (!finding.evidenceRefs.includes(fact.evidenceRef)) add("MISSING_EVIDENCE", where, `Fact ${fact.evidenceRef} is not among the finding's evidence references.`);
      if (item.value !== fact.value) {
        add("NUMERIC_MISMATCH", where, `The finding gives ${JSON.stringify(fact.value)} for ${fact.evidenceRef}, but the evidence is ${JSON.stringify(item.value)}.`);
      }
    }
    checkText(`${finding.title}. ${finding.statement}`, where);
    return { id: `finding-${index + 1}`, title: finding.title, statement: finding.statement, basis: finding.basis, severity: finding.severity, evidenceRefs: finding.evidenceRefs, facts: finding.facts };
  });

  const nextSteps = draft.nextSteps.map((step, index) => {
    checkRefs(step.evidenceRefs, `nextSteps[${index}]`);
    checkText(step.action, `nextSteps[${index}]`);
    return { action: step.action, evidenceRefs: step.evidenceRefs };
  });
  draft.uncertainties.forEach((text, index) => checkText(text, `uncertainties[${index}]`));

  const insufficient = evidenceIsInsufficient(session);
  const simulations = new Map(session.resultsOf("simulateRecoveryScenario").map((r) => [r.invocationId, r]));

  const recoveryOptions: RecoveryOptionView[] = [];
  draft.recoveryOptions.forEach((option, index) => {
    const where = `recoveryOptions[${index}]`;
    const stored = simulations.get(option.simulationRef);
    if (!stored) { add("SIMULATION_NOT_FOUND", where, `${option.simulationRef.slice(0, 12)} is not a successful simulation of this investigation. A recovery option must be evaluated by the deterministic simulator.`); return; }
    // The authoritative result is the simulation's own; the model supplies none of it. Its explanation must not contradict it.
    const outcome: Json = stored.data.outcome ?? {};
    const actualConditions = (outcome.conditions ?? []).map((c: Json) => String(c.code));
    for (const problem of contradictions(`${option.title}. ${option.rationale}`, stored)) add("SIMULATION_MISMATCH", where, `The option's explanation contradicts its simulation. ${problem}`);
    const uncertain = (stored.data.uncertainties ?? []).length > 0;
    const status = String(outcome.status);
    const r = option.recommendation;
    if (r === "RECOMMEND" && (status !== "FEASIBLE" || actualConditions.length > 0 || uncertain || !session.consistent)) {
      add("UNCONDITIONAL_RECOMMENDATION", where, "An unconditional recommendation is allowed only for a FEASIBLE result with no outstanding condition and no unresolved uncertainty.");
    }
    if (["INFEASIBLE", "CONSTRAINT_VIOLATION", "NOT_APPLICABLE"].includes(status) && r !== "NOT_RECOMMENDED") {
      add("SIMULATION_MISMATCH", where, `A ${status} result cannot be recommended or kept under consideration.`);
    }
    if (status === "INDETERMINATE" && r !== "NEEDS_EVIDENCE" && r !== "NOT_RECOMMENDED") add("SIMULATION_MISMATCH", where, "An INDETERMINATE result needs more evidence before it can be considered.");
    if (insufficient && (r === "RECOMMEND" || r === "RECOMMEND_CONDITIONAL")) {
      add("FEASIBILITY_WITHOUT_EVIDENCE", where, "The project's data is stale or insufficient: no recovery option can be recommended until current observations exist.");
    }
    checkText(`${option.title}. ${option.rationale}`, where);
    recoveryOptions.push(optionFromSimulation(stored, session, recoveryOptions.length, option.title, r, option.rationale));
  });

  // A feasibility statement needs a simulation or a baseline projection behind it.
  const prose = [draft.summary, ...draft.findings.map((f) => f.statement)].join(" ");
  const positive = POSITIVE_FEASIBILITY.exec(prose);
  if (positive && !NEGATION.test(prose.slice(Math.max(0, positive.index - 70), positive.index))) {
    const hasProjection = simulations.size > 0 || session.evidence.some((item) => item.metric === "state" && item.value === "BASELINE") || session.scope === "portfolio";
    if (!hasProjection || insufficient) add("FEASIBILITY_WITHOUT_EVIDENCE", "summary", "The text states that delivery is achievable, but no projection or simulation in this investigation supports that.");
  }
  if (insufficient && !draft.abstained && draft.assessment !== "INSUFFICIENT_DATA") {
    add("FEASIBILITY_WITHOUT_EVIDENCE", "assessment", "The evidence is stale or insufficient: the assessment must say so instead of rating delivery.");
  }

  // ---- proposed internal actions
  const proposals: ProposalView[] = [];
  draft.proposedActions.forEach((action, index) => {
    const where = `proposedActions[${index}]`;
    if (session.scope !== "project" || !session.projectId) { add("INVALID_PROPOSAL", where, "An internal action is proposed for one project; this is a portfolio investigation."); return; }
    const items = checkRefs(action.evidenceRefs, where);
    checkText(action.description, where);
    const parameters: Record<string, string | number> = {};
    const known = (kind: "vendorId" | "commitmentId" | "quotaCellId", value: string) => session.evidence.some((item) => item.refs[kind] === value);
    for (const kind of ["vendorId", "commitmentId", "quotaCellId"] as const) {
      const value = action[kind];
      if (value === null) continue;
      if (!known(kind, value)) add("INVALID_PROPOSAL", where, `${kind} ${value.slice(0, 40)} does not appear in this investigation's evidence.`);
      parameters[kind] = value;
    }
    if (action.completes !== null) {
      if (!supported.has(action.completes)) add("INVALID_PROPOSAL", where, `The requested volume ${action.completes} does not appear in this investigation's evidence.`);
      parameters.completes = action.completes;
    }
    let simulationRef: string | null = null;
    if (action.simulationRef !== null) {
      const stored = simulations.get(action.simulationRef);
      if (!stored) add("SIMULATION_NOT_FOUND", where, `${action.simulationRef.slice(0, 12)} is not a successful simulation of this investigation.`);
      else {
        simulationRef = stored.invocationId;
        for (const problem of contradictions(action.description, stored)) add("SIMULATION_MISMATCH", where, `The action's description contradicts the simulation it rests on. ${problem}`);
        const actions: Json[] = Array.isArray(stored.args.actions) ? stored.args.actions : [];
        const extension = actions.find((a) => a.type === "EXTEND_DEADLINE");
        const relaxation = actions.find((a) => a.type === "RELAX_QUOTA");
        if (action.actionType === "REQUEST_DEADLINE_EXTENSION") {
          if (!extension) add("INVALID_PROPOSAL", where, "A deadline extension request must rest on a simulation that contains the extension.");
          else parameters.extensionHours = Number(extension.hours);
        }
        if (action.actionType === "REQUEST_QUOTA_RELAXATION") {
          if (!relaxation) add("INVALID_PROPOSAL", where, "A quota relaxation request must rest on a simulation that contains the relaxation.");
          else { parameters.quotaCellId = String(relaxation.cellId); parameters.newTarget = Number(relaxation.newTarget); }
        }
        if (action.actionType === "REQUEST_BUDGET_APPROVAL" && stored.data.cost?.status === "KNOWN" && typeof stored.data.cost.totalCost === "number") {
          parameters.amount = stored.data.cost.totalCost;
          parameters.currency = String(stored.data.cost.currency);
        }
      }
    } else if (["REQUEST_DEADLINE_EXTENSION", "REQUEST_QUOTA_RELAXATION"].includes(action.actionType)) {
      add("INVALID_PROPOSAL", where, "This action type must reference the simulation that evaluated it.");
    }
    if (["REQUEST_VENDOR_CAPACITY_CONFIRMATION", "REQUEST_ADDITIONAL_SAMPLE"].includes(action.actionType) && action.vendorId === null) add("INVALID_PROPOSAL", where, "This action type must name the vendor.");
    if (action.actionType === "REQUEST_TARGETED_QUOTA_RECOVERY" && action.quotaCellId === null) add("INVALID_PROPOSAL", where, "This action type must name the quota cell.");
    const blockedReason = !session.consistent ? "The data changed while this investigation ran. Run it again before preparing an action." : null;
    proposals.push({
      id: `proposal-${proposals.length + 1}`, actionType: action.actionType, actionTypeLabel: ACTION_LABELS[action.actionType], description: action.description,
      parameters, simulationRef, evidenceRefs: items.map((item) => item.ref), approvable: blockedReason === null, blockedReason,
      externalDecision: EXTERNAL_DECISIONS[action.actionType],
    });
  });

  // ---- communication drafts written by a model
  const modelDrafts: CommunicationDraft[] = draft.communicationDrafts.map((text, index) => {
    const where = `communicationDrafts[${index}]`;
    checkRefs(text.evidenceRefs, where);
    if (text.evidenceRefs.length === 0) add("MISSING_EVIDENCE", where, "A draft must cite the evidence its figures come from.");
    for (const problem of draftConstraintProblems(`${text.subject}\n${text.body}`)) add("DRAFT_CONSTRAINT", where, problem);
    checkText(`${text.subject}. ${text.body}`, where);
    return { id: `draft-${index + 1}`, kind: text.kind, title: DRAFT_TITLES[text.kind], subject: text.subject, body: text.body, evidenceRefs: text.evidenceRefs, source: "MODEL" as const };
  });

  if (draft.abstained && (recoveryOptions.some((o) => o.recommendation === "RECOMMEND" || o.recommendation === "RECOMMEND_CONDITIONAL"))) {
    add("FEASIBILITY_WITHOUT_EVIDENCE", "abstained", "An investigation that abstains cannot also recommend a recovery option.");
  }
  if (!draft.abstained && findings.length === 0) add("MISSING_EVIDENCE", "findings", "An assessment needs at least one evidence-backed finding.");

  if (problems.length > 0) return { ok: false, problems };
  return {
    ok: true,
    value: {
      summary: draft.summary, assessment: draft.assessment, abstained: draft.abstained, abstainReason: draft.abstainReason,
      findings, nextSteps, recoveryOptions, uncertainties: draft.uncertainties, proposals, modelDrafts,
    },
  };
}

/** Rules every communication draft must meet, whoever wrote it. */
export function draftConstraintProblems(text: string): string[] {
  const problems: string[] = [];
  if (/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z]{2,}/.test(text)) problems.push("A draft must not contain an email address: recipients are chosen by the person who sends it.");
  if (/https?:\/\//i.test(text)) problems.push("A draft must not contain a link.");
  if (/<[a-z][^>]*>/i.test(text)) problems.push("A draft is plain text; markup is not allowed.");
  if (/\b(?:we|I)\s+(?:promise|commit to deliver|will definitely|assure you)\b/i.test(text)) problems.push("A draft must not make a promise on the sender's behalf.");
  return problems;
}

export { DRAFT_TITLES };
