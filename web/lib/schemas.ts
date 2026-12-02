// Zod schemas for everything the fieldwork backend returns.
// The backend is the single source of truth for every figure; these schemas only
// check that what arrived through the Gateway has the expected shape.

import { z } from "zod";

const num = z.number();
const int = z.number().int();
const nullableNum = z.number().nullable();
const nullableInt = z.number().int().nullable();

export const riskLevelSchema = z.enum([
  "CRITICAL", "AT_RISK", "INSUFFICIENT_DATA", "SOFT_LAUNCH_REVIEW", "WATCH", "ON_TRACK", "COMPLETED",
]);
export const stageSchema = z.enum(["SOFT_LAUNCH", "FULL_LAUNCH", "COMPLETED"]);
export const freshnessStatusSchema = z.enum(["FRESH", "AGING", "STALE", "NO_DATA", "NOT_APPLICABLE"]);

export const metaSchema = z.object({
  service: z.string(),
  serviceVersion: z.string(),
  synthetic: z.boolean(),
  clockMode: z.string().nullable(),
  referenceTime: z.string().nullable(),
});

export const healthSchema = z.object({
  status: z.string(),
  service: z.string(),
  serviceVersion: z.string(),
  readOnly: z.boolean(),
  runtime: z.object({ pid: int, nodeVersion: z.string(), platform: z.string() }),
  dataset: z.object({
    datasetId: z.string(), synthetic: z.boolean(), seed: int, source: z.string(), projectCount: int, snapshotCount: int,
  }),
  clock: z.object({ mode: z.string(), referenceTime: z.string().nullable() }),
  rulesVersion: z.string(),
  methods: z.array(z.string()),
});

export const projectSummarySchema = z.object({
  priorityRank: int,
  projectId: z.string(),
  projectName: z.string(),
  clientName: z.string(),
  market: z.string(),
  marketCode: z.string(),
  fieldworkStage: stageSchema,
  targetSample: int,
  deadlineAt: z.string(),
  netValidCompletes: nullableInt,
  remainingSample: nullableInt,
  completionPct: nullableNum,
  rejectionRatePct: nullableNum,
  remainingDays: num,
  deadlinePassed: z.boolean(),
  requiredPerDay: nullableNum,
  observedPerDay: nullableNum,
  projectedShortfall: nullableInt,
  freshnessStatus: freshnessStatusSchema,
  freshnessAgeHours: nullableNum,
  latestSnapshotAt: z.string().nullable(),
  riskLevel: riskLevelSchema,
  riskLabel: z.string(),
  primaryReason: z.string().nullable(),
});

export const projectListSchema = z.object({ projects: z.array(projectSummarySchema), total: int });

export const portfolioSchema = z.object({
  referenceTime: z.string(),
  projectCount: int,
  activeProjectCount: int,
  completedProjectCount: int,
  stageCounts: z.record(z.string(), int),
  sample: z.object({
    scope: z.string(),
    totalTargetSample: int,
    netValidCompletes: int,
    outstandingSample: int,
    completionPct: nullableNum,
    projectsWithUnknownDelivery: int,
    projectsWithStaleData: int,
  }),
  riskDistribution: z.array(z.object({ level: riskLevelSchema, label: z.string(), count: int })),
  needsAttentionCount: int,
  freshness: z.object({
    latestSnapshotAt: z.string().nullable(),
    oldestActiveSnapshotAt: z.string().nullable(),
    counts: z.record(z.string(), int),
  }),
  nextDeadlines: z.array(z.object({
    projectId: z.string(), projectName: z.string(), deadlineAt: z.string(), remainingDays: num, riskLevel: riskLevelSchema,
  })),
  rulesVersion: z.string(),
});

export const projectSchema = z.object({
  projectId: z.string(),
  projectName: z.string(),
  clientName: z.string(),
  market: z.string(),
  marketCode: z.string(),
  audience: z.string(),
  fieldworkStage: stageSchema,
  targetSample: int,
  expectedIncidencePct: num,
  expectedLoiMinutes: num,
  startAt: z.string(),
  deadlineAt: z.string(),
  currency: z.string(),
  quotaGroup: z.object({
    dimension: z.string(),
    cells: z.array(z.object({ cellId: z.string(), label: z.string(), target: int })),
  }).nullable(),
  latestSnapshotAt: z.string().nullable(),
});

export const riskReasonSchema = z.object({
  code: z.string(),
  severity: z.enum(["CRITICAL", "AT_RISK", "WATCH", "INFO"]),
  message: z.string(),
  provisional: z.boolean(),
});

export const performanceSchema = z.object({
  projectId: z.string(),
  fieldworkStage: stageSchema,
  referenceTime: z.string(),
  observed: z.object({
    asOf: z.string().nullable(),
    latestSnapshotId: z.string().nullable(),
    snapshotCount: int,
    targetSample: int,
    starts: nullableInt,
    grossCompletes: nullableInt,
    rejectedCompletes: nullableInt,
    netValidCompletes: nullableInt,
    remainingSample: nullableInt,
    overDelivery: nullableInt,
    completionPct: nullableNum,
    rejectionRatePct: nullableNum,
    terminates: nullableInt,
    overQuotas: nullableInt,
    dropouts: nullableInt,
    medianLoiMinutes: nullableNum,
    expectedLoiMinutes: num,
    loiRatioToExpected: nullableNum,
  }),
  incidence: z.object({
    provisional: z.boolean(),
    definition: z.string(),
    expectedPct: num,
    cumulativePct: nullableNum,
    recentPct: nullableNum,
    recentScreened: nullableInt,
    recentRatioToExpected: nullableNum,
  }),
  schedule: z.object({
    startAt: z.string(),
    deadlineAt: z.string(),
    remainingHours: num,
    remainingDays: num,
    deadlinePassed: z.boolean(),
    elapsedSharePct: nullableNum,
  }),
  freshness: z.object({
    status: freshnessStatusSchema,
    ageHours: nullableNum,
    latestSnapshotAt: z.string().nullable(),
    freshMaxHours: num,
    agingMaxHours: num,
  }),
  pace: z.object({
    unit: z.string(),
    requiredPerDay: nullableNum,
    observedPerDay: nullableNum,
    observedNetChange: nullableInt,
    observedElapsedHours: nullableNum,
    fromSnapshotId: z.string().nullable(),
    toSnapshotId: z.string().nullable(),
    basis: z.string(),
    lookbackHours: num,
  }),
  projection: z.object({
    kind: z.string(),
    illustrative: z.boolean(),
    projectedNetAtDeadline: nullableInt,
    projectedShortfall: nullableInt,
    projectedCompletionPct: nullableNum,
    assumptions: z.array(z.string()),
  }),
  quota: z.object({
    provisional: z.boolean(),
    tracked: z.boolean(),
    dimension: z.string().nullable(),
    cells: z.array(z.object({
      cellId: z.string(),
      label: z.string(),
      target: int,
      netValidCompletes: int,
      remainingSample: int,
      completionPct: num,
      lagPoints: num,
    })),
    worstCell: z.object({ cellId: z.string(), label: z.string(), lagPoints: num }).nullable(),
  }),
  risk: z.object({
    level: riskLevelSchema,
    label: z.string(),
    rulesVersion: z.string(),
    reasons: z.array(riskReasonSchema),
  }),
});

export const projectDetailsSchema = z.object({ project: projectSchema, performance: performanceSchema });

export const snapshotSchema = z.object({
  snapshotId: z.string(),
  snapshotAt: z.string(),
  starts: int,
  grossCompletes: int,
  rejectedCompletes: int,
  netValidCompletes: int,
  terminates: int,
  overQuotas: int,
  dropouts: int,
  inProgress: int,
  medianLoiMinutes: nullableNum,
  netChangeSincePrevious: nullableInt,
  grossChangeSincePrevious: nullableInt,
  rejectedChangeSincePrevious: nullableInt,
  hoursSincePrevious: nullableNum,
});

export const snapshotListSchema = z.object({
  projectId: z.string(),
  snapshots: z.array(snapshotSchema),
  total: int,
});

export type RiskLevel = z.infer<typeof riskLevelSchema>;
export type Stage = z.infer<typeof stageSchema>;
export type FreshnessStatus = z.infer<typeof freshnessStatusSchema>;
export type Meta = z.infer<typeof metaSchema>;
export type ServiceHealth = z.infer<typeof healthSchema>;
export type ProjectSummary = z.infer<typeof projectSummarySchema>;
export type Portfolio = z.infer<typeof portfolioSchema>;
export type Project = z.infer<typeof projectSchema>;
export type Performance = z.infer<typeof performanceSchema>;
export type RiskReason = z.infer<typeof riskReasonSchema>;
export type Snapshot = z.infer<typeof snapshotSchema>;
