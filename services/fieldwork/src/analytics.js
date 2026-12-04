'use strict';
/**
 * Phase 2 analytical views: survey performance, calendar days and checkpoints, quota
 * intelligence, vendor intelligence, quality, the explainable delivery forecast and the
 * portfolio command centre with its attention queue.
 *
 * Pure: the reference time is passed in. Every figure is derived from the Phase 1 functions
 * in calculations.js and performance.js, which stay the single implementation of each metric
 * (net valid, pace, projection, incidence policies, quality position, risk). Nothing here
 * changes data.
 *
 * Conventions kept from Phase 1 and made explicit for Phase 3 consumers:
 * - Unknown is null, never 0. A derived figure with an unknown input is unknown.
 * - Every finding carries a stable `code`, a `severity` (CRITICAL, AT_RISK, WATCH, INFO), a
 *   `basis` saying what kind of statement it is (OBSERVED, CALCULATED, PROJECTION,
 *   MISSING_DATA, HUMAN_DECISION) and its evidence. Possible causes are HYPOTHESES, never
 *   established root causes.
 * - Observation grains (project, quota, vendor, vendor-by-quota) are never added together, and
 *   cumulative observations are never summed over time.
 */
const calc = require('./calculations');
const perf = require('./performance');
const tz = require('./tzrules');
const { FieldReader } = require('./model');
const { RULES, ANALYTICS, RISK_LEVELS, RISK_LABELS, INCIDENCE_POLICIES, STAGES, resolveRules } = require('./rules');

const { roundTo, HOUR_MS, DAY_MS } = calc;
const toIso = (ms) => new Date(ms).toISOString().replace('.000Z', 'Z');
const at = (iso) => calc.parseTimestamp(iso);
const known = (v) => v !== null && v !== undefined;
const isActive = (r) => r.status !== 'SUPERSEDED';
const pct = (num, den) => (known(num) && known(den) && den > 0 ? roundTo((num / den) * 100, 1) : null);
const diff = (from, to, field) => (from && to && known(from[field]) && known(to[field]) ? to[field] - from[field] : null);
const SEVERITY_RANK = Object.freeze({ CRITICAL: 4, AT_RISK: 3, WATCH: 2, INFO: 1 });
const VIEW_LINKS = Object.freeze({ overview: '', performance: '/performance', quotas: '/quotas', vendors: '/vendors', quality: '/quality', recovery: '/recovery' });
const linkTo = (projectId, view) => ({ view, href: `/projects/${projectId}${VIEW_LINKS[view] ?? ''}` });

/** One finding. `hypotheses` are possible contributing factors to investigate, not established causes. */
function finding(code, severity, basis, message, evidence = null, extra = {}) {
  return { code, severity, basis, message, evidence, ...extra };
}

const HYPOTHESIS_NOTE = 'Possible contributing factors to investigate. None of them is established by the data; correlation is not treated as cause.';

/* ------------------------------------------------------------------------------------------ */
/* Project context                                                                            */
/* ------------------------------------------------------------------------------------------ */

/**
 * Everything the project views share, computed once: resolved rules, active snapshots, the
 * Phase 1 performance view and the schedule.
 */
function projectContext(dataset, project, nowMs) {
  const rules = resolveRules(project, RULES);
  const all = dataset.snapshots.filter((s) => s.projectId === project.projectId);
  const snapshots = perf.snapshotsOf(dataset, project.projectId);
  const performance = perf.performanceOf(dataset, project, nowMs, RULES);
  const deadlineMs = at(project.deadlineAt);
  const fullLaunchMs = project.fullLaunchAt ? at(project.fullLaunchAt) : null;
  const paceNotBeforeMs = performance.pace.scope === 'FULL_LAUNCH_ONLY' ? fullLaunchMs : null;
  const policy = INCIDENCE_POLICIES[project.incidencePolicy] ? project.incidencePolicy : 'POLICY_A';
  const zone = project.timezone || 'UTC';
  return {
    dataset, project, nowMs, rules, all, snapshots, performance, deadlineMs, fullLaunchMs, paceNotBeforeMs, policy, zone,
    latest: snapshots.length > 0 ? snapshots[snapshots.length - 1] : null,
    time: calc.remainingTime(nowMs, deadlineMs),
    closed: project.fieldworkStage === 'COMPLETED',
    quotaObservations: (dataset.quotaObservations || []).filter((q) => q.projectId === project.projectId && isActive(q)),
  };
}

const localDateOf = (zone, ms) => (tz.isSupportedZone(zone) && tz.isSupportedInstant(ms) ? tz.localDate(zone, ms) : null);

function contextBlock(ctx) {
  return {
    projectId: ctx.project.projectId,
    projectName: ctx.project.projectName,
    fieldworkStage: ctx.project.fieldworkStage,
    timezone: ctx.zone,
    referenceTime: toIso(ctx.nowMs),
    rulesVersion: ctx.rules.version,
    analyticsVersion: ANALYTICS.version,
    synthetic: true,
  };
}

/* ------------------------------------------------------------------------------------------ */
/* Survey performance                                                                         */
/* ------------------------------------------------------------------------------------------ */

const OUTCOMES = Object.freeze([
  ['grossCompletes', 'Gross completes'],
  ['terminates', 'Screening terminates'],
  ['overQuotas', 'Over-quotas'],
  ['dropouts', 'Dropouts'],
  ['technicalFailures', 'Technical failures'],
]);

/** Latest traffic outcome breakdown. Shares are of starts and are given only where both counts are known. */
function trafficOutcomes(latest) {
  if (!latest) return { asOf: null, snapshotId: null, starts: null, categories: [], inProgress: null, complete: false, unreported: [], qualityOfGrossCompletes: null, note: 'No snapshot has been reported.' };
  const starts = known(latest.starts) ? latest.starts : null;
  const position = calc.inProgressPosition(latest);
  const categories = OUTCOMES.map(([key, label]) => {
    const count = known(latest[key]) ? latest[key] : null;
    return { key, label, count, reported: count !== null, shareOfStartsPct: starts !== null && starts > 0 && count !== null ? pct(count, starts) : null };
  });
  const qualified = known(latest.qualifiedOverQuotas) ? latest.qualifiedOverQuotas : null;
  const gross = latest.grossCompletes;
  const rejected = latest.rejectedCompletes;
  const pending = known(latest.pendingReviewCompletes) ? latest.pendingReviewCompletes : null;
  return {
    asOf: latest.snapshotAt,
    snapshotId: latest.snapshotId,
    starts,
    categories,
    qualifiedOverQuotas: qualified,
    inProgress: {
      exact: position.inProgress,
      upperBound: position.upperBound,
      isExact: position.inProgress !== null,
      shareOfStartsPct: position.inProgress !== null && starts ? pct(position.inProgress, starts) : null,
      unreported: position.unreported,
    },
    complete: position.unreported.length === 0,
    unreported: position.unreported,
    // Confirmed rejections are part of gross completes, so they are a breakdown of that category, not another outcome.
    qualityOfGrossCompletes: {
      grossCompletes: gross,
      confirmedRejections: rejected,
      pendingReview: pending,
      netValidCompletes: calc.netValidCompletes(gross, rejected),
      reviewedOrAcceptedNotPending: pending === null ? null : Math.max(0, gross - rejected - pending),
    },
    note: position.unreported.length === 0
      ? 'Every outcome was reported: shares of starts are exact and, with respondents in progress, account for all starts.'
      : `Not reported: ${position.unreported.join(', ')}. Shares are given only for reported counts and do not add up to 100%; respondents in progress are an upper bound.`,
  };
}

/** Which incidence definition can be calculated from a snapshot under the project's policy. */
function incidenceBasisOf(policy, s) {
  if (!known(s.grossCompletes) || !known(s.terminates)) return 'NOT_CALCULABLE';
  if (policy === 'POLICY_B' && !known(s.qualifiedOverQuotas)) return 'NOT_CALCULABLE';
  return policy;
}

/** Changes between consecutive current snapshots. Only differences of comparable cumulative counts are given. */
function buildIntervals(ctx) {
  const { snapshots, policy, rules, fullLaunchMs } = ctx;
  const intervals = [];
  for (let i = 1; i < snapshots.length; i++) {
    const from = snapshots[i - 1];
    const to = snapshots[i];
    const hours = roundTo((at(to.snapshotAt) - at(from.snapshotAt)) / HOUR_MS, 1);
    const changes = {};
    for (const field of ['starts', 'grossCompletes', 'rejectedCompletes', 'terminates', 'overQuotas', 'qualifiedOverQuotas', 'dropouts', 'technicalFailures']) {
      changes[field] = diff(from, to, field);
    }
    const netFrom = calc.netValidCompletes(from.grossCompletes, from.rejectedCompletes);
    const netTo = calc.netValidCompletes(to.grossCompletes, to.rejectedCompletes);
    changes.netValidCompletes = netFrom === null || netTo === null ? null : netTo - netFrom;
    const basisFrom = incidenceBasisOf(policy, from);
    const basisTo = incidenceBasisOf(policy, to);
    let incidence;
    if (basisFrom !== basisTo) incidence = { pct: null, numerator: null, denominator: null, reason: 'DEFINITION_CHANGED', belowMinimumVolume: null };
    else if (basisTo === 'NOT_CALCULABLE') incidence = { pct: null, numerator: null, denominator: null, reason: 'COUNTS_NOT_REPORTED', belowMinimumVolume: null };
    else if ([changes.grossCompletes, changes.terminates, policy === 'POLICY_B' ? changes.qualifiedOverQuotas : 0].some((v) => v === null || v < 0)) {
      incidence = { pct: null, numerator: null, denominator: null, reason: 'INVALID_DIFFERENCE', belowMinimumVolume: null };
    } else {
      const r = calc.incidenceRate(policy, { completes: changes.grossCompletes, terminates: changes.terminates, qualifiedOverQuotas: changes.qualifiedOverQuotas });
      incidence = { pct: r.pct, numerator: r.numerator, denominator: r.denominator, reason: r.reason, belowMinimumVolume: r.denominator === null ? null : r.denominator < rules.incidence.minScreened };
    }
    const startsUp = changes.starts !== null && changes.starts > 0 ? changes.starts : null;
    intervals.push({
      fromSnapshotId: from.snapshotId,
      toSnapshotId: to.snapshotId,
      fromAt: from.snapshotAt,
      toAt: to.snapshotAt,
      hours,
      beforeFullLaunch: fullLaunchMs !== null && at(to.snapshotAt) <= fullLaunchMs,
      changes,
      netValidFell: changes.netValidCompletes !== null && changes.netValidCompletes < 0,
      incidence,
      shareOfStartsPct: {
        terminates: startsUp && changes.terminates !== null ? pct(changes.terminates, startsUp) : null,
        overQuotas: startsUp && changes.overQuotas !== null ? pct(changes.overQuotas, startsUp) : null,
        dropouts: startsUp && changes.dropouts !== null ? pct(changes.dropouts, startsUp) : null,
      },
    });
  }
  return intervals;
}

/** Earlier and recent windows: cumulative counts up to the pace baseline, and the change from it to the latest snapshot. */
function windows(ctx) {
  const { performance, snapshots, latest } = ctx;
  const fromId = performance.pace.fromSnapshotId;
  const from = fromId ? snapshots.find((s) => s.snapshotId === fromId) : null;
  if (!from || !latest || from === latest) return null;
  return { from, to: latest, hours: roundTo((at(latest.snapshotAt) - at(from.snapshotAt)) / HOUR_MS, 1) };
}

function incidenceIntelligence(ctx) {
  const { policy, project, rules, snapshots, latest } = ctx;
  const def = INCIDENCE_POLICIES[policy];
  const expected = project.expectedIncidencePct;
  const countsOf = (s) => ({ completes: s.grossCompletes, terminates: s.terminates, qualifiedOverQuotas: s.qualifiedOverQuotas });
  const cumulative = latest ? calc.incidenceRate(policy, countsOf(latest)) : { pct: null, numerator: null, denominator: null, reason: 'NO_SNAPSHOTS' };
  const w = windows(ctx);
  let recent = { pct: null, numerator: null, denominator: null, reason: 'NO_RECENT_WINDOW' };
  let earlier = { pct: null, numerator: null, denominator: null, reason: 'NO_RECENT_WINDOW' };
  if (w) {
    earlier = calc.incidenceRate(policy, countsOf(w.from));
    const sameBasis = incidenceBasisOf(policy, w.from) === incidenceBasisOf(policy, w.to);
    recent = sameBasis
      ? calc.incidenceRate(policy, { completes: diff(w.from, w.to, 'grossCompletes'), terminates: diff(w.from, w.to, 'terminates'), qualifiedOverQuotas: diff(w.from, w.to, 'qualifiedOverQuotas') })
      : { pct: null, numerator: null, denominator: null, reason: 'DEFINITION_CHANGED' };
  }
  const deviation = (value) => (value === null ? { points: null, relativePct: null } : { points: roundTo(value - expected, 1), relativePct: roundTo(((value - expected) / expected) * 100, 1) });
  const graded = (r) => (r.denominator === null ? null : r.denominator >= rules.incidence.minScreened);

  // Definition breaks: where the calculable definition changes between consecutive snapshots.
  const breaks = [];
  for (let i = 1; i < snapshots.length; i++) {
    const a = incidenceBasisOf(policy, snapshots[i - 1]);
    const b = incidenceBasisOf(policy, snapshots[i]);
    if (a !== b) breaks.push({ atSnapshotId: snapshots[i].snapshotId, at: snapshots[i].snapshotAt, from: a, to: b });
  }
  const sourceReported = latest && known(latest.reportedIncidencePct) ? latest.reportedIncidencePct : null;
  return {
    policy,
    policyLabel: def.label,
    definition: def.definition,
    denominatorDefinition: def.denominator,
    provisional: true,
    expectedPct: expected,
    minScreened: rules.incidence.minScreened,
    cumulative: { ...cumulative, asOf: latest ? latest.snapshotAt : null, snapshotId: latest ? latest.snapshotId : null, graded: graded(cumulative), deviation: deviation(cumulative.pct) },
    earlier: w ? { ...earlier, toSnapshotId: w.from.snapshotId, toAt: w.from.snapshotAt, graded: graded(earlier), scope: 'Cumulative from fieldwork start to the start of the recent window' } : null,
    recent: w ? { ...recent, fromSnapshotId: w.from.snapshotId, toSnapshotId: w.to.snapshotId, hours: w.hours, graded: graded(recent), deviation: deviation(recent.pct), scope: 'Difference of cumulative counts across the pace window' } : null,
    sourceReported: {
      pct: sourceReported,
      ratioToExpected: sourceReported === null ? null : roundTo(sourceReported / expected, 2),
      note: 'Reported by the source under its own definition. It is shown separately and never compared or combined with the calculated rate.',
    },
    comparability: {
      compatible: breaks.length === 0,
      definitionBreaks: breaks,
      note: breaks.length === 0
        ? `Every calculated value uses ${def.label}; values are comparable.`
        : 'The calculable definition changes in the series: values across a break are not compared and are not drawn as one trend.',
    },
    deviationNote: 'Points = observed minus expected, in percentage points. Relative = that difference as a percentage of the expected rate.',
  };
}

function loiIntelligence(ctx) {
  const { project, rules, snapshots, latest } = ctx;
  const expected = project.expectedLoiMinutes;
  const observed = latest && known(latest.medianLoiMinutes) ? latest.medianLoiMinutes : null;
  const lastReported = [...snapshots].reverse().find((s) => known(s.medianLoiMinutes)) || null;
  const ratio = observed === null ? null : roundTo(observed / expected, 2);
  return {
    statistic: 'MEDIAN',
    unit: 'minutes',
    scope: 'Median length of interview of gross completes to date, as reported by the source for each snapshot.',
    expectedMinutes: expected,
    observedMinutes: observed,
    observedAt: observed === null ? null : latest.snapshotAt,
    lastReportedMinutes: lastReported ? lastReported.medianLoiMinutes : null,
    lastReportedAt: lastReported ? lastReported.snapshotAt : null,
    ratioToExpected: ratio,
    deviationMinutes: observed === null ? null : roundTo(observed - expected, 1),
    deviationPct: observed === null ? null : roundTo(((observed - expected) / expected) * 100, 1),
    toleranceRatio: rules.loi.watchRatioAbove,
    aboveTolerance: ratio === null ? null : ratio > rules.loi.watchRatioAbove,
    series: snapshots.map((s) => ({ snapshotId: s.snapshotId, snapshotAt: s.snapshotAt, medianLoiMinutes: known(s.medianLoiMinutes) ? s.medianLoiMinutes : null })),
    note: 'Medians are shown as reported. They are never averaged across snapshots, vendors or projects, because a median of medians is not a respondent-level statistic.',
  };
}

/**
 * Calendar-day view in the project's local time zone.
 *
 * Each observed day shows the cumulative position at its LAST observation and the change since
 * the last observation of the previous observed day. A change is a difference between two
 * cumulative observations, not delivery within the calendar day. Days without an observation
 * show no figure, never zero. A change that spans more than one calendar day is an interval and
 * is not assigned to its last day; an average per day over it is given only as a labelled estimate.
 */
function calendarDays(ctx) {
  const { zone, snapshots } = ctx;
  const convention = 'Local calendar days in the project time zone; boundaries handle daylight-saving transitions (23- or 25-hour days). Rolling pace and deadlines use elapsed UTC time instead.';
  if (!tz.isSupportedZone(zone)) {
    return { supported: false, timezone: zone, convention, reason: 'TIMEZONE_RULES_NOT_AVAILABLE', message: `Local calendar days cannot be calculated for ${zone} here, so no day buckets are produced. Interval changes are shown instead.`, days: [] };
  }
  if (snapshots.length === 0) return { supported: true, timezone: zone, convention, reason: 'NO_SNAPSHOTS', message: 'No snapshot has been reported.', days: [] };
  try {
    return calendarDayBuckets(ctx, convention);
  } catch (err) {
    if (!(err instanceof tz.TimezoneRangeError)) throw err;
    // Fail explicitly: dates outside the verified range get no buckets rather than a guessed offset.
    return { supported: false, timezone: zone, convention, reason: 'DATE_OUTSIDE_SUPPORTED_RANGE', message: `Local calendar days cannot be calculated: ${err.message} Interval changes are shown instead.`, days: [] };
  }
}

function calendarDayBuckets(ctx, convention) {
  const { zone, snapshots, project, nowMs, closed } = ctx;

  const byDate = new Map();
  for (const s of snapshots) {
    const date = tz.localDate(zone, at(s.snapshotAt));
    if (!byDate.has(date)) byDate.set(date, []);
    byDate.get(date).push(s);
  }
  const firstDate = tz.localDate(zone, at(snapshots[0].snapshotAt));
  const endMs = closed ? at(snapshots[snapshots.length - 1].snapshotAt) : Math.min(nowMs, Math.max(at(project.deadlineAt), at(snapshots[snapshots.length - 1].snapshotAt)));
  let lastDate = tz.localDate(zone, Math.max(endMs, at(snapshots[snapshots.length - 1].snapshotAt)));
  const MAX_DAYS = 62;
  let startDate = firstDate;
  let truncated = false;
  if (tz.daysBetween(firstDate, lastDate) >= MAX_DAYS) {
    startDate = new Date(Date.parse(`${lastDate}T00:00:00Z`) - (MAX_DAYS - 1) * DAY_MS).toISOString().slice(0, 10);
    truncated = true;
  }

  const days = [];
  let previous = null; // { date, snapshot }
  for (const [date, list] of [...byDate.entries()].sort()) {
    if (date < startDate) previous = { date, snapshot: list[list.length - 1] };
  }
  for (let date = startDate; date <= lastDate; date = tz.nextDate(date)) {
    const startUtc = tz.startOfLocalDay(zone, date);
    const base = { date, startUtc: toIso(startUtc), endUtc: toIso(tz.startOfLocalDay(zone, tz.nextDate(date))), dayLengthHours: tz.localDayLengthHours(zone, date) };
    const list = byDate.get(date);
    if (!list) {
      days.push({ ...base, kind: 'NO_OBSERVATION', observationCount: 0, lastSnapshotId: null, lastObservedAt: null, cumulative: null, change: null });
      continue;
    }
    const last = list[list.length - 1];
    const cumulative = { grossCompletes: last.grossCompletes, rejectedCompletes: last.rejectedCompletes, netValidCompletes: calc.netValidCompletes(last.grossCompletes, last.rejectedCompletes) };
    let kind = 'FIRST_OBSERVED_DAY';
    let change = null;
    if (previous) {
      const gap = tz.daysBetween(previous.date, date);
      kind = gap === 1 ? 'CONSECUTIVE_DAY_CHANGE' : 'MULTI_DAY_INTERVAL';
      const hours = (at(last.snapshotAt) - at(previous.snapshot.snapshotAt)) / HOUR_MS;
      const p = previous.snapshot;
      const net = cumulative.netValidCompletes === null || calc.netValidCompletes(p.grossCompletes, p.rejectedCompletes) === null
        ? null : cumulative.netValidCompletes - calc.netValidCompletes(p.grossCompletes, p.rejectedCompletes);
      change = {
        fromSnapshotId: p.snapshotId,
        fromAt: p.snapshotAt,
        toAt: last.snapshotAt,
        intervalHours: roundTo(hours, 1),
        spansDays: gap,
        grossCompletes: diff(p, last, 'grossCompletes'),
        rejectedCompletes: diff(p, last, 'rejectedCompletes'),
        netValidCompletes: net,
        estimatedNetPerDay: gap > 1 && net !== null && hours > 0 ? roundTo(net / (hours / 24), 1) : null,
        estimateLabel: gap > 1 ? 'ESTIMATE: average per day over a multi-day interval, not delivery on any one day' : null,
      };
    }
    days.push({ ...base, kind, observationCount: list.length, lastSnapshotId: last.snapshotId, lastObservedAt: last.snapshotAt, cumulative, change });
    previous = { date, snapshot: last };
  }
  return {
    supported: true,
    timezone: zone,
    convention,
    truncated,
    message: 'Each observed day shows the cumulative position at its last observation and the change since the previous observed day\'s last observation. A change is a difference between two cumulative observations, not delivery within the day. Days without an observation show no figure, never zero.',
    days,
  };
}

/** Configurable progress checkpoints: the FIRST observation at or above each, never an invented crossing time. */
function checkpoints(ctx) {
  const { snapshots, project, latest, zone, deadlineMs } = ctx;
  const startMs = at(project.startAt);
  const target = project.targetSample;
  const latestNet = latest ? calc.netValidCompletes(latest.grossCompletes, latest.rejectedCompletes) : null;
  return ANALYTICS.checkpointsPct.map((p) => {
    const threshold = Math.ceil((target * p) / 100);
    const index = snapshots.findIndex((s) => {
      const net = calc.netValidCompletes(s.grossCompletes, s.rejectedCompletes);
      return net !== null && net >= threshold;
    });
    if (index < 0) {
      return { checkpointPct: p, thresholdCompletes: threshold, reached: false, remainingToCheckpoint: latestNet === null ? null : Math.max(0, threshold - latestNet), observation: null };
    }
    const s = snapshots[index];
    const ms = at(s.snapshotAt);
    const net = calc.netValidCompletes(s.grossCompletes, s.rejectedCompletes);
    const later = snapshots.slice(index + 1).find((x) => {
      const n = calc.netValidCompletes(x.grossCompletes, x.rejectedCompletes);
      return n !== null && n < threshold;
    });
    const r = calc.incidenceRate(ctx.policy, { completes: s.grossCompletes, terminates: s.terminates, qualifiedOverQuotas: s.qualifiedOverQuotas });
    return {
      checkpointPct: p,
      thresholdCompletes: threshold,
      reached: true,
      remainingToCheckpoint: 0,
      observation: {
        snapshotId: s.snapshotId,
        snapshotAt: s.snapshotAt,
        localDate: localDateOf(zone, ms),
        reachedAfter: index > 0 ? snapshots[index - 1].snapshotAt : project.startAt,
        reachedBy: s.snapshotAt,
        hoursSinceStart: roundTo((ms - startMs) / HOUR_MS, 1),
        elapsedSharePct: deadlineMs > startMs ? roundTo(Math.min(1, Math.max(0, (ms - startMs) / (deadlineMs - startMs))) * 100, 1) : null,
        netValidCompletes: net,
        grossCompletes: s.grossCompletes,
        rejectedCompletes: s.rejectedCompletes,
        rejectionRatePct: calc.rejectionRatePct(s.grossCompletes, s.rejectedCompletes),
        cumulativeIncidencePct: r.pct,
        medianLoiMinutes: known(s.medianLoiMinutes) ? s.medianLoiMinutes : null,
        fellBelowLaterAt: later ? later.snapshotAt : null,
      },
    };
  });
}

function surveyFindings(ctx, incidence, loi, traffic) {
  const { rules, project, snapshots, latest } = ctx;
  const out = [];
  if (!latest) {
    out.push(finding('NO_SNAPSHOTS', ANALYTICS.missingDataAttentionSeverity, 'MISSING_DATA', 'No fieldwork snapshot has been reported, so survey performance cannot be assessed.'));
    return out;
  }
  const policyLabel = incidence.policyLabel;
  // Incidence below expected: graded on the recent window when it has enough volume, else cumulatively.
  const use = incidence.recent && incidence.recent.graded ? { r: incidence.recent, scope: 'recent window' }
    : incidence.cumulative.graded ? { r: incidence.cumulative, scope: 'cumulative' } : null;
  if (use && use.r.pct !== null) {
    const ratio = roundTo(use.r.pct / project.expectedIncidencePct, 2);
    const severity = ratio < rules.incidence.atRiskRatio ? 'AT_RISK' : ratio < rules.incidence.watchRatio ? 'WATCH' : null;
    if (severity) {
      out.push(finding('INCIDENCE_BELOW_EXPECTED', severity, 'CALCULATED',
        `Incidence (${policyLabel}, ${use.scope}) is ${use.r.pct}% against ${project.expectedIncidencePct}% expected: ${roundTo(use.r.pct - project.expectedIncidencePct, 1)} points, ${roundTo(((use.r.pct - project.expectedIncidencePct) / project.expectedIncidencePct) * 100, 1)}% relative.`,
        { metric: 'incidencePct', observed: use.r.pct, expected: project.expectedIncidencePct, ratioToExpected: ratio, threshold: severity === 'AT_RISK' ? rules.incidence.atRiskRatio : rules.incidence.watchRatio, unit: 'ratio of observed to expected incidence', denominator: use.r.denominator, policy: incidence.policy },
        { hypotheses: ['The audience is harder to reach than the feasibility estimate assumed.', 'The sample source mix shifted towards less targeted panels.', 'The screener or its routing changed.', 'A quota cell closing redirected qualifying traffic to over-quota.'], hypothesisNote: HYPOTHESIS_NOTE, nextStep: 'Compare incidence by vendor and check screener changes before adjusting the plan.', link: linkTo(project.projectId, 'performance') }));
    }
  } else if (incidence.cumulative.pct !== null && !incidence.cumulative.graded) {
    out.push(finding('INCIDENCE_LOW_VOLUME', 'INFO', 'CALCULATED', `Incidence is ${incidence.cumulative.pct}% on ${incidence.cumulative.denominator} screened, below the ${rules.incidence.minScreened} needed before it is graded.`,
      { metric: 'incidencePct', observed: incidence.cumulative.pct, denominator: incidence.cumulative.denominator, minimumDenominator: rules.incidence.minScreened }));
  } else if (incidence.cumulative.pct === null) {
    out.push(finding('INCIDENCE_NOT_CALCULABLE', 'INFO', 'MISSING_DATA', `Incidence cannot be calculated under ${policyLabel}: ${incidence.cumulative.reason}.`, { reason: incidence.cumulative.reason }));
  }
  // A shift between comparable windows.
  if (incidence.earlier && incidence.recent && incidence.earlier.graded && incidence.recent.graded && incidence.earlier.pct !== null && incidence.recent.pct !== null) {
    const change = roundTo(incidence.recent.pct - incidence.earlier.pct, 1);
    if (change <= -ANALYTICS.incidenceShiftPoints) {
      out.push(finding('INCIDENCE_DECLINING', 'WATCH', 'CALCULATED',
        `Incidence in the recent window (${incidence.recent.pct}%) is ${Math.abs(change)} points lower than before it (${incidence.earlier.pct}%), under the same ${policyLabel} definition.`,
        { metric: 'incidenceChangePoints', observed: change, threshold: -ANALYTICS.incidenceShiftPoints, unit: 'percentage points', earlierPct: incidence.earlier.pct, recentPct: incidence.recent.pct, earlierDenominator: incidence.earlier.denominator, recentDenominator: incidence.recent.denominator, fromSnapshotId: incidence.recent.fromSnapshotId, toSnapshotId: incidence.recent.toSnapshotId },
        { hypotheses: ['Easier-to-reach respondents were used up earlier in fieldwork (panel depletion).', 'Traffic was redirected to less targeted sources.', 'A quota closed and its qualifying traffic now counts elsewhere.'], hypothesisNote: HYPOTHESIS_NOTE, nextStep: 'Review the interval incidence by snapshot and ask vendors about source changes.', link: linkTo(project.projectId, 'performance') }));
    }
  }
  if (!incidence.comparability.compatible) {
    out.push(finding('INCIDENCE_DEFINITION_CHANGED', 'INFO', 'OBSERVED', 'The calculable incidence definition changes within the series; values across the change are not compared.', { breaks: incidence.comparability.definitionBreaks }));
  }
  if (loi.aboveTolerance) {
    out.push(finding('LOI_ABOVE_TOLERANCE', 'WATCH', 'OBSERVED',
      `Median LOI is ${loi.observedMinutes} minutes against ${loi.expectedMinutes} expected (${loi.deviationPct}% above; tolerance ${roundTo((rules.loi.watchRatioAbove - 1) * 100, 0)}%).`,
      { metric: 'loiRatioToExpected', observed: loi.ratioToExpected, threshold: rules.loi.watchRatioAbove, unit: 'ratio of observed to expected median LOI', observedMinutes: loi.observedMinutes, expectedMinutes: loi.expectedMinutes, snapshotId: latest.snapshotId },
      { hypotheses: ['The questionnaire is longer in practice than estimated.', 'Routing sends more respondents through long sections than planned.', 'Respondents are slower on a device type the estimate did not assume.'], hypothesisNote: HYPOTHESIS_NOTE, nextStep: 'Check section timings with the scripting team; consider incentive or CPI implications with vendors.', link: linkTo(project.projectId, 'performance') }));
  } else if (loi.observedMinutes === null && loi.lastReportedMinutes !== null) {
    out.push(finding('LOI_NOT_REPORTED_RECENTLY', 'INFO', 'MISSING_DATA', `Median LOI was last reported at ${loi.lastReportedAt} (${loi.lastReportedMinutes} minutes); the latest snapshot does not report it.`, { lastReportedAt: loi.lastReportedAt }));
  }
  // Outcome shares between the earlier and the recent window, where starts are known on both sides.
  const w = windows(ctx);
  if (w && known(w.from.starts) && known(w.to.starts) && w.from.starts > 0 && w.to.starts > w.from.starts) {
    const recentStarts = w.to.starts - w.from.starts;
    for (const [field, code, label, hypotheses] of [
      ['overQuotas', 'OVER_QUOTA_SHARE_INCREASED', 'over-quotas', ['Quota cells are filling and sample is not targeted at the open cells.', 'Vendors are sending broad, untargeted traffic.']],
      ['dropouts', 'DROPOUT_SHARE_INCREASED', 'dropouts', ['The interview is longer or more demanding than respondents expect.', 'A technical or device-specific problem.', 'An incentive mismatch for this audience.']],
    ]) {
      if (!known(w.from[field]) || !known(w.to[field])) continue;
      const earlierShare = pct(w.from[field], w.from.starts);
      const recentShare = pct(w.to[field] - w.from[field], recentStarts);
      if (earlierShare === null || recentShare === null) continue;
      const change = roundTo(recentShare - earlierShare, 1);
      if (change >= ANALYTICS.outcomeShareShiftPoints) {
        out.push(finding(code, 'WATCH', 'CALCULATED', `The share of starts ending as ${label} rose from ${earlierShare}% to ${recentShare}% in the recent window (${change} points).`,
          { metric: `${field}ShareOfStartsPct`, earlier: earlierShare, recent: recentShare, change, threshold: ANALYTICS.outcomeShareShiftPoints, unit: 'percentage points of starts', fromSnapshotId: w.from.snapshotId, toSnapshotId: w.to.snapshotId },
          { hypotheses, hypothesisNote: HYPOTHESIS_NOTE, link: linkTo(project.projectId, 'performance') }));
      }
    }
  }
  if (!known(latest.technicalFailures)) {
    out.push(finding('TECHNICAL_FAILURES_NOT_REPORTED', 'INFO', 'MISSING_DATA', 'Technical failures are not reported, so respondents in progress are an upper bound, not an exact figure.', { unreported: traffic.unreported }));
  }
  if (!known(latest.starts) || !known(latest.terminates)) {
    out.push(finding('TRAFFIC_NOT_REPORTED', 'INFO', 'MISSING_DATA', 'Starts or screening terminates are not reported in the latest snapshot; traffic shares and calculated incidence are limited.', { starts: latest.starts ?? null, terminates: latest.terminates ?? null }));
  }
  const fell = buildIntervals(ctx).filter((i) => i.netValidFell);
  for (const i of fell) {
    out.push(finding('NET_VALID_FELL', 'INFO', 'OBSERVED', `Net valid completes fell by ${Math.abs(i.changes.netValidCompletes)} between ${i.fromAt} and ${i.toAt}: ${i.changes.rejectedCompletes} rejections were confirmed against ${i.changes.grossCompletes} new gross completes.`,
      { fromSnapshotId: i.fromSnapshotId, toSnapshotId: i.toSnapshotId, netChange: i.changes.netValidCompletes, rejectedChange: i.changes.rejectedCompletes, grossChange: i.changes.grossCompletes }, { link: linkTo(project.projectId, 'quality') }));
  }
  void snapshots;
  return out;
}

function buildSurveyPerformance(dataset, project, nowMs) {
  const ctx = projectContext(dataset, project, nowMs);
  const traffic = trafficOutcomes(ctx.latest);
  const incidence = incidenceIntelligence(ctx);
  const loi = loiIntelligence(ctx);
  const superseded = ctx.all.filter((s) => !isActive(s));
  return {
    context: contextBlock(ctx),
    countingConvention: 'CUMULATIVE',
    traffic,
    conversion: {
      pct: ctx.performance.observed.conversionRatePct,
      definition: 'Gross completes / starts. A different measure from incidence.',
    },
    incidence,
    loi,
    series: ctx.snapshots.map((s) => {
      const r = calc.incidenceRate(ctx.policy, { completes: s.grossCompletes, terminates: s.terminates, qualifiedOverQuotas: s.qualifiedOverQuotas });
      const net = calc.netValidCompletes(s.grossCompletes, s.rejectedCompletes);
      return {
        snapshotId: s.snapshotId,
        snapshotAt: s.snapshotAt,
        localDate: localDateOf(ctx.zone, at(s.snapshotAt)),
        beforeFullLaunch: ctx.fullLaunchMs !== null && at(s.snapshotAt) < ctx.fullLaunchMs,
        starts: known(s.starts) ? s.starts : null,
        grossCompletes: s.grossCompletes,
        rejectedCompletes: s.rejectedCompletes,
        netValidCompletes: net,
        remainingSample: calc.remainingSample(project.targetSample, net),
        pendingReviewCompletes: known(s.pendingReviewCompletes) ? s.pendingReviewCompletes : null,
        terminates: known(s.terminates) ? s.terminates : null,
        overQuotas: known(s.overQuotas) ? s.overQuotas : null,
        dropouts: known(s.dropouts) ? s.dropouts : null,
        technicalFailures: known(s.technicalFailures) ? s.technicalFailures : null,
        cumulativeIncidencePct: r.pct,
        incidenceBasis: incidenceBasisOf(ctx.policy, s),
        reportedIncidencePct: known(s.reportedIncidencePct) ? s.reportedIncidencePct : null,
        medianLoiMinutes: known(s.medianLoiMinutes) ? s.medianLoiMinutes : null,
      };
    }),
    intervals: buildIntervals(ctx),
    calendarDays: calendarDays(ctx),
    checkpoints: { thresholdsPct: ANALYTICS.checkpointsPct, note: 'The first observation at or above each checkpoint is shown. The exact time a checkpoint was crossed between two observations is not known and is not estimated.', items: checkpoints(ctx) },
    corrections: {
      supersededCount: superseded.length,
      note: 'Only current observations drive these figures. Superseded observations are kept, with their corrections, in the snapshot history.',
      superseded: superseded.map((s) => ({ snapshotId: s.snapshotId, snapshotAt: s.snapshotAt, supersededBy: s.supersededBy ?? null })),
    },
    findings: surveyFindings(ctx, incidence, loi, traffic),
  };
}

/* ------------------------------------------------------------------------------------------ */
/* Quota intelligence                                                                         */
/* ------------------------------------------------------------------------------------------ */

const CELL_STATUS_RANK = Object.freeze({ CRITICAL: 7, AT_RISK: 6, CLOSED_UNMET: 5, WATCH: 4, INSUFFICIENT_DATA: 3, NOT_PROJECTED: 2, ON_TRACK: 1, MET: 0 });

function cellAssessment(ctx, group, cell, history, lagPoints) {
  const { rules, performance, time, nowMs, closed } = ctx;
  const latest = history.length > 0 ? history[history.length - 1] : null;
  const valid = latest ? latest.validCompletes : null;
  const remaining = calc.remainingSample(cell.target, valid);
  const freshness = calc.dataFreshness(nowMs, latest ? at(latest.observedAt) : null, rules.freshness);
  const pseudo = history.map((h) => ({ snapshotId: h.observationId, snapshotAt: h.observedAt, grossCompletes: h.validCompletes, rejectedCompletes: 0 }));
  const pace = calc.observedNetPace(pseudo, { lookbackHours: rules.pace.lookbackHours, notBeforeMs: ctx.paceNotBeforeMs });
  const required = closed ? null : calc.requiredPacePerDay(remaining, time.ms);
  const projectable = performance.projection.kind === 'BASELINE_CONSTANT_PACE' && freshness.status !== 'STALE' && freshness.status !== 'NO_DATA' && pace.exactPerDay !== null;
  const projection = projectable ? calc.baselineProjection({ target: cell.target, netValid: valid, pacePerDay: pace.exactPerDay, remainingMs: time.ms }) : null;
  const peak = history.reduce((max, h) => (max === null || h.validCompletes > max.validCompletes ? h : max), null);
  // Every fall between consecutive observations: each one reopened part of the requirement.
  const falls = [];
  for (let i = 1; i < history.length; i++) {
    if (history[i].validCompletes < history[i - 1].validCompletes) {
      falls.push({ fromObservationId: history[i - 1].observationId, toObservationId: history[i].observationId, fromAt: history[i - 1].observedAt, toAt: history[i].observedAt, fall: history[i - 1].validCompletes - history[i].validCompletes });
    }
  }
  const enforcement = cell.enforcement || 'HARD';
  const reasons = [];
  let status;
  if (valid === null) {
    status = 'INSUFFICIENT_DATA';
    reasons.push({ code: 'CELL_NOT_REPORTED', message: 'No observation has been reported for this cell.' });
  } else if (remaining === 0) {
    status = 'MET';
  } else if (closed) {
    status = enforcement === 'HARD' ? 'CLOSED_UNMET' : 'WATCH';
    reasons.push({ code: 'CLOSED_BELOW_CELL_TARGET', message: `Fieldwork closed ${remaining} below this ${enforcement === 'HARD' ? 'hard' : 'soft'} cell target.` });
  } else if (projection) {
    const share = projection.projectedShortfall / cell.target;
    status = projection.projectedShortfall === 0 ? 'ON_TRACK' : share >= rules.shortfall.criticalShareOfTarget ? 'CRITICAL' : 'AT_RISK';
    if (projection.projectedShortfall > 0) {
      reasons.push({ code: 'CELL_PROJECTED_SHORTFALL', message: `At the cell's recent pace of ${pace.perDay}/day against ${required}/day required, the baseline projection is ${projection.projectedShortfall} short (${roundTo(share * 100, 1)}% of the cell target).` });
    }
    if (status === 'ON_TRACK' && lagPoints !== null && lagPoints >= rules.quota.watchLagPoints) {
      status = 'WATCH';
      reasons.push({ code: 'CELL_LAGGING', message: `The cell is ${lagPoints} points behind overall completion.` });
    }
  } else {
    status = lagPoints !== null && lagPoints >= rules.quota.atRiskLagPoints ? 'AT_RISK' : lagPoints !== null && lagPoints >= rules.quota.watchLagPoints ? 'WATCH' : 'NOT_PROJECTED';
    reasons.push({ code: 'CELL_NOT_PROJECTED', message: pace.exactPerDay === null ? 'Fewer than two observations of this cell in scope: its pace cannot be observed.' : `No projection: ${performance.projection.assumptions[0]}` });
    if (lagPoints !== null && lagPoints >= rules.quota.watchLagPoints) reasons.push({ code: 'CELL_LAGGING', message: `The cell is ${lagPoints} points behind overall completion.` });
  }
  // A soft target is not mandatory: it is reported, never graded above WATCH.
  if (enforcement === 'SOFT' && ['CRITICAL', 'AT_RISK', 'CLOSED_UNMET'].includes(status)) {
    reasons.push({ code: 'SOFT_TARGET', message: 'Soft target: reported, but not treated as a mandatory delivery constraint.' });
    status = 'WATCH';
  }
  if (peak && valid !== null && valid < peak.validCompletes) {
    reasons.push({ code: 'CELL_COUNT_FELL', message: `The cell count fell from ${peak.validCompletes} (${peak.observedAt}) to ${valid}: the requirement reopened by ${peak.validCompletes - valid}.` });
  }
  return {
    groupId: group.groupId,
    groupName: group.name,
    cellId: cell.cellId,
    label: cell.label,
    attributes: cell.attributes || {},
    enforcement,
    target: cell.target,
    validCompletes: valid,
    observedAt: latest ? latest.observedAt : null,
    latestObservationId: latest ? latest.observationId : null,
    remainingSample: remaining,
    completionPct: calc.completionPct(cell.target, valid),
    lagPoints,
    freshness: { status: freshness.status, ageHours: freshness.ageHours },
    pace: {
      requiredPerDay: required,
      observedPerDay: pace.perDay,
      fromObservationId: pace.fromSnapshotId,
      toObservationId: pace.toSnapshotId,
      elapsedHours: pace.elapsedHours,
      basis: pace.basis,
    },
    projection: projection
      ? { projectedAtDeadline: projection.projectedNetAtDeadline, projectedShortfall: projection.projectedShortfall, targetCappedAttainment: Math.min(projection.projectedNetAtDeadline, cell.target), projectedCompletionPct: projection.projectedCompletionPct }
      : null,
    status,
    reasons,
    peak: peak ? { validCompletes: peak.validCompletes, observedAt: peak.observedAt } : null,
    reopenedBy: peak && valid !== null && valid < peak.validCompletes ? peak.validCompletes - valid : 0,
    falls,
    history: history.map((h) => ({ observationId: h.observationId, observedAt: h.observedAt, validCompletes: h.validCompletes })),
  };
}

function buildQuotaIntelligence(dataset, project, nowMs, ctxIn = null) {
  const ctx = ctxIn || projectContext(dataset, project, nowMs);
  const groups = project.quotaGroups || [];
  const baseView = ctx.performance.quota;
  const vendorQuota = (dataset.vendorObservations || []).filter((o) => o.projectId === project.projectId && isActive(o) && o.grain === 'VENDOR_QUOTA');
  const vendorNames = new Map((dataset.vendors || []).map((v) => [v.vendorId, v.vendorName]));
  const commitments = (dataset.commitments || []).filter((c) => c.projectId === project.projectId);

  const cells = [];
  const groupViews = groups.map((group) => {
    const base = (baseView.groups || []).find((g) => g.groupId === group.groupId) || null;
    const lagOf = new Map(base ? base.cells.map((c) => [c.cellId, c.lagPoints]) : []);
    const assessed = group.cells.map((cell) => {
      const history = ctx.quotaObservations.filter((q) => q.cellId === cell.cellId).sort((a, b) => at(a.observedAt) - at(b.observedAt));
      const view = cellAssessment(ctx, group, cell, history, lagOf.has(cell.cellId) ? lagOf.get(cell.cellId) : null);
      const latestByVendor = new Map();
      for (const o of vendorQuota.filter((x) => x.quotaCellId === cell.cellId).sort((a, b) => at(a.observedAt) - at(b.observedAt))) latestByVendor.set(o.vendorId, o);
      view.vendors = [...latestByVendor.values()].map((o) => ({
        vendorId: o.vendorId, vendorName: vendorNames.get(o.vendorId) ?? o.vendorId, observationId: o.observationId, observedAt: o.observedAt,
        grossCompletes: o.grossCompletes, rejectedCompletes: o.rejectedCompletes ?? null, validCompletes: calc.netValidCompletes(o.grossCompletes, o.rejectedCompletes),
      }));
      view.commitments = commitments.filter((c) => c.quotaCellId === cell.cellId).map((c) => ({ commitmentId: c.commitmentId, vendorId: c.vendorId, status: c.status, additionalValidCompletes: c.additionalValidCompletes ?? null, deliverBy: c.deliverBy ?? null }));
      cells.push(view);
      return view;
    });
    let matrix = null;
    if (group.kind === 'INTERLOCKED' && (group.dimensions || []).length === 2) {
      const [rowDim, colDim] = group.dimensions;
      const rows = [...new Set(group.cells.map((c) => (c.attributes || {})[rowDim]))];
      const columns = [...new Set(group.cells.map((c) => (c.attributes || {})[colDim]))];
      matrix = {
        rowDimension: rowDim,
        columnDimension: colDim,
        rows,
        columns,
        cells: rows.map((r) => columns.map((col) => {
          const c = group.cells.find((x) => (x.attributes || {})[rowDim] === r && (x.attributes || {})[colDim] === col);
          return c ? c.cellId : null;
        })),
      };
    }
    const hard = assessed.filter((c) => c.enforcement === 'HARD');
    return {
      groupId: group.groupId,
      name: group.name,
      kind: group.kind,
      dimensions: group.dimensions,
      mutuallyExclusive: group.mutuallyExclusive === true,
      exhaustive: group.exhaustive === true,
      reconciliation: base ? base.reconciliation : null,
      remainingSample: base ? base.remainingSample : null,
      remainingNote: base && base.remainingSample !== null ? 'This group is a declared partition of the target, so its cells\' remaining figures add up.' : 'Not a declared, fully reported partition: its cells\' remaining figures are not added up.',
      hardCells: hard.length,
      hardCellsUnmet: hard.filter((c) => c.remainingSample !== null && c.remainingSample > 0).length,
      matrix,
      cells: assessed,
    };
  });

  const hardCells = cells.filter((c) => c.enforcement === 'HARD');
  const netValid = ctx.performance.observed.netValidCompletes;
  const targetCovered = netValid === null ? null : netValid >= project.targetSample;
  const unknownHard = hardCells.filter((c) => c.validCompletes === null);
  const unmetHard = hardCells.filter((c) => c.remainingSample !== null && c.remainingSample > 0);
  let deliveryStatus;
  if (groups.length === 0) deliveryStatus = targetCovered === null ? 'UNKNOWN' : targetCovered ? 'TARGET_COVERED_NO_QUOTAS_TRACKED' : 'IN_PROGRESS';
  else if (targetCovered === null) deliveryStatus = 'UNKNOWN';
  else if (targetCovered && unmetHard.length > 0) deliveryStatus = 'TARGET_COVERED_HARD_QUOTA_UNMET';
  else if (targetCovered && unknownHard.length > 0) deliveryStatus = 'TARGET_COVERED_HARD_QUOTA_UNKNOWN';
  else if (targetCovered) deliveryStatus = 'DELIVERED';
  else deliveryStatus = 'IN_PROGRESS';

  const marginal = groupViews.filter((g) => g.kind === 'MARGINAL');
  const dims = (g) => g.dimensions || [];
  const interlockedCover = (a, b) => groupViews.some((g) => g.kind === 'INTERLOCKED' && dims(a).every((d) => dims(g).includes(d)) && dims(b).every((d) => dims(g).includes(d)));
  const unobservedPairs = [];
  for (let i = 0; i < marginal.length; i++) {
    for (let j = i + 1; j < marginal.length; j++) {
      if (!interlockedCover(marginal[i], marginal[j])) unobservedPairs.push([marginal[i].name, marginal[j].name]);
    }
  }
  const joint = groups.length === 0
    ? { status: 'NOT_APPLICABLE', message: 'No quota groups are registered.' }
    : unobservedPairs.length > 0
      ? { status: 'NOT_ESTABLISHED', message: `Joint feasibility cannot be established from marginal counts: the intersections of ${unobservedPairs.map((p) => `${p[0]} and ${p[1]}`).join('; ')} are not observed. Meeting each marginal target separately does not prove the combinations can be filled.`, unobservedPairs }
      : { status: 'OBSERVED', message: groupViews.some((g) => g.kind === 'INTERLOCKED') ? 'Combinations are observed directly in interlocked cells.' : 'A single quota group: no intersection is involved.' };

  const statusRank = (c) => CELL_STATUS_RANK[c.status] ?? 0;
  const outstanding = hardCells
    .filter((c) => c.remainingSample === null || c.remainingSample > 0)
    .sort((a, b) => statusRank(b) - statusRank(a)
      || ((b.projection ? b.projection.projectedShortfall : -1) - (a.projection ? a.projection.projectedShortfall : -1))
      || ((b.remainingSample ?? -1) - (a.remainingSample ?? -1))
      || a.cellId.localeCompare(b.cellId))
    .map((c) => ({
      groupId: c.groupId, groupName: c.groupName, cellId: c.cellId, label: c.label, status: c.status, target: c.target, validCompletes: c.validCompletes,
      remainingSample: c.remainingSample, projectedShortfall: c.projection ? c.projection.projectedShortfall : null, requiredPerDay: c.pace.requiredPerDay, observedPerDay: c.pace.observedPerDay,
    }));

  const findings = [];
  for (const c of hardCells.filter((x) => x.status === 'CRITICAL' || x.status === 'AT_RISK')) {
    findings.push(finding(c.status === 'CRITICAL' ? 'HARD_CELL_PROJECTED_SHORTFALL_MAJOR' : 'HARD_CELL_PROJECTED_SHORTFALL', c.status, c.projection ? 'PROJECTION' : 'CALCULATED',
      `Hard quota cell "${c.label}" (${c.groupName}): ${c.validCompletes} of ${c.target}${c.projection ? `, projected ${c.projection.projectedShortfall} short at the deadline` : `, ${c.lagPoints} points behind overall completion`}.`,
      { groupId: c.groupId, cellId: c.cellId, target: c.target, validCompletes: c.validCompletes, observedAt: c.observedAt, observationId: c.latestObservationId, projectedShortfall: c.projection ? c.projection.projectedShortfall : null, requiredPerDay: c.pace.requiredPerDay, observedPerDay: c.pace.observedPerDay, lagPoints: c.lagPoints, illustrative: Boolean(c.projection) },
      { nextStep: 'Check which vendors can reach this cell and whether a quota-specific commitment exists; simulate recovery.', link: linkTo(project.projectId, 'recovery') }));
  }
  if (deliveryStatus === 'TARGET_COVERED_HARD_QUOTA_UNMET') {
    findings.push(finding('TARGET_COVERED_HARD_QUOTA_UNMET', ctx.closed ? 'INFO' : 'AT_RISK', 'OBSERVED',
      `Net valid completes (${netValid}) cover the target of ${project.targetSample}, but ${unmetHard.length} hard quota cell${unmetHard.length === 1 ? ' is' : 's are'} unmet: ${unmetHard.map((c) => `${c.label} (${c.remainingSample} short)`).join(', ')}. The project is not delivered as specified.`,
      { netValidCompletes: netValid, targetSample: project.targetSample, unmetCells: unmetHard.map((c) => ({ cellId: c.cellId, remainingSample: c.remainingSample })) },
      { link: linkTo(project.projectId, 'quotas') }));
  }
  for (const c of cells.filter((x) => x.reopenedBy > 0 && x.remainingSample > 0 && x.enforcement === 'HARD')) {
    findings.push(finding('HARD_CELL_REOPENED', 'INFO', 'OBSERVED', `Hard cell "${c.label}" is ${c.reopenedBy} below its peak of ${c.peak.validCompletes}: the requirement reopened.`,
      { cellId: c.cellId, peak: c.peak, validCompletes: c.validCompletes }, { link: linkTo(project.projectId, 'quality') }));
  }
  if (joint.status === 'NOT_ESTABLISHED') findings.push(finding('JOINT_QUOTA_FEASIBILITY_NOT_ESTABLISHED', 'INFO', 'MISSING_DATA', joint.message, { unobservedPairs }));
  for (const c of hardCells.filter((x) => x.status === 'INSUFFICIENT_DATA')) {
    findings.push(finding('HARD_CELL_NOT_REPORTED', 'INFO', 'MISSING_DATA', `Hard quota cell "${c.label}" has no observation.`, { cellId: c.cellId }));
  }

  return {
    context: contextBlock(ctx),
    tracked: groups.length > 0,
    reported: cells.some((c) => c.validCompletes !== null),
    targetSample: project.targetSample,
    netValidCompletes: netValid,
    targetCovered,
    deliveryStatus,
    summary: {
      groups: groupViews.length,
      cells: cells.length,
      hardCells: hardCells.length,
      hardCellsMet: hardCells.filter((c) => c.status === 'MET').length,
      hardCellsUnmet: unmetHard.length,
      hardCellsUnknown: unknownHard.length,
      critical: cells.filter((c) => c.status === 'CRITICAL').length,
      atRisk: cells.filter((c) => c.status === 'AT_RISK').length,
      watch: cells.filter((c) => c.status === 'WATCH').length,
      softCells: cells.length - hardCells.length,
    },
    jointFeasibility: joint,
    groups: groupViews,
    outstandingHardRequirements: outstanding,
    findings,
    notes: [
      'Quota groups overlap: a respondent counts in one cell of every group. Cells of different groups are never added together, and no total outstanding figure is formed across groups.',
      'Only hard cells are delivery constraints. Soft targets are reported but not graded above Watch.',
      'Cell projections use the cell\'s own observed pace over the same window as the project; they are illustrative constant-pace estimates.',
      'Vendor-by-quota figures are a separate grain and are not added to the cell totals. Project-level vendor capacity is not assumed to apply to any particular cell.',
    ],
  };
}

/* ------------------------------------------------------------------------------------------ */
/* Vendor intelligence                                                                        */
/* ------------------------------------------------------------------------------------------ */

const VENDOR_FIELDS = Object.freeze(['starts', 'rejectedCompletes', 'pendingReviewCompletes', 'terminates', 'overQuotas', 'dropouts', 'medianLoiMinutes', 'cpi']);

function buildVendorIntelligence(dataset, project, nowMs, ctxIn = null) {
  const ctx = ctxIn || projectContext(dataset, project, nowMs);
  const base = perf.buildProjectVendors(dataset, project);
  const { rules } = ctx;
  const allocations = (dataset.allocations || []).filter((a) => a.projectId === project.projectId);
  const observations = (dataset.vendorObservations || []).filter((o) => o.projectId === project.projectId && isActive(o) && o.grain === 'VENDOR');
  const commitmentsById = new Map((dataset.commitments || []).filter((c) => c.projectId === project.projectId).map((c) => [c.commitmentId, c]));
  const deadlineMs = ctx.deadlineMs;

  const vendors = base.vendors.map((v) => {
    const allocation = allocations.find((a) => a.vendorId === v.vendorId) || {};
    const history = observations.filter((o) => o.vendorId === v.vendorId).sort((a, b) => at(a.observedAt) - at(b.observedAt));
    const pseudo = history.filter((o) => known(o.rejectedCompletes)).map((o) => ({ snapshotId: o.observationId, snapshotAt: o.observedAt, grossCompletes: o.grossCompletes, rejectedCompletes: o.rejectedCompletes }));
    const pace = calc.observedNetPace(pseudo, { lookbackHours: rules.pace.lookbackHours, notBeforeMs: ctx.paceNotBeforeMs });
    const latest = v.latest;
    const freshness = calc.dataFreshness(nowMs, latest ? at(latest.observedAt) : null, rules.freshness);
    const missing = latest ? VENDOR_FIELDS.filter((f) => !known(latest[f])) : VENDOR_FIELDS.slice();
    const graded = latest && known(latest.rejectedCompletes) ? latest.grossCompletes >= rules.rejection.minGrossCompletes : null;
    const commitments = v.commitments.map((c) => {
      const record = commitmentsById.get(c.commitmentId) || {};
      const ageHours = roundTo((nowMs - at(c.updatedAt)) / HOUR_MS, 1);
      return {
        ...c,
        cpiBasis: record.cpiBasis ?? null,
        capacityBasis: record.capacityBasis ?? null,
        ageHours,
        possiblyOutOfDate: ageHours > ANALYTICS.commitmentStaleAfterHours,
        // OVERDUE (promised date already passed) is kept apart from AFTER_DEADLINE (promised after the deadline).
        timing: c.deliverBy === null ? 'NOT_STATED' : at(c.deliverBy) <= nowMs ? 'OVERDUE' : at(c.deliverBy) <= deadlineMs ? 'BEFORE_DEADLINE' : 'AFTER_DEADLINE',
        scope: c.quotaCellId ? 'QUOTA_CELL' : 'PROJECT',
      };
    });
    return {
      ...v,
      allocation: { ...v.allocation, cpiBasis: allocation.cpiBasis ?? null },
      graded: { rejection: graded, incidence: latest && latest.incidenceDenominator !== null ? latest.incidenceDenominator >= rules.incidence.minScreened : null },
      pace: { observedValidPerDay: pace.perDay, elapsedHours: pace.elapsedHours, fromObservationId: pace.fromSnapshotId, toObservationId: pace.toSnapshotId, basis: pace.basis },
      freshness: { status: freshness.status, ageHours: freshness.ageHours, latestObservedAt: latest ? latest.observedAt : null },
      coverage: { reporting: latest !== null, missingFields: missing },
      commitments,
      capacityBreakdown: {
        allocatedCompletes: v.allocation.allocatedCompletes,
        deliveredValidCompletes: latest ? latest.validCompletes : null,
        remainingAllocation: latest ? latest.allocationRemaining : null,
        confirmedAdditional: v.capacity.confirmedAdditionalCompletes,
        // Confirmation and incrementality are separate: only confirmed INCREMENTAL capacity can be added to a projection.
        confirmedIncremental: v.commitments.filter((c) => c.status === 'CONFIRMED' && c.additionalValidCompletes !== null && (commitmentsById.get(c.commitmentId) || {}).capacityBasis === 'INCREMENTAL').reduce((t, c) => t + c.additionalValidCompletes, 0),
        confirmedIncludedInBaseline: v.commitments.filter((c) => c.status === 'CONFIRMED' && c.additionalValidCompletes !== null && (commitmentsById.get(c.commitmentId) || {}).capacityBasis === 'INCLUDED_IN_BASELINE').reduce((t, c) => t + c.additionalValidCompletes, 0),
        unconfirmedAdditional: v.capacity.unconfirmedAdditionalCompletes,
        unknownCapacityRecords: v.capacity.unknownCount,
        declinedRecords: v.capacity.declinedCount,
        note: 'Allocated target, remaining allocation and additional capacity are different things. Only a confirmed commitment recorded as incremental is relied on; capacity already included in normal delivery is never added to it, and past delivery is not evidence of future capacity.',
      },
    };
  });

  // Comparison inside one project: same audience and quota requirements, so rates can be compared where volume allows.
  const reporting = vendors.filter((v) => v.latest);
  const rejectionRows = reporting.filter((v) => v.graded.rejection === true && v.latest.rejectionRatePct !== null);
  const comparison = {
    basis: 'Vendors on the same project share its audience and quota requirements. Rates are compared only above the minimum volume; no composite vendor score is formed.',
    rejection: {
      minGrossCompletes: rules.rejection.minGrossCompletes,
      rows: rejectionRows.map((v) => {
        const others = rejectionRows.filter((o) => o.vendorId !== v.vendorId);
        const gross = others.reduce((t, o) => t + o.latest.grossCompletes, 0);
        const rejected = others.reduce((t, o) => t + o.latest.rejectedCompletes, 0);
        const pooled = gross > 0 ? pct(rejected, gross) : null;
        return { vendorId: v.vendorId, vendorName: v.vendorName, rejectionRatePct: v.latest.rejectionRatePct, grossCompletes: v.latest.grossCompletes, othersPooledRatePct: pooled, gapPoints: pooled === null ? null : roundTo(v.latest.rejectionRatePct - pooled, 1) };
      }),
      notComparable: reporting.filter((v) => !rejectionRows.includes(v)).map((v) => ({ vendorId: v.vendorId, reason: !known(v.latest.rejectedCompletes) ? 'REJECTIONS_NOT_REPORTED' : 'BELOW_MINIMUM_VOLUME' })),
    },
    incidence: {
      policy: ctx.policy,
      rows: reporting.filter((v) => v.latest.calculatedIncidencePct !== null && v.graded.incidence).map((v) => ({ vendorId: v.vendorId, vendorName: v.vendorName, incidencePct: v.latest.calculatedIncidencePct, denominator: v.latest.incidenceDenominator })),
      notComparable: reporting.filter((v) => !(v.latest.calculatedIncidencePct !== null && v.graded.incidence)).map((v) => ({ vendorId: v.vendorId, reason: v.latest.calculatedIncidencePct === null ? (v.latest.incidenceUnavailableReason || 'NOT_CALCULABLE') : 'BELOW_MINIMUM_VOLUME' })),
    },
    loi: {
      rows: reporting.filter((v) => v.latest.medianLoiMinutes !== null).map((v) => ({ vendorId: v.vendorId, medianLoiMinutes: v.latest.medianLoiMinutes })),
      note: 'Vendor medians are shown side by side, never averaged.',
    },
    cpi: {
      groups: Object.values(vendors.reduce((acc, v) => {
        const a = v.allocation;
        if (a.cpi === null || a.cpi === undefined) return acc;
        const key = `${a.currency}|${a.cpiBasis ?? 'NOT_DECLARED'}`;
        (acc[key] = acc[key] || { currency: a.currency, cpiBasis: a.cpiBasis ?? null, vendors: [] }).vendors.push({ vendorId: v.vendorId, cpi: a.cpi });
        return acc;
      }, {})),
      note: 'Agreed allocation CPIs are compared only within one currency and one declared billing basis. No currency conversion is applied.',
    },
  };

  const findings = [];
  for (const row of comparison.rejection.rows) {
    if (row.gapPoints !== null && row.gapPoints >= ANALYTICS.vendorRejectionGapPoints) {
      findings.push(finding('VENDOR_REJECTION_ABOVE_PEERS', 'WATCH', 'CALCULATED',
        `${row.vendorName} has a confirmed rejection rate of ${row.rejectionRatePct}% on ${row.grossCompletes} gross completes, ${row.gapPoints} points above the ${row.othersPooledRatePct}% pooled across the project's other reporting vendors.`,
        { vendorId: row.vendorId, metric: 'rejectionRatePct', observed: row.rejectionRatePct, comparison: row.othersPooledRatePct, gapPoints: row.gapPoints, threshold: ANALYTICS.vendorRejectionGapPoints, unit: 'percentage points of gross completes', denominator: row.grossCompletes },
        { hypotheses: ['Sample source quality or fraud controls at this vendor.', 'This vendor reaches a sub-audience the quality checks treat differently.', 'Timing: a review batch covered more of this vendor\'s completes.'], hypothesisNote: `${HYPOTHESIS_NOTE} A higher rate is not by itself evidence that the vendor is at fault.`, nextStep: 'Ask the vendor for its quality-check breakdown and review the rejection reasons with the quality team.', link: linkTo(project.projectId, 'vendors') }));
    }
  }
  for (const v of vendors) {
    if (!v.latest) findings.push(finding('VENDOR_NOT_REPORTING', 'INFO', 'MISSING_DATA', `${v.vendorName} is allocated but has reported no observation. Missing data is not treated as poor performance.`, { vendorId: v.vendorId }));
    else if (v.coverage.missingFields.includes('terminates') || v.coverage.missingFields.includes('starts')) {
      findings.push(finding('VENDOR_TRAFFIC_NOT_REPORTED', 'INFO', 'MISSING_DATA', `${v.vendorName} reports completes only; its incidence and traffic cannot be compared.`, { vendorId: v.vendorId, missingFields: v.coverage.missingFields }));
    }
    if (v.freshness.status === 'STALE') findings.push(finding('VENDOR_DATA_STALE', 'WATCH', 'MISSING_DATA', `${v.vendorName}'s latest observation is ${v.freshness.ageHours} hours old.`, { vendorId: v.vendorId, ageHours: v.freshness.ageHours }));
    if (v.latest && v.latest.allocationFilledPct !== null && v.latest.allocationFilledPct >= 100) {
      findings.push(finding('VENDOR_ALLOCATION_FILLED', 'INFO', 'OBSERVED', `${v.vendorName} has delivered ${v.latest.allocationFilledPct}% of its allocation.`, { vendorId: v.vendorId, allocationFilledPct: v.latest.allocationFilledPct }));
    }
    for (const c of v.commitments) {
      if (c.status === 'DECLINED') continue;
      if (c.additionalValidCompletes === null) findings.push(finding('COMMITMENT_CAPACITY_UNKNOWN', 'INFO', 'MISSING_DATA', `${c.commitmentId} (${v.vendorName}): capacity was requested but no figure is recorded. It is not counted.`, { commitmentId: c.commitmentId, status: c.status }));
      else if (c.timing === 'OVERDUE') findings.push(finding('COMMITMENT_OVERDUE', 'WATCH', 'OBSERVED', `${c.commitmentId} (${v.vendorName}) promised delivery by ${c.deliverBy}, which has passed. It is not counted as future capacity until it is reconfirmed with a new date.`, { commitmentId: c.commitmentId, deliverBy: c.deliverBy, status: c.status }, { nextStep: 'Ask the vendor whether the completes arrived (they may already be in the counts) or reconfirm a new date.' }));
      else if (c.timing === 'AFTER_DEADLINE') findings.push(finding('COMMITMENT_AFTER_DEADLINE', 'WATCH', 'OBSERVED', `${c.commitmentId} (${v.vendorName}) delivers after the fieldwork deadline (${c.deliverBy}).`, { commitmentId: c.commitmentId, deliverBy: c.deliverBy, deadlineAt: project.deadlineAt }));
      else if (c.timing === 'NOT_STATED') findings.push(finding('COMMITMENT_TIMING_NOT_STATED', 'INFO', 'MISSING_DATA', `${c.commitmentId} (${v.vendorName}) states no delivery date, so it cannot be relied on before the deadline.`, { commitmentId: c.commitmentId }));
      if (c.possiblyOutOfDate) findings.push(finding('COMMITMENT_POSSIBLY_OUT_OF_DATE', 'INFO', 'OBSERVED', `${c.commitmentId} was last updated ${c.ageHours} hours ago.`, { commitmentId: c.commitmentId, updatedAt: c.updatedAt, ageHours: c.ageHours, threshold: ANALYTICS.commitmentStaleAfterHours }));
    }
  }

  return {
    context: contextBlock(ctx),
    scope: 'PROJECT',
    tracked: base.tracked,
    vendorCount: base.vendorCount,
    incidencePolicy: base.incidencePolicy,
    grains: base.grains,
    vendors,
    capacity: base.capacity,
    comparison,
    findings,
    notes: base.notes.concat([
      'Rates use their own denominators: rejection rate per gross complete, incidence per the policy denominator, conversion per start.',
      'Vendor-level and vendor-by-quota observations are different grains and are never added together.',
    ]),
  };
}

/** Vendor overview across projects: one row per vendor and project, with only like-for-like totals. */
function buildPortfolioVendors(dataset, nowMs) {
  const rules = RULES;
  const vendors = (dataset.vendors || []).map((vendor) => {
    const rows = (dataset.allocations || []).filter((a) => a.vendorId === vendor.vendorId).map((a) => {
      const project = dataset.projects.find((p) => p.projectId === a.projectId);
      const obs = (dataset.vendorObservations || []).filter((o) => o.vendorId === vendor.vendorId && o.projectId === a.projectId && isActive(o) && o.grain === 'VENDOR').sort((x, y) => at(x.observedAt) - at(y.observedAt));
      const latest = obs.length > 0 ? obs[obs.length - 1] : null;
      const commitments = (dataset.commitments || []).filter((c) => c.vendorId === vendor.vendorId && c.projectId === a.projectId);
      const valid = latest ? calc.netValidCompletes(latest.grossCompletes, latest.rejectedCompletes) : null;
      return {
        projectId: a.projectId,
        projectName: project ? project.projectName : a.projectId,
        fieldworkStage: project ? project.fieldworkStage : null,
        market: project ? project.market : null,
        latestObservedAt: latest ? latest.observedAt : null,
        grossCompletes: latest ? latest.grossCompletes : null,
        rejectedCompletes: latest && known(latest.rejectedCompletes) ? latest.rejectedCompletes : null,
        validCompletes: valid,
        rejectionRatePct: latest ? calc.rejectionRatePct(latest.grossCompletes, latest.rejectedCompletes) : null,
        rejectionGraded: latest && known(latest.rejectedCompletes) ? latest.grossCompletes >= rules.rejection.minGrossCompletes : null,
        allocatedCompletes: a.allocatedCompletes ?? null,
        allocationFilledPct: a.allocatedCompletes && valid !== null ? pct(valid, a.allocatedCompletes) : null,
        cpi: a.cpi ?? null,
        currency: a.currency ?? null,
        cpiBasis: a.cpiBasis ?? null,
        capacity: calc.commitmentSummary(commitments),
      };
    });
    const withRejections = rows.filter((r) => r.grossCompletes !== null && r.rejectedCompletes !== null);
    const gross = withRejections.reduce((t, r) => t + r.grossCompletes, 0);
    const rejected = withRejections.reduce((t, r) => t + r.rejectedCompletes, 0);
    const reportingValid = rows.filter((r) => r.validCompletes !== null);
    return {
      vendorId: vendor.vendorId,
      vendorName: vendor.vendorName,
      projectCount: rows.length,
      reportingProjectCount: rows.filter((r) => r.latestObservedAt !== null).length,
      totals: {
        validCompletes: reportingValid.length > 0 ? reportingValid.reduce((t, r) => t + r.validCompletes, 0) : null,
        validCompletesProjects: reportingValid.length,
        pooledRejectionRatePct: gross > 0 ? pct(rejected, gross) : null,
        pooledGrossCompletes: gross,
        note: 'Sum over projects of each project\'s LATEST cumulative observation (different respondents, observed at different times). Rates are pooled from counts, not averaged; audiences differ between projects, so they are context, not a performance score.',
      },
      projects: rows,
    };
  });
  return {
    scope: 'PORTFOLIO',
    referenceTime: toIso(nowMs),
    analyticsVersion: ANALYTICS.version,
    vendors,
    notes: [
      'No universal vendor score is formed: vendors serve different audiences, markets and quota requirements.',
      'CPIs are not compared across currencies or billing bases; no conversion is applied.',
      'Missing vendor data is shown as not reported, never as poor performance.',
    ],
  };
}

/* ------------------------------------------------------------------------------------------ */
/* Quality                                                                                    */
/* ------------------------------------------------------------------------------------------ */

function buildQualityIntelligence(dataset, project, nowMs, ctxIn = null, quotaIn = null) {
  const ctx = ctxIn || projectContext(dataset, project, nowMs);
  const quota = quotaIn || buildQuotaIntelligence(dataset, project, nowMs, ctx);
  const { performance, rules, latest } = ctx;
  const o = performance.observed;
  const intervals = buildIntervals(ctx);
  const vendorObs = (dataset.vendorObservations || []).filter((x) => x.projectId === project.projectId && isActive(x) && x.grain === 'VENDOR');
  const allocations = (dataset.allocations || []).filter((a) => a.projectId === project.projectId);
  const vendorNames = new Map((dataset.vendors || []).map((v) => [v.vendorId, v.vendorName]));
  const vendors = allocations.map((a) => {
    const list = vendorObs.filter((x) => x.vendorId === a.vendorId).sort((x, y) => at(x.observedAt) - at(y.observedAt));
    const l = list.length > 0 ? list[list.length - 1] : null;
    return {
      vendorId: a.vendorId,
      vendorName: vendorNames.get(a.vendorId) ?? a.vendorId,
      observedAt: l ? l.observedAt : null,
      grossCompletes: l ? l.grossCompletes : null,
      rejectedCompletes: l && known(l.rejectedCompletes) ? l.rejectedCompletes : null,
      pendingReviewCompletes: l && known(l.pendingReviewCompletes) ? l.pendingReviewCompletes : null,
      rejectionRatePct: l ? calc.rejectionRatePct(l.grossCompletes, l.rejectedCompletes) : null,
      graded: l && known(l.rejectedCompletes) ? l.grossCompletes >= rules.rejection.minGrossCompletes : null,
      history: list.filter((x) => known(x.rejectedCompletes)).map((x) => ({ observedAt: x.observedAt, rejectedCompletes: x.rejectedCompletes, grossCompletes: x.grossCompletes })),
    };
  });
  const reportingRejections = vendors.filter((v) => v.rejectedCompletes !== null).length;
  const findings = [];
  const graded = o.grossCompletes !== null && o.grossCompletes >= rules.rejection.minGrossCompletes;
  if (graded && o.rejectionRatePct !== null && o.rejectionRatePct >= rules.rejection.watchRatePct) {
    findings.push(finding('REJECTION_RATE_ABOVE_THRESHOLD', o.rejectionRatePct >= rules.rejection.atRiskRatePct ? 'AT_RISK' : 'WATCH', 'CALCULATED',
      `Confirmed rejections are ${o.rejectionRatePct}% of ${o.grossCompletes} gross completes (watch ${rules.rejection.watchRatePct}%, at risk ${rules.rejection.atRiskRatePct}%).`,
      { metric: 'rejectionRatePct', observed: o.rejectionRatePct, threshold: o.rejectionRatePct >= rules.rejection.atRiskRatePct ? rules.rejection.atRiskRatePct : rules.rejection.watchRatePct, unit: 'percentage of gross completes', denominator: o.grossCompletes, snapshotId: latest ? latest.snapshotId : null },
      { nextStep: 'Review rejection reasons by vendor; confirm replacements are being sourced.', link: linkTo(project.projectId, 'quality') }));
  }
  for (const i of intervals.filter((x) => x.netValidFell)) {
    findings.push(finding('NET_VALID_FELL', 'INFO', 'OBSERVED', `Net valid completes fell by ${Math.abs(i.changes.netValidCompletes)} between ${i.fromAt} and ${i.toAt} after ${i.changes.rejectedCompletes} rejections were confirmed.`,
      { fromSnapshotId: i.fromSnapshotId, toSnapshotId: i.toSnapshotId, netChange: i.changes.netValidCompletes, rejectedChange: i.changes.rejectedCompletes }));
  }
  if (o.pendingReviewCompletes === null) findings.push(finding('PENDING_REVIEW_NOT_REPORTED', 'INFO', 'MISSING_DATA', 'Completes pending quality review are not reported; the possible effect of outstanding reviews is unknown.'));
  else if (o.pendingReviewCompletes > 0) {
    findings.push(finding('PENDING_REVIEW_OUTSTANDING', 'INFO', 'OBSERVED', `${o.pendingReviewCompletes} completes await a quality decision. They are counted in net valid until rejected; if all were rejected, net valid would be ${performance.quality.netValidIfAllPendingRejected}.`,
      { pendingReviewCompletes: o.pendingReviewCompletes, netValidIfAllPendingRejected: performance.quality.netValidIfAllPendingRejected, note: 'Context only, not a prediction.' }));
  }
  const reopened = quota.groups.flatMap((g) => g.cells).filter((c) => c.falls.length > 0).map((c) => ({
    groupId: c.groupId, groupName: c.groupName, cellId: c.cellId, label: c.label, enforcement: c.enforcement, target: c.target, validCompletes: c.validCompletes,
    remainingSample: c.remainingSample, falls: c.falls, totalFall: c.falls.reduce((t, x) => t + x.fall, 0),
    stillBelowPeakBy: c.reopenedBy, peak: c.peak,
  }));
  for (const c of reopened.filter((x) => x.enforcement === 'HARD')) {
    findings.push(finding('HARD_QUOTA_REQUIREMENT_REOPENED', 'INFO', 'OBSERVED',
      `Hard cell "${c.label}" lost ${c.totalFall} valid complete(s) in ${c.falls.length} fall(s) after confirmed rejections; ${c.remainingSample} remain to its target. The lost completes are part of that remaining figure, not added to it.`,
      { cellId: c.cellId, falls: c.falls, remainingSample: c.remainingSample }, { link: linkTo(project.projectId, 'quotas') }));
  }
  return {
    context: contextBlock(ctx),
    definitions: {
      netValid: 'Gross completes minus CONFIRMED rejections. Completes pending review are not deducted.',
      rejectionRate: 'Confirmed rejections / gross completes, cumulative.',
      replacementRequirement: 'Confirmed rejections that still have to be replaced to reach the target = min(confirmed rejections, outstanding sample). It is PART OF the outstanding sample, never added to it.',
      outstandingNotYetDelivered: 'Outstanding sample minus the replacement requirement: sample never delivered in the first place.',
    },
    position: {
      asOf: o.asOf,
      snapshotId: o.latestSnapshotId,
      grossCompletes: o.grossCompletes,
      confirmedRejections: o.rejectedCompletes,
      pendingReview: o.pendingReviewCompletes,
      netValidCompletes: o.netValidCompletes,
      rejectionRatePct: o.rejectionRatePct,
      rejectionGraded: o.grossCompletes === null ? null : graded,
      minGrossCompletes: rules.rejection.minGrossCompletes,
      thresholds: { watchRatePct: rules.rejection.watchRatePct, atRiskRatePct: rules.rejection.atRiskRatePct },
      targetSample: project.targetSample,
      outstandingSample: o.remainingSample,
      replacementRequirement: o.replacementRequirement,
      outstandingNotYetDelivered: o.outstandingNotYetDelivered,
      netValidIfAllPendingRejected: performance.quality.netValidIfAllPendingRejected,
    },
    series: ctx.snapshots.map((s) => ({
      snapshotId: s.snapshotId,
      snapshotAt: s.snapshotAt,
      grossCompletes: s.grossCompletes,
      rejectedCompletes: s.rejectedCompletes,
      netValidCompletes: calc.netValidCompletes(s.grossCompletes, s.rejectedCompletes),
      rejectionRatePct: calc.rejectionRatePct(s.grossCompletes, s.rejectedCompletes),
      pendingReviewCompletes: known(s.pendingReviewCompletes) ? s.pendingReviewCompletes : null,
    })),
    intervals: intervals.map((i) => ({
      fromSnapshotId: i.fromSnapshotId, toSnapshotId: i.toSnapshotId, fromAt: i.fromAt, toAt: i.toAt, hours: i.hours,
      grossAdded: i.changes.grossCompletes, rejectionsConfirmed: i.changes.rejectedCompletes, netChange: i.changes.netValidCompletes, netValidFell: i.netValidFell,
    })),
    intervalNote: 'Rejections confirmed in an interval can relate to completes delivered earlier, so they are not a rejection rate of that interval\'s completes.',
    reopenedQuotaRequirements: reopened,
    vendors: {
      coverage: { allocated: allocations.length, reportingRejections },
      rows: vendors,
      note: 'Vendor-level attribution is shown only where vendors report their own rejections. Vendor figures are a separate grain and are not reconciled with the project total.',
    },
    findings,
    notes: ['No respondent-level records, respondent IDs or rejection reasons are held; only counts reported by the source.'],
  };
}

/* ------------------------------------------------------------------------------------------ */
/* Explainable delivery forecast                                                              */
/* ------------------------------------------------------------------------------------------ */

function buildDeliveryForecast(dataset, project, nowMs, ctxIn = null, quotaIn = null) {
  const ctx = ctxIn || projectContext(dataset, project, nowMs);
  const quota = quotaIn || buildQuotaIntelligence(dataset, project, nowMs, ctx);
  const { performance: p, time, rules, snapshots, latest, closed } = ctx;
  const o = p.observed;
  const target = project.targetSample;
  const exactPace = (() => {
    const pace = calc.observedNetPace(snapshots, { lookbackHours: rules.pace.lookbackHours, notBeforeMs: ctx.paceNotBeforeMs });
    return pace.exactPerDay;
  })();

  let state;
  if (closed) state = 'COMPLETED';
  else if (!latest) state = 'NO_HISTORY';
  else if (p.freshness.status === 'STALE') state = 'STALE_DATA';
  else if (project.fieldworkStage === 'SOFT_LAUNCH') state = 'SOFT_LAUNCH';
  else if (o.remainingSample === 0) state = 'TARGET_MET';
  else if (time.deadlinePassed) state = 'DEADLINE_PASSED';
  else if (p.pace.observedPerDay === null) state = 'INSUFFICIENT_HISTORY';
  else state = 'BASELINE';

  const days = time.ms / DAY_MS;
  const rawUnfloored = exactPace !== null && o.netValidCompletes !== null ? o.netValidCompletes + exactPace * days : null;
  const projected = p.projection.projectedNetAtDeadline;
  const baseline = projected === null ? null : {
    rawProjectedNetAtDeadline: projected,
    targetCappedAttainment: Math.min(projected, target),
    projectedShortfall: p.projection.projectedShortfall,
    projectedExcess: Math.max(0, projected - target),
    projectedCompletionPct: p.projection.projectedCompletionPct,
    boundedAtZero: rawUnfloored !== null && rawUnfloored < 0,
    netChangeOverRemainingTime: exactPace === null ? null : Math.floor(exactPace * days + 1e-9),
  };
  const needed = o.remainingSample;
  const daysNeeded = exactPace !== null && exactPace > 0 && needed !== null && needed > 0 ? roundTo(needed / exactPace, 2) : null;
  const reachedAtMs = daysNeeded !== null ? nowMs + daysNeeded * DAY_MS : null;

  // Evidence availability: how much observation the pace rests on. Not a statistical confidence.
  const inScope = snapshots.filter((s) => ctx.paceNotBeforeMs === null || at(s.snapshotAt) >= ctx.paceNotBeforeMs);
  const gaps = [];
  for (let i = 1; i < inScope.length; i++) gaps.push(roundTo((at(inScope[i].snapshotAt) - at(inScope[i - 1].snapshotAt)) / HOUR_MS, 1));
  const windowCount = p.pace.fromSnapshotId ? inScope.filter((s) => at(s.snapshotAt) >= at(snapshots.find((x) => x.snapshotId === p.pace.fromSnapshotId).snapshotAt)).length : 0;
  const evidenceReasons = [];
  if (!latest) evidenceReasons.push('No snapshot has been reported.');
  if (p.freshness.status === 'STALE') evidenceReasons.push(`The latest snapshot is ${p.freshness.ageHours} hours old (stale).`);
  if (p.freshness.status === 'OVERDUE') evidenceReasons.push(`An update is overdue (${p.freshness.ageHours} hours old).`);
  if (p.pace.basis === 'PREVIOUS_SNAPSHOT_OUTSIDE_WINDOW') evidenceReasons.push('Only one snapshot falls inside the pace window; the previous one outside it is used.');
  if (p.pace.observedPerDay === null && latest) evidenceReasons.push('Fewer than two snapshots in scope: pace cannot be observed.');
  if (gaps.length > 0 && Math.max(...gaps) > rules.freshness.expectedUpdateIntervalHours * 2) evidenceReasons.push(`Observation intervals are irregular (longest gap ${Math.max(...gaps)} hours).`);
  const level = !latest || p.pace.observedPerDay === null || p.freshness.status === 'STALE' ? 'INSUFFICIENT'
    : evidenceReasons.length > 0 || windowCount < 3 ? 'LIMITED' : 'SUFFICIENT';
  if (level === 'LIMITED' && windowCount < 3 && evidenceReasons.length === 0) evidenceReasons.push(`Only ${windowCount} snapshots inside the ${rules.pace.lookbackHours}-hour pace window.`);

  const hardShort = quota.outstandingHardRequirements.filter((c) => c.projectedShortfall !== null && c.projectedShortfall > 0);
  const hardUnknown = quota.outstandingHardRequirements.filter((c) => c.projectedShortfall === null && (c.remainingSample === null || c.remainingSample > 0));
  const hardFeasibility = !quota.tracked || quota.summary.hardCells === 0 ? 'NO_HARD_QUOTAS'
    : hardShort.length > 0 ? 'SOME_PROJECTED_SHORT'
      : hardUnknown.length > 0 || quota.jointFeasibility.status === 'NOT_ESTABLISHED' ? 'NOT_ESTABLISHED' : 'ALL_PROJECTED_MET';

  // Overall delivery outlook: the aggregate forecast alone never establishes delivery when mandatory
  // (hard) quotas are projected short or cannot be established.
  const criticalHard = quota.groups.flatMap((g) => g.cells).filter((c) => c.enforcement === 'HARD' && (c.status === 'CRITICAL' || c.status === 'CLOSED_UNMET'));
  const aggregate = state === 'COMPLETED' ? 'CLOSED'
    : state === 'TARGET_MET' ? 'ON_TRACK'
      : baseline === null ? 'NOT_PROJECTED'
        : baseline.projectedShortfall > 0 ? 'SHORT' : 'ON_TRACK';
  let outlook;
  if (aggregate === 'CLOSED') outlook = quota.deliveryStatus === 'TARGET_COVERED_HARD_QUOTA_UNMET' ? 'CLOSED_HARD_QUOTA_UNMET' : 'CLOSED';
  else if (aggregate === 'NOT_PROJECTED') outlook = 'NOT_PROJECTED';
  else if (aggregate === 'SHORT') outlook = 'AGGREGATE_SHORT';
  else if (hardFeasibility === 'SOME_PROJECTED_SHORT') outlook = 'AGGREGATE_ON_TRACK_HARD_QUOTA_SHORT';
  else if (hardFeasibility === 'NOT_ESTABLISHED') outlook = 'AGGREGATE_ON_TRACK_HARD_QUOTA_NOT_ESTABLISHED';
  else outlook = 'ON_TRACK';
  const OUTLOOK_MESSAGES = {
    ON_TRACK: hardFeasibility === 'NO_HARD_QUOTAS' ? 'The total target is projected to be met; no hard quotas are tracked.' : 'The total target and every hard quota cell are projected to be met.',
    AGGREGATE_SHORT: 'The total target is projected to be missed.',
    AGGREGATE_ON_TRACK_HARD_QUOTA_SHORT: `The total target is projected to be met, but ${hardShort.length} mandatory quota cell(s) are projected short: delivery as specified is not established.`,
    AGGREGATE_ON_TRACK_HARD_QUOTA_NOT_ESTABLISHED: 'The total target is projected to be met, but mandatory quota delivery cannot be established from the data: delivery as specified is not established.',
    NOT_PROJECTED: 'No projection is made, so delivery cannot be assessed.',
    CLOSED: 'Fieldwork is closed.',
    CLOSED_HARD_QUOTA_UNMET: 'Fieldwork is closed with the total target covered but a mandatory quota cell unmet: not delivered as specified.',
  };
  const deliveryOutlook = {
    status: outlook,
    aggregate,
    hardQuota: hardFeasibility,
    mandatoryQuotaRisk: criticalHard.length > 0,
    criticalHardCells: criticalHard.map((c) => ({ cellId: c.cellId, label: c.label, groupName: c.groupName, status: c.status, projectedShortfall: c.projection ? c.projection.projectedShortfall : null, remainingSample: c.remainingSample })),
    message: `${OUTLOOK_MESSAGES[outlook]}${outlook !== 'AGGREGATE_ON_TRACK_HARD_QUOTA_SHORT' && criticalHard.length > 0 ? ` Critical mandatory quota cell(s): ${criticalHard.map((c) => c.label).join(', ')}.` : ''}`,
  };

  const explanation = [];
  if (latest) explanation.push(`Latest net valid completes: ${o.netValidCompletes} of ${target} at ${o.asOf} (${o.latestSnapshotId}).`);
  if (p.pace.observedPerDay !== null) explanation.push(`Observed net pace: ${p.pace.observedNetChange} net valid completes over ${p.pace.observedElapsedHours} hours (${p.pace.fromSnapshotId} to ${p.pace.toSnapshotId}) = ${p.pace.observedPerDay} per day.`);
  if (p.pace.excludedPreFullLaunchSnapshots > 0) explanation.push(`${p.pace.excludedPreFullLaunchSnapshots} snapshot(s) before full launch are left out of the pace.`);
  explanation.push(`Time to the fieldwork deadline (${project.deadlineAt}): ${time.hours} hours = ${time.days} days, in elapsed UTC time.`);
  if (p.pace.requiredPerDay !== null && o.remainingSample !== null) explanation.push(`Required pace: ${o.remainingSample} outstanding / ${time.days} days = ${p.pace.requiredPerDay} per day.`);
  if (baseline) explanation.push(`Baseline: ${o.netValidCompletes} + ${p.pace.observedPerDay}/day x ${time.days} days = ${baseline.rawProjectedNetAtDeadline} (rounded down${baseline.boundedAtZero ? ', floored at 0' : ''}); shortfall ${baseline.projectedShortfall}.`);
  else explanation.push(`No baseline projection: ${p.projection.assumptions[0]}`);

  return {
    context: contextBlock(ctx),
    state,
    observed: { asOf: o.asOf, snapshotId: o.latestSnapshotId, targetSample: target, netValidCompletes: o.netValidCompletes, remainingSample: o.remainingSample, completionPct: o.completionPct },
    time: { deadlineAt: project.deadlineAt, remainingHours: time.hours, remainingDays: time.days, deadlinePassed: time.deadlinePassed, clientDeliveryAt: project.clientDeliveryAt ?? null, clientDeliveryRemainingDays: p.schedule.clientDeliveryRemainingDays, basis: 'Elapsed UTC time from the reference time.' },
    pace: {
      unit: 'net valid completes per day',
      requiredPerDay: p.pace.requiredPerDay,
      observedPerDay: p.pace.observedPerDay,
      observedNetChange: p.pace.observedNetChange,
      windowHours: p.pace.observedElapsedHours,
      fromSnapshotId: p.pace.fromSnapshotId,
      toSnapshotId: p.pace.toSnapshotId,
      basis: p.pace.basis,
      scope: p.pace.scope,
      lookbackHours: p.pace.lookbackHours,
      excludedPreFullLaunchSnapshots: p.pace.excludedPreFullLaunchSnapshots,
      negative: p.pace.observedPerDay !== null && p.pace.observedPerDay < 0,
    },
    baseline: baseline ? { kind: 'BASELINE_CONSTANT_PACE', illustrative: true, ...baseline } : { kind: p.projection.kind, illustrative: true, reason: p.projection.assumptions[0] },
    timeToTarget: {
      daysNeededAtObservedPace: daysNeeded,
      illustrativeTargetReachedAt: reachedAtMs === null ? null : toIso(Math.floor(reachedAtMs / 60000) * 60000),
      beforeDeadline: reachedAtMs === null ? null : reachedAtMs <= ctx.deadlineMs,
      note: 'Illustrative: only when the observed pace is positive and sample remains.',
    },
    quota: {
      hardQuotaFeasibility: hardFeasibility,
      hardCellsProjectedShort: hardShort,
      hardCellsNotProjected: hardUnknown,
      jointFeasibility: quota.jointFeasibility,
      deliveryStatus: quota.deliveryStatus,
      note: 'Aggregate delivery and quota delivery are reported separately. Covering the total target does not prove the hard quotas can be met.',
    },
    evidence: { level, reasons: evidenceReasons, snapshotsInScope: inScope.length, snapshotsInWindow: windowCount, intervalHours: gaps, freshness: p.freshness.status, note: 'Evidence availability, not a statistical confidence. No probability is given.' },
    assumptions: [
      ...p.projection.assumptions,
      'Vendor capacity and commitments are not part of the baseline; they enter only a recovery scenario.',
      'A negative observed pace is kept as observed; a projection is never below 0 net valid completes.',
    ],
    explanation,
    deliveryOutlook,
    risk: { level: p.risk.level, label: p.risk.label, reasons: p.risk.reasons },
  };
}

/* ------------------------------------------------------------------------------------------ */
/* Portfolio command centre                                                                   */
/* ------------------------------------------------------------------------------------------ */

const SORTABLE = Object.freeze(['priority', 'projectId', 'projectName', 'clientName', 'market', 'stage', 'targetSample', 'netValidCompletes', 'remainingSample',
  'completionPct', 'requiredPerDay', 'observedPerDay', 'projectedShortfall', 'deadlineAt', 'riskLevel', 'freshness']);
const FRESHNESS_STATUSES = Object.freeze(['FRESH', 'OVERDUE', 'STALE', 'NO_DATA', 'NOT_APPLICABLE']);

/** Validates portfolio filters strictly: an unknown field is refused by name, never ignored. */
function parsePortfolioFilters(input) {
  const r = new FieldReader(input || {});
  const filters = {
    search: r.text('search', { max: 100 }),
    client: r.text('client'),
    market: r.text('market'),
    stage: r.oneOf('stage', STAGES),
    risk: r.oneOf('risk', RISK_LEVELS),
    freshness: r.oneOf('freshness', FRESHNESS_STATUSES),
    deadlineWithinDays: r.number('deadlineWithinDays', { min: 0, max: 365 }),
    sort: r.oneOf('sort', SORTABLE.map((s) => s.toUpperCase()), { fallback: 'PRIORITY' }),
    direction: r.oneOf('direction', ['ASC', 'DESC'], { fallback: 'ASC' }),
  };
  r.rejectUnknown('portfolio filters');
  filters.sort = SORTABLE.find((s) => s.toUpperCase() === filters.sort) || 'priority';
  return { filters, errors: r.errors };
}

const ATTENTION_FROM_RISK = Object.freeze({
  DEADLINE_PASSED: { title: 'Deadline passed with sample outstanding', view: 'recovery', next: 'Agree the closure position or a client-approved extension.' },
  NO_NET_PROGRESS: { title: 'No net progress', view: 'performance', next: 'Check field status with vendors and the quality backlog.' },
  PROJECTED_SHORTFALL_MAJOR: { title: 'Major projected shortfall', view: 'recovery', next: 'Simulate recovery options with recorded vendor capacity.' },
  PROJECTED_SHORTFALL: { title: 'Projected shortfall', view: 'recovery', next: 'Simulate recovery options with recorded vendor capacity.' },
  HIGH_REJECTION_RATE: { title: 'Quality rejection rate above threshold', view: 'quality', next: 'Review rejections by vendor and confirm replacements.' },
  ELEVATED_REJECTION_RATE: { title: 'Elevated rejection rate', view: 'quality', next: 'Monitor rejections by vendor.' },
  INCIDENCE_WELL_BELOW_EXPECTED: { title: 'Incidence well below expected', view: 'performance', next: 'Investigate incidence by vendor and screener changes.' },
  INCIDENCE_BELOW_EXPECTED: { title: 'Incidence below expected', view: 'performance', next: 'Investigate incidence by vendor and screener changes.' },
  SOURCE_REPORTED_INCIDENCE_BELOW_EXPECTED: { title: 'Source-reported incidence below expected', view: 'performance', next: 'Request the counts behind the reported rate.' },
  LOI_ABOVE_EXPECTED: { title: 'LOI above expected range', view: 'performance', next: 'Check section timings and vendor incentive implications.' },
  QUOTA_CELL_FAR_BEHIND: { title: 'Quota cell far behind', view: 'quotas', next: 'Locate the cell and check vendor reach; simulate quota recovery.' },
  QUOTA_CELL_LAGGING: { title: 'Quota cell lagging', view: 'quotas', next: 'Watch the cell and check vendor targeting.' },
  OVER_DELIVERY_BEYOND_TOLERANCE: { title: 'Over-delivery beyond tolerance', view: 'overview', next: 'Ask vendors to stop or redirect traffic.' },
  DATA_OVERDUE: { title: 'Snapshot update overdue', view: 'overview', next: 'Request a fresh fieldwork snapshot.' },
  STALE_DATA: { title: 'Stale observations: delivery unknown', view: 'overview', next: 'Request a fresh fieldwork snapshot before judging delivery.' },
  NO_SNAPSHOTS: { title: 'No observations', view: 'overview', next: 'Record or import a first snapshot.' },
  PACE_UNAVAILABLE: { title: 'Pace cannot be observed yet', view: 'overview', next: 'Record another snapshot to establish pace.' },
  SOFT_LAUNCH_REVIEW: { title: 'Soft launch requires review', view: 'overview', next: 'Review the soft launch findings and record a decision.' },
});

/** Deterministic attention items of one project: the risk reasons that fired, plus Phase 2 quota and vendor findings. */
function attentionItemsOf(row, perfView, quota, vendors) {
  const items = [];
  const observedAt = perfView.observed.asOf;
  const add = (code, severity, title, message, evidence, view, nextStep) => items.push({
    itemId: `${row.projectId}:${code}`, projectId: row.projectId, projectName: row.projectName, clientName: row.clientName,
    severity, code, title, message, evidence, observedAt, deadlineAt: row.deadlineAt, remainingDays: row.remainingDays,
    nextStep, link: linkTo(row.projectId, view), source: 'RULE_BASED',
  });
  for (const reason of perfView.risk.reasons) {
    const map = ATTENTION_FROM_RISK[reason.code];
    if (!map) continue;
    let severity = reason.severity;
    if (['STALE_DATA', 'NO_SNAPSHOTS', 'PACE_UNAVAILABLE'].includes(reason.code)) severity = ANALYTICS.missingDataAttentionSeverity;
    if (reason.code === 'SOFT_LAUNCH_REVIEW') severity = 'WATCH';
    if (severity === 'INFO') continue;
    let title = map.title;
    if ((reason.code === 'PROJECTED_SHORTFALL' || reason.code === 'PROJECTED_SHORTFALL_MAJOR') && !row.deadlinePassed && row.remainingDays <= ANALYTICS.deadlineHorizonDays) {
      title = `Deadline in ${row.remainingDays} days with projected shortfall`;
    }
    add(reason.code, severity, title, reason.message, reason.evidence, map.view, map.next);
  }
  // Quota-level projections (Phase 2): one item for the worst hard cell, naming how many more there are.
  // It replaces the Phase 1 lag item for the project, so one cell is not listed twice.
  const hardFlagged = quota.groups.flatMap((g) => g.cells).filter((c) => c.enforcement === 'HARD' && (c.status === 'CRITICAL' || c.status === 'AT_RISK'));
  if (hardFlagged.length > 0) {
    for (let i = items.length - 1; i >= 0; i--) if (items[i].code === 'QUOTA_CELL_FAR_BEHIND' || items[i].code === 'QUOTA_CELL_LAGGING') items.splice(i, 1);
    const worst = hardFlagged.sort((a, b) => CELL_STATUS_RANK[b.status] - CELL_STATUS_RANK[a.status] || (b.projection ? b.projection.projectedShortfall : 0) - (a.projection ? a.projection.projectedShortfall : 0))[0];
    add('HARD_QUOTA_CELL_BEHIND_PACE', worst.status, worst.status === 'CRITICAL' ? 'Critical quota cell behind pace' : 'Quota cell behind pace',
      `Hard cell "${worst.label}" (${worst.groupName}) has ${worst.validCompletes} of ${worst.target}${worst.projection ? ` and is projected ${worst.projection.projectedShortfall} short at the deadline` : ''}${hardFlagged.length > 1 ? `; ${hardFlagged.length - 1} more hard cell(s) flagged` : ''}.`,
      { cellId: worst.cellId, groupId: worst.groupId, target: worst.target, validCompletes: worst.validCompletes, projectedShortfall: worst.projection ? worst.projection.projectedShortfall : null, requiredPerDay: worst.pace.requiredPerDay, observedPerDay: worst.pace.observedPerDay, observationId: worst.latestObservationId, illustrative: true },
      'quotas', 'Check vendor reach for the cell; simulate quota recovery with recorded commitments.');
  }
  for (const f of quota.findings.filter((x) => x.code === 'TARGET_COVERED_HARD_QUOTA_UNMET' && x.severity !== 'INFO')) {
    add(f.code, f.severity, 'Target covered, hard quota unmet', f.message, f.evidence, 'quotas', 'Do not close fieldwork: source the unmet hard cells or agree a relaxation with the client.');
  }
  for (const f of vendors.findings.filter((x) => x.code === 'VENDOR_REJECTION_ABOVE_PEERS')) {
    add(`${f.code}:${f.evidence.vendorId}`, f.severity, 'Vendor quality follow-up', f.message, f.evidence, 'vendors', f.nextStep);
  }
  return items;
}

function sortRows(rows, sort, direction) {
  const dir = direction === 'DESC' ? -1 : 1;
  const value = (r) => {
    switch (sort) {
      case 'stage': return STAGES.indexOf(r.fieldworkStage);
      case 'riskLevel': return RISK_LEVELS.indexOf(r.riskLevel);
      case 'freshness': return FRESHNESS_STATUSES.indexOf(r.freshnessStatus);
      case 'deadlineAt': return at(r.deadlineAt);
      default: return r[sort];
    }
  };
  if (sort === 'priority') return rows.slice().sort((a, b) => dir * (a.priorityRank - b.priorityRank));
  return rows.slice().sort((a, b) => {
    const va = value(a);
    const vb = value(b);
    // Unknown values always sort last, whichever the direction: unknown is not small.
    if (va === null || va === undefined) return vb === null || vb === undefined ? a.priorityRank - b.priorityRank : 1;
    if (vb === null || vb === undefined) return -1;
    const c = typeof va === 'string' ? va.localeCompare(vb) : va - vb;
    return dir * c || a.priorityRank - b.priorityRank;
  });
}

function buildPortfolioIntelligence(dataset, nowMs, filters) {
  const all = perf.buildPrioritisedProjects(dataset, nowMs, RULES);
  const enriched = all.map((row) => {
    const project = dataset.projects.find((p) => p.projectId === row.projectId);
    const ctx = projectContext(dataset, project, nowMs);
    const quota = buildQuotaIntelligence(dataset, project, nowMs, ctx);
    const vendors = buildVendorIntelligence(dataset, project, nowMs, ctx);
    const p = ctx.performance;
    const attention = project.fieldworkStage === 'COMPLETED' ? [] : attentionItemsOf(row, p, quota, vendors);
    return {
      row: {
        ...row,
        expectedIncidencePct: project.expectedIncidencePct,
        observedIncidencePct: p.incidence.cumulativePct,
        incidenceBasis: p.incidence.basis,
        incidencePolicy: p.incidence.policy,
        sourceReportedIncidencePct: p.incidence.sourceReportedPct,
        expectedLoiMinutes: project.expectedLoiMinutes,
        observedLoiMinutes: p.observed.medianLoiMinutes,
        grossCompletes: p.observed.grossCompletes,
        rejectedCompletes: p.observed.rejectedCompletes,
        projectionKind: p.projection.kind,
        projectedNetAtDeadline: p.projection.projectedNetAtDeadline,
        hardQuotaCellsFlagged: quota.summary.critical + quota.summary.atRisk,
        criticalQuotaCells: quota.groups.flatMap((g) => g.cells).filter((c) => c.enforcement === 'HARD' && c.status === 'CRITICAL').length,
        quotaDeliveryStatus: quota.deliveryStatus,
        attentionCount: attention.length,
        topAttention: attention.length > 0 ? attention.slice().sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity])[0].title : null,
      },
      attention,
    };
  });

  const f = filters;
  const search = f.search ? f.search.toLowerCase() : null;
  const inScope = enriched.filter(({ row }) =>
    (!search || [row.projectId, row.projectName, row.clientName, row.market].some((v) => String(v).toLowerCase().includes(search)))
    && (!f.client || row.clientName === f.client)
    && (!f.market || row.market === f.market)
    && (!f.stage || row.fieldworkStage === f.stage)
    && (!f.risk || row.riskLevel === f.risk)
    && (!f.freshness || row.freshnessStatus === f.freshness)
    && (f.deadlineWithinDays === null || (!row.deadlinePassed && row.remainingDays <= f.deadlineWithinDays)));

  const rows = sortRows(inScope.map((e) => e.row), f.sort, f.direction);
  const active = inScope.filter((e) => e.row.fieldworkStage !== 'COMPLETED').map((e) => e.row);
  const count = (level) => active.filter((r) => r.riskLevel === level).length;
  const totalOf = (field) => {
    const reporting = active.filter((r) => r[field] !== null && r[field] !== undefined);
    return { value: reporting.reduce((t, r) => t + r[field], 0), projectsReporting: reporting.length, projectsInScope: active.length, complete: reporting.length === active.length };
  };
  const target = active.reduce((t, r) => t + r.targetSample, 0);
  const net = totalOf('netValidCompletes');
  const knownTarget = active.filter((r) => r.netValidCompletes !== null).reduce((t, r) => t + r.targetSample, 0);
  const attention = inScope.flatMap((e) => e.attention)
    .sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] || (a.remainingDays - b.remainingDays) || a.projectId.localeCompare(b.projectId) || a.code.localeCompare(b.code));
  const intervention = [...new Set(attention.filter((i) => i.severity === 'CRITICAL' || i.severity === 'AT_RISK').map((i) => i.projectId))];
  const upcoming = active.filter((r) => !r.deadlinePassed && r.remainingDays <= ANALYTICS.deadlineHorizonDays).sort((a, b) => at(a.deadlineAt) - at(b.deadlineAt));
  const unique = (field) => [...new Set(all.map((r) => r[field]))].sort();
  const filtersApplied = Object.fromEntries(Object.entries(f).filter(([k, v]) => v !== null && !(k === 'sort' && v === 'priority') && !(k === 'direction' && v === 'ASC')));

  return {
    referenceTime: toIso(nowMs),
    rulesVersion: RULES.version,
    analyticsVersion: ANALYTICS.version,
    filters: f,
    filtersApplied,
    scope: {
      projectsInScope: inScope.length,
      activeProjectsInScope: active.length,
      completedProjectsInScope: inScope.length - active.length,
      totalProjects: all.length,
      description: Object.keys(filtersApplied).length === 0
        ? 'All monitored projects. Aggregates cover active projects (soft launch and full launch) only.'
        : `Projects matching the filters (${inScope.length} of ${all.length}). Aggregates cover the ${active.length} active project(s) among them.`,
    },
    kpis: {
      activeProjects: active.length,
      onTrack: count('ON_TRACK'),
      watch: count('WATCH'),
      atRisk: count('AT_RISK'),
      watchOrAtRisk: count('WATCH') + count('AT_RISK'),
      critical: count('CRITICAL'),
      insufficientData: count('INSUFFICIENT_DATA'),
      softLaunchReview: count('SOFT_LAUNCH_REVIEW'),
      targetSample: target,
      grossCompletes: totalOf('grossCompletes'),
      netValidCompletes: net,
      confirmedRejections: totalOf('rejectedCompletes'),
      outstandingSample: totalOf('remainingSample'),
      pendingReview: totalOf('pendingReviewCompletes'),
      completionPct: knownTarget > 0 ? roundTo((net.value / knownTarget) * 100, 1) : null,
      upcomingDeadlines: { horizonDays: ANALYTICS.deadlineHorizonDays, count: upcoming.length, projects: upcoming.map((r) => ({ projectId: r.projectId, projectName: r.projectName, deadlineAt: r.deadlineAt, remainingDays: r.remainingDays, riskLevel: r.riskLevel, projectedShortfall: r.projectedShortfall })) },
      criticalQuotaCells: { count: active.reduce((t, r) => t + r.criticalQuotaCells, 0), projectIds: active.filter((r) => r.criticalQuotaCells > 0).map((r) => r.projectId) },
      projectsRequiringIntervention: { count: intervention.length, projectIds: intervention, definition: 'Active projects with at least one Critical or At-risk attention item.' },
      freshness: Object.fromEntries(['FRESH', 'OVERDUE', 'STALE', 'NO_DATA'].map((s) => [s, active.filter((r) => r.freshnessStatus === s).length])),
      riskDistribution: RISK_LEVELS.map((level) => ({ level, label: RISK_LABELS[level], count: inScope.filter((e) => e.row.riskLevel === level).length })),
      notes: {
        totals: 'Totals add each active project\'s LATEST cumulative observation; a project whose figure is unknown is left out of that total, never counted as zero, and each figure says how many projects reported it.',
        staleIncluded: 'Stale projects are included at their last known figures.',
        timezones: 'No cross-project daily totals are produced: projects observe in different time zones and at different times.',
      },
    },
    attention: {
      total: attention.length,
      items: attention.slice(0, 50),
      note: 'Rule-based priority queue from deterministic findings, ordered by severity, then nearest deadline. Not AI-generated analysis.',
    },
    projects: rows,
    filterOptions: {
      clients: unique('clientName'),
      markets: unique('market'),
      stages: STAGES,
      risks: RISK_LEVELS.map((level) => ({ level, label: RISK_LABELS[level] })),
      freshness: FRESHNESS_STATUSES,
      sortable: SORTABLE,
    },
  };
}

module.exports = {
  projectContext,
  buildSurveyPerformance,
  buildQuotaIntelligence,
  buildVendorIntelligence,
  buildPortfolioVendors,
  buildQualityIntelligence,
  buildDeliveryForecast,
  buildPortfolioIntelligence,
  parsePortfolioFilters,
  calendarDays,
  checkpoints,
  incidenceBasisOf,
  SORTABLE,
};
