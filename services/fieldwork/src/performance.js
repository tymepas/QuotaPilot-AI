'use strict';
/**
 * Assembles project, portfolio, vendor and history views from the dataset using the pure
 * functions in calculations.js. Still pure: the reference time is passed in as `nowMs`.
 *
 * Observed figures (from observations) and projections (constant-pace estimates) are kept
 * in separate objects so they can never be confused downstream. Observation grains
 * (project, quota, vendor, vendor-by-quota) are read from their own collections and are
 * never added together.
 */
const calc = require('./calculations');
const { RISK_LEVELS, RISK_LABELS, INCIDENCE_POLICIES, THRESHOLD_UNITS, resolveRules } = require('./rules');

const toIso = (ms) => new Date(ms).toISOString().replace('.000Z', 'Z');
const isActive = (record) => record.status !== 'SUPERSEDED';
const known = (v) => v !== null && v !== undefined;
const at = (iso) => calc.parseTimestamp(iso);

/** Current (not superseded) project-grain snapshots of one project, oldest first. */
function snapshotsOf(dataset, projectId) {
  return dataset.snapshots
    .filter((s) => s.projectId === projectId && isActive(s))
    .sort((a, b) => at(a.snapshotAt) - at(b.snapshotAt));
}

/**
 * Snapshot history with the derived net figures, oldest first. Superseded snapshots are
 * listed (so corrections stay visible) but take no part in the changes between snapshots.
 * netChange can be negative when confirmed rejections outnumber new completes.
 * @param {any[]} snapshots any status
 * @param {any[]} [quotaObservations] quota-grain observations of the same project
 */
function buildSnapshotSeries(snapshots, quotaObservations = []) {
  const ordered = [...snapshots].sort((a, b) => at(a.snapshotAt) - at(b.snapshotAt) || String(a.recordedAt ?? '').localeCompare(String(b.recordedAt ?? '')));
  let previous = null;
  return ordered.map((s) => {
    const time = at(s.snapshotAt);
    const current = isActive(s);
    const netValid = calc.netValidCompletes(s.grossCompletes, s.rejectedCompletes);
    const progress = calc.inProgressPosition(s);
    const cells = quotaObservations.filter((q) => isActive(q) && q.observedAt === s.snapshotAt);
    const row = {
      snapshotId: s.snapshotId,
      snapshotAt: s.snapshotAt,
      recordedAt: s.recordedAt ?? null,
      sourceKind: s.source ? s.source.kind : null,
      importId: s.source ? s.source.importId ?? null : null,
      status: current ? 'ACTIVE' : 'SUPERSEDED',
      corrects: s.corrects ?? null,
      supersededBy: s.supersededBy ?? null,
      starts: s.starts ?? null,
      grossCompletes: s.grossCompletes,
      rejectedCompletes: s.rejectedCompletes,
      pendingReviewCompletes: s.pendingReviewCompletes ?? null,
      netValidCompletes: netValid,
      terminates: s.terminates ?? null,
      overQuotas: s.overQuotas ?? null,
      qualifiedOverQuotas: s.qualifiedOverQuotas ?? null,
      dropouts: s.dropouts ?? null,
      technicalFailures: s.technicalFailures ?? null,
      // In progress is exact only when every outcome it is derived from was reported. A count
      // that was not reported is never taken as zero: the figure is then unknown, and an upper
      // bound is given with the unreported counts named.
      inProgress: progress.inProgress,
      inProgressUpperBound: progress.upperBound,
      inProgressUnreported: progress.unreported,
      medianLoiMinutes: s.medianLoiMinutes ?? null,
      reportedIncidencePct: s.reportedIncidencePct ?? null,
      quotaCompletes: current && cells.length > 0 ? Object.fromEntries(cells.map((q) => [q.cellId, q.validCompletes])) : null,
      netChangeSincePrevious: current && previous ? netValid - previous.netValid : null,
      grossChangeSincePrevious: current && previous ? s.grossCompletes - previous.gross : null,
      rejectedChangeSincePrevious: current && previous ? s.rejectedCompletes - previous.rejected : null,
      hoursSincePrevious: current && previous ? calc.roundTo((time - previous.at) / calc.HOUR_MS, 1) : null,
    };
    if (current) previous = { at: time, netValid, gross: s.grossCompletes, rejected: s.rejectedCompletes };
    return row;
  });
}

/**
 * Quota view: one entry per quota group. Each cell shows its latest observation. A cell's
 * lag is measured against the project's completion AT THE SAME observation time, so a
 * quota figure is never compared with a project figure from a different moment.
 */
function buildQuotaView(project, snapshots, quotaObservations) {
  const groups = project.quotaGroups || [];
  if (groups.length === 0) {
    return { tracked: false, reported: false, groupCount: 0, groups: [], worstCell: null, note: 'No quota groups were registered for this project.' };
  }
  const observations = (quotaObservations || []).filter((q) => q.projectId === project.projectId && isActive(q));
  const latestByCell = new Map();
  for (const q of observations) {
    const current = latestByCell.get(q.cellId);
    if (!current || at(q.observedAt) > at(current.observedAt)) latestByCell.set(q.cellId, q);
  }
  const completionAt = (iso) => {
    const snapshot = snapshots.find((s) => s.snapshotAt === iso);
    if (!snapshot) return { pct: null, net: null };
    const net = calc.netValidCompletes(snapshot.grossCompletes, snapshot.rejectedCompletes);
    return { pct: calc.completionPct(project.targetSample, net), net };
  };

  let worst = null;
  const views = groups.map((group) => {
    const cellObservations = group.cells.map((c) => latestByCell.get(c.cellId)).filter(Boolean);
    const times = [...new Set(cellObservations.map((q) => q.observedAt))];
    const observedAt = times.length === 1 ? times[0] : null;
    const reference = observedAt ? completionAt(observedAt) : { pct: null, net: null };
    const view = calc.quotaGroupView(group, Object.fromEntries(cellObservations.map((q) => [q.cellId, q.validCompletes])), {
      projectTarget: project.targetSample, projectNetValid: reference.net, overallCompletionPct: reference.pct,
    });
    const graded = view.cells
      .filter((c) => c.enforcement === 'HARD' && c.lagPoints !== null && c.lagPoints > 0 && c.remainingSample > 0)
      .reduce((a, b) => (a === null || b.lagPoints > a.lagPoints ? b : a), null);
    if (graded && (worst === null || graded.lagPoints > worst.lagPoints)) {
      worst = { groupId: group.groupId, groupName: group.name, cellId: graded.cellId, label: graded.label, lagPoints: graded.lagPoints };
    }
    return {
      ...view,
      observedAt,
      observationTimes: times.length,
      comparedWithProjectAt: reference.pct === null ? null : observedAt,
      note: cellObservations.length === 0
        ? 'No observation has been reported for this group.'
        : times.length > 1
          ? 'Cells were observed at different times, so the group is not compared with the project total.'
          : reference.pct === null
            ? 'No project snapshot exists at the time of these quota observations, so cell lag is not calculated.'
            : null,
    };
  });
  return {
    tracked: true,
    reported: views.some((v) => v.cellsReported > 0),
    groupCount: views.length,
    groups: views,
    worstCell: worst,
    note: views.length > 1 ? 'Quota groups overlap: a respondent counts in one cell of every group. Groups are shown separately and never added together.' : null,
  };
}

function incidenceView(project, ordered, latest, pace, rules) {
  const policyCode = INCIDENCE_POLICIES[project.incidencePolicy] ? project.incidencePolicy : 'POLICY_A';
  const policy = INCIDENCE_POLICIES[policyCode];
  const countsOf = (s) => ({ completes: s.grossCompletes, terminates: s.terminates, qualifiedOverQuotas: s.qualifiedOverQuotas });
  const cumulative = latest ? calc.incidenceRate(policyCode, countsOf(latest)) : calc.incidenceRate(policyCode, {});

  let recent = { pct: null, denominator: null, reason: 'NO_RECENT_WINDOW' };
  if (pace.fromSnapshotId && latest) {
    const from = ordered.find((s) => s.snapshotId === pace.fromSnapshotId);
    const delta = (field) => (known(latest[field]) && known(from[field]) ? latest[field] - from[field] : null);
    recent = calc.incidenceRate(policyCode, { completes: delta('grossCompletes'), terminates: delta('terminates'), qualifiedOverQuotas: delta('qualifiedOverQuotas') });
  }
  const sourceReported = latest && known(latest.reportedIncidencePct) ? latest.reportedIncidencePct : null;
  const ratio = (pct) => (pct === null ? null : calc.roundTo(pct / project.expectedIncidencePct, 2));
  const basis = cumulative.pct !== null ? 'CALCULATED' : sourceReported !== null ? 'SOURCE_REPORTED' : 'NOT_AVAILABLE';
  return {
    provisional: true,
    policy: policyCode,
    policyLabel: policy.label,
    definition: policy.definition,
    denominatorDefinition: policy.denominator,
    expectedPct: project.expectedIncidencePct,
    basis,
    cumulativePct: cumulative.pct,
    cumulativeDenominator: cumulative.denominator,
    recentPct: recent.pct,
    recentScreened: recent.denominator,
    recentRatioToExpected: ratio(recent.pct),
    sourceReportedPct: sourceReported,
    sourceReportedRatioToExpected: ratio(sourceReported),
    unavailableReason: cumulative.pct === null ? cumulative.reason : null,
    minScreened: rules.incidence.minScreened,
    belowMinimumVolume: recent.denominator === null ? null : recent.denominator < rules.incidence.minScreened,
  };
}

/** Evidence shown for, and stored with, a soft launch review. */
function softLaunchEvidence(project, snapshots, baseRules) {
  const rules = resolveRules(project, baseRules);
  const ordered = [...snapshots].filter(isActive).sort((a, b) => at(a.snapshotAt) - at(b.snapshotAt));
  const latest = ordered.length > 0 ? ordered[ordered.length - 1] : null;
  const policyCode = INCIDENCE_POLICIES[project.incidencePolicy] ? project.incidencePolicy : 'POLICY_A';
  const incidence = latest
    ? calc.incidenceRate(policyCode, { completes: latest.grossCompletes, terminates: latest.terminates, qualifiedOverQuotas: latest.qualifiedOverQuotas })
    : { pct: null, denominator: null };
  const metrics = {
    expectedIncidencePct: project.expectedIncidencePct,
    observedIncidencePct: incidence.pct,
    incidenceDenominator: incidence.denominator,
    incidencePolicyLabel: INCIDENCE_POLICIES[policyCode].label,
    sourceReportedIncidencePct: latest && known(latest.reportedIncidencePct) ? latest.reportedIncidencePct : null,
    expectedLoiMinutes: project.expectedLoiMinutes,
    observedLoiMinutes: latest && known(latest.medianLoiMinutes) ? latest.medianLoiMinutes : null,
    grossCompletes: latest ? latest.grossCompletes : null,
    rejectedCompletes: latest ? latest.rejectedCompletes : null,
    netValidCompletes: latest ? calc.netValidCompletes(latest.grossCompletes, latest.rejectedCompletes) : null,
    rejectionRatePct: latest ? calc.rejectionRatePct(latest.grossCompletes, latest.rejectedCompletes) : null,
    pendingReviewCompletes: latest && known(latest.pendingReviewCompletes) ? latest.pendingReviewCompletes : null,
    targetSample: project.targetSample,
  };
  return { basedOnSnapshotId: latest ? latest.snapshotId : null, observedAt: latest ? latest.snapshotAt : null, metrics, findings: calc.softLaunchFindings(metrics, rules) };
}

/**
 * Full deterministic performance view of one project at the reference time.
 * @param {any} project
 * @param {any[]} snapshots project-grain snapshots of this project, any order
 * @param {number} nowMs reference time
 * @param {typeof import('./rules').RULES} baseRules global rules; the project's own settings are applied on top
 * @param {{ quotaObservations?: any[], softLaunchReviews?: any[], vendorSummary?: object }} [extras]
 */
function buildProjectPerformance(project, snapshots, nowMs, baseRules, extras = {}) {
  const rules = resolveRules(project, baseRules);
  const ordered = [...snapshots].filter(isActive).sort((a, b) => at(a.snapshotAt) - at(b.snapshotAt));
  const latest = ordered.length > 0 ? ordered[ordered.length - 1] : null;
  const target = project.targetSample;
  const deadlineMs = calc.parseTimestamp(project.deadlineAt, 'deadlineAt');
  const startMs = calc.parseTimestamp(project.startAt, 'startAt');
  const fullLaunchMs = project.fullLaunchAt ? calc.parseTimestamp(project.fullLaunchAt, 'fullLaunchAt') : null;
  const isClosed = project.fieldworkStage === 'COMPLETED';

  const gross = latest ? latest.grossCompletes : null;
  const rejected = latest ? latest.rejectedCompletes : null;
  const quality = calc.qualityPosition({ target, gross, rejected, pendingReview: latest ? latest.pendingReviewCompletes : null });
  const netValid = quality.netValidCompletes;
  const remaining = calc.remainingSample(target, netValid);
  const completion = calc.completionPct(target, netValid);
  const rejectionRate = calc.rejectionRatePct(gross, rejected);
  const overDelivery = calc.overDeliveryAssessment(target, netValid, rules.overDelivery.tolerancePct);

  // Delivery risk is measured against FIELDWORK CLOSURE. Client delivery is tracked separately.
  const time = calc.remainingTime(nowMs, deadlineMs);
  const freshness = calc.dataFreshness(nowMs, latest ? at(latest.snapshotAt) : null, rules.freshness);

  // Full-launch pace leaves pre-full-launch observations out. Soft launch is assessed separately.
  const paceScope = project.fieldworkStage !== 'SOFT_LAUNCH' && fullLaunchMs !== null ? 'FULL_LAUNCH_ONLY' : 'ALL_OBSERVATIONS';
  const pace = calc.observedNetPace(ordered, { lookbackHours: rules.pace.lookbackHours, notBeforeMs: paceScope === 'FULL_LAUNCH_ONLY' ? fullLaunchMs : null });
  const required = calc.requiredPacePerDay(remaining, time.ms);
  const projection = calc.baselineProjection({ target, netValid, pacePerDay: pace.exactPerDay, remainingMs: time.ms });

  const incidence = incidenceView(project, ordered, latest, pace, rules);
  const observedLoi = latest && known(latest.medianLoiMinutes) ? latest.medianLoiMinutes : null;
  const loiRatio = observedLoi === null ? null : calc.roundTo(observedLoi / project.expectedLoiMinutes, 2);
  const quota = buildQuotaView(project, ordered, extras.quotaObservations || []);

  const risk = calc.classifyRisk({
    stage: project.fieldworkStage,
    target,
    netValid,
    remaining,
    deadlinePassed: time.deadlinePassed,
    freshnessStatus: freshness.status,
    freshnessAgeHours: freshness.ageHours,
    freshnessStaleAfterHours: freshness.staleAfterHours,
    requiredPerDay: required,
    observedPerDay: pace.perDay,
    paceBasis: pace.basis,
    projectedShortfall: projection.projectedShortfall,
    grossCompletes: gross,
    rejectionRatePct: rejectionRate,
    recentIncidenceRatio: incidence.recentRatioToExpected,
    recentScreened: incidence.recentScreened,
    incidencePolicyLabel: incidence.policyLabel,
    sourceReportedIncidenceRatio: incidence.basis === 'SOURCE_REPORTED' ? incidence.sourceReportedRatioToExpected : null,
    loiRatio,
    worstQuotaCell: quota.worstCell,
    overDelivery,
  }, rules);

  // A projection from stale or missing data would look like current knowledge, so none is made.
  const noCurrentData = freshness.status === 'STALE' || freshness.status === 'NO_DATA';
  const elapsedShare = deadlineMs > startMs
    ? calc.roundTo(Math.min(1, Math.max(0, (nowMs - startMs) / (deadlineMs - startMs))) * 100, 1)
    : null;
  const noProjection = (kind, reason) => ({ kind, illustrative: true, projectedNetAtDeadline: null, projectedShortfall: null, projectedCompletionPct: null, assumptions: [reason] });

  const clientDeliveryMs = project.clientDeliveryAt ? calc.parseTimestamp(project.clientDeliveryAt, 'clientDeliveryAt') : null;
  const clientDelivery = clientDeliveryMs === null ? null : calc.remainingTime(nowMs, clientDeliveryMs);
  const reviews = (extras.softLaunchReviews || []).filter((r) => r.projectId === project.projectId);
  const latestReview = reviews.length > 0 ? reviews[reviews.length - 1] : null;
  const softLaunch = project.fieldworkStage === 'SOFT_LAUNCH' || latestReview
    ? {
      applicable: project.fieldworkStage === 'SOFT_LAUNCH',
      note: 'Findings are rule-based evidence for a person\'s decision. Recording a decision does not launch or change any survey.',
      findings: project.fieldworkStage === 'SOFT_LAUNCH' ? softLaunchEvidence(project, ordered, baseRules).findings : [],
      reviewCount: reviews.length,
      latestReview: latestReview
        ? { reviewId: latestReview.reviewId, decision: latestReview.decision, reason: latestReview.reason, decidedBy: latestReview.decidedBy, decidedAt: latestReview.decidedAt, basedOnSnapshotId: latestReview.basedOnSnapshotId }
        : null,
    }
    : { applicable: false, note: null, findings: [], reviewCount: 0, latestReview: null };

  const vendor = extras.vendorSummary || { allocatedVendors: 0, vendorsWithObservations: 0, vendorQuotaObservations: 0, commitments: 0 };
  const state = (yes, otherwise) => (yes ? 'AVAILABLE' : otherwise);
  const availability = [
    { key: 'projectSnapshots', label: 'Project snapshots', status: state(ordered.length > 0, 'NOT_REPORTED'), detail: `${ordered.length} current snapshot${ordered.length === 1 ? '' : 's'}` },
    { key: 'traffic', label: 'Traffic outcomes', status: state(latest && known(latest.terminates) && known(latest.starts), latest ? 'PARTIAL' : 'NOT_REPORTED'), detail: 'Starts, screening terminates, over-quotas, dropouts' },
    { key: 'loi', label: 'Median LOI', status: state(observedLoi !== null, 'NOT_REPORTED'), detail: null },
    { key: 'pendingReview', label: 'Pending quality review', status: state(quality.pendingReviewCompletes !== null, 'NOT_REPORTED'), detail: null },
    { key: 'quota', label: 'Quota observations', status: !quota.tracked ? 'NOT_TRACKED' : state(quota.reported, 'NOT_REPORTED'), detail: quota.tracked ? `${quota.groupCount} quota group${quota.groupCount === 1 ? '' : 's'} registered` : null },
    { key: 'vendor', label: 'Vendor observations', status: vendor.allocatedVendors === 0 ? 'NOT_TRACKED' : state(vendor.vendorsWithObservations > 0, 'NOT_REPORTED'), detail: `${vendor.vendorsWithObservations} of ${vendor.allocatedVendors} allocated vendors reporting` },
    { key: 'vendorQuota', label: 'Vendor by quota', status: vendor.allocatedVendors === 0 || !quota.tracked ? 'NOT_TRACKED' : state(vendor.vendorQuotaObservations > 0, 'NOT_REPORTED'), detail: null },
    { key: 'commitments', label: 'Vendor commitments', status: vendor.allocatedVendors === 0 ? 'NOT_TRACKED' : state(vendor.commitments > 0, 'NOT_REPORTED'), detail: null },
    { key: 'financials', label: 'Client CPI and budget', status: state(known(project.clientCpi) || known(project.budget), 'NOT_PROVIDED'), detail: 'Optional; not needed for monitoring' },
  ];

  return {
    projectId: project.projectId,
    fieldworkStage: project.fieldworkStage,
    referenceTime: toIso(nowMs),
    observed: {
      asOf: latest ? latest.snapshotAt : null,
      recordedAt: latest ? latest.recordedAt ?? null : null,
      latestSnapshotId: latest ? latest.snapshotId : null,
      snapshotCount: ordered.length,
      countingConvention: 'CUMULATIVE',
      targetSample: target,
      starts: latest && known(latest.starts) ? latest.starts : null,
      grossCompletes: gross,
      rejectedCompletes: rejected,
      pendingReviewCompletes: quality.pendingReviewCompletes,
      netValidCompletes: netValid,
      remainingSample: remaining,
      replacementRequirement: quality.replacementRequirement,
      outstandingNotYetDelivered: quality.outstandingNotYetDelivered,
      overDelivery: calc.overDelivery(target, netValid),
      completionPct: completion,
      rejectionRatePct: rejectionRate,
      conversionRatePct: latest ? calc.conversionRatePct(latest.grossCompletes, latest.starts) : null,
      terminates: latest && known(latest.terminates) ? latest.terminates : null,
      overQuotas: latest && known(latest.overQuotas) ? latest.overQuotas : null,
      qualifiedOverQuotas: latest && known(latest.qualifiedOverQuotas) ? latest.qualifiedOverQuotas : null,
      dropouts: latest && known(latest.dropouts) ? latest.dropouts : null,
      technicalFailures: latest && known(latest.technicalFailures) ? latest.technicalFailures : null,
      medianLoiMinutes: observedLoi,
      expectedLoiMinutes: project.expectedLoiMinutes,
      loiRatioToExpected: loiRatio,
    },
    quality: {
      note: 'Net valid = gross completes minus CONFIRMED rejections. Completes pending review are shown separately and are not deducted. The replacement requirement is part of the outstanding sample, not in addition to it.',
      minGrossCompletes: rules.rejection.minGrossCompletes,
      belowMinimumVolume: gross === null ? null : gross < rules.rejection.minGrossCompletes,
      netValidIfAllPendingRejected: quality.netValidIfAllPendingRejected,
    },
    overDelivery,
    incidence,
    schedule: {
      startAt: project.startAt,
      fullLaunchAt: project.fullLaunchAt ?? null,
      deadlineAt: project.deadlineAt,
      clientDeliveryAt: project.clientDeliveryAt ?? null,
      timezone: project.timezone ?? 'UTC',
      remainingHours: time.hours,
      remainingDays: time.days,
      deadlinePassed: time.deadlinePassed,
      elapsedSharePct: elapsedShare,
      clientDeliveryRemainingDays: clientDelivery ? clientDelivery.days : null,
      clientDeliveryPassed: clientDelivery ? clientDelivery.deadlinePassed : null,
    },
    freshness: {
      // Freshness is about monitoring live fieldwork; it does not apply once fieldwork is closed.
      status: isClosed ? 'NOT_APPLICABLE' : freshness.status,
      ageHours: freshness.ageHours,
      latestSnapshotAt: latest ? latest.snapshotAt : null,
      latestRecordedAt: latest ? latest.recordedAt ?? null : null,
      expectedUpdateIntervalHours: rules.freshness.expectedUpdateIntervalHours,
      overdueAfterHours: freshness.overdueAfterHours,
      staleAfterHours: freshness.staleAfterHours,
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
      scope: paceScope,
      excludedPreFullLaunchSnapshots: pace.excludedBeforeStart,
    },
    projection: isClosed
      ? noProjection('NOT_APPLICABLE', 'Fieldwork is closed; no projection is made.')
      : noCurrentData
        ? noProjection('NOT_AVAILABLE', 'The latest snapshot is stale or missing, so no projection is made.')
        : project.fieldworkStage === 'SOFT_LAUNCH'
          ? noProjection('NOT_APPLICABLE', 'Soft launch traffic is deliberately limited, so its pace is not projected to the deadline.')
          : {
            kind: 'BASELINE_CONSTANT_PACE',
            illustrative: true,
            projectedNetAtDeadline: projection.projectedNetAtDeadline,
            projectedShortfall: projection.projectedShortfall,
            projectedCompletionPct: projection.projectedCompletionPct,
            assumptions: [
              'Illustrative constant-pace estimate, not a forecast or guarantee.',
              'Recent observed net pace continues unchanged from the reference time to the fieldwork deadline.',
              'Only completes observed in the latest snapshot are counted; delivery since that snapshot is not assumed.',
              'Quota structure, vendor capacity and future quality rejections are not modelled.',
            ],
          },
    quota: { provisional: true, ...quota },
    softLaunch,
    availability,
    rules: {
      version: rules.version,
      registeredUnderVersion: project.rulesVersion ?? null,
      overridden: rules.overridden.map((key) => {
        const [section, name] = key.split('.');
        return { key, value: rules[section][name], unit: THRESHOLD_UNITS[key] ?? null };
      }),
    },
    risk: {
      level: risk.level,
      label: RISK_LABELS[risk.level],
      rulesVersion: rules.version,
      reasons: risk.reasons,
    },
  };
}

/** Counts used by the availability indicators, per project. */
function vendorSummaryOf(dataset, projectId) {
  const observations = (dataset.vendorObservations || []).filter((o) => o.projectId === projectId && isActive(o));
  return {
    allocatedVendors: (dataset.allocations || []).filter((a) => a.projectId === projectId).length,
    vendorsWithObservations: new Set(observations.filter((o) => o.grain === 'VENDOR').map((o) => o.vendorId)).size,
    vendorQuotaObservations: observations.filter((o) => o.grain === 'VENDOR_QUOTA').length,
    commitments: (dataset.commitments || []).filter((c) => c.projectId === projectId).length,
  };
}

/** Performance of one project of a dataset, with everything it needs looked up. */
function performanceOf(dataset, project, nowMs, rules) {
  return buildProjectPerformance(project, snapshotsOf(dataset, project.projectId), nowMs, rules, {
    quotaObservations: (dataset.quotaObservations || []).filter((q) => q.projectId === project.projectId),
    softLaunchReviews: dataset.softLaunchReviews || [],
    vendorSummary: vendorSummaryOf(dataset, project.projectId),
  });
}

/** Compact row for the prioritised project table. */
function buildProjectSummary(project, performance) {
  return {
    projectId: project.projectId,
    projectName: project.projectName,
    clientName: project.clientName,
    market: project.market,
    marketCode: project.marketCode ?? null,
    fieldworkStage: project.fieldworkStage,
    targetSample: project.targetSample,
    deadlineAt: project.deadlineAt,
    clientDeliveryAt: project.clientDeliveryAt ?? null,
    timezone: project.timezone ?? 'UTC',
    registeredSource: project.source ? project.source.kind : null,
    netValidCompletes: performance.observed.netValidCompletes,
    remainingSample: performance.observed.remainingSample,
    completionPct: performance.observed.completionPct,
    rejectionRatePct: performance.observed.rejectionRatePct,
    pendingReviewCompletes: performance.observed.pendingReviewCompletes,
    remainingDays: performance.schedule.remainingDays,
    deadlinePassed: performance.schedule.deadlinePassed,
    requiredPerDay: performance.pace.requiredPerDay,
    observedPerDay: performance.pace.observedPerDay,
    projectedShortfall: performance.projection.projectedShortfall,
    freshnessStatus: performance.freshness.status,
    freshnessAgeHours: performance.freshness.ageHours,
    latestSnapshotAt: performance.freshness.latestSnapshotAt,
    latestRecordedAt: performance.freshness.latestRecordedAt,
    riskLevel: performance.risk.level,
    riskLabel: performance.risk.label,
    primaryReason: primaryReasonOf(performance.risk).message,
  };
}

const INSUFFICIENT_DATA_CODES = ['NO_SNAPSHOTS', 'STALE_DATA', 'PACE_UNAVAILABLE'];

/** The reason that best explains the risk level: the one that set it, else the first signal, else the first reason. */
function primaryReasonOf(risk) {
  const reasons = risk.reasons;
  return (risk.level === 'INSUFFICIENT_DATA' ? reasons.find((r) => INSUFFICIENT_DATA_CODES.includes(r.code)) : null)
    || reasons.find((r) => r.severity === risk.level)
    || reasons.find((r) => r.severity !== 'INFO')
    || reasons[0]
    || { message: null };
}

/** All project summaries in priority order: risk level, then nearest deadline, then project ID. */
function buildPrioritisedProjects(dataset, nowMs, rules) {
  const rows = dataset.projects.map((project) => buildProjectSummary(project, performanceOf(dataset, project, nowMs, rules)));
  rows.sort((a, b) =>
    RISK_LEVELS.indexOf(a.riskLevel) - RISK_LEVELS.indexOf(b.riskLevel)
    || at(a.deadlineAt) - at(b.deadlineAt)
    || a.projectId.localeCompare(b.projectId));
  return rows.map((row, index) => ({ priorityRank: index + 1, ...row }));
}

/**
 * Portfolio totals. Sample totals cover ACTIVE projects (not completed) only, and only
 * projects whose net valid completes are known are added up; the rest are counted in
 * `projectsWithUnknownDelivery` instead of being treated as zero.
 *
 * A stale project contributes its LAST KNOWN figures. How much of each total rests on
 * stale observations is reported alongside, so stale is never read as confirmed healthy.
 */
function buildPortfolioOverview(dataset, nowMs, rules) {
  const rows = buildPrioritisedProjects(dataset, nowMs, rules);
  const active = rows.filter((r) => r.fieldworkStage !== 'COMPLETED');
  const knownRows = active.filter((r) => r.netValidCompletes !== null);
  const sum = (list, field) => list.reduce((total, r) => total + r[field], 0);
  const share = (part, whole) => (whole > 0 ? calc.roundTo((part / whole) * 100, 1) : null);
  const totalTarget = sum(active, 'targetSample');
  const netValid = sum(knownRows, 'netValidCompletes');
  const knownTarget = sum(knownRows, 'targetSample');
  const outstanding = sum(knownRows, 'remainingSample');
  const stale = knownRows.filter((r) => r.freshnessStatus === 'STALE');
  const latestTimes = rows.filter((r) => r.latestSnapshotAt).map((r) => at(r.latestSnapshotAt));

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
      outstandingSample: outstanding,
      completionPct: knownTarget > 0 ? calc.roundTo((netValid / knownTarget) * 100, 1) : null,
      projectsWithUnknownDelivery: active.length - knownRows.length,
      projectsWithStaleData: active.filter((r) => r.freshnessStatus === 'STALE').length,
      stale: {
        note: 'Stale projects are included at their last known values. They are not confirmed current.',
        projectCount: stale.length,
        projectIds: stale.map((r) => r.projectId),
        targetSample: sum(stale, 'targetSample'),
        netValidCompletes: sum(stale, 'netValidCompletes'),
        outstandingSample: sum(stale, 'remainingSample'),
        shareOfTargetPct: share(sum(stale, 'targetSample'), totalTarget),
        shareOfNetValidPct: share(sum(stale, 'netValidCompletes'), netValid),
        shareOfOutstandingPct: share(sum(stale, 'remainingSample'), outstanding),
      },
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
        ? toIso(Math.min(...active.filter((r) => r.latestSnapshotAt).map((r) => at(r.latestSnapshotAt))))
        : null,
      counts: Object.fromEntries(['FRESH', 'OVERDUE', 'STALE', 'NO_DATA'].map((status) =>
        [status, active.filter((r) => r.freshnessStatus === status).length])),
    },
    nextDeadlines: active
      .filter((r) => !r.deadlinePassed)
      .sort((a, b) => at(a.deadlineAt) - at(b.deadlineAt))
      .slice(0, 3)
      .map((r) => ({ projectId: r.projectId, projectName: r.projectName, deadlineAt: r.deadlineAt, remainingDays: r.remainingDays, riskLevel: r.riskLevel })),
    rulesVersion: rules.version,
  };
}

/**
 * Vendor intelligence for one project. Each vendor shows its allocation, its latest
 * VENDOR-grain observation, its VENDOR_QUOTA-grain observations and its commitments, each
 * in its own section. Nothing is summed across vendors, grains or time.
 */
function buildProjectVendors(dataset, project) {
  const policy = INCIDENCE_POLICIES[project.incidencePolicy] ? project.incidencePolicy : 'POLICY_A';
  const cells = new Map();
  for (const group of project.quotaGroups || []) for (const cell of group.cells) cells.set(cell.cellId, { label: cell.label, groupName: group.name });
  const allocations = (dataset.allocations || []).filter((a) => a.projectId === project.projectId);
  const observations = (dataset.vendorObservations || []).filter((o) => o.projectId === project.projectId && isActive(o));
  const commitments = (dataset.commitments || []).filter((c) => c.projectId === project.projectId);

  const describe = (o, allocated) => ({
    observationId: o.observationId,
    observedAt: o.observedAt,
    recordedAt: o.recordedAt ?? null,
    sourceKind: o.source ? o.source.kind : null,
    starts: o.starts ?? null,
    grossCompletes: o.grossCompletes,
    rejectedCompletes: o.rejectedCompletes ?? null,
    pendingReviewCompletes: o.pendingReviewCompletes ?? null,
    terminates: o.terminates ?? null,
    overQuotas: o.overQuotas ?? null,
    qualifiedOverQuotas: o.qualifiedOverQuotas ?? null,
    dropouts: o.dropouts ?? null,
    reportedIncidencePct: o.reportedIncidencePct ?? null,
    medianLoiMinutes: o.medianLoiMinutes ?? null,
    cpi: o.cpi ?? null,
    currency: o.currency ?? null,
    ...calc.vendorMetrics({ ...o, allocatedCompletes: allocated }, policy),
  });

  const vendors = allocations.map((allocation) => {
    const vendor = (dataset.vendors || []).find((v) => v.vendorId === allocation.vendorId);
    const own = observations.filter((o) => o.vendorId === allocation.vendorId).sort((a, b) => at(a.observedAt) - at(b.observedAt));
    const vendorGrain = own.filter((o) => o.grain === 'VENDOR');
    const latest = vendorGrain.length > 0 ? vendorGrain[vendorGrain.length - 1] : null;
    const latestByCell = new Map();
    for (const o of own.filter((x) => x.grain === 'VENDOR_QUOTA')) latestByCell.set(o.quotaCellId, o);
    const ownCommitments = commitments.filter((c) => c.vendorId === allocation.vendorId);
    return {
      vendorId: allocation.vendorId,
      vendorName: vendor ? vendor.vendorName : allocation.vendorId,
      allocation: { allocatedCompletes: allocation.allocatedCompletes ?? null, cpi: allocation.cpi ?? null, currency: allocation.currency ?? null, status: allocation.status },
      observationCount: vendorGrain.length,
      latest: latest ? describe(latest, allocation.allocatedCompletes) : null,
      history: vendorGrain.map((o) => ({
        observedAt: o.observedAt, grossCompletes: o.grossCompletes, rejectedCompletes: o.rejectedCompletes ?? null,
        validCompletes: calc.netValidCompletes(o.grossCompletes, o.rejectedCompletes),
      })),
      byQuota: [...latestByCell.values()].map((o) => ({
        cellId: o.quotaCellId,
        label: cells.has(o.quotaCellId) ? cells.get(o.quotaCellId).label : o.quotaCellId,
        groupName: cells.has(o.quotaCellId) ? cells.get(o.quotaCellId).groupName : null,
        observedAt: o.observedAt,
        grossCompletes: o.grossCompletes,
        rejectedCompletes: o.rejectedCompletes ?? null,
        validCompletes: calc.netValidCompletes(o.grossCompletes, o.rejectedCompletes),
      })),
      commitments: ownCommitments.map((c) => ({
        commitmentId: c.commitmentId, quotaCellId: c.quotaCellId ?? null, additionalValidCompletes: c.additionalValidCompletes ?? null,
        deliverBy: c.deliverBy ?? null, cpi: c.cpi ?? null, currency: c.currency ?? null, status: c.status, sourceNote: c.sourceNote ?? null, updatedAt: c.updatedAt,
      })),
      capacity: calc.commitmentSummary(ownCommitments),
    };
  });

  return {
    projectId: project.projectId,
    tracked: allocations.length > 0,
    vendorCount: vendors.length,
    incidencePolicy: policy,
    grains: {
      vendor: observations.filter((o) => o.grain === 'VENDOR').length,
      vendorQuota: observations.filter((o) => o.grain === 'VENDOR_QUOTA').length,
    },
    vendors,
    capacity: calc.commitmentSummary(commitments),
    notes: [
      'Vendor figures are cumulative observations per vendor. They are not added together and are not added to project snapshots.',
      'A confirmed commitment, an unconfirmed estimate and unknown capacity are different things. Past delivery is not evidence of future capacity.',
    ],
  };
}

/** Audit events, newest first. Only a safe change summary is returned; a grant or key is never stored in the trail. */
function buildAuditTrail(dataset, { projectId = null, limit = 50 } = {}) {
  const events = (dataset.auditEvents || []).filter((e) => projectId === null || (e.projectIds || []).includes(projectId));
  return {
    total: events.length,
    events: events.slice(-limit).reverse().map((e) => ({
      seq: e.seq,
      eventId: e.eventId,
      operation: e.operation,
      // Events written before event types existed were all changes.
      eventType: e.eventType ?? 'CHANGE',
      actor: e.actor,
      occurredAt: e.occurredAt,
      mode: e.mode,
      projectIds: e.projectIds || [],
      requestId: e.requestId ?? null,
      importId: e.importId ?? null,
      rulesVersion: e.rulesVersion ?? null,
      counts: e.summary && e.summary.counts ? e.summary.counts : null,
      summary: e.summary ?? null,
    })),
    note: 'Local, file-backed history with a hash chain. It detects edits made outside the application; it is not an externally anchored, tamper-proof audit system.',
  };
}

module.exports = {
  snapshotsOf,
  buildSnapshotSeries,
  buildQuotaView,
  buildProjectPerformance,
  performanceOf,
  vendorSummaryOf,
  softLaunchEvidence,
  buildProjectSummary,
  buildPrioritisedProjects,
  buildPortfolioOverview,
  buildProjectVendors,
  buildAuditTrail,
};
