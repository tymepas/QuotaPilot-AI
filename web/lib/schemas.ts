// Zod schemas for everything the fieldwork backend returns.
// The backend is the single source of truth for every figure; these schemas only
// check that what arrived through the Gateway has the expected shape.

import { z } from "zod";

const num = z.number();
const int = z.number().int();
const str = z.string();
const bool = z.boolean();
const nullableNum = z.number().nullable();
const nullableInt = z.number().int().nullable();
const nullableStr = z.string().nullable();

export const riskLevelSchema = z.enum([
  "CRITICAL", "AT_RISK", "INSUFFICIENT_DATA", "SOFT_LAUNCH_REVIEW", "WATCH", "ON_TRACK", "COMPLETED",
]);
export const stageSchema = z.enum(["SOFT_LAUNCH", "FULL_LAUNCH", "COMPLETED"]);
export const freshnessStatusSchema = z.enum(["FRESH", "OVERDUE", "STALE", "NO_DATA", "NOT_APPLICABLE"]);
export const availabilityStatusSchema = z.enum(["AVAILABLE", "NOT_REPORTED", "PARTIAL", "NOT_TRACKED", "NOT_PROVIDED"]);

/** Present on every envelope. The fields are null when a call failed before the data store was opened. */
export const metaSchema = z.object({
  service: str,
  serviceVersion: str,
  synthetic: bool,
  mode: nullableStr,
  storeKind: nullableStr,
  clockMode: nullableStr,
  referenceTime: nullableStr,
  revision: nullableInt,
  /** Identity of the store instance that answered. An approval is bound to it together with the revision. */
  storeGeneration: nullableStr,
});

export const healthSchema = z.object({
  status: str,
  service: str,
  serviceVersion: str,
  mode: str,
  readOnly: bool,
  writes: z.object({ enabled: bool, authorisation: str, note: str }),
  runtime: z.object({ pid: int, nodeVersion: str, platform: str }),
  dataset: z.object({
    datasetId: str, schemaVersion: int, synthetic: bool, seed: nullableInt, source: str, storeKind: str, revision: int,
    projectCount: int, snapshotCount: int, quotaObservationCount: int, vendorCount: int, vendorObservationCount: int,
    importCount: int, auditEventCount: int, storeGeneration: str, recoveryActionCount: int,
  }),
  clock: z.object({ mode: str, referenceTime: nullableStr, fixed: bool }),
  rulesVersion: str,
  analyticsVersion: str,
  methods: z.object({ read: z.array(str), preview: z.array(str), analysis: z.array(str), write: z.array(str) }),
});

export const projectSummarySchema = z.object({
  priorityRank: int,
  projectId: str,
  projectName: str,
  clientName: str,
  market: str,
  marketCode: nullableStr,
  fieldworkStage: stageSchema,
  targetSample: int,
  deadlineAt: str,
  clientDeliveryAt: nullableStr,
  timezone: str,
  registeredSource: str,
  netValidCompletes: nullableInt,
  remainingSample: nullableInt,
  completionPct: nullableNum,
  rejectionRatePct: nullableNum,
  pendingReviewCompletes: nullableInt,
  remainingDays: num,
  deadlinePassed: bool,
  requiredPerDay: nullableNum,
  observedPerDay: nullableNum,
  projectedShortfall: nullableInt,
  freshnessStatus: freshnessStatusSchema,
  freshnessAgeHours: nullableNum,
  latestSnapshotAt: nullableStr,
  latestRecordedAt: nullableStr,
  riskLevel: riskLevelSchema,
  riskLabel: str,
  primaryReason: nullableStr,
});

export const projectListSchema = z.object({ projects: z.array(projectSummarySchema), total: int });

export const portfolioSchema = z.object({
  referenceTime: str,
  projectCount: int,
  activeProjectCount: int,
  completedProjectCount: int,
  stageCounts: z.record(str, int),
  sample: z.object({
    scope: str,
    totalTargetSample: int,
    netValidCompletes: int,
    outstandingSample: int,
    completionPct: nullableNum,
    projectsWithUnknownDelivery: int,
    projectsWithStaleData: int,
    stale: z.object({
      note: str,
      projectCount: int,
      projectIds: z.array(str),
      targetSample: int,
      netValidCompletes: int,
      outstandingSample: int,
      shareOfTargetPct: nullableNum,
      shareOfNetValidPct: nullableNum,
      shareOfOutstandingPct: nullableNum,
    }),
  }),
  riskDistribution: z.array(z.object({ level: riskLevelSchema, label: str, count: int })),
  needsAttentionCount: int,
  freshness: z.object({
    latestSnapshotAt: nullableStr,
    oldestActiveSnapshotAt: nullableStr,
    counts: z.record(str, int),
  }),
  nextDeadlines: z.array(z.object({
    projectId: str, projectName: str, deadlineAt: str, remainingDays: num, riskLevel: riskLevelSchema,
  })),
  rulesVersion: str,
});

const quotaCellDefinitionSchema = z.object({
  cellId: str,
  label: str,
  attributes: z.record(str, str),
  target: int,
  enforcement: z.enum(["HARD", "SOFT"]),
});

const quotaGroupDefinitionSchema = z.object({
  groupId: str,
  name: str,
  kind: z.enum(["MARGINAL", "INTERLOCKED"]),
  dimensions: z.array(str),
  mutuallyExclusive: bool,
  exhaustive: bool,
  cells: z.array(quotaCellDefinitionSchema),
});

export const projectSchema = z.object({
  projectId: str,
  projectName: str,
  clientName: str,
  market: str,
  marketCode: nullableStr,
  audience: nullableStr,
  fieldworkStage: stageSchema,
  targetSample: int,
  expectedIncidencePct: num,
  incidencePolicy: str,
  expectedLoiMinutes: num,
  currency: str,
  clientCpi: nullableNum,
  budget: nullableNum,
  startAt: str,
  fullLaunchAt: nullableStr,
  deadlineAt: str,
  clientDeliveryAt: nullableStr,
  timezone: str,
  expectedUpdateIntervalHours: num,
  overDeliveryTolerancePct: num,
  countingConvention: str,
  quotaGroups: z.array(quotaGroupDefinitionSchema),
  closedAt: nullableStr.optional(),
  rulesVersion: str,
  registeredAt: str,
  registeredBy: str,
  source: z.object({ kind: str, importId: nullableStr, requestId: nullableStr, recordedBy: nullableStr }),
  stageHistory: z.array(z.object({ stage: stageSchema, effectiveAt: str, recordedAt: str, recordedBy: str })),
});

const evidenceSchema = z.record(str, z.union([str, num, bool, z.null()])).nullable();

export const riskReasonSchema = z.object({
  code: str,
  severity: z.enum(["CRITICAL", "AT_RISK", "WATCH", "INFO"]),
  message: str,
  provisional: bool,
  evidence: evidenceSchema.optional(),
});

const quotaCellViewSchema = z.object({
  cellId: str,
  label: str,
  attributes: z.record(str, str),
  enforcement: z.enum(["HARD", "SOFT"]),
  target: int,
  netValidCompletes: nullableInt,
  remainingSample: nullableInt,
  overDelivery: nullableInt,
  completionPct: nullableNum,
  lagPoints: nullableNum,
});

const quotaGroupViewSchema = z.object({
  groupId: str,
  name: str,
  kind: z.enum(["MARGINAL", "INTERLOCKED"]),
  dimensions: z.array(str),
  mutuallyExclusive: bool,
  exhaustive: bool,
  cellsReported: int,
  cellCount: int,
  cells: z.array(quotaCellViewSchema),
  remainingSample: nullableInt,
  reconciliation: z.object({
    applicable: bool,
    reason: nullableStr,
    targetsMatchProject: bool.nullable(),
    completesMatchProject: bool.nullable(),
    cellTargetTotal: nullableInt,
    cellCompletesTotal: nullableInt,
  }),
  worstCell: z.object({ cellId: str, label: str, lagPoints: num, enforcement: str }).nullable(),
  observedAt: nullableStr,
  observationTimes: int,
  comparedWithProjectAt: nullableStr,
  note: nullableStr,
});

const softLaunchReviewSchema = z.object({
  reviewId: str,
  decision: z.enum(["GO", "HOLD", "REVIEW_REQUIRED"]),
  reason: str,
  decidedBy: str,
  decidedAt: str,
  basedOnSnapshotId: nullableStr,
});

export const performanceSchema = z.object({
  projectId: str,
  fieldworkStage: stageSchema,
  referenceTime: str,
  observed: z.object({
    asOf: nullableStr,
    recordedAt: nullableStr,
    latestSnapshotId: nullableStr,
    snapshotCount: int,
    countingConvention: str,
    targetSample: int,
    starts: nullableInt,
    grossCompletes: nullableInt,
    rejectedCompletes: nullableInt,
    pendingReviewCompletes: nullableInt,
    netValidCompletes: nullableInt,
    remainingSample: nullableInt,
    replacementRequirement: nullableInt,
    outstandingNotYetDelivered: nullableInt,
    overDelivery: nullableInt,
    completionPct: nullableNum,
    rejectionRatePct: nullableNum,
    conversionRatePct: nullableNum,
    terminates: nullableInt,
    overQuotas: nullableInt,
    qualifiedOverQuotas: nullableInt,
    dropouts: nullableInt,
    technicalFailures: nullableInt,
    medianLoiMinutes: nullableNum,
    expectedLoiMinutes: num,
    loiRatioToExpected: nullableNum,
  }),
  quality: z.object({
    note: str,
    minGrossCompletes: int,
    belowMinimumVolume: bool.nullable(),
    netValidIfAllPendingRejected: nullableInt,
  }),
  overDelivery: z.object({
    tolerancePct: num,
    allowedMaximum: nullableInt,
    overDelivery: nullableInt,
    overDeliveryPct: nullableNum,
    excessBeyondTolerance: nullableInt,
    beyondTolerance: bool.nullable(),
  }),
  incidence: z.object({
    provisional: bool,
    policy: str,
    policyLabel: str,
    definition: str,
    denominatorDefinition: str,
    expectedPct: num,
    basis: z.enum(["CALCULATED", "SOURCE_REPORTED", "NOT_AVAILABLE"]),
    cumulativePct: nullableNum,
    cumulativeDenominator: nullableInt,
    recentPct: nullableNum,
    recentScreened: nullableInt,
    recentRatioToExpected: nullableNum,
    sourceReportedPct: nullableNum,
    sourceReportedRatioToExpected: nullableNum,
    unavailableReason: nullableStr,
    minScreened: int,
    belowMinimumVolume: bool.nullable(),
  }),
  schedule: z.object({
    startAt: str,
    fullLaunchAt: nullableStr,
    deadlineAt: str,
    clientDeliveryAt: nullableStr,
    timezone: str,
    remainingHours: num,
    remainingDays: num,
    deadlinePassed: bool,
    elapsedSharePct: nullableNum,
    clientDeliveryRemainingDays: nullableNum,
    clientDeliveryPassed: bool.nullable(),
  }),
  freshness: z.object({
    status: freshnessStatusSchema,
    ageHours: nullableNum,
    latestSnapshotAt: nullableStr,
    latestRecordedAt: nullableStr,
    expectedUpdateIntervalHours: num,
    overdueAfterHours: num,
    staleAfterHours: num,
  }),
  pace: z.object({
    unit: str,
    requiredPerDay: nullableNum,
    observedPerDay: nullableNum,
    observedNetChange: nullableInt,
    observedElapsedHours: nullableNum,
    fromSnapshotId: nullableStr,
    toSnapshotId: nullableStr,
    basis: str,
    lookbackHours: num,
    scope: str,
    excludedPreFullLaunchSnapshots: int,
  }),
  projection: z.object({
    kind: str,
    illustrative: bool,
    projectedNetAtDeadline: nullableInt,
    projectedShortfall: nullableInt,
    projectedCompletionPct: nullableNum,
    assumptions: z.array(str),
  }),
  quota: z.object({
    provisional: bool,
    tracked: bool,
    reported: bool,
    groupCount: int,
    groups: z.array(quotaGroupViewSchema),
    worstCell: z.object({ groupId: str, groupName: str, cellId: str, label: str, lagPoints: num }).nullable(),
    note: nullableStr,
  }),
  softLaunch: z.object({
    applicable: bool,
    note: nullableStr,
    findings: z.array(z.object({ code: str, status: str, message: str, evidence: evidenceSchema.optional() })),
    reviewCount: int,
    latestReview: softLaunchReviewSchema.nullable(),
  }),
  availability: z.array(z.object({ key: str, label: str, status: availabilityStatusSchema, detail: nullableStr })),
  rules: z.object({
    version: str,
    registeredUnderVersion: str,
    overridden: z.array(z.object({ key: str, value: num, unit: str })),
  }),
  risk: z.object({
    level: riskLevelSchema,
    label: str,
    rulesVersion: str,
    reasons: z.array(riskReasonSchema),
  }),
});

export const projectDetailsSchema = z.object({ project: projectSchema, performance: performanceSchema });

export const snapshotSchema = z.object({
  snapshotId: str,
  snapshotAt: str,
  recordedAt: str,
  sourceKind: str,
  importId: nullableStr,
  status: z.enum(["ACTIVE", "SUPERSEDED"]),
  corrects: nullableStr,
  supersededBy: nullableStr,
  starts: nullableInt,
  grossCompletes: int,
  rejectedCompletes: int,
  pendingReviewCompletes: nullableInt,
  netValidCompletes: int,
  terminates: nullableInt,
  overQuotas: nullableInt,
  qualifiedOverQuotas: nullableInt,
  dropouts: nullableInt,
  technicalFailures: nullableInt,
  // Exact only when every outcome count was reported; otherwise null with an upper bound and the unreported counts.
  inProgress: nullableInt,
  inProgressUpperBound: nullableInt,
  inProgressUnreported: z.array(str),
  medianLoiMinutes: nullableNum,
  reportedIncidencePct: nullableNum,
  quotaCompletes: z.record(str, int).nullable(),
  netChangeSincePrevious: nullableInt,
  grossChangeSincePrevious: nullableInt,
  rejectedChangeSincePrevious: nullableInt,
  hoursSincePrevious: nullableNum,
});

export const snapshotListSchema = z.object({
  projectId: str,
  countingConvention: str,
  snapshots: z.array(snapshotSchema),
  total: int,
  currentTotal: int,
  metricDefinitions: z.record(str, str),
});

const capacitySchema = z.object({
  confirmedAdditionalCompletes: int,
  unconfirmedAdditionalCompletes: int,
  confirmedCount: int,
  unconfirmedCount: int,
  unknownCount: int,
  declinedCount: int,
});

export const vendorViewSchema = z.object({
  vendorId: str,
  vendorName: str,
  allocation: z.object({ allocatedCompletes: nullableInt, cpi: nullableNum, currency: nullableStr, cpiBasis: nullableStr.optional(), status: str }).nullable(),
  observationCount: int,
  latest: z.object({
    observationId: str,
    observedAt: str,
    recordedAt: str,
    sourceKind: str,
    starts: nullableInt,
    grossCompletes: int,
    rejectedCompletes: nullableInt,
    pendingReviewCompletes: nullableInt,
    terminates: nullableInt,
    overQuotas: nullableInt,
    qualifiedOverQuotas: nullableInt,
    dropouts: nullableInt,
    reportedIncidencePct: nullableNum,
    medianLoiMinutes: nullableNum,
    cpi: nullableNum,
    currency: nullableStr,
    validCompletes: nullableInt,
    rejectionRatePct: nullableNum,
    conversionRatePct: nullableNum,
    calculatedIncidencePct: nullableNum,
    incidenceDenominator: nullableInt,
    incidenceUnavailableReason: nullableStr,
    allocationFilledPct: nullableNum,
    allocationRemaining: nullableInt,
  }).nullable(),
  history: z.array(z.object({ observedAt: str, grossCompletes: int, rejectedCompletes: nullableInt, validCompletes: nullableInt })),
  byQuota: z.array(z.object({
    cellId: str, label: str, groupName: str, observedAt: str, grossCompletes: int, rejectedCompletes: nullableInt, validCompletes: nullableInt,
  })),
  commitments: z.array(z.object({
    commitmentId: str,
    quotaCellId: nullableStr,
    additionalValidCompletes: nullableInt,
    deliverBy: nullableStr,
    cpi: nullableNum,
    currency: nullableStr,
    status: z.enum(["CONFIRMED", "UNCONFIRMED", "UNKNOWN", "DECLINED"]),
    sourceNote: nullableStr,
    updatedAt: str,
  })),
  capacity: capacitySchema,
});

export const vendorsSchema = z.object({
  projectId: str,
  tracked: bool,
  vendorCount: int,
  incidencePolicy: str,
  grains: z.object({ vendor: int, vendorQuota: int }),
  vendors: z.array(vendorViewSchema),
  capacity: capacitySchema,
  notes: z.array(str),
});

export const auditTrailSchema = z.object({
  total: int,
  events: z.array(z.object({
    seq: int,
    eventId: str,
    operation: str,
    // CHANGE: business data changed. REPLAY: an identical request was recognised and nothing changed.
    eventType: z.enum(["CHANGE", "REPLAY"]).optional(),
    actor: str,
    occurredAt: str,
    mode: nullableStr.optional(),
    projectIds: z.array(str),
    requestId: nullableStr,
    importId: nullableStr,
    rulesVersion: nullableStr,
    counts: z.record(str, int).nullable().optional(),
    summary: z.unknown().optional(),
  })),
  note: str,
});

export const registrationOptionsSchema = z.object({
  note: str,
  stages: z.array(z.object({ code: stageSchema, label: str, registrable: bool })),
  incidencePolicies: z.array(z.object({ code: str, label: str, definition: str, denominator: str, default: bool })),
  quota: z.object({ kinds: z.array(str), enforcements: z.array(str) }),
  commitmentStatuses: z.array(str),
  reviewDecisions: z.array(str),
  defaults: z.object({
    incidencePolicy: str, expectedUpdateIntervalHours: num, overDeliveryTolerancePct: num, timezone: str, countingConvention: str,
  }),
  thresholds: z.object({
    version: str,
    provisional: bool,
    note: str,
    values: z.array(z.object({ key: str, value: num, unit: str, overridable: bool, min: nullableNum, max: nullableNum })),
  }),
  limits: z.object({ text: int, longText: int, quotaGroups: int, quotaCells: int, payloadBytes: int }),
  existingProjectIds: z.array(str),
  knownVendors: z.array(z.object({ vendorId: str, vendorName: str })),
  clock: z.object({ mode: str, referenceTime: nullableStr }),
});

const templateColumnSchema = z.object({ name: str, required: bool, type: str, description: str });

export const importTemplatesSchema = z.object({
  templates: z.array(z.object({
    kind: str, title: str, grain: str, fileName: str, description: str, columns: z.array(templateColumnSchema),
  })),
  limits: z.object({ maxBytes: int, maxRows: int }),
  rules: z.array(str),
});

export const importTemplateSchema = z.object({
  kind: str, title: str, grain: str, fileName: str, description: str, csv: str, columns: z.array(templateColumnSchema),
});

/** One problem found in submitted data. `row` is the CSV data row; null for a form. */
export const problemSchema = z.object({
  row: nullableInt.optional(),
  field: nullableStr.optional(),
  code: str,
  message: str,
});

const countsSchema = z.object({ created: int, updated: int, unchanged: int, corrected: int });

const impactSummarySchema = z.object({
  fieldworkStage: stageSchema,
  targetSample: int,
  netValidCompletes: nullableInt,
  remainingSample: nullableInt,
  completionPct: nullableNum,
  rejectionRatePct: nullableNum,
  pendingReviewCompletes: nullableInt,
  requiredPerDay: nullableNum,
  observedPerDay: nullableNum,
  projectedShortfall: nullableInt,
  freshnessStatus: freshnessStatusSchema,
  latestSnapshotAt: nullableStr,
  riskLevel: riskLevelSchema,
  riskLabel: str,
  primaryReason: nullableStr,
});

const impactSchema = z.array(z.object({
  projectId: str,
  before: impactSummarySchema.nullable(),
  after: impactSummarySchema.nullable(),
}));

const alreadyImportedSchema = z.object({ importedAt: str, importedBy: str, counts: countsSchema }).nullable();

/** What a change WOULD do. Nothing is saved by a preview. */
export const previewSchema = z.object({
  preview: z.literal(true),
  saved: z.literal(false),
  valid: bool,
  errorCount: int,
  warningCount: int,
  errors: z.array(problemSchema),
  warnings: z.array(problemSchema),
  counts: countsSchema,
  changesNothing: bool,
  projectIds: z.array(str),
  impact: impactSchema,
  importId: str.optional(),
  kind: str.optional(),
  rowCount: int.optional(),
  alreadyImported: alreadyImportedSchema.optional(),
});

/** What a saved change did. */
export const savedSchema = z.object({
  saved: z.literal(true),
  valid: bool,
  warnings: z.array(problemSchema),
  counts: countsSchema,
  changesNothing: bool,
  projectIds: z.array(str),
  impact: impactSchema,
  eventId: str,
  recordedAt: str,
  recordedBy: str,
  requestId: str,
  revision: int,
  importId: str.optional(),
  kind: str.optional(),
  rowCount: int.optional(),
  alreadyImported: alreadyImportedSchema.optional(),
  reviewId: str.optional(),
});

/** Details the backend attaches to a VALIDATION_FAILED error. */
export const validationDetailsSchema = z.object({
  errors: z.array(problemSchema),
  warnings: z.array(problemSchema),
  errorCount: int,
});

export type RiskLevel = z.infer<typeof riskLevelSchema>;
export type Stage = z.infer<typeof stageSchema>;
export type FreshnessStatus = z.infer<typeof freshnessStatusSchema>;
export type AvailabilityStatus = z.infer<typeof availabilityStatusSchema>;
export type Meta = z.infer<typeof metaSchema>;
export type ServiceHealth = z.infer<typeof healthSchema>;
export type ProjectSummary = z.infer<typeof projectSummarySchema>;
export type Portfolio = z.infer<typeof portfolioSchema>;
export type Project = z.infer<typeof projectSchema>;
export type Performance = z.infer<typeof performanceSchema>;
export type QuotaGroupView = z.infer<typeof quotaGroupViewSchema>;
export type RiskReason = z.infer<typeof riskReasonSchema>;
export type Snapshot = z.infer<typeof snapshotSchema>;
export type VendorsView = z.infer<typeof vendorsSchema>;
export type VendorView = z.infer<typeof vendorViewSchema>;
export type AuditTrail = z.infer<typeof auditTrailSchema>;
export type RegistrationOptions = z.infer<typeof registrationOptionsSchema>;
export type ImportTemplates = z.infer<typeof importTemplatesSchema>;
export type ImportTemplate = z.infer<typeof importTemplateSchema>;
export type Problem = z.infer<typeof problemSchema>;
export type Preview = z.infer<typeof previewSchema>;
export type Saved = z.infer<typeof savedSchema>;
export type ImpactSummary = z.infer<typeof impactSummarySchema>;

// ------------------------------------------------------------------------------------------
// Phase 2: analytics and recovery simulation. Every figure is the backend's; these schemas
// only check the shape of what the generated Graft client returned.
// ------------------------------------------------------------------------------------------

export const severitySchema = z.enum(["CRITICAL", "AT_RISK", "WATCH", "INFO"]);
export const findingBasisSchema = z.enum(["OBSERVED", "CALCULATED", "PROJECTION", "MISSING_DATA", "HUMAN_DECISION"]);
const linkSchema = z.object({ view: str, href: str });

export const findingSchema = z.object({
  code: str,
  severity: severitySchema,
  basis: findingBasisSchema,
  message: str,
  evidence: z.unknown().nullable(),
  hypotheses: z.array(str).optional(),
  hypothesisNote: str.optional(),
  nextStep: str.optional(),
  link: linkSchema.optional(),
});

const analyticsContextSchema = z.object({
  projectId: str,
  projectName: str,
  fieldworkStage: stageSchema,
  timezone: str,
  referenceTime: str,
  rulesVersion: str,
  analyticsVersion: str,
  synthetic: bool,
});

const countTotalSchema = z.object({ value: int, projectsReporting: int, projectsInScope: int, complete: bool });

export const portfolioRowSchema = projectSummarySchema.extend({
  expectedIncidencePct: num,
  observedIncidencePct: nullableNum,
  incidenceBasis: str,
  incidencePolicy: str,
  sourceReportedIncidencePct: nullableNum,
  expectedLoiMinutes: num,
  observedLoiMinutes: nullableNum,
  grossCompletes: nullableInt,
  rejectedCompletes: nullableInt,
  projectionKind: str,
  projectedNetAtDeadline: nullableInt,
  hardQuotaCellsFlagged: int,
  criticalQuotaCells: int,
  quotaDeliveryStatus: str,
  attentionCount: int,
  topAttention: nullableStr,
});

export const attentionItemSchema = z.object({
  itemId: str,
  projectId: str,
  projectName: str,
  clientName: str,
  severity: severitySchema,
  code: str,
  title: str,
  message: str,
  evidence: z.unknown().nullable(),
  observedAt: nullableStr,
  deadlineAt: str,
  remainingDays: num,
  nextStep: str,
  link: linkSchema,
  source: z.literal("RULE_BASED"),
});

export const portfolioIntelligenceSchema = z.object({
  referenceTime: str,
  rulesVersion: str,
  analyticsVersion: str,
  filtersApplied: z.record(str, z.unknown()),
  scope: z.object({ projectsInScope: int, activeProjectsInScope: int, completedProjectsInScope: int, totalProjects: int, description: str }),
  kpis: z.object({
    activeProjects: int,
    onTrack: int,
    watch: int,
    atRisk: int,
    watchOrAtRisk: int,
    critical: int,
    insufficientData: int,
    softLaunchReview: int,
    targetSample: int,
    grossCompletes: countTotalSchema,
    netValidCompletes: countTotalSchema,
    confirmedRejections: countTotalSchema,
    outstandingSample: countTotalSchema,
    pendingReview: countTotalSchema,
    completionPct: nullableNum,
    upcomingDeadlines: z.object({
      horizonDays: num,
      count: int,
      projects: z.array(z.object({ projectId: str, projectName: str, deadlineAt: str, remainingDays: num, riskLevel: riskLevelSchema, projectedShortfall: nullableInt })),
    }),
    criticalQuotaCells: z.object({ count: int, projectIds: z.array(str) }),
    projectsRequiringIntervention: z.object({ count: int, projectIds: z.array(str), definition: str }),
    freshness: z.record(str, int),
    riskDistribution: z.array(z.object({ level: riskLevelSchema, label: str, count: int })),
    notes: z.record(str, str),
  }),
  attention: z.object({ total: int, items: z.array(attentionItemSchema), note: str }),
  projects: z.array(portfolioRowSchema),
  filterOptions: z.object({
    clients: z.array(str),
    markets: z.array(str),
    stages: z.array(stageSchema),
    risks: z.array(z.object({ level: riskLevelSchema, label: str })),
    freshness: z.array(freshnessStatusSchema),
    sortable: z.array(str),
  }),
});

const incidenceRateSchema = z.object({ pct: nullableNum, numerator: nullableInt, denominator: nullableInt, reason: nullableStr });
const deviationSchema = z.object({ points: nullableNum, relativePct: nullableNum });

export const surveyPerformanceSchema = z.object({
  context: analyticsContextSchema,
  traffic: z.object({
    asOf: nullableStr,
    snapshotId: nullableStr,
    starts: nullableInt,
    categories: z.array(z.object({ key: str, label: str, count: nullableInt, reported: bool, shareOfStartsPct: nullableNum })),
    qualifiedOverQuotas: nullableInt.optional(),
    inProgress: z.object({ exact: nullableInt, upperBound: nullableInt, isExact: bool, shareOfStartsPct: nullableNum, unreported: z.array(str) }).nullable(),
    complete: bool,
    unreported: z.array(str),
    qualityOfGrossCompletes: z.object({
      grossCompletes: int, confirmedRejections: int, pendingReview: nullableInt, netValidCompletes: nullableInt, reviewedOrAcceptedNotPending: nullableInt,
    }).nullable(),
    note: str,
  }),
  conversion: z.object({ pct: nullableNum, definition: str }),
  incidence: z.object({
    policy: str,
    policyLabel: str,
    definition: str,
    denominatorDefinition: str,
    expectedPct: num,
    minScreened: int,
    cumulative: incidenceRateSchema.extend({ asOf: nullableStr, snapshotId: nullableStr, graded: z.boolean().nullable(), deviation: deviationSchema }),
    earlier: incidenceRateSchema.extend({ toSnapshotId: str, toAt: str, graded: z.boolean().nullable(), scope: str }).nullable(),
    recent: incidenceRateSchema.extend({ fromSnapshotId: str, toSnapshotId: str, hours: num, graded: z.boolean().nullable(), deviation: deviationSchema, scope: str }).nullable(),
    sourceReported: z.object({ pct: nullableNum, ratioToExpected: nullableNum, note: str }),
    comparability: z.object({ compatible: bool, definitionBreaks: z.array(z.object({ atSnapshotId: str, at: str, from: str, to: str })), note: str }),
    deviationNote: str,
  }),
  loi: z.object({
    statistic: str,
    unit: str,
    scope: str,
    expectedMinutes: num,
    observedMinutes: nullableNum,
    observedAt: nullableStr,
    lastReportedMinutes: nullableNum,
    lastReportedAt: nullableStr,
    ratioToExpected: nullableNum,
    deviationMinutes: nullableNum,
    deviationPct: nullableNum,
    toleranceRatio: num,
    aboveTolerance: z.boolean().nullable(),
    series: z.array(z.object({ snapshotId: str, snapshotAt: str, medianLoiMinutes: nullableNum })),
    note: str,
  }),
  series: z.array(z.object({
    snapshotId: str,
    snapshotAt: str,
    localDate: nullableStr,
    beforeFullLaunch: bool,
    starts: nullableInt,
    grossCompletes: int,
    rejectedCompletes: int,
    netValidCompletes: nullableInt,
    remainingSample: nullableInt,
    pendingReviewCompletes: nullableInt,
    terminates: nullableInt,
    overQuotas: nullableInt,
    dropouts: nullableInt,
    technicalFailures: nullableInt,
    cumulativeIncidencePct: nullableNum,
    incidenceBasis: str,
    reportedIncidencePct: nullableNum,
    medianLoiMinutes: nullableNum,
  })),
  intervals: z.array(z.object({
    fromSnapshotId: str,
    toSnapshotId: str,
    fromAt: str,
    toAt: str,
    hours: num,
    beforeFullLaunch: bool,
    changes: z.record(str, nullableInt),
    netValidFell: bool,
    incidence: incidenceRateSchema.extend({ belowMinimumVolume: z.boolean().nullable() }),
    shareOfStartsPct: z.object({ terminates: nullableNum, overQuotas: nullableNum, dropouts: nullableNum }),
  })),
  calendarDays: z.object({
    supported: bool,
    timezone: str,
    convention: str,
    reason: str.optional(),
    message: str,
    truncated: bool.optional(),
    days: z.array(z.object({
      date: str,
      startUtc: str,
      endUtc: str,
      dayLengthHours: int,
      kind: z.enum(["NO_OBSERVATION", "FIRST_OBSERVED_DAY", "CONSECUTIVE_DAY_CHANGE", "MULTI_DAY_INTERVAL"]),
      observationCount: int,
      lastSnapshotId: nullableStr,
      lastObservedAt: nullableStr,
      cumulative: z.object({ grossCompletes: int, rejectedCompletes: int, netValidCompletes: nullableInt }).nullable(),
      change: z.object({
        fromSnapshotId: str,
        fromAt: str,
        toAt: str,
        intervalHours: num,
        spansDays: int,
        grossCompletes: nullableInt,
        rejectedCompletes: nullableInt,
        netValidCompletes: nullableInt,
        estimatedNetPerDay: nullableNum,
        estimateLabel: nullableStr,
      }).nullable(),
    })),
  }),
  checkpoints: z.object({
    thresholdsPct: z.array(num),
    note: str,
    items: z.array(z.object({
      checkpointPct: num,
      thresholdCompletes: int,
      reached: bool,
      remainingToCheckpoint: nullableInt,
      observation: z.object({
        snapshotId: str,
        snapshotAt: str,
        localDate: nullableStr,
        reachedAfter: str,
        reachedBy: str,
        hoursSinceStart: num,
        elapsedSharePct: nullableNum,
        netValidCompletes: nullableInt,
        grossCompletes: int,
        rejectedCompletes: int,
        rejectionRatePct: nullableNum,
        cumulativeIncidencePct: nullableNum,
        medianLoiMinutes: nullableNum,
        fellBelowLaterAt: nullableStr,
      }).nullable(),
    })),
  }),
  corrections: z.object({ supersededCount: int, note: str, superseded: z.array(z.object({ snapshotId: str, snapshotAt: str, supersededBy: nullableStr })) }),
  findings: z.array(findingSchema),
});

export const cellStatusSchema = z.enum(["MET", "ON_TRACK", "WATCH", "AT_RISK", "CRITICAL", "INSUFFICIENT_DATA", "CLOSED_UNMET", "NOT_PROJECTED"]);

export const quotaCellIntelSchema = z.object({
  groupId: str,
  groupName: str,
  cellId: str,
  label: str,
  attributes: z.record(str, str),
  enforcement: z.enum(["HARD", "SOFT"]),
  target: int,
  validCompletes: nullableInt,
  observedAt: nullableStr,
  latestObservationId: nullableStr,
  remainingSample: nullableInt,
  completionPct: nullableNum,
  lagPoints: nullableNum,
  freshness: z.object({ status: str, ageHours: nullableNum }),
  pace: z.object({ requiredPerDay: nullableNum, observedPerDay: nullableNum, fromObservationId: nullableStr, toObservationId: nullableStr, elapsedHours: nullableNum, basis: str }),
  projection: z.object({ projectedAtDeadline: int, projectedShortfall: int, targetCappedAttainment: int, projectedCompletionPct: nullableNum }).nullable(),
  status: cellStatusSchema,
  reasons: z.array(z.object({ code: str, message: str })),
  peak: z.object({ validCompletes: int, observedAt: str }).nullable(),
  reopenedBy: int,
  falls: z.array(z.object({ fromObservationId: str, toObservationId: str, fromAt: str, toAt: str, fall: int })),
  history: z.array(z.object({ observationId: str, observedAt: str, validCompletes: int })),
  vendors: z.array(z.object({ vendorId: str, vendorName: str, observationId: str, observedAt: str, grossCompletes: int, rejectedCompletes: nullableInt, validCompletes: nullableInt })),
  commitments: z.array(z.object({ commitmentId: str, vendorId: str, status: str, additionalValidCompletes: nullableInt, deliverBy: nullableStr })),
});

const outstandingRequirementSchema = z.object({
  groupId: str, groupName: str, cellId: str, label: str, status: cellStatusSchema, target: int, validCompletes: nullableInt,
  remainingSample: nullableInt, projectedShortfall: nullableInt, requiredPerDay: nullableNum, observedPerDay: nullableNum,
});

const jointFeasibilitySchema = z.object({ status: z.enum(["NOT_APPLICABLE", "NOT_ESTABLISHED", "OBSERVED"]), message: str, unobservedPairs: z.array(z.array(str)).optional() });

export const quotaIntelligenceSchema = z.object({
  context: analyticsContextSchema,
  tracked: bool,
  reported: bool,
  targetSample: int,
  netValidCompletes: nullableInt,
  targetCovered: z.boolean().nullable(),
  deliveryStatus: str,
  summary: z.object({
    groups: int, cells: int, hardCells: int, hardCellsMet: int, hardCellsUnmet: int, hardCellsUnknown: int, critical: int, atRisk: int, watch: int, softCells: int,
  }),
  jointFeasibility: jointFeasibilitySchema,
  groups: z.array(z.object({
    groupId: str,
    name: str,
    kind: z.enum(["MARGINAL", "INTERLOCKED"]),
    dimensions: z.array(str),
    mutuallyExclusive: bool,
    exhaustive: bool,
    reconciliation: z.object({
      applicable: bool, reason: nullableStr, targetsMatchProject: z.boolean().nullable(), completesMatchProject: z.boolean().nullable(),
      cellTargetTotal: nullableInt, cellCompletesTotal: nullableInt,
    }).nullable(),
    remainingSample: nullableInt,
    remainingNote: str,
    hardCells: int,
    hardCellsUnmet: int,
    matrix: z.object({ rowDimension: str, columnDimension: str, rows: z.array(str), columns: z.array(str), cells: z.array(z.array(nullableStr)) }).nullable(),
    cells: z.array(quotaCellIntelSchema),
  })),
  outstandingHardRequirements: z.array(outstandingRequirementSchema),
  findings: z.array(findingSchema),
  notes: z.array(str),
});

const commitmentIntelSchema = z.object({
  commitmentId: str,
  quotaCellId: nullableStr,
  additionalValidCompletes: nullableInt,
  deliverBy: nullableStr,
  cpi: nullableNum,
  currency: nullableStr,
  cpiBasis: nullableStr,
  capacityBasis: nullableStr,
  status: z.enum(["CONFIRMED", "UNCONFIRMED", "UNKNOWN", "DECLINED"]),
  sourceNote: nullableStr,
  updatedAt: str,
  ageHours: num,
  possiblyOutOfDate: bool,
  timing: z.enum(["BEFORE_DEADLINE", "AFTER_DEADLINE", "OVERDUE", "NOT_STATED"]),
  scope: z.enum(["PROJECT", "QUOTA_CELL"]),
});

export const vendorIntelligenceSchema = z.object({
  context: analyticsContextSchema,
  scope: z.literal("PROJECT"),
  tracked: bool,
  vendorCount: int,
  incidencePolicy: str,
  vendors: z.array(vendorViewSchema.omit({ commitments: true }).extend({
    graded: z.object({ rejection: z.boolean().nullable(), incidence: z.boolean().nullable() }),
    pace: z.object({ observedValidPerDay: nullableNum, elapsedHours: nullableNum, fromObservationId: nullableStr, toObservationId: nullableStr, basis: str }),
    freshness: z.object({ status: str, ageHours: nullableNum, latestObservedAt: nullableStr }),
    coverage: z.object({ reporting: bool, missingFields: z.array(str) }),
    commitments: z.array(commitmentIntelSchema),
    capacityBreakdown: z.object({
      allocatedCompletes: nullableInt, deliveredValidCompletes: nullableInt, remainingAllocation: nullableInt, confirmedAdditional: int,
      confirmedIncremental: int, confirmedIncludedInBaseline: int, unconfirmedAdditional: int, unknownCapacityRecords: int, declinedRecords: int, note: str,
    }),
  })),
  comparison: z.object({
    basis: str,
    rejection: z.object({
      minGrossCompletes: int,
      rows: z.array(z.object({ vendorId: str, vendorName: str, rejectionRatePct: num, grossCompletes: int, othersPooledRatePct: nullableNum, gapPoints: nullableNum })),
      notComparable: z.array(z.object({ vendorId: str, reason: str })),
    }),
    incidence: z.object({
      policy: str,
      rows: z.array(z.object({ vendorId: str, vendorName: str, incidencePct: num, denominator: int })),
      notComparable: z.array(z.object({ vendorId: str, reason: str })),
    }),
    loi: z.object({ rows: z.array(z.object({ vendorId: str, medianLoiMinutes: num })), note: str }),
    cpi: z.object({ groups: z.array(z.object({ currency: str, cpiBasis: nullableStr, vendors: z.array(z.object({ vendorId: str, cpi: num })) })), note: str }),
  }),
  findings: z.array(findingSchema),
  notes: z.array(str),
});

export const portfolioVendorsSchema = z.object({
  scope: z.literal("PORTFOLIO"),
  referenceTime: str,
  analyticsVersion: str,
  vendors: z.array(z.object({
    vendorId: str,
    vendorName: str,
    projectCount: int,
    reportingProjectCount: int,
    totals: z.object({ validCompletes: nullableInt, validCompletesProjects: int, pooledRejectionRatePct: nullableNum, pooledGrossCompletes: int, note: str }),
    projects: z.array(z.object({
      projectId: str, projectName: str, fieldworkStage: stageSchema.nullable(), market: nullableStr, latestObservedAt: nullableStr, grossCompletes: nullableInt,
      rejectedCompletes: nullableInt, validCompletes: nullableInt, rejectionRatePct: nullableNum, rejectionGraded: z.boolean().nullable(), allocatedCompletes: nullableInt,
      allocationFilledPct: nullableNum, cpi: nullableNum, currency: nullableStr, cpiBasis: nullableStr, capacity: capacitySchema,
    })),
  })),
  notes: z.array(str),
});

export const qualityIntelligenceSchema = z.object({
  context: analyticsContextSchema,
  definitions: z.record(str, str),
  position: z.object({
    asOf: nullableStr, snapshotId: nullableStr, grossCompletes: nullableInt, confirmedRejections: nullableInt, pendingReview: nullableInt,
    netValidCompletes: nullableInt, rejectionRatePct: nullableNum, rejectionGraded: z.boolean().nullable(), minGrossCompletes: int,
    thresholds: z.object({ watchRatePct: num, atRiskRatePct: num }), targetSample: int, outstandingSample: nullableInt, replacementRequirement: nullableInt,
    outstandingNotYetDelivered: nullableInt, netValidIfAllPendingRejected: nullableInt,
  }),
  series: z.array(z.object({ snapshotId: str, snapshotAt: str, grossCompletes: int, rejectedCompletes: int, netValidCompletes: nullableInt, rejectionRatePct: nullableNum, pendingReviewCompletes: nullableInt })),
  intervals: z.array(z.object({ fromSnapshotId: str, toSnapshotId: str, fromAt: str, toAt: str, hours: num, grossAdded: nullableInt, rejectionsConfirmed: nullableInt, netChange: nullableInt, netValidFell: bool })),
  intervalNote: str,
  reopenedQuotaRequirements: z.array(z.object({
    groupId: str, groupName: str, cellId: str, label: str, enforcement: str, target: int, validCompletes: nullableInt, remainingSample: nullableInt,
    falls: z.array(z.object({ fromAt: str, toAt: str, fall: int })), totalFall: int, stillBelowPeakBy: int,
  })),
  vendors: z.object({
    coverage: z.object({ allocated: int, reportingRejections: int }),
    rows: z.array(z.object({
      vendorId: str, vendorName: str, observedAt: nullableStr, grossCompletes: nullableInt, rejectedCompletes: nullableInt, pendingReviewCompletes: nullableInt,
      rejectionRatePct: nullableNum, graded: z.boolean().nullable(),
    })),
    note: str,
  }),
  findings: z.array(findingSchema),
  notes: z.array(str),
});

export const deliveryForecastSchema = z.object({
  context: analyticsContextSchema,
  state: z.enum(["BASELINE", "NO_HISTORY", "INSUFFICIENT_HISTORY", "STALE_DATA", "SOFT_LAUNCH", "COMPLETED", "DEADLINE_PASSED", "TARGET_MET"]),
  observed: z.object({ asOf: nullableStr, snapshotId: nullableStr, targetSample: int, netValidCompletes: nullableInt, remainingSample: nullableInt, completionPct: nullableNum }),
  time: z.object({ deadlineAt: str, remainingHours: num, remainingDays: num, deadlinePassed: bool, clientDeliveryAt: nullableStr, clientDeliveryRemainingDays: nullableNum, basis: str }),
  pace: z.object({
    unit: str, requiredPerDay: nullableNum, observedPerDay: nullableNum, observedNetChange: nullableInt, windowHours: nullableNum, fromSnapshotId: nullableStr,
    toSnapshotId: nullableStr, basis: str, scope: str, lookbackHours: num, excludedPreFullLaunchSnapshots: int, negative: bool,
  }),
  baseline: z.object({
    kind: str,
    illustrative: bool,
    reason: str.optional(),
    rawProjectedNetAtDeadline: int.optional(),
    targetCappedAttainment: int.optional(),
    projectedShortfall: int.optional(),
    projectedExcess: int.optional(),
    projectedCompletionPct: nullableNum.optional(),
    boundedAtZero: bool.optional(),
    netChangeOverRemainingTime: nullableInt.optional(),
  }),
  timeToTarget: z.object({ daysNeededAtObservedPace: nullableNum, illustrativeTargetReachedAt: nullableStr, beforeDeadline: z.boolean().nullable(), note: str }),
  quota: z.object({
    hardQuotaFeasibility: z.enum(["NO_HARD_QUOTAS", "SOME_PROJECTED_SHORT", "NOT_ESTABLISHED", "ALL_PROJECTED_MET"]),
    hardCellsProjectedShort: z.array(outstandingRequirementSchema),
    hardCellsNotProjected: z.array(outstandingRequirementSchema),
    jointFeasibility: jointFeasibilitySchema,
    deliveryStatus: str,
    note: str,
  }),
  evidence: z.object({ level: z.enum(["SUFFICIENT", "LIMITED", "INSUFFICIENT"]), reasons: z.array(str), snapshotsInScope: int, snapshotsInWindow: int, intervalHours: z.array(num), freshness: str, note: str }),
  assumptions: z.array(str),
  explanation: z.array(str),
  deliveryOutlook: z.object({
    status: z.enum(["ON_TRACK", "AGGREGATE_SHORT", "AGGREGATE_ON_TRACK_HARD_QUOTA_SHORT", "AGGREGATE_ON_TRACK_HARD_QUOTA_NOT_ESTABLISHED", "NOT_PROJECTED", "CLOSED", "CLOSED_HARD_QUOTA_UNMET"]),
    aggregate: z.enum(["ON_TRACK", "SHORT", "NOT_PROJECTED", "CLOSED"]),
    hardQuota: str,
    mandatoryQuotaRisk: bool,
    criticalHardCells: z.array(z.object({ cellId: str, label: str, groupName: str, status: str, projectedShortfall: nullableInt, remainingSample: nullableInt })),
    message: str,
  }),
  risk: z.object({ level: riskLevelSchema, label: str, reasons: z.array(riskReasonSchema) }),
});

export const outcomeStatusSchema = z.enum(["FEASIBLE", "FEASIBLE_PENDING_BUDGET", "FEASIBLE_IF_APPROVED", "CONDITIONAL", "INFEASIBLE", "INDETERMINATE", "CONSTRAINT_VIOLATION", "NOT_APPLICABLE"]);

const simulationCostSchema = z.object({
  status: z.enum(["NONE", "KNOWN", "PARTIAL", "UNKNOWN", "MIXED_CURRENCY"]),
  currency: nullableStr,
  totalCost: nullableNum,
  knownSubtotal: nullableNum,
  confirmedTierCost: nullableNum,
  byCurrency: z.array(z.object({ currency: str, knownCost: num })),
  unknownItems: int,
  note: nullableStr,
});

const simulationSummaryShape = {
  outcome: z.object({
    status: outcomeStatusSchema, delivery: str, reasons: z.array(str),
    conditions: z.array(z.object({ code: z.enum(["CLIENT_APPROVAL", "BUDGET_CONFIRMATION", "CAPACITY_CONFIRMATION", "NON_OVERLAP_EVIDENCE"]), message: str })),
    constraintsSatisfied: bool, hypothetical: bool,
  }),
  aggregate: z.object({
    status: str, targetSample: int, netValidCompletes: nullableInt, baselineProjectedNet: nullableInt, baselineShortfall: nullableInt,
    confirmedAdditional: int, conditionalAdditional: int, scenarioProjectedNetConfirmed: nullableInt, scenarioProjectedNetConditional: nullableInt,
    remainingShortfallConfirmed: nullableInt, remainingShortfallConditional: nullableInt, projectTargetUnchanged: bool, note: str,
  }),
  quota: z.object({
    status: str,
    cells: z.array(z.object({
      groupId: str, groupName: str, cellId: str, label: str, target: int, effectiveTarget: int, relaxed: bool, validCompletes: nullableInt,
      observedAt: nullableStr, observationId: nullableStr, observedPerDay: nullableNum, baselineProjected: nullableInt, baselineShortfall: nullableInt,
      confirmedAdditional: int, conditionalAdditional: int, remainingShortfallConfirmed: nullableInt, remainingShortfallConditional: nullableInt,
      status: str, projectLevelCapacityApplied: bool,
    })),
    currentSpecification: z.object({ met: bool, message: str }).nullable(),
    note: str,
  }),
  cost: simulationCostSchema,
  budget: z.object({ status: z.enum(["NOT_PROVIDED", "WITHIN_BUDGET", "OVER_BUDGET", "NOT_ASSESSABLE"]), available: nullableNum, currency: nullableStr, remaining: nullableNum, overBy: nullableNum, note: nullableStr }),
  deadline: z.object({
    originalDeadlineAt: str, scenarioDeadlineAt: str, extensionHours: int, hypotheticalExtension: bool, remainingHours: num, remainingDays: num,
    deadlinePassed: bool, clientDeliveryAt: nullableStr, extensionBeyondClientDelivery: z.boolean().nullable(),
  }),
  issues: z.array(z.object({ code: str, severity: str, blocking: bool, message: str, details: z.unknown().nullable() })),
  approvals: z.array(z.object({ kind: z.enum(["CLIENT", "COMMERCIAL", "VENDOR"]), code: str, message: str })),
  uncertainties: z.array(z.object({ code: str, message: str })),
};

export const simulationSchema = z.object({
  simulationOnly: z.literal(true),
  notice: str,
  appliedChanges: z.array(z.never()),
  context: z.object({ projectId: str, projectName: str, fieldworkStage: stageSchema, referenceTime: str, rulesVersion: str, analyticsVersion: str, revision: int, synthetic: bool }),
  scenario: z.object({ label: nullableStr, actions: z.array(z.record(str, z.unknown())), availableBudget: nullableNum, budgetCurrency: nullableStr }),
  ...simulationSummaryShape,
  contributions: z.array(z.object({
    actionIndex: int, type: str, source: str, commitmentId: nullableStr, commitmentStatus: nullableStr, vendorId: str, vendorName: str, vendorRelation: str,
    scope: z.enum(["PROJECT", "QUOTA_CELL"]), quotaCellId: nullableStr, requested: nullableInt, recordedCapacity: nullableInt, counted: int,
    tier: z.enum(["CONFIRMED", "CONDITIONAL", "NOT_COUNTED"]), requiresExtension: bool, deliverBy: nullableStr, incrementality: str, capacityBasisDeclared: bool,
    cost: z.object({ status: str, cost: nullableNum, currency: nullableStr, grossCompletesNeeded: nullableInt, reason: nullableStr }),
    notes: z.array(str),
  })),
  assumptions: z.array(str),
  evidence: z.object({
    latestSnapshotId: nullableStr, latestSnapshotAt: nullableStr, paceFromSnapshotId: nullableStr, paceToSnapshotId: nullableStr, observedPerDay: nullableNum,
    requiredPerDay: nullableNum, freshness: str, commitmentIds: z.array(str), quotaObservationIds: z.array(str),
  }),
});

const optionsContextSchema = z.object({ projectId: str, projectName: str, fieldworkStage: stageSchema, referenceTime: str, rulesVersion: str, analyticsVersion: str, revision: int, synthetic: bool });

export const recoveryOptionsSchema = z.object({
  context: optionsContextSchema,
  notice: str,
  applicable: bool,
  notApplicableReason: nullableStr,
  baseline: z.object({
    state: str,
    observed: deliveryForecastSchema.shape.observed,
    pace: deliveryForecastSchema.shape.pace,
    baseline: deliveryForecastSchema.shape.baseline,
    time: deliveryForecastSchema.shape.time,
    evidence: deliveryForecastSchema.shape.evidence,
  }),
  quota: z.object({ deliveryStatus: str, outstandingHardRequirements: z.array(outstandingRequirementSchema), jointFeasibility: jointFeasibilitySchema }),
  commitments: z.array(z.object({
    commitmentId: str, vendorId: str, vendorName: str, scope: z.enum(["PROJECT", "QUOTA_CELL"]), quotaCellId: nullableStr, cellLabel: nullableStr,
    status: z.enum(["CONFIRMED", "UNCONFIRMED", "UNKNOWN", "DECLINED"]), capacityBasis: nullableStr, additionalValidCompletes: nullableInt, deliverBy: nullableStr, cpi: nullableNum,
    currency: nullableStr, cpiBasis: nullableStr, unitCostPerValidComplete: nullableNum, updatedAt: str, ageHours: num, sourceNote: nullableStr,
    eligibility: z.enum(["CONFIRMED_ELIGIBLE", "CONDITIONAL", "NOT_COUNTABLE"]), reasons: z.array(str),
  })),
  vendors: z.array(z.object({
    vendorId: str, vendorName: str, relation: z.enum(["ALLOCATED", "NOT_ALLOCATED"]),
    allocation: z.object({ allocatedCompletes: nullableInt, cpi: nullableNum, currency: nullableStr, cpiBasis: nullableStr, status: str }).nullable(),
    latestValidCompletes: nullableInt, latestRejectionRatePct: nullableNum, otherProjects: z.array(str), note: nullableStr,
  })),
  quotaCells: z.array(z.object({ cellId: str, label: str, groupName: str, enforcement: z.enum(["HARD", "SOFT"]), target: int })),
  limits: z.object({ maxExtensionHours: int, maxScenarioActions: int }),
  candidates: z.array(z.object({
    candidateId: str,
    title: str,
    strategy: str,
    description: str,
    heuristic: str.optional(),
    scenario: z.object({ projectId: str, actions: z.array(z.record(str, z.unknown())) }).nullable(),
    result: z.object(simulationSummaryShape),
    gap: z.object({ aggregateShortfall: nullableInt, hardCellsShort: z.array(z.object({ cellId: str, label: str, shortfall: int })) }).nullable().optional(),
  })),
  candidateOrdering: str,
});

export type PortfolioIntelligence = z.infer<typeof portfolioIntelligenceSchema>;
export type PortfolioRow = z.infer<typeof portfolioRowSchema>;
export type AttentionItem = z.infer<typeof attentionItemSchema>;
export type Finding = z.infer<typeof findingSchema>;
export type Severity = z.infer<typeof severitySchema>;
export type SurveyPerformance = z.infer<typeof surveyPerformanceSchema>;
export type QuotaIntelligence = z.infer<typeof quotaIntelligenceSchema>;
export type QuotaCellIntel = z.infer<typeof quotaCellIntelSchema>;
export type CellStatus = z.infer<typeof cellStatusSchema>;
export type VendorIntelligence = z.infer<typeof vendorIntelligenceSchema>;
export type PortfolioVendors = z.infer<typeof portfolioVendorsSchema>;
export type QualityIntelligence = z.infer<typeof qualityIntelligenceSchema>;
export type DeliveryForecast = z.infer<typeof deliveryForecastSchema>;
export type RecoveryOptions = z.infer<typeof recoveryOptionsSchema>;
export type Simulation = z.infer<typeof simulationSchema>;
export type OutcomeStatus = z.infer<typeof outcomeStatusSchema>;

// ---------------------------------------------------------------------------------------
// Phase 3: internal recovery actions (tracking records). Recording or updating one changes
// no fieldwork figure and contacts nobody; external decisions stay PENDING.
// ---------------------------------------------------------------------------------------

export const actionStatusSchema = z.enum(["OPEN", "IN_PROGRESS", "COMPLETED", "CANCELLED"]);
export const actionTypeSchema = z.enum([
  "REQUEST_VENDOR_CAPACITY_CONFIRMATION", "REQUEST_ADDITIONAL_SAMPLE", "REQUEST_TARGETED_QUOTA_RECOVERY", "REQUEST_UPDATED_OBSERVATIONS",
  "INVESTIGATE_LOW_INCIDENCE", "INVESTIGATE_LOI_DEVIATION", "REVIEW_QUALITY_REJECTIONS", "REQUEST_DEADLINE_EXTENSION",
  "REQUEST_QUOTA_RELAXATION", "ESCALATE_DELIVERY_RISK", "REQUEST_BUDGET_APPROVAL",
]);

const evidenceValueSchema = z.union([num, str, bool, z.null()]);
const externalDecisionSchema = z.object({ kind: str, code: str, message: str, status: z.literal("PENDING") });
const conditionSchema = z.object({ code: str, message: str });
const actionEvidenceSchema = z.object({ ref: str, tool: str, label: str, value: evidenceValueSchema, unit: nullableStr, observedAt: nullableStr });
const actionParametersSchema = z.object({
  vendorId: str.optional(), commitmentId: str.optional(), quotaCellId: str.optional(), completes: int.optional(), extensionHours: int.optional(),
  newTarget: int.optional(), amount: num.optional(), currency: str.optional(), note: str.optional(),
});
/** The material part of a simulation that a proposal claims and the backend re-derives. */
const scenarioDigestSchema = z.object({
  status: str, conditions: z.array(str), remainingShortfallConfirmed: nullableInt, remainingShortfallConditional: nullableInt,
  costStatus: str, totalCost: nullableNum, currency: nullableStr,
});
const investigationRefSchema = z.object({ investigationId: str, mode: z.enum(["MOCK", "OPENAI"]), question: str });

/** A proposal in its canonical, backend-normalised form: exactly what an approval is bound to. */
export const actionProposalSchema = z.object({
  projectId: str,
  actionType: actionTypeSchema,
  description: str,
  parameters: actionParametersSchema,
  scenario: z.record(str, z.unknown()).nullable(),
  scenarioResult: scenarioDigestSchema.nullable(),
  evidence: z.array(actionEvidenceSchema),
  investigation: investigationRefSchema,
  sourceRevision: int,
  sourceGeneration: str,
});

export const actionPreviewSchema = z.object({
  preview: z.literal(true),
  saved: z.literal(false),
  valid: bool,
  errorCount: int,
  errors: z.array(problemSchema.extend({ details: z.unknown().optional() })),
  notice: str,
  store: z.object({ revision: int, storeGeneration: str }),
  proposal: actionProposalSchema.nullable(),
  proposalJson: nullableStr,
  proposalSha256: nullableStr,
  actionTypeLabel: str.optional(),
  project: z.object({ projectId: str, projectName: str, clientName: str, deadlineAt: str }).optional(),
  revalidation: z.object({
    simulated: bool,
    outcome: simulationSummaryShape.outcome.nullable(),
    digest: scenarioDigestSchema.nullable(),
    uncertainties: z.array(conditionSchema),
    matchesProposal: bool,
  }).optional(),
  requiredExternalApprovals: z.array(externalDecisionSchema).optional(),
  outstandingConditions: z.array(conditionSchema).optional(),
  wouldChange: z.object({ recoveryActions: int, fieldworkData: z.literal("NOTHING") }).optional(),
});

const actionHistorySchema = z.object({
  at: str, by: str, event: z.enum(["RECORDED", "STATUS_CHANGED"]), fromStatus: actionStatusSchema.nullable(), toStatus: actionStatusSchema, note: nullableStr,
});

export const recoveryActionSchema = z.object({
  actionId: str,
  projectId: str,
  actionType: actionTypeSchema,
  actionTypeLabel: str,
  description: str,
  parameters: actionParametersSchema,
  internalOnly: z.literal(true),
  status: actionStatusSchema,
  scenario: z.record(str, z.unknown()).nullable(),
  scenarioResult: scenarioDigestSchema.extend({
    outcome: simulationSummaryShape.outcome, uncertainties: z.array(conditionSchema), simulatedAt: str, referenceTime: str,
  }).nullable(),
  evidence: z.array(actionEvidenceSchema),
  evidenceDigest: str,
  investigation: investigationRefSchema,
  sourceRevision: int,
  storeGeneration: str,
  approval: z.object({ approvalId: str, approvedBy: str, approvedAt: str, expiresAt: str, expectedRevision: int, proposalSha256: str, meaning: str }),
  requiredExternalApprovals: z.array(externalDecisionSchema),
  outstandingConditions: z.array(conditionSchema),
  history: z.array(actionHistorySchema),
  createdAt: str,
  updatedAt: str,
});

export const actionSummarySchema = z.object({
  actionId: str,
  projectId: str,
  projectName: nullableStr,
  clientName: nullableStr,
  actionType: actionTypeSchema,
  actionTypeLabel: str,
  description: str,
  status: actionStatusSchema,
  internalOnly: z.literal(true),
  approvedBy: str,
  approvedAt: str,
  updatedAt: str,
  evidenceCount: int,
  evidenceSummary: z.array(z.object({ ref: str, label: str, value: evidenceValueSchema, unit: nullableStr })),
  scenarioStatus: nullableStr,
  requiredExternalApprovals: z.array(externalDecisionSchema),
  externalDecisionsPending: int,
  outstandingConditions: z.array(conditionSchema),
  historyCount: int,
  allowedTransitions: z.array(actionStatusSchema),
});

export const actionListSchema = z.object({
  scope: str,
  filters: z.object({ projectId: nullableStr, status: actionStatusSchema.nullable() }),
  total: int,
  totalRecorded: int,
  countsByStatus: z.object({ OPEN: int, IN_PROGRESS: int, COMPLETED: int, CANCELLED: int }),
  externalDecisionsPending: int,
  actions: z.array(actionSummarySchema),
  filterOptions: z.object({ statuses: z.array(actionStatusSchema), projects: z.array(z.object({ projectId: str, projectName: nullableStr })) }),
  notice: str,
  actionTypes: z.array(z.object({
    actionType: actionTypeSchema, label: str, requiredParameters: z.array(str), externalDecision: z.object({ kind: str, code: str }).nullable(),
  })),
});

export const actionDetailSchema = z.object({
  action: recoveryActionSchema,
  summary: actionSummarySchema,
  project: z.object({ projectId: str, projectName: str, clientName: str, deadlineAt: str, targetSample: int, fieldworkStage: stageSchema }).nullable(),
  auditEvents: z.array(z.object({ seq: int, eventId: str, operation: str, eventType: z.enum(["CHANGE", "REPLAY"]), actor: str, occurredAt: str, summary: z.unknown() })),
  allowedTransitions: z.array(actionStatusSchema),
  notice: str,
});

/** What recording an action, or changing its internal status, saved. */
export const actionSavedSchema = savedSchema.extend({ action: recoveryActionSchema, notice: str });

export type ActionStatus = z.infer<typeof actionStatusSchema>;
export type ActionType = z.infer<typeof actionTypeSchema>;
export type ActionProposal = z.infer<typeof actionProposalSchema>;
export type ActionPreview = z.infer<typeof actionPreviewSchema>;
export type RecoveryAction = z.infer<typeof recoveryActionSchema>;
export type ActionSummary = z.infer<typeof actionSummarySchema>;
export type ActionList = z.infer<typeof actionListSchema>;
export type ActionDetail = z.infer<typeof actionDetailSchema>;
export type ActionSaved = z.infer<typeof actionSavedSchema>;
export type ScenarioDigest = z.infer<typeof scenarioDigestSchema>;
