'use strict';
/**
 * QuotaPilot AI deterministic fieldwork calculations.
 *
 * Every function here is pure: no clock, file or network access. The reference
 * time ("now") is always passed in, so results are reproducible in tests.
 *
 * Conventions
 * - Counts are non-negative integers. `null` or `undefined` means UNKNOWN and is
 *   never treated as zero: an unknown input gives an unknown (null) result.
 * - Invalid inputs (negative, fractional, non-numeric) throw CalculationError.
 * - Percentages and paces are rounded to 1 decimal place, half up (see roundTo).
 * - Whole-complete projections are rounded DOWN (a part-complete is not a complete).
 * - Timestamps are ISO 8601 UTC strings ending in "Z".
 */

const HOUR_MS = 3600 * 1000;
const DAY_MS = 24 * HOUR_MS;

class CalculationError extends Error {
  /**
   * @param {string} code
   * @param {string} message
   */
  constructor(code, message) {
    super(message);
    this.name = 'CalculationError';
    this.code = code;
  }
}

/** @param {unknown} value */
const isUnknown = (value) => value === null || value === undefined;

/**
 * Rounds to `decimals` places, half up (towards +infinity). Never returns -0.
 * @param {number} value
 * @param {number} decimals
 * @returns {number}
 */
function roundTo(value, decimals) {
  const factor = 10 ** decimals;
  const rounded = Math.round((value + Number.EPSILON) * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * @param {unknown} value
 * @param {string} name
 * @returns {number}
 */
function assertCount(value, name) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new CalculationError('INVALID_COUNT', `${name} must be a non-negative integer.`);
  }
  return value;
}

/**
 * @param {unknown} value
 * @returns {number}
 */
function assertTarget(value) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
    throw new CalculationError('INVALID_TARGET', 'Target sample must be a positive integer.');
  }
  return value;
}

/**
 * Parses a strict ISO 8601 UTC timestamp (e.g. 2026-12-03T09:00:00Z) to epoch milliseconds.
 * @param {unknown} value
 * @param {string} [name]
 * @returns {number}
 */
function parseTimestamp(value, name = 'timestamp') {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(value)) {
    throw new CalculationError('INVALID_TIMESTAMP', `${name} must be an ISO 8601 UTC timestamp ending in Z.`);
  }
  const ms = Date.parse(value);
  // The engine reads 30 February as 2 March. A date that does not exist is refused, never
  // moved to a neighbouring day: the parsed instant must give back the same calendar fields.
  if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 19) !== value.slice(0, 19)) {
    throw new CalculationError('INVALID_TIMESTAMP', `${name} is not a real date and time.`);
  }
  return ms;
}

/**
 * Net valid completes = gross completes - confirmed rejected completes, never below zero.
 * @param {number|null|undefined} gross
 * @param {number|null|undefined} rejected
 * @returns {number|null} null when either input is unknown
 */
function netValidCompletes(gross, rejected) {
  if (isUnknown(gross) || isUnknown(rejected)) return null;
  const g = assertCount(gross, 'Gross completes');
  const r = assertCount(rejected, 'Rejected completes');
  return Math.max(0, g - r);
}

/** The outcome counts that, with gross completes, account for every respondent who started and has left the survey. */
const IN_PROGRESS_OUTCOMES = Object.freeze(['terminates', 'overQuotas', 'dropouts', 'technicalFailures']);

/**
 * Respondents still in the survey = starts - gross completes - terminates - over-quotas
 * - dropouts - technical failures.
 *
 * The exact figure exists only when starts and every one of those outcome counts was
 * reported. A count that was not reported is never taken as zero: the exact figure is then
 * unknown, and the most that can be said is an UPPER BOUND (starts minus the outcomes that
 * were reported), with the unreported counts named. A reported zero is a real zero.
 *
 * @param {{ starts?: number|null, grossCompletes?: number|null, terminates?: number|null, overQuotas?: number|null, dropouts?: number|null, technicalFailures?: number|null }} counts
 * @returns {{ inProgress: number|null, upperBound: number|null, unreported: string[] }}
 *   inProgress  exact, or null when any required count is unknown
 *   upperBound  null when exact, or when starts or gross completes are unknown
 *   unreported  names of the required counts that were not reported
 */
function inProgressPosition(counts) {
  const unreported = ['starts', 'grossCompletes', ...IN_PROGRESS_OUTCOMES].filter((field) => isUnknown(counts[field]));
  if (isUnknown(counts.starts) || isUnknown(counts.grossCompletes)) return { inProgress: null, upperBound: null, unreported };
  const starts = assertCount(counts.starts, 'Starts');
  let accounted = assertCount(counts.grossCompletes, 'Gross completes');
  for (const field of IN_PROGRESS_OUTCOMES) {
    if (!isUnknown(counts[field])) accounted += assertCount(counts[field], field);
  }
  const remainder = Math.max(0, starts - accounted);
  return unreported.length === 0
    ? { inProgress: remainder, upperBound: null, unreported }
    : { inProgress: null, upperBound: remainder, unreported };
}

/**
 * Remaining (outstanding) sample = target - net valid completes, never below zero.
 * @param {number} target
 * @param {number|null|undefined} netValid
 * @returns {number|null}
 */
function remainingSample(target, netValid) {
  const t = assertTarget(target);
  if (isUnknown(netValid)) return null;
  return Math.max(0, t - assertCount(netValid, 'Net valid completes'));
}

/**
 * Over-delivery = net valid completes beyond the target, never below zero.
 * @param {number} target
 * @param {number|null|undefined} netValid
 * @returns {number|null}
 */
function overDelivery(target, netValid) {
  const t = assertTarget(target);
  if (isUnknown(netValid)) return null;
  return Math.max(0, assertCount(netValid, 'Net valid completes') - t);
}

/**
 * Completion percentage = net valid / target x 100 (1 dp). Not capped, so over-delivery shows above 100.
 * @param {number} target
 * @param {number|null|undefined} netValid
 * @returns {number|null}
 */
function completionPct(target, netValid) {
  const t = assertTarget(target);
  if (isUnknown(netValid)) return null;
  return roundTo((assertCount(netValid, 'Net valid completes') / t) * 100, 1);
}

/**
 * Rejection rate = confirmed rejected / gross completes x 100 (1 dp).
 * Undefined (null) when there are no gross completes: a rate cannot be observed yet.
 * @param {number|null|undefined} gross
 * @param {number|null|undefined} rejected
 * @returns {number|null}
 */
function rejectionRatePct(gross, rejected) {
  if (isUnknown(gross) || isUnknown(rejected)) return null;
  const g = assertCount(gross, 'Gross completes');
  const r = assertCount(rejected, 'Rejected completes');
  if (g === 0) return null;
  return roundTo((r / g) * 100, 1);
}

/**
 * Time left between the reference time and the deadline. Never negative.
 * @param {number} nowMs
 * @param {number} deadlineMs
 * @returns {{ ms: number, hours: number, days: number, deadlinePassed: boolean }}
 */
function remainingTime(nowMs, deadlineMs) {
  if (!Number.isFinite(nowMs) || !Number.isFinite(deadlineMs)) {
    throw new CalculationError('INVALID_TIMESTAMP', 'Reference time and deadline must be finite numbers.');
  }
  const ms = Math.max(0, deadlineMs - nowMs);
  return { ms, hours: roundTo(ms / HOUR_MS, 1), days: roundTo(ms / DAY_MS, 2), deadlinePassed: deadlineMs <= nowMs };
}

/**
 * Required delivery pace = remaining sample / remaining days, in net valid completes per day (1 dp).
 * 0 when nothing remains. Unknown (null) when sample remains but no time is left:
 * no finite pace can deliver it, and dividing by zero is never attempted.
 * @param {number|null|undefined} remaining
 * @param {number} remainingMs
 * @returns {number|null}
 */
function requiredPacePerDay(remaining, remainingMs) {
  if (isUnknown(remaining)) return null;
  const r = assertCount(remaining, 'Remaining sample');
  if (r === 0) return 0;
  if (!Number.isFinite(remainingMs) || remainingMs <= 0) return null;
  return roundTo(r / (remainingMs / DAY_MS), 1);
}

/**
 * @typedef {object} PaceSnapshot
 * @property {string} snapshotId
 * @property {string} snapshotAt ISO 8601 UTC
 * @property {number} grossCompletes cumulative
 * @property {number} rejectedCompletes cumulative, confirmed
 */

/**
 * Recent observed net delivery pace: change in net valid completes between a baseline
 * snapshot and the latest snapshot, per day.
 *
 * Baseline = the earliest snapshot inside the look-back window that ends at the latest
 * snapshot. If the latest snapshot is the only one in the window, the snapshot just
 * before it is used and `basis` says so.
 *
 * The change can be zero or NEGATIVE (confirmed quality rejections can outnumber new
 * completes). It is reported as observed, never clamped to a positive number.
 *
 * When `notBeforeMs` is given (the full-launch time), observations before it are excluded
 * from the calculation altogether, so soft-launch volume never dilutes full-launch pace.
 * Observation intervals may be irregular: the pace is the net change over the actual
 * elapsed time between the two observations used.
 *
 * @param {PaceSnapshot[]} snapshots any order
 * @param {{ lookbackHours: number, notBeforeMs?: number|null }} options
 * @returns {{ perDay: number|null, exactPerDay: number|null, netChange: number|null, elapsedHours: number|null,
 *   fromSnapshotId: string|null, toSnapshotId: string|null, basis: string, excludedBeforeStart: number }}
 */
function observedNetPace(snapshots, options) {
  let excluded = 0;
  const empty = (basis) => ({
    perDay: null, exactPerDay: null, netChange: null, elapsedHours: null, fromSnapshotId: null, toSnapshotId: null, basis,
    excludedBeforeStart: excluded,
  });
  if (!options || !(options.lookbackHours > 0)) {
    throw new CalculationError('INVALID_OPTION', 'lookbackHours must be a positive number.');
  }
  if (!Array.isArray(snapshots)) return empty('INSUFFICIENT_SNAPSHOTS');
  const all = snapshots
    .map((s) => ({ s, at: parseTimestamp(s.snapshotAt, 'snapshotAt') }))
    .sort((a, b) => a.at - b.at);
  const notBefore = options.notBeforeMs;
  const timed = typeof notBefore === 'number' && Number.isFinite(notBefore) ? all.filter((t) => t.at >= notBefore) : all;
  excluded = all.length - timed.length;
  if (timed.length < 2) return empty(excluded > 0 ? 'INSUFFICIENT_SNAPSHOTS_SINCE_FULL_LAUNCH' : 'INSUFFICIENT_SNAPSHOTS');
  const latest = timed[timed.length - 1];
  const windowStart = latest.at - options.lookbackHours * HOUR_MS;
  const earlier = timed.slice(0, -1).filter((t) => t.at < latest.at);
  if (earlier.length === 0) return empty('INSUFFICIENT_SNAPSHOTS');

  const inWindow = earlier.filter((t) => t.at >= windowStart);
  const baseline = inWindow.length > 0 ? inWindow[0] : earlier[earlier.length - 1];
  const basis = inWindow.length > 0 ? 'LOOKBACK_WINDOW' : 'PREVIOUS_SNAPSHOT_OUTSIDE_WINDOW';

  const netLatest = netValidCompletes(latest.s.grossCompletes, latest.s.rejectedCompletes);
  const netBaseline = netValidCompletes(baseline.s.grossCompletes, baseline.s.rejectedCompletes);
  if (netLatest === null || netBaseline === null) return empty('MISSING_COMPLETES');

  const elapsedMs = latest.at - baseline.at;
  const netChange = netLatest - netBaseline;
  const exactPerDay = netChange / (elapsedMs / DAY_MS);
  return {
    perDay: roundTo(exactPerDay, 1),
    exactPerDay,
    netChange,
    elapsedHours: roundTo(elapsedMs / HOUR_MS, 1),
    fromSnapshotId: baseline.s.snapshotId,
    toSnapshotId: latest.s.snapshotId,
    basis,
    excludedBeforeStart: excluded,
  };
}

/**
 * Baseline projection: an ILLUSTRATIVE constant-pace estimate, not a forecast or guarantee.
 *
 * projected net at deadline = latest net valid completes + pace per day x remaining days,
 * rounded down to whole completes and never below zero. It counts only observed completes:
 * delivery since the latest snapshot is not assumed. The projection is not capped at the
 * target. Projected shortfall = target - projection, never below zero.
 *
 * @param {{ target: number, netValid: number|null|undefined, pacePerDay: number|null|undefined, remainingMs: number }} input
 * @returns {{ projectedNetAtDeadline: number|null, projectedShortfall: number|null, projectedCompletionPct: number|null }}
 */
function baselineProjection(input) {
  const target = assertTarget(input.target);
  const unknown = { projectedNetAtDeadline: null, projectedShortfall: null, projectedCompletionPct: null };
  if (isUnknown(input.netValid) || isUnknown(input.pacePerDay)) return unknown;
  const net = assertCount(input.netValid, 'Net valid completes');
  if (typeof input.pacePerDay !== 'number' || !Number.isFinite(input.pacePerDay)) {
    throw new CalculationError('INVALID_PACE', 'Pace must be a finite number.');
  }
  const days = Math.max(0, input.remainingMs) / DAY_MS;
  const projected = Math.max(0, Math.floor(net + input.pacePerDay * days + 1e-9));
  return {
    projectedNetAtDeadline: projected,
    projectedShortfall: Math.max(0, target - projected),
    projectedCompletionPct: roundTo((projected / target) * 100, 1),
  };
}

/**
 * Data freshness: age of the latest observation at the reference time, against the
 * project's expected update interval.
 *   age <= interval                -> FRESH
 *   interval < age <= k x interval -> OVERDUE (an update was expected and has not arrived)
 *   age > k x interval             -> STALE   (k = staleMultiplier, 2 by default)
 * No observation, or no usable interval, is NO_DATA: unknown freshness is never treated as current.
 * @param {number} nowMs
 * @param {number|null|undefined} latestSnapshotMs
 * @param {{ expectedUpdateIntervalHours: number, staleMultiplier: number }} thresholds
 * @returns {{ status: 'FRESH'|'OVERDUE'|'STALE'|'NO_DATA', ageHours: number|null, overdueAfterHours: number|null, staleAfterHours: number|null }}
 */
function dataFreshness(nowMs, latestSnapshotMs, thresholds) {
  const interval = thresholds ? thresholds.expectedUpdateIntervalHours : null;
  const multiplier = thresholds ? thresholds.staleMultiplier : null;
  const usable = typeof interval === 'number' && interval > 0 && typeof multiplier === 'number' && multiplier >= 1;
  const overdueAfterHours = usable ? interval : null;
  const staleAfterHours = usable ? roundTo(interval * multiplier, 2) : null;
  if (isUnknown(latestSnapshotMs) || !usable) return { status: 'NO_DATA', ageHours: null, overdueAfterHours, staleAfterHours };
  const ageMs = Math.max(0, nowMs - /** @type {number} */ (latestSnapshotMs));
  const ageHours = roundTo(ageMs / HOUR_MS, 1);
  if (ageMs <= interval * HOUR_MS) return { status: 'FRESH', ageHours, overdueAfterHours, staleAfterHours };
  if (ageMs <= interval * multiplier * HOUR_MS) return { status: 'OVERDUE', ageHours, overdueAfterHours, staleAfterHours };
  return { status: 'STALE', ageHours, overdueAfterHours, staleAfterHours };
}

/**
 * Policy A incidence as a bare percentage: completes / (completes + screening terminates) x 100.
 * Kept under its Phase 0 name for callers that only need the number.
 * @param {number|null|undefined} completes
 * @param {number|null|undefined} terminates
 * @returns {number|null} null when unknown or when nobody has been screened
 */
function candidateIncidencePct(completes, terminates) {
  return incidenceRate('POLICY_A', { completes, terminates }).pct;
}

/**
 * Incidence rate under an explicit policy. Never invents a missing count.
 *
 *   POLICY_A  completes / (completes + screening terminates)
 *   POLICY_B  (completes + qualified over-quotas) / (completes + qualified over-quotas + screening terminates)
 *
 * Policy B needs `qualifiedOverQuotas`: over-quota respondents the SOURCE established as
 * qualified. An unclassified over-quota count is not a substitute, so without it the
 * result is unknown; it does not silently fall back to Policy A.
 * Dropouts, technical failures and quality failures are on neither side under both policies.
 * Incidence is not completes / starts: that is the conversion rate (conversionRatePct).
 *
 * @param {'POLICY_A'|'POLICY_B'} policy
 * @param {{ completes?: number|null, terminates?: number|null, qualifiedOverQuotas?: number|null }} counts
 * @returns {{ policy: string, pct: number|null, numerator: number|null, denominator: number|null, reason: string|null }}
 */
function incidenceRate(policy, counts) {
  const unknown = (reason) => ({ policy, pct: null, numerator: null, denominator: null, reason });
  if (policy !== 'POLICY_A' && policy !== 'POLICY_B') {
    throw new CalculationError('INVALID_POLICY', 'Incidence policy must be POLICY_A or POLICY_B.');
  }
  const c = counts || {};
  if (isUnknown(c.completes)) return unknown('COMPLETES_NOT_REPORTED');
  if (isUnknown(c.terminates)) return unknown('SCREENING_TERMINATES_NOT_REPORTED');
  const completes = assertCount(c.completes, 'Completes');
  const terminates = assertCount(c.terminates, 'Screening terminates');
  let qualified = 0;
  if (policy === 'POLICY_B') {
    if (isUnknown(c.qualifiedOverQuotas)) return unknown('QUALIFIED_OVER_QUOTAS_NOT_ESTABLISHED');
    qualified = assertCount(c.qualifiedOverQuotas, 'Qualified over-quotas');
  }
  const numerator = completes + qualified;
  const denominator = numerator + terminates;
  if (denominator === 0) return { policy, pct: null, numerator, denominator, reason: 'NOBODY_SCREENED' };
  return { policy, pct: roundTo((numerator / denominator) * 100, 1), numerator, denominator, reason: null };
}

/**
 * Conversion rate = completes / starts x 100. Reported separately from incidence.
 * @param {number|null|undefined} completes
 * @param {number|null|undefined} starts
 * @returns {number|null}
 */
function conversionRatePct(completes, starts) {
  if (isUnknown(completes) || isUnknown(starts)) return null;
  const c = assertCount(completes, 'Completes');
  const st = assertCount(starts, 'Starts');
  if (st === 0) return null;
  return roundTo((c / st) * 100, 1);
}

/**
 * Quality position of a project.
 *   net valid               = gross - confirmed rejected
 *   replacement requirement = confirmed rejections that still have to be replaced to reach
 *                             the target = min(confirmed rejected, outstanding sample)
 * The replacement requirement is PART OF the outstanding sample, never added to it.
 * Completes pending quality review are reported separately and are NOT deducted.
 * @param {{ target: number, gross: number|null|undefined, rejected: number|null|undefined, pendingReview?: number|null }} input
 */
function qualityPosition(input) {
  const target = assertTarget(input.target);
  const net = netValidCompletes(input.gross, input.rejected);
  const pending = isUnknown(input.pendingReview) ? null : assertCount(input.pendingReview, 'Pending review completes');
  if (net === null) {
    return {
      netValidCompletes: null, outstandingSample: null, replacementRequirement: null, outstandingNotYetDelivered: null,
      pendingReviewCompletes: pending, netValidIfAllPendingRejected: null,
    };
  }
  const outstanding = Math.max(0, target - net);
  const replacement = Math.min(assertCount(input.rejected, 'Rejected completes'), outstanding);
  return {
    netValidCompletes: net,
    outstandingSample: outstanding,
    replacementRequirement: replacement,
    outstandingNotYetDelivered: outstanding - replacement,
    pendingReviewCompletes: pending,
    // Context only: net valid if every pending review were rejected. Not a prediction.
    netValidIfAllPendingRejected: pending === null ? null : Math.max(0, net - pending),
  };
}

/**
 * Over-delivery against the project's tolerance. Observed counts above target are kept;
 * delivery beyond target x (1 + tolerance) is flagged, never discarded.
 * @param {number} target
 * @param {number|null|undefined} netValid
 * @param {number} tolerancePct
 */
function overDeliveryAssessment(target, netValid, tolerancePct) {
  const t = assertTarget(target);
  if (typeof tolerancePct !== 'number' || !Number.isFinite(tolerancePct) || tolerancePct < 0) {
    throw new CalculationError('INVALID_OPTION', 'Over-delivery tolerance must be a non-negative percentage.');
  }
  const allowedMaximum = Math.floor(t * (1 + tolerancePct / 100) + 1e-9);
  if (isUnknown(netValid)) {
    return { tolerancePct, allowedMaximum, overDelivery: null, overDeliveryPct: null, excessBeyondTolerance: null, beyondTolerance: null };
  }
  const net = assertCount(netValid, 'Net valid completes');
  const over = Math.max(0, net - t);
  const excess = Math.max(0, net - allowedMaximum);
  return {
    tolerancePct, allowedMaximum, overDelivery: over, overDeliveryPct: roundTo((over / t) * 100, 1),
    excessBeyondTolerance: excess, beyondTolerance: excess > 0,
  };
}

/**
 * View of ONE quota group. Cells of a group are never combined with another group's cells:
 * a respondent sits in one cell of every marginal dimension, so groups overlap.
 *
 * Totals are reconciled against the project only when the group is declared mutually
 * exclusive AND exhaustive, and every cell has an observed count.
 *
 * @param {{ groupId: string, name: string, kind: string, dimensions: string[], mutuallyExclusive: boolean, exhaustive: boolean,
 *   cells: Array<{ cellId: string, label: string, target: number, enforcement?: string, attributes?: object }> }} group
 * @param {Record<string, number|null|undefined>} completesByCell net valid completes per cellId; missing = not reported
 * @param {{ projectTarget: number, projectNetValid: number|null, overallCompletionPct: number|null }} context
 */
function quotaGroupView(group, completesByCell, context) {
  const counts = completesByCell || {};
  let reported = 0;
  let targetSum = 0;
  let completesSum = 0;
  const cells = group.cells.map((cell) => {
    const target = assertTarget(cell.target);
    targetSum += target;
    const raw = counts[cell.cellId];
    const net = isUnknown(raw) ? null : assertCount(raw, `Quota cell ${cell.cellId} completes`);
    if (net !== null) { reported += 1; completesSum += net; }
    const pct = completionPct(target, net);
    return {
      cellId: cell.cellId,
      label: cell.label,
      attributes: cell.attributes || {},
      enforcement: cell.enforcement || 'HARD',
      target,
      netValidCompletes: net,
      remainingSample: remainingSample(target, net),
      overDelivery: overDelivery(target, net),
      completionPct: pct,
      // Positive = the cell is behind the project's overall completion. Unknown when either side is unknown.
      lagPoints: pct === null || isUnknown(context.overallCompletionPct) ? null : roundTo(context.overallCompletionPct - pct, 1),
    };
  });
  const partition = group.mutuallyExclusive === true && group.exhaustive === true;
  const allReported = reported === cells.length && cells.length > 0;
  const reconciliation = {
    applicable: partition,
    reason: partition ? null : 'Group is not declared both mutually exclusive and exhaustive, so its cells are not reconciled with the project total.',
    targetsMatchProject: partition ? targetSum === context.projectTarget : null,
    completesMatchProject: partition && allReported && !isUnknown(context.projectNetValid) ? completesSum === context.projectNetValid : null,
    cellTargetTotal: partition ? targetSum : null,
    cellCompletesTotal: partition && allReported ? completesSum : null,
  };
  const behind = cells.filter((c) => c.lagPoints !== null && c.lagPoints > 0 && c.remainingSample !== null && c.remainingSample > 0);
  const worst = behind.reduce((a, b) => (a === null || b.lagPoints > a.lagPoints ? b : a), null);
  return {
    groupId: group.groupId,
    name: group.name,
    kind: group.kind,
    dimensions: group.dimensions,
    mutuallyExclusive: group.mutuallyExclusive === true,
    exhaustive: group.exhaustive === true,
    cellsReported: reported,
    cellCount: cells.length,
    cells,
    // A group-level remaining figure exists only for a partition; overlapping groups are never summed.
    remainingSample: partition && allReported ? cells.reduce((total, c) => total + c.remainingSample, 0) : null,
    reconciliation,
    worstCell: worst ? { cellId: worst.cellId, label: worst.label, lagPoints: worst.lagPoints, enforcement: worst.enforcement } : null,
  };
}

/**
 * Derived figures for one vendor observation (one grain: vendor, or vendor by quota cell).
 * Nothing is aggregated across observations here.
 * @param {{ grossCompletes?: number|null, rejectedCompletes?: number|null, starts?: number|null, terminates?: number|null,
 *   qualifiedOverQuotas?: number|null, allocatedCompletes?: number|null }} obs
 * @param {'POLICY_A'|'POLICY_B'} policy
 */
function vendorMetrics(obs, policy) {
  const valid = netValidCompletes(obs.grossCompletes, obs.rejectedCompletes);
  const incidence = incidenceRate(policy, { completes: obs.grossCompletes, terminates: obs.terminates, qualifiedOverQuotas: obs.qualifiedOverQuotas });
  const allocated = isUnknown(obs.allocatedCompletes) ? null : assertCount(obs.allocatedCompletes, 'Allocated completes');
  return {
    validCompletes: valid,
    rejectionRatePct: rejectionRatePct(obs.grossCompletes, obs.rejectedCompletes),
    conversionRatePct: conversionRatePct(obs.grossCompletes, obs.starts),
    calculatedIncidencePct: incidence.pct,
    incidenceDenominator: incidence.denominator,
    incidenceUnavailableReason: incidence.reason,
    allocationFilledPct: allocated === null || allocated === 0 || valid === null ? null : roundTo((valid / allocated) * 100, 1),
    allocationRemaining: allocated === null || valid === null ? null : Math.max(0, allocated - valid),
  };
}

/**
 * Additional valid completes vendors have indicated, split by how firm the indication is.
 * A confirmed commitment, an unconfirmed estimate and unknown capacity are never merged,
 * and past delivery is not treated as future capacity.
 * @param {Array<{ status: string, additionalValidCompletes: number|null }>} commitments
 */
function commitmentSummary(commitments) {
  const sum = (status) => commitments
    .filter((c) => c.status === status && !isUnknown(c.additionalValidCompletes))
    .reduce((total, c) => total + assertCount(c.additionalValidCompletes, 'Additional valid completes'), 0);
  const count = (status) => commitments.filter((c) => c.status === status).length;
  return {
    confirmedAdditionalCompletes: sum('CONFIRMED'),
    unconfirmedAdditionalCompletes: sum('UNCONFIRMED'),
    confirmedCount: count('CONFIRMED'),
    unconfirmedCount: count('UNCONFIRMED'),
    unknownCount: commitments.filter((c) => c.status === 'UNKNOWN' || (c.status !== 'DECLINED' && isUnknown(c.additionalValidCompletes))).length,
    declinedCount: count('DECLINED'),
  };
}

const SEVERITY_RANK = { CRITICAL: 3, AT_RISK: 2, WATCH: 1, INFO: 0 };

/**
 * @typedef {object} RiskInput
 * @property {string} stage SOFT_LAUNCH | FULL_LAUNCH | COMPLETED
 * @property {number} target
 * @property {number|null} netValid
 * @property {number|null} remaining
 * @property {boolean} deadlinePassed
 * @property {'FRESH'|'OVERDUE'|'STALE'|'NO_DATA'} freshnessStatus
 * @property {number|null} freshnessAgeHours
 * @property {number|null} [freshnessStaleAfterHours]
 * @property {number|null} requiredPerDay
 * @property {number|null} observedPerDay
 * @property {string} [paceBasis]
 * @property {number|null} projectedShortfall
 * @property {number|null} grossCompletes
 * @property {number|null} rejectionRatePct
 * @property {number|null} recentIncidenceRatio recent calculated incidence / expected incidence
 * @property {number|null} recentScreened denominator of the selected IR policy in the recent window
 * @property {string} [incidencePolicyLabel]
 * @property {number|null} [sourceReportedIncidenceRatio] source-reported incidence / expected, when no counts allow a calculation
 * @property {number|null} loiRatio observed median LOI / expected LOI
 * @property {{ label: string, lagPoints: number, groupName?: string }|null} worstQuotaCell
 * @property {{ beyondTolerance: boolean|null, excessBeyondTolerance: number|null, tolerancePct: number, allowedMaximum: number }|null} [overDelivery]
 */

/**
 * Rule-based risk classification. Rules are evaluated in a fixed order and every rule that
 * fires is returned as a reason carrying its evidence (the observed value, the threshold
 * and its unit), so the result is fully explainable. There is no weighted score.
 * A project is never classified ON_TRACK when the data needed to judge it is missing.
 *
 * @param {RiskInput} input
 * @param {typeof import('./rules').RULES} rules
 * @returns {{ level: string, reasons: Array<{ code: string, severity: string, message: string, provisional: boolean, evidence: object|null }> }}
 */
function classifyRisk(input, rules) {
  /** @type {Array<{ code: string, severity: string, message: string, provisional: boolean, evidence: object|null }>} */
  const reasons = [];
  const add = (code, severity, message, provisional = false, evidence = null) => reasons.push({ code, severity, message, provisional, evidence });
  const policyLabel = input.incidencePolicyLabel || 'Policy A';

  if (input.stage === 'COMPLETED') {
    add('FIELDWORK_COMPLETED', 'INFO', 'Fieldwork is closed; delivery risk rules are not applied.');
    if (input.remaining !== null && input.remaining > 0) {
      add('CLOSED_BELOW_TARGET', 'INFO', `Fieldwork closed ${input.remaining} net valid completes below target.`, false,
        { metric: 'outstandingSample', observed: input.remaining, unit: 'net valid completes' });
    }
    if (input.overDelivery && input.overDelivery.beyondTolerance) {
      add('OVER_DELIVERY_BEYOND_TOLERANCE', 'INFO',
        `Net valid completes exceed the target by more than the ${input.overDelivery.tolerancePct}% tolerance (${input.overDelivery.excessBeyondTolerance} beyond the allowed ${input.overDelivery.allowedMaximum}).`, true,
        { metric: 'excessBeyondTolerance', observed: input.overDelivery.excessBeyondTolerance, threshold: input.overDelivery.tolerancePct, unit: 'percentage of target sample' });
    }
    return { level: 'COMPLETED', reasons };
  }

  if (input.freshnessStatus === 'NO_DATA' || input.netValid === null) {
    add('NO_SNAPSHOTS', 'INFO', 'No fieldwork snapshot is available, so delivery cannot be assessed.');
    return { level: 'INSUFFICIENT_DATA', reasons };
  }

  if (input.freshnessStatus === 'STALE') {
    const staleAfter = input.freshnessStaleAfterHours ?? rules.freshness.expectedUpdateIntervalHours * rules.freshness.staleMultiplier;
    add('STALE_DATA', 'INFO',
      `Latest snapshot is ${input.freshnessAgeHours} hours old (stale after ${staleAfter}h); current delivery is unknown.`, false,
      { metric: 'snapshotAgeHours', observed: input.freshnessAgeHours, threshold: staleAfter, unit: 'hours' });
    if (input.deadlinePassed && input.remaining !== null && input.remaining > 0) {
      add('DEADLINE_PASSED', 'CRITICAL', `Fieldwork deadline has passed with ${input.remaining} completes outstanding at the last snapshot.`, false,
        { metric: 'outstandingSample', observed: input.remaining, unit: 'net valid completes' });
    }
    return { level: 'INSUFFICIENT_DATA', reasons };
  }

  // Signals observed directly in the data. They apply to soft launch and full launch alike.
  const gradedRejection = input.rejectionRatePct !== null && input.grossCompletes !== null
    && input.grossCompletes >= rules.rejection.minGrossCompletes;
  const rejectionEvidence = (threshold) => ({
    metric: 'rejectionRatePct', observed: input.rejectionRatePct, threshold, unit: 'percentage of gross completes',
    denominator: input.grossCompletes, minimumDenominator: rules.rejection.minGrossCompletes,
  });
  if (gradedRejection && input.rejectionRatePct >= rules.rejection.atRiskRatePct) {
    add('HIGH_REJECTION_RATE', 'AT_RISK',
      `Rejection rate is ${input.rejectionRatePct}% of gross completes (at-risk threshold ${rules.rejection.atRiskRatePct}%).`, true,
      rejectionEvidence(rules.rejection.atRiskRatePct));
  } else if (gradedRejection && input.rejectionRatePct >= rules.rejection.watchRatePct) {
    add('ELEVATED_REJECTION_RATE', 'WATCH',
      `Rejection rate is ${input.rejectionRatePct}% of gross completes (watch threshold ${rules.rejection.watchRatePct}%).`, true,
      rejectionEvidence(rules.rejection.watchRatePct));
  } else if (!gradedRejection && input.rejectionRatePct !== null && input.rejectionRatePct >= rules.rejection.watchRatePct) {
    add('REJECTION_RATE_BELOW_MINIMUM_VOLUME', 'INFO',
      `Rejection rate is ${input.rejectionRatePct}% on ${input.grossCompletes} gross completes, below the ${rules.rejection.minGrossCompletes} needed before it is graded.`, true,
      rejectionEvidence(rules.rejection.watchRatePct));
  }

  const hasCalculated = input.recentIncidenceRatio !== null && input.recentScreened !== null;
  const gradedIncidence = hasCalculated && input.recentScreened >= rules.incidence.minScreened;
  const incidenceEvidence = (threshold) => ({
    metric: 'incidenceRatioToExpected', observed: input.recentIncidenceRatio, threshold, unit: 'ratio of observed to expected incidence',
    policy: policyLabel, denominator: input.recentScreened, minimumDenominator: rules.incidence.minScreened,
  });
  if (gradedIncidence && input.recentIncidenceRatio < rules.incidence.atRiskRatio) {
    add('INCIDENCE_WELL_BELOW_EXPECTED', 'AT_RISK',
      `Recent incidence (${policyLabel}) is ${roundTo(input.recentIncidenceRatio * 100, 0)}% of the expected incidence.`, true,
      incidenceEvidence(rules.incidence.atRiskRatio));
  } else if (gradedIncidence && input.recentIncidenceRatio < rules.incidence.watchRatio) {
    add('INCIDENCE_BELOW_EXPECTED', 'WATCH',
      `Recent incidence (${policyLabel}) is ${roundTo(input.recentIncidenceRatio * 100, 0)}% of the expected incidence.`, true,
      incidenceEvidence(rules.incidence.watchRatio));
  } else if (hasCalculated && !gradedIncidence && input.recentIncidenceRatio < rules.incidence.watchRatio) {
    add('INCIDENCE_BELOW_MINIMUM_VOLUME', 'INFO',
      `Recent incidence (${policyLabel}) is ${roundTo(input.recentIncidenceRatio * 100, 0)}% of expected on ${input.recentScreened} screened, below the ${rules.incidence.minScreened} needed before it is graded.`, true,
      incidenceEvidence(rules.incidence.watchRatio));
  } else if (!hasCalculated && input.sourceReportedIncidenceRatio !== null && input.sourceReportedIncidenceRatio !== undefined
    && input.sourceReportedIncidenceRatio < rules.incidence.watchRatio) {
    // The source gave a rate without the counts behind it, so its volume cannot be checked: watch at most.
    add('SOURCE_REPORTED_INCIDENCE_BELOW_EXPECTED', 'WATCH',
      `Source-reported incidence is ${roundTo(input.sourceReportedIncidenceRatio * 100, 0)}% of the expected incidence; the underlying counts were not provided.`, true,
      { metric: 'sourceReportedIncidenceRatioToExpected', observed: input.sourceReportedIncidenceRatio, threshold: rules.incidence.watchRatio, unit: 'ratio of observed to expected incidence', denominator: null });
  }

  if (input.loiRatio !== null && input.loiRatio > rules.loi.watchRatioAbove) {
    add('LOI_ABOVE_EXPECTED', 'WATCH',
      `Observed median LOI is ${roundTo(input.loiRatio * 100, 0)}% of the expected LOI.`, true,
      { metric: 'loiRatioToExpected', observed: input.loiRatio, threshold: rules.loi.watchRatioAbove, unit: 'ratio of observed to expected LOI' });
  }

  const cell = input.worstQuotaCell;
  const cellEvidence = (threshold) => ({ metric: 'quotaCellLagPoints', observed: cell.lagPoints, threshold, unit: 'percentage points behind overall completion', cell: cell.label, group: cell.groupName ?? null });
  if (cell && cell.lagPoints >= rules.quota.atRiskLagPoints) {
    add('QUOTA_CELL_FAR_BEHIND', 'AT_RISK',
      `Quota cell "${cell.label}" is ${cell.lagPoints} points behind overall completion.`, true, cellEvidence(rules.quota.atRiskLagPoints));
  } else if (cell && cell.lagPoints >= rules.quota.watchLagPoints) {
    add('QUOTA_CELL_LAGGING', 'WATCH',
      `Quota cell "${cell.label}" is ${cell.lagPoints} points behind overall completion.`, true, cellEvidence(rules.quota.watchLagPoints));
  }

  if (input.overDelivery && input.overDelivery.beyondTolerance) {
    add('OVER_DELIVERY_BEYOND_TOLERANCE', 'WATCH',
      `Net valid completes exceed the target by more than the ${input.overDelivery.tolerancePct}% tolerance (${input.overDelivery.excessBeyondTolerance} beyond the allowed ${input.overDelivery.allowedMaximum}).`, true,
      { metric: 'excessBeyondTolerance', observed: input.overDelivery.excessBeyondTolerance, threshold: input.overDelivery.tolerancePct, unit: 'percentage of target sample' });
  }

  if (input.freshnessStatus === 'OVERDUE') {
    add('DATA_OVERDUE', 'WATCH', `Latest snapshot is ${input.freshnessAgeHours} hours old; an update was expected every ${rules.freshness.expectedUpdateIntervalHours}h.`, false,
      { metric: 'snapshotAgeHours', observed: input.freshnessAgeHours, threshold: rules.freshness.expectedUpdateIntervalHours, unit: 'hours' });
  }

  if (input.stage === 'SOFT_LAUNCH') {
    add('SOFT_LAUNCH_REVIEW', 'INFO',
      'Soft launch: review incidence, LOI and quality before full launch. Delivery pace rules are not applied to a deliberately limited soft launch.');
    return { level: 'SOFT_LAUNCH_REVIEW', reasons };
  }

  // Delivery rules for full launch, measured against the fieldwork closure deadline.
  if (input.remaining === 0) {
    add('TARGET_REACHED', 'INFO', 'Net valid completes have reached the target.');
  } else if (input.deadlinePassed) {
    add('DEADLINE_PASSED', 'CRITICAL', `Fieldwork deadline has passed with ${input.remaining} completes outstanding.`, false,
      { metric: 'outstandingSample', observed: input.remaining, unit: 'net valid completes' });
  } else if (input.observedPerDay === null) {
    const sinceLaunch = input.paceBasis === 'INSUFFICIENT_SNAPSHOTS_SINCE_FULL_LAUNCH';
    add('PACE_UNAVAILABLE', 'INFO', sinceLaunch
      ? 'Fewer than two snapshots since full launch: full-launch delivery pace cannot be observed yet.'
      : 'Fewer than two snapshots: delivery pace cannot be observed yet.');
    return { level: 'INSUFFICIENT_DATA', reasons };
  } else if (input.observedPerDay <= 0) {
    add('NO_NET_PROGRESS', 'CRITICAL',
      `Recent net delivery pace is ${input.observedPerDay} per day with ${input.remaining} completes outstanding.`, false,
      { metric: 'observedNetPacePerDay', observed: input.observedPerDay, threshold: 0, unit: 'net valid completes per day' });
  } else if (input.projectedShortfall !== null && input.projectedShortfall > 0) {
    const share = input.projectedShortfall / input.target;
    const pct = roundTo(share * 100, 1);
    const evidence = {
      metric: 'projectedShortfallShareOfTarget', observed: roundTo(share, 3), threshold: rules.shortfall.criticalShareOfTarget, unit: 'ratio of projected shortfall to target sample',
      projectedShortfall: input.projectedShortfall, observedPerDay: input.observedPerDay, requiredPerDay: input.requiredPerDay, illustrative: true,
    };
    if (share >= rules.shortfall.criticalShareOfTarget) {
      add('PROJECTED_SHORTFALL_MAJOR', 'CRITICAL',
        `Baseline projection is ${input.projectedShortfall} completes short at the deadline (${pct}% of target) at the recent pace of ${input.observedPerDay}/day against ${input.requiredPerDay}/day required.`, true, evidence);
    } else {
      add('PROJECTED_SHORTFALL', 'AT_RISK',
        `Baseline projection is ${input.projectedShortfall} completes short at the deadline (${pct}% of target) at the recent pace of ${input.observedPerDay}/day against ${input.requiredPerDay}/day required.`, true, evidence);
    }
  }

  const worst = reasons.reduce((max, r) => Math.max(max, SEVERITY_RANK[r.severity] || 0), 0);
  if (worst === 3) return { level: 'CRITICAL', reasons };
  if (worst === 2) return { level: 'AT_RISK', reasons };
  if (worst === 1) return { level: 'WATCH', reasons };
  if (!reasons.some((r) => r.code === 'TARGET_REACHED')) {
    add('PACE_SUFFICIENT', 'INFO',
      `Recent pace of ${input.observedPerDay}/day meets the ${input.requiredPerDay}/day required; no rule fired.`, false,
      { metric: 'observedNetPacePerDay', observed: input.observedPerDay, threshold: input.requiredPerDay, unit: 'net valid completes per day' });
  }
  return { level: 'ON_TRACK', reasons };
}

/**
 * Rule-based findings for a soft launch review. They inform a person's Go / Hold /
 * Review-required decision; they never make it, and nothing here changes a survey.
 * @param {{ expectedIncidencePct: number, observedIncidencePct: number|null, incidenceDenominator: number|null, incidencePolicyLabel: string,
 *   sourceReportedIncidencePct?: number|null, expectedLoiMinutes: number, observedLoiMinutes: number|null, grossCompletes: number|null,
 *   rejectionRatePct: number|null, pendingReviewCompletes?: number|null }} input
 * @param {typeof import('./rules').RULES} rules
 */
function softLaunchFindings(input, rules) {
  const findings = [];
  const add = (code, status, message, evidence) => findings.push({ code, status, message, evidence });

  if (input.observedIncidencePct === null) {
    if (input.sourceReportedIncidencePct !== null && input.sourceReportedIncidencePct !== undefined) {
      const ratio = roundTo(input.sourceReportedIncidencePct / input.expectedIncidencePct, 2);
      add('INCIDENCE', ratio < rules.incidence.watchRatio ? 'ATTENTION' : 'INFORMATION',
        `Source-reported incidence is ${input.sourceReportedIncidencePct}% against ${input.expectedIncidencePct}% expected; the counts behind it were not provided.`,
        { observedPct: input.sourceReportedIncidencePct, expectedPct: input.expectedIncidencePct, ratioToExpected: ratio, basis: 'SOURCE_REPORTED' });
    } else {
      add('INCIDENCE', 'UNKNOWN', 'Incidence cannot be calculated from the counts reported so far.', { observedPct: null, expectedPct: input.expectedIncidencePct });
    }
  } else {
    const ratio = roundTo(input.observedIncidencePct / input.expectedIncidencePct, 2);
    const enough = input.incidenceDenominator !== null && input.incidenceDenominator >= rules.incidence.minScreened;
    const status = !enough ? 'LOW_VOLUME' : ratio < rules.incidence.watchRatio ? 'ATTENTION' : 'WITHIN_EXPECTATION';
    add('INCIDENCE', status,
      `Incidence (${input.incidencePolicyLabel}) is ${input.observedIncidencePct}% against ${input.expectedIncidencePct}% expected${enough ? '' : `, on ${input.incidenceDenominator} screened (fewer than the ${rules.incidence.minScreened} used as a minimum)`}.`,
      { observedPct: input.observedIncidencePct, expectedPct: input.expectedIncidencePct, ratioToExpected: ratio, denominator: input.incidenceDenominator, minimumDenominator: rules.incidence.minScreened, basis: 'CALCULATED' });
  }

  if (input.observedLoiMinutes === null) {
    add('LOI', 'UNKNOWN', 'Median LOI was not reported.', { observedMinutes: null, expectedMinutes: input.expectedLoiMinutes });
  } else {
    const ratio = roundTo(input.observedLoiMinutes / input.expectedLoiMinutes, 2);
    add('LOI', ratio > rules.loi.watchRatioAbove ? 'ATTENTION' : 'WITHIN_EXPECTATION',
      `Median LOI is ${input.observedLoiMinutes} minutes against ${input.expectedLoiMinutes} expected.`,
      { observedMinutes: input.observedLoiMinutes, expectedMinutes: input.expectedLoiMinutes, ratioToExpected: ratio, threshold: rules.loi.watchRatioAbove });
  }

  if (input.rejectionRatePct === null) {
    add('QUALITY', 'UNKNOWN', 'No rejection rate can be observed yet.', { rejectionRatePct: null, grossCompletes: input.grossCompletes });
  } else {
    const enough = input.grossCompletes !== null && input.grossCompletes >= rules.rejection.minGrossCompletes;
    const status = !enough ? 'LOW_VOLUME' : input.rejectionRatePct >= rules.rejection.watchRatePct ? 'ATTENTION' : 'WITHIN_EXPECTATION';
    add('QUALITY', status,
      `Confirmed rejections are ${input.rejectionRatePct}% of ${input.grossCompletes} gross completes${enough ? '' : ` (fewer than the ${rules.rejection.minGrossCompletes} used as a minimum)`}.`,
      { rejectionRatePct: input.rejectionRatePct, grossCompletes: input.grossCompletes, minimumDenominator: rules.rejection.minGrossCompletes,
        watchThresholdPct: rules.rejection.watchRatePct, pendingReviewCompletes: input.pendingReviewCompletes ?? null });
  }

  add('SAMPLE', input.grossCompletes === null ? 'UNKNOWN' : 'INFORMATION',
    input.grossCompletes === null ? 'No completes have been reported.' : `${input.grossCompletes} gross completes observed during soft launch.`,
    { grossCompletes: input.grossCompletes });
  return findings;
}

module.exports = {
  HOUR_MS,
  DAY_MS,
  CalculationError,
  roundTo,
  parseTimestamp,
  netValidCompletes,
  inProgressPosition,
  IN_PROGRESS_OUTCOMES,
  remainingSample,
  overDelivery,
  completionPct,
  rejectionRatePct,
  remainingTime,
  requiredPacePerDay,
  observedNetPace,
  baselineProjection,
  dataFreshness,
  candidateIncidencePct,
  incidenceRate,
  conversionRatePct,
  qualityPosition,
  overDeliveryAssessment,
  quotaGroupView,
  vendorMetrics,
  commitmentSummary,
  classifyRisk,
  softLaunchFindings,
};
