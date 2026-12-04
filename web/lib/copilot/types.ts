// Shapes of an investigation: the evidence the application collected, the bounded draft a
// model (or the deterministic mock) returns, and the validated response the UI renders.
// Plain data only: an investigation response crosses the server/client boundary.

import { z } from "zod";

export type Scope = "portfolio" | "project";
export type ExecutionMode = "mock" | "openai";

/**
 * What kind of statement a figure or finding is. Kept separate everywhere:
 *   OBSERVED      reported by the source at a stated time
 *   RECORDED      a stored registration, commitment or decision
 *   CALCULATED    derived deterministically by the backend from observations
 *   PROJECTION    a conditional, illustrative estimate (constant pace or a simulated scenario)
 *   HYPOTHESIS    a possible cause to investigate, not an established one
 *   MISSING_DATA  something that is not known
 */
export const BASES = ["OBSERVED", "RECORDED", "CALCULATED", "PROJECTION", "HYPOTHESIS", "MISSING_DATA"] as const;
export type Basis = (typeof BASES)[number];

export type EvidenceValue = number | string | boolean | null;

export interface EvidenceItem {
  /** "E3.4" for a figure, "E3.S1" for a backend finding. Issued by the application, never by a model. */
  ref: string;
  /** The tool invocation this came from ("E3"). */
  invocationId: string;
  tool: string;
  kind: "FACT" | "SIGNAL";
  projectId: string | null;
  label: string;
  /** Stable key of the figure inside the tool result, e.g. "aggregate.remainingShortfallConfirmed". */
  metric: string;
  value: EvidenceValue;
  unit: string | null;
  basis: Basis;
  definition: string | null;
  observedAt: string | null;
  refs: { snapshotId?: string; observationId?: string; vendorId?: string; quotaCellId?: string; commitmentId?: string; candidateId?: string };
  /** For a backend finding: its stable code, severity and suggested next step. */
  code: string | null;
  severity: string | null;
  nextStep: string | null;
  href: string | null;
  revision: number | null;
  referenceTime: string | null;
}

export type InvocationStatus = "OK" | "BACKEND_ERROR" | "DENIED" | "INVALID_ARGUMENTS" | "OUT_OF_SCOPE" | "LIMIT_REACHED" | "TIMEOUT" | "UNAVAILABLE" | "MALFORMED_RESPONSE";

export interface ToolInvocation {
  invocationId: string;
  seq: number;
  tool: string;
  /** Sanitised, bounded summary of the arguments. Never a credential: no tool takes one. */
  argumentSummary: string;
  startedAt: string;
  completedAt: string;
  durationMs: number;
  status: InvocationStatus;
  errorCode: string | null;
  errorMessage: string | null;
  projectId: string | null;
  revision: number | null;
  storeGeneration: string | null;
  referenceTime: string | null;
  evidenceRefs: string[];
  /** True when the result was reused from an identical call earlier in this investigation. */
  cached: boolean;
  /** What the application did, for the activity log. */
  activity: string;
  responseBytes: number;
}

// ---------------------------------------------------------------------------------------
// The draft: what a model returns. Bounded, flat, and nothing in it is trusted until
// ./validate.ts has checked it against the evidence of this investigation.
// Every field is required and nullable rather than optional (structured outputs).
// ---------------------------------------------------------------------------------------

export const ASSESSMENTS = ["ON_TRACK", "WATCH", "AT_RISK", "CRITICAL", "INSUFFICIENT_DATA", "NOT_APPLICABLE"] as const;
export const SEVERITIES = ["INFO", "WATCH", "AT_RISK", "CRITICAL"] as const;
export const RECOMMENDATIONS = ["RECOMMEND", "RECOMMEND_CONDITIONAL", "CONSIDER", "NEEDS_EVIDENCE", "NOT_RECOMMENDED"] as const;
export const DRAFT_KINDS = ["CLIENT_STATUS_UPDATE", "VENDOR_FOLLOW_UP", "INTERNAL_ESCALATION", "DEADLINE_EXTENSION_REQUEST"] as const;
export const ACTION_TYPES = [
  "REQUEST_VENDOR_CAPACITY_CONFIRMATION", "REQUEST_ADDITIONAL_SAMPLE", "REQUEST_TARGETED_QUOTA_RECOVERY", "REQUEST_UPDATED_OBSERVATIONS",
  "INVESTIGATE_LOW_INCIDENCE", "INVESTIGATE_LOI_DEVIATION", "REVIEW_QUALITY_REJECTIONS", "REQUEST_DEADLINE_EXTENSION",
  "REQUEST_QUOTA_RELAXATION", "ESCALATE_DELIVERY_RISK", "REQUEST_BUDGET_APPROVAL",
] as const;
export type ActionTypeName = (typeof ACTION_TYPES)[number];

/**
 * The draft shape, in two strengths with identical structure:
 *   bounded    every text and list has a maximum size. This is what ./validate.ts enforces on
 *              whatever came back, and it is the authority.
 *   unbounded  the same fields without size keywords. This is the output type handed to the
 *              model provider, whose structured-output mode accepts only a subset of JSON
 *              Schema; sizes are then enforced here, after the fact, not by the provider.
 */
/**
 * What a simulation reference is, stated to the model in the output type. The first live run
 * (L01, 4 December 2026) was rejected with SIMULATION_NOT_FOUND because nothing told the model this.
 */
export const SIMULATION_REF_DESCRIPTION = 'The "invocation" value of the simulateRecoveryScenario tool result this rests on, exactly as given (for example "E6"). Not an evidence ref such as "E6.1", not a candidate ID, not a title.';

// Field ownership (decided after the two L01 live runs, 4 December 2026). For a recovery option
// the model supplies only what is its own: which simulation it means, its stance and its
// reasoning. The simulation's status, outstanding conditions, required approvals,
// uncertainties and figures are AUTHORITATIVE and are taken by the application from the
// referenced simulation (validate.ts, optionFromSimulation). They are not fields of the draft,
// so a model cannot be rejected for copying them imperfectly and cannot supply different ones;
// a rationale that contradicts them is rejected instead.
export const EVIDENCE_REF_DESCRIPTION = 'An evidence reference exactly as a tool result lists it under "evidence" (for example "E3.4", or "E3.S1" for a backend finding). Not an invocation such as "E3".';
export const RECOMMENDATION_DESCRIPTION = "Your stance on this simulated scenario. RECOMMEND only for a FEASIBLE result with no outstanding condition and no uncertainty. RECOMMEND_CONDITIONAL or CONSIDER for FEASIBLE_IF_APPROVED, FEASIBLE_PENDING_BUDGET, CONDITIONAL, or any result with outstanding conditions or uncertainties. NEEDS_EVIDENCE for INDETERMINATE. NOT_RECOMMENDED for INFEASIBLE, CONSTRAINT_VIOLATION or NOT_APPLICABLE.";
export const RATIONALE_DESCRIPTION = "Why, in plain words. The application shows this simulation's own status, outstanding conditions, required approvals, uncertainties and figures beside your rationale: do not list them again. Anything of them you mention must match this simulation exactly. Required approvals are not conditions. Never say that a scenario which does not close the gap closes it.";
export const UNCERTAINTY_DESCRIPTION = "Something the evidence cannot establish, in your words. Not an outstanding condition or a required approval: the application shows those from each simulation.";

function makeDraftSchema(bounded: boolean) {
  const text = (max: number) => (bounded ? z.string().min(1).max(max) : z.string());
  const ref = bounded ? z.string().max(12) : z.string();
  const evidenceRef = ref.describe(EVIDENCE_REF_DESCRIPTION);
  const list = <T extends z.ZodType>(item: T, max: number, min = 0) => (bounded ? z.array(item).min(min).max(max) : z.array(item));
  return z.object({
    summary: text(700),
    assessment: z.enum(ASSESSMENTS),
    findings: list(z.object({
      title: text(140),
      statement: text(600),
      basis: z.enum(BASES),
      severity: z.enum(SEVERITIES),
      evidenceRefs: list(evidenceRef, 8),
      /**
       * Figures the statement relies on, each tied to the evidence item it was read from. Kept as a
       * model claim on purpose: the value is checked exactly against the evidence, which is what binds
       * a statement's figures to the evidence (the prose number check alone is weaker).
       */
      facts: list(z.object({
        evidenceRef,
        value: z.union([z.number(), bounded ? z.string().max(160) : z.string(), z.boolean(), z.null()]).describe("The value of that evidence item, repeated exactly (the same number or text). It is checked."),
      }), 8),
    }), 10),
    nextSteps: list(z.object({ action: text(320), evidenceRefs: list(evidenceRef, 6) }), 8),
    // Strict: a draft that still carries authoritative fields (status, conditions, ...) for an option is
    // refused as malformed, not silently trimmed.
    recoveryOptions: list(z.object({
      title: text(140),
      simulationRef: ref.describe(SIMULATION_REF_DESCRIPTION),
      recommendation: z.enum(RECOMMENDATIONS).describe(RECOMMENDATION_DESCRIPTION),
      rationale: text(600).describe(RATIONALE_DESCRIPTION),
    }).strict(), 5),
    uncertainties: list(text(360).describe(UNCERTAINTY_DESCRIPTION), 10),
    proposedActions: list(z.object({
      actionType: z.enum(ACTION_TYPES),
      description: text(400),
      simulationRef: ref.nullable().describe(`${SIMULATION_REF_DESCRIPTION} Null when the action relies on no simulation.`),
      evidenceRefs: list(evidenceRef, 8, 1),
      vendorId: (bounded ? z.string().max(12) : z.string()).nullable(),
      commitmentId: (bounded ? z.string().max(60) : z.string()).nullable(),
      quotaCellId: (bounded ? z.string().max(32) : z.string()).nullable(),
      // A whole number. The provider-facing type says "number" only: "integer" is serialised with numeric bounds.
      completes: (bounded ? z.number().int() : z.number()).nullable(),
    }), 4),
    communicationDrafts: list(z.object({
      kind: z.enum(DRAFT_KINDS),
      subject: text(160),
      body: text(2600),
      evidenceRefs: list(evidenceRef, 12),
    }), 4),
    /** True when the evidence does not support an assessment; the reason says what is missing. */
    abstained: z.boolean(),
    abstainReason: (bounded ? z.string().max(400) : z.string()).nullable(),
  });
}

/** The bounded draft: the shape and sizes every draft must have to be accepted. */
export const draftSchema = makeDraftSchema(true);
/** The same structure without size keywords: the structured-output type given to the model. */
export const draftOutputType = makeDraftSchema(false);
export type Draft = z.infer<typeof draftSchema>;

// ---------------------------------------------------------------------------------------
// The validated response
// ---------------------------------------------------------------------------------------

export interface ValidationProblem {
  code:
    | "SCHEMA" | "FABRICATED_EVIDENCE" | "NUMERIC_MISMATCH" | "UNSUPPORTED_NUMBER" | "UNSUPPORTED_CLAIM" | "OUT_OF_SCOPE_EVIDENCE"
    | "SIMULATION_NOT_FOUND" | "SIMULATION_MISMATCH" | "UNCONDITIONAL_RECOMMENDATION" | "MISSING_EVIDENCE" | "DRAFT_CONSTRAINT"
    | "INVALID_PROPOSAL" | "FEASIBILITY_WITHOUT_EVIDENCE";
  where: string;
  message: string;
}

export interface FindingView {
  id: string;
  title: string;
  statement: string;
  basis: Basis;
  severity: (typeof SEVERITIES)[number];
  evidenceRefs: string[];
  facts: Array<{ evidenceRef: string; value: EvidenceValue }>;
}

export interface Condition { code: string; message: string }

export interface RecoveryOptionView {
  id: string;
  title: string;
  simulationRef: string;
  candidateId: string | null;
  recommendation: (typeof RECOMMENDATIONS)[number];
  rationale: string;
  /** Everything below is copied from the deterministic simulation result, not from a model. */
  status: string;
  conditions: Condition[];
  approvals: Array<{ kind: string; code: string; message: string }>;
  uncertainties: Condition[];
  issues: Array<{ code: string; severity: string; blocking: boolean; message: string }>;
  reasons: string[];
  figures: {
    targetSample: number; netValidCompletes: number | null; baselineProjectedNet: number | null; baselineShortfall: number | null;
    confirmedAdditional: number; conditionalAdditional: number; projectedNetConfirmed: number | null; projectedNetConditional: number | null;
    remainingShortfallConfirmed: number | null; remainingShortfallConditional: number | null;
  };
  quotaStatus: string;
  cost: { status: string; totalCost: number | null; currency: string | null; unknownItems: number };
  budget: { status: string; available: number | null; currency: string | null; note: string | null };
  deadline: { originalDeadlineAt: string; scenarioDeadlineAt: string; extensionHours: number; hypotheticalExtension: boolean };
  scenario: Record<string, unknown>;
  /** Standing limits of the recovery engine that apply to this option. */
  limitations: string[];
  href: string | null;
}

export interface CommunicationDraft {
  id: string;
  kind: (typeof DRAFT_KINDS)[number];
  title: string;
  subject: string;
  body: string;
  evidenceRefs: string[];
  source: "TEMPLATE" | "MODEL";
}

export interface ProposalView {
  id: string;
  actionType: ActionTypeName;
  actionTypeLabel: string;
  description: string;
  parameters: Record<string, string | number>;
  simulationRef: string | null;
  evidenceRefs: string[];
  /** False when the investigation cannot support an approval (stale data, failed validation). */
  approvable: boolean;
  blockedReason: string | null;
  externalDecision: string | null;
}

export interface InvestigationLimits {
  maxModelTurns: number;
  maxToolCalls: number;
  deadlineMs: number;
  maxOutputTokens: number;
  maxQuestionChars: number;
  maxToolResponseBytes: number;
  toolTimeoutMs: number;
}

export interface InvestigationResponse {
  investigationId: string;
  scope: Scope;
  projectId: string | null;
  projectName: string | null;
  question: string;
  mode: ExecutionMode;
  /** The configured model identifier in live mode; null in mock mode (no model is called). */
  modelId: string | null;
  /**
   * COMPLETED      a validated draft
   * EVIDENCE_ONLY  the draft was rejected or could not be produced; only application-built,
   *                evidence-derived content is shown, with no recommendation and no proposal
   * FAILED         nothing usable (for example the Gateway was unreachable before any evidence)
   */
  status: "COMPLETED" | "EVIDENCE_ONLY" | "FAILED";
  failure: { code: string; title: string; message: string } | null;
  validation: { status: "VALIDATED" | "REJECTED" | "NOT_RUN"; problems: ValidationProblem[] };
  summary: string;
  assessment: (typeof ASSESSMENTS)[number];
  abstained: boolean;
  abstainReason: string | null;
  findings: FindingView[];
  nextSteps: Array<{ action: string; evidenceRefs: string[] }>;
  recoveryOptions: RecoveryOptionView[];
  uncertainties: string[];
  outstandingConditions: Array<Condition & { optionId: string }>;
  drafts: CommunicationDraft[];
  proposals: ProposalView[];
  tools: ToolInvocation[];
  evidence: EvidenceItem[];
  freshness: Array<{ projectId: string; status: string; latestSnapshotAt: string | null; ageHours: number | null }>;
  store: {
    revision: number | null; storeGeneration: string | null; referenceTime: string | null; mode: string | null; storeKind: string | null;
    /** False when tool calls of this investigation saw different revisions or store generations. */
    consistent: boolean;
    revisionsSeen: number[];
  };
  inventory: { discovered: number; aiExposed: string[]; mutation: number; preview: number; read: number; unknown: string[] } | null;
  limits: InvestigationLimits;
  usage: { modelTurns: number; toolCalls: number; inputTokens: number | null; outputTokens: number | null; totalTokens: number | null };
  startedAt: string;
  completedAt: string;
  durationMs: number;
}

/** Progress of a running investigation, built from real application events only. */
export interface InvestigationProgress {
  investigationId: string;
  state: "RUNNING" | "DONE" | "UNKNOWN";
  elapsedMs: number;
  mode: ExecutionMode;
  events: Array<{ seq: number; activity: string; tool: string; status: InvocationStatus | "RUNNING"; durationMs: number | null; argumentSummary: string }>;
  phase: string;
}
