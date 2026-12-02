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
    importCount: int, auditEventCount: int,
  }),
  clock: z.object({ mode: str, referenceTime: nullableStr, fixed: bool }),
  rulesVersion: str,
  methods: z.object({ read: z.array(str), preview: z.array(str), write: z.array(str) }),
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
  allocation: z.object({ allocatedCompletes: nullableInt, cpi: nullableNum, currency: nullableStr, status: str }).nullable(),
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
