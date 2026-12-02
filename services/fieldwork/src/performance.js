'use strict';
/**
 * Assembles project and portfolio views from the dataset using the pure functions in
 * calculations.js. Still pure: the reference time is passed in as `nowMs`.
 *
 * Observed figures (from snapshots) and projections (constant-pace estimates) are kept
 * in separate objects so they can never be confused downstream.
 */
const calc = require('./calculations');
const { RISK_LEVELS, RISK_LABELS } = require('./rules');

const toIso = (ms) => new Date(ms).toISOString().replace('.000Z', 'Z');

/** Snapshots of one project, oldest first. */
function snapshotsOf(dataset, projectId) {
  return dataset.snapshots
    .filter((s) => s.projectId === projectId)
    .sort((a, b) => calc.parseTimestamp(a.snapshotAt) - calc.parseTimestamp(b.snapshotAt));
}

/**
 * Snapshot history with the derived net figures, oldest first.
 * netChange can be negative when confirmed rejections outnumber new completes.
 */
function buildSnapshotSeries(snapshots) {
  let previous = null;
  return snapshots.map((s) => {
    const at = calc.parseTimestamp(s.snapshotAt);
    const netValid = calc.netValidCompletes(s.grossCompletes, s.rejectedCompletes);
    const row = {
      snapshotId: s.snapshotId,
      snapshotAt: s.snapshotAt,
      starts: s.starts,
      grossCompletes: s.grossCompletes,
      rejectedCompletes: s.rejectedCompletes,
      netValidCompletes: netValid,
      terminates: s.terminates,
      overQuotas: s.overQuotas,
      dropouts: s.dropouts,
      inProgress: s.starts - s.grossCompletes - s.terminates - s.overQuotas - s.dropouts,
      medianLoiMinutes: s.medianLoiMinutes,
      quotaCompletes: s.quotaCompletes,
      dataAvailability: s.dataAvailability,
      netChangeSincePrevious: previous ? netValid - previous.netValid : null,
      grossChangeSincePrevious: previous ? s.grossCompletes - previous.gross : null,
      rejectedChangeSincePrevious: previous ? s.rejectedCompletes - previous.rejected : null,
      hoursSincePrevious: previous ? calc.roundTo((at - previous.at) / calc.HOUR_MS, 1) : null,
    };
    previous = { at, netValid, gross: s.grossCompletes, rejected: s.rejectedCompletes };
    return row;
  });
}

/** PROVISIONAL quota view for the single tracked quota dimension. Cells of one dimension only. */
function buildQuotaView(project, latest, overallCompletionPct) {
  if (!project.quotaGroup || !latest || !latest.quotaCompletes) {
    return { tracked: false, dimension: null, cells: [], worstCell: null };
  }
  const cells = project.quotaGroup.cells.map((cell) => {
    const netValid = latest.quotaCompletes[cell.cellId];
    const pct = calc.completionPct(cell.target, netValid);
    return {
      cellId: cell.cellId,
      label: cell.label,
      target: cell.target,
      netValidCompletes: netValid,
      remainingSample: calc.remainingSample(cell.target, netValid),
      completionPct: pct,
      // Positive = the cell is behind the project's overall completion.
      lagPoints: calc.roundTo(overallCompletionPct - pct, 1),
    };
  });
  const worst = cells.reduce((a, b) => (b.lagPoints > a.lagPoints ? b : a));
  return {
    tracked: true,
    dimension: project.quotaGroup.dimension,
    cells,
    worstCell: worst.lagPoints > 0 ? { cellId: worst.cellId, label: worst.label, lagPoints: worst.lagPoints } : null,
  };
}

/**
 * Full deterministic performance view of one project at the reference time.
 * @param {any} project
 * @param {any[]} snapshots snapshots of this project, any order
 * @param {number} nowMs reference time
 * @param {typeof import('./rules').RULES} rules
 */
function buildProjectPerformance(project, snapshots, nowMs, rules) {
  const ordered = [...snapshots].sort((a, b) => calc.parseTimestamp(a.snapshotAt) - calc.parseTimestamp(b.snapshotAt));
  const latest = ordered.length > 0 ? ordered[ordered.length - 1] : null;
  const target = project.targetSample;
  const deadlineMs = calc.parseTimestamp(project.deadlineAt, 'deadlineAt');
  const startMs = calc.parseTimestamp(project.startAt, 'startAt');

  const gross = latest ? latest.grossCompletes : null;
  const rejected = latest ? latest.rejectedCompletes : null;
  const netValid = calc.netValidCompletes(gross, rejected);
  const remaining = calc.remainingSample(target, netValid);
  const completion = calc.completionPct(target, netValid);
  const rejectionRate = calc.rejectionRatePct(gross, rejected);

  const time = calc.remainingTime(nowMs, deadlineMs);
  const freshness = calc.dataFreshness(nowMs, latest ? calc.parseTimestamp(latest.snapshotAt) : null, rules.freshness);

  const pace = calc.observedNetPace(ordered, { lookbackHours: rules.pace.lookbackHours });
  const required = calc.requiredPacePerDay(remaining, time.ms);
  const projection = calc.baselineProjection({ target, netValid, pacePerDay: pace.exactPerDay, remainingMs: time.ms });

  // PROVISIONAL incidence (candidate definition A), cumulative and over the pace window.
  const cumulativeIncidence = latest ? calc.candidateIncidencePct(latest.grossCompletes, latest.terminates) : null;
  let recentIncidence = null;
  let recentScreened = null;
  if (pace.fromSnapshotId && latest) {
    const from = ordered.find((s) => s.snapshotId === pace.fromSnapshotId);
    const completes = latest.grossCompletes - from.grossCompletes;
    const terminates = latest.terminates - from.terminates;
    recentScreened = completes + terminates;
    recentIncidence = calc.candidateIncidencePct(completes, terminates);
  }
  const recentIncidenceRatio = recentIncidence === null ? null : calc.roundTo(recentIncidence / project.expectedIncidencePct, 2);

  const observedLoi = latest ? latest.medianLoiMinutes : null;
  const loiRatio = observedLoi === null ? null : calc.roundTo(observedLoi / project.expectedLoiMinutes, 2);

  const quota = buildQuotaView(project, latest, completion);

  const risk = calc.classifyRisk({
    stage: project.fieldworkStage,
    target,
    netValid,
    remaining,
    deadlinePassed: time.deadlinePassed,
    freshnessStatus: freshness.status,
    freshnessAgeHours: freshness.ageHours,
    requiredPerDay: required,
    observedPerDay: pace.perDay,
    projectedShortfall: projection.projectedShortfall,
    grossCompletes: gross,
    rejectionRatePct: rejectionRate,
    recentIncidenceRatio,
    recentScreened,
    loiRatio,
    worstQuotaCell: quota.worstCell,
  }, rules);

  const isClosed = project.fieldworkStage === 'COMPLETED';
  // A projection from stale or missing data would look like current knowledge, so none is made.
  const noCurrentData = freshness.status === 'STALE' || freshness.status === 'NO_DATA';
  const elapsedShare = deadlineMs > startMs
    ? calc.roundTo(Math.min(1, Math.max(0, (nowMs - startMs) / (deadlineMs - startMs))) * 100, 1)
    : null;

  return {
    projectId: project.projectId,
    fieldworkStage: project.fieldworkStage,
    referenceTime: toIso(nowMs),
    observed: {
      asOf: latest ? latest.snapshotAt : null,
      latestSnapshotId: latest ? latest.snapshotId : null,
      snapshotCount: ordered.length,
      targetSample: target,
      starts: latest ? latest.starts : null,
      grossCompletes: gross,
      rejectedCompletes: rejected,
      netValidCompletes: netValid,
      remainingSample: remaining,
      overDelivery: calc.overDelivery(target, netValid),
      completionPct: completion,
      rejectionRatePct: rejectionRate,
      terminates: latest ? latest.terminates : null,
      overQuotas: latest ? latest.overQuotas : null,
      dropouts: latest ? latest.dropouts : null,
      medianLoiMinutes: observedLoi,
      expectedLoiMinutes: project.expectedLoiMinutes,
      loiRatioToExpected: loiRatio,
    },
    incidence: {
      provisional: true,
      definition: 'Candidate A: gross completes / (gross completes + terminates). Over-quotas and dropouts excluded. Awaiting business confirmation.',
      expectedPct: project.expectedIncidencePct,
      cumulativePct: cumulativeIncidence,
      recentPct: recentIncidence,
      recentScreened,
      recentRatioToExpected: recentIncidenceRatio,
    },
    schedule: {
      startAt: project.startAt,
      deadlineAt: project.deadlineAt,
      remainingHours: time.hours,
      remainingDays: time.days,
      deadlinePassed: time.deadlinePassed,
      elapsedSharePct: elapsedShare,
    },
    freshness: {
      // Freshness is about monitoring live fieldwork; it does not apply once fieldwork is closed.
      status: isClosed ? 'NOT_APPLICABLE' : freshness.status,
      ageHours: freshness.ageHours,
      latestSnapshotAt: latest ? latest.snapshotAt : null,
      freshMaxHours: rules.freshness.freshMaxHours,
      agingMaxHours: rules.freshness.agingMaxHours,
    },
    pace: {
      unit: 'net valid completes per day',
      // Pace still to be delivered is not meaningful once fieldwork is closed.
      requiredPerDay: isClosed ? null : required,
      observedPerDay: pace.perDay,
      observedNetChange: pace.netChange,
      observedElapsedHours: pace.elapsedHours,
      fromSnapshotId: pace.fromSnapshotId,
      toSnapshotId: pace.toSnapshotId,
      basis: pace.basis,
      lookbackHours: rules.pace.lookbackHours,
    },
    projection: isClosed
      ? { kind: 'NOT_APPLICABLE', illustrative: true, projectedNetAtDeadline: null, projectedShortfall: null, projectedCompletionPct: null, assumptions: ['Fieldwork is closed; no projection is made.'] }
      : noCurrentData
        ? { kind: 'NOT_AVAILABLE', illustrative: true, projectedNetAtDeadline: null, projectedShortfall: null, projectedCompletionPct: null, assumptions: ['The latest snapshot is stale or missing, so no projection is made.'] }
        : project.fieldworkStage === 'SOFT_LAUNCH'
        ? { kind: 'NOT_APPLICABLE', illustrative: true, projectedNetAtDeadline: null, projectedShortfall: null, projectedCompletionPct: null, assumptions: ['Soft launch traffic is deliberately limited, so its pace is not projected to the deadline.'] }
        : {
        kind: 'BASELINE_CONSTANT_PACE',
        illustrative: true,
        projectedNetAtDeadline: projection.projectedNetAtDeadline,
        projectedShortfall: projection.projectedShortfall,
        projectedCompletionPct: projection.projectedCompletionPct,
        assumptions: [
          'Illustrative constant-pace estimate, not a forecast or guarantee.',
          'Recent observed net pace continues unchanged from the reference time to the deadline.',
          'Only completes observed in the latest snapshot are counted; delivery since that snapshot is not assumed.',
          'Quota structure, vendor capacity and future quality rejections are not modelled.',
        ],
      },
    quota: { provisional: true, ...quota },
    risk: {
      level: risk.level,
      label: RISK_LABELS[risk.level],
      rulesVersion: rules.version,
      reasons: risk.reasons,
    },
  };
}

/** Compact row for the prioritised project table. */
function buildProjectSummary(project, performance) {
  return {
    projectId: project.projectId,
    projectName: project.projectName,
    clientName: project.clientName,
    market: project.market,
    marketCode: project.marketCode,
    fieldworkStage: project.fieldworkStage,
    targetSample: project.targetSample,
    deadlineAt: project.deadlineAt,
    netValidCompletes: performance.observed.netValidCompletes,
    remainingSample: performance.observed.remainingSample,
    completionPct: performance.observed.completionPct,
    rejectionRatePct: performance.observed.rejectionRatePct,
    remainingDays: performance.schedule.remainingDays,
    deadlinePassed: performance.schedule.deadlinePassed,
    requiredPerDay: performance.pace.requiredPerDay,
    observedPerDay: performance.pace.observedPerDay,
    projectedShortfall: performance.projection.projectedShortfall,
    freshnessStatus: performance.freshness.status,
    freshnessAgeHours: performance.freshness.ageHours,
    latestSnapshotAt: performance.freshness.latestSnapshotAt,
    riskLevel: performance.risk.level,
    riskLabel: performance.risk.label,
    primaryReason: (performance.risk.reasons.find((r) => r.severity !== 'INFO') || performance.risk.reasons[0] || { message: null }).message,
  };
}

/** All project summaries in priority order: risk level, then nearest deadline, then project ID. */
function buildPrioritisedProjects(dataset, nowMs, rules) {
  const rows = dataset.projects.map((project) =>
    buildProjectSummary(project, buildProjectPerformance(project, snapshotsOf(dataset, project.projectId), nowMs, rules)));
  rows.sort((a, b) =>
    RISK_LEVELS.indexOf(a.riskLevel) - RISK_LEVELS.indexOf(b.riskLevel)
    || calc.parseTimestamp(a.deadlineAt) - calc.parseTimestamp(b.deadlineAt)
    || a.projectId.localeCompare(b.projectId));
  return rows.map((row, index) => ({ priorityRank: index + 1, ...row }));
}

/**
 * Portfolio totals. Sample totals cover ACTIVE projects (not completed) only, and only
 * projects whose net valid completes are known are added up; the rest are counted in
 * `projectsWithUnknownDelivery` instead of being treated as zero.
 */
function buildPortfolioOverview(dataset, nowMs, rules) {
  const rows = buildPrioritisedProjects(dataset, nowMs, rules);
  const active = rows.filter((r) => r.fieldworkStage !== 'COMPLETED');
  const known = active.filter((r) => r.netValidCompletes !== null);
  const sum = (list, field) => list.reduce((total, r) => total + r[field], 0);
  const totalTarget = sum(active, 'targetSample');
  const netValid = sum(known, 'netValidCompletes');
  const knownTarget = sum(known, 'targetSample');
  const latestTimes = rows.filter((r) => r.latestSnapshotAt).map((r) => calc.parseTimestamp(r.latestSnapshotAt));

  return {
    referenceTime: toIso(nowMs),
    projectCount: rows.length,
    activeProjectCount: active.length,
    completedProjectCount: rows.length - active.length,
    stageCounts: Object.fromEntries(['SOFT_LAUNCH', 'FULL_LAUNCH', 'COMPLETED'].map((stage) =>
      [stage, rows.filter((r) => r.fieldworkStage === stage).length])),
    sample: {
      scope: 'Active projects (soft launch and full launch)',
      totalTargetSample: totalTarget,
      netValidCompletes: netValid,
      outstandingSample: sum(known, 'remainingSample'),
      completionPct: knownTarget > 0 ? calc.roundTo((netValid / knownTarget) * 100, 1) : null,
      projectsWithUnknownDelivery: active.length - known.length,
      projectsWithStaleData: active.filter((r) => r.freshnessStatus === 'STALE').length,
    },
    riskDistribution: RISK_LEVELS.map((level) => ({
      level,
      label: RISK_LABELS[level],
      count: rows.filter((r) => r.riskLevel === level).length,
    })),
    needsAttentionCount: rows.filter((r) => ['CRITICAL', 'AT_RISK', 'INSUFFICIENT_DATA'].includes(r.riskLevel)).length,
    freshness: {
      latestSnapshotAt: latestTimes.length > 0 ? toIso(Math.max(...latestTimes)) : null,
      oldestActiveSnapshotAt: active.some((r) => r.latestSnapshotAt)
        ? toIso(Math.min(...active.filter((r) => r.latestSnapshotAt).map((r) => calc.parseTimestamp(r.latestSnapshotAt))))
        : null,
      counts: Object.fromEntries(['FRESH', 'AGING', 'STALE', 'NO_DATA'].map((status) =>
        [status, active.filter((r) => r.freshnessStatus === status).length])),
    },
    nextDeadlines: active
      .filter((r) => !r.deadlinePassed)
      .sort((a, b) => calc.parseTimestamp(a.deadlineAt) - calc.parseTimestamp(b.deadlineAt))
      .slice(0, 3)
      .map((r) => ({ projectId: r.projectId, projectName: r.projectName, deadlineAt: r.deadlineAt, remainingDays: r.remainingDays, riskLevel: r.riskLevel })),
    rulesVersion: rules.version,
  };
}

module.exports = {
  snapshotsOf,
  buildSnapshotSeries,
  buildProjectPerformance,
  buildProjectSummary,
  buildPrioritisedProjects,
  buildPortfolioOverview,
};
