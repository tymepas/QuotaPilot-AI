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
  if (Number.isNaN(ms)) throw new CalculationError('INVALID_TIMESTAMP', `${name} is not a real date.`);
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
 * @param {PaceSnapshot[]} snapshots any order
 * @param {{ lookbackHours: number }} options
 * @returns {{ perDay: number|null, exactPerDay: number|null, netChange: number|null, elapsedHours: number|null,
 *   fromSnapshotId: string|null, toSnapshotId: string|null, basis: string }}
 */
function observedNetPace(snapshots, options) {
  const empty = (basis) => ({
    perDay: null, exactPerDay: null, netChange: null, elapsedHours: null, fromSnapshotId: null, toSnapshotId: null, basis,
  });
  if (!Array.isArray(snapshots) || snapshots.length < 2) return empty('INSUFFICIENT_SNAPSHOTS');
  if (!options || !(options.lookbackHours > 0)) {
    throw new CalculationError('INVALID_OPTION', 'lookbackHours must be a positive number.');
  }
  const timed = snapshots
    .map((s) => ({ s, at: parseTimestamp(s.snapshotAt, 'snapshotAt') }))
    .sort((a, b) => a.at - b.at);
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
 * Data freshness from the age of the latest snapshot at the reference time.
 * @param {number} nowMs
 * @param {number|null|undefined} latestSnapshotMs
 * @param {{ freshMaxHours: number, agingMaxHours: number }} thresholds
 * @returns {{ status: 'FRESH'|'AGING'|'STALE'|'NO_DATA', ageHours: number|null }}
 */
function dataFreshness(nowMs, latestSnapshotMs, thresholds) {
  if (isUnknown(latestSnapshotMs)) return { status: 'NO_DATA', ageHours: null };
  const ageMs = Math.max(0, nowMs - /** @type {number} */ (latestSnapshotMs));
  const ageHours = roundTo(ageMs / HOUR_MS, 1);
  if (ageMs <= thresholds.freshMaxHours * HOUR_MS) return { status: 'FRESH', ageHours };
  if (ageMs <= thresholds.agingMaxHours * HOUR_MS) return { status: 'AGING', ageHours };
  return { status: 'STALE', ageHours };
}

/**
 * PROVISIONAL candidate incidence (definition A): completes / (completes + terminates) x 100.
 * Over-quotas and dropouts are excluded from both sides. This denominator is one candidate
 * definition awaiting business confirmation; it is not presented as an industry standard.
 * @param {number|null|undefined} completes
 * @param {number|null|undefined} terminates
 * @returns {number|null} null when unknown or when nobody has been screened
 */
function candidateIncidencePct(completes, terminates) {
  if (isUnknown(completes) || isUnknown(terminates)) return null;
  const c = assertCount(completes, 'Completes');
  const t = assertCount(terminates, 'Terminates');
  if (c + t === 0) return null;
  return roundTo((c / (c + t)) * 100, 1);
}

const SEVERITY_RANK = { CRITICAL: 3, AT_RISK: 2, WATCH: 1, INFO: 0 };

/**
 * @typedef {object} RiskInput
 * @property {string} stage SOFT_LAUNCH | FULL_LAUNCH | COMPLETED
 * @property {number} target
 * @property {number|null} netValid
 * @property {number|null} remaining
 * @property {boolean} deadlinePassed
 * @property {'FRESH'|'AGING'|'STALE'|'NO_DATA'} freshnessStatus
 * @property {number|null} freshnessAgeHours
 * @property {number|null} requiredPerDay
 * @property {number|null} observedPerDay
 * @property {number|null} projectedShortfall
 * @property {number|null} grossCompletes
 * @property {number|null} rejectionRatePct
 * @property {number|null} recentIncidenceRatio recent candidate incidence / expected incidence
 * @property {number|null} recentScreened completes + terminates in the recent window
 * @property {number|null} loiRatio observed median LOI / expected LOI
 * @property {{ label: string, lagPoints: number }|null} worstQuotaCell
 */

/**
 * Initial rule-based risk classification. Rules are evaluated in a fixed order and every
 * rule that fires is returned as a reason, so the result is fully explainable.
 * A project is never classified ON_TRACK when the data needed to judge it is missing.
 *
 * @param {RiskInput} input
 * @param {typeof import('./rules').RULES} rules
 * @returns {{ level: string, reasons: Array<{ code: string, severity: string, message: string, provisional: boolean }> }}
 */
function classifyRisk(input, rules) {
  /** @type {Array<{ code: string, severity: string, message: string, provisional: boolean }>} */
  const reasons = [];
  const add = (code, severity, message, provisional = false) => reasons.push({ code, severity, message, provisional });

  if (input.stage === 'COMPLETED') {
    add('FIELDWORK_COMPLETED', 'INFO', 'Fieldwork is closed; delivery risk rules are not applied.');
    if (input.remaining !== null && input.remaining > 0) {
      add('CLOSED_BELOW_TARGET', 'INFO', `Fieldwork closed ${input.remaining} net valid completes below target.`);
    }
    return { level: 'COMPLETED', reasons };
  }

  if (input.freshnessStatus === 'NO_DATA' || input.netValid === null) {
    add('NO_SNAPSHOTS', 'INFO', 'No fieldwork snapshot is available, so delivery cannot be assessed.');
    return { level: 'INSUFFICIENT_DATA', reasons };
  }

  if (input.freshnessStatus === 'STALE') {
    add('STALE_DATA', 'INFO',
      `Latest snapshot is ${input.freshnessAgeHours} hours old (stale after ${rules.freshness.agingMaxHours}h); current delivery is unknown.`);
    if (input.deadlinePassed && input.remaining !== null && input.remaining > 0) {
      add('DEADLINE_PASSED', 'CRITICAL', `Deadline has passed with ${input.remaining} completes outstanding at the last snapshot.`);
    }
    return { level: 'INSUFFICIENT_DATA', reasons };
  }

  // Signals observed directly in the data. They apply to soft launch and full launch alike.
  const gradedRejection = input.rejectionRatePct !== null && input.grossCompletes !== null
    && input.grossCompletes >= rules.rejection.minGrossCompletes;
  if (gradedRejection && input.rejectionRatePct >= rules.rejection.atRiskRatePct) {
    add('HIGH_REJECTION_RATE', 'AT_RISK',
      `Rejection rate is ${input.rejectionRatePct}% of gross completes (at-risk threshold ${rules.rejection.atRiskRatePct}%).`);
  } else if (gradedRejection && input.rejectionRatePct >= rules.rejection.watchRatePct) {
    add('ELEVATED_REJECTION_RATE', 'WATCH',
      `Rejection rate is ${input.rejectionRatePct}% of gross completes (watch threshold ${rules.rejection.watchRatePct}%).`);
  }

  const gradedIncidence = input.recentIncidenceRatio !== null && input.recentScreened !== null
    && input.recentScreened >= rules.incidence.minScreened;
  if (gradedIncidence && input.recentIncidenceRatio < rules.incidence.atRiskRatio) {
    add('INCIDENCE_WELL_BELOW_EXPECTED', 'AT_RISK',
      `Recent candidate incidence is ${roundTo(input.recentIncidenceRatio * 100, 0)}% of the expected incidence.`, true);
  } else if (gradedIncidence && input.recentIncidenceRatio < rules.incidence.watchRatio) {
    add('INCIDENCE_BELOW_EXPECTED', 'WATCH',
      `Recent candidate incidence is ${roundTo(input.recentIncidenceRatio * 100, 0)}% of the expected incidence.`, true);
  }

  if (input.loiRatio !== null && input.loiRatio > rules.loi.watchRatioAbove) {
    add('LOI_ABOVE_EXPECTED', 'WATCH',
      `Observed median LOI is ${roundTo(input.loiRatio * 100, 0)}% of the expected LOI.`, true);
  }

  if (input.worstQuotaCell && input.worstQuotaCell.lagPoints >= rules.quota.atRiskLagPoints) {
    add('QUOTA_CELL_FAR_BEHIND', 'AT_RISK',
      `Quota cell "${input.worstQuotaCell.label}" is ${input.worstQuotaCell.lagPoints} points behind overall completion.`, true);
  } else if (input.worstQuotaCell && input.worstQuotaCell.lagPoints >= rules.quota.watchLagPoints) {
    add('QUOTA_CELL_LAGGING', 'WATCH',
      `Quota cell "${input.worstQuotaCell.label}" is ${input.worstQuotaCell.lagPoints} points behind overall completion.`, true);
  }

  if (input.freshnessStatus === 'AGING') {
    add('DATA_AGING', 'WATCH', `Latest snapshot is ${input.freshnessAgeHours} hours old.`);
  }

  if (input.stage === 'SOFT_LAUNCH') {
    add('SOFT_LAUNCH_REVIEW', 'INFO',
      'Soft launch: review incidence, LOI and quality before full launch. Delivery pace rules are not applied to a deliberately limited soft launch.');
    return { level: 'SOFT_LAUNCH_REVIEW', reasons };
  }

  // Delivery rules for full launch.
  if (input.remaining === 0) {
    add('TARGET_REACHED', 'INFO', 'Net valid completes have reached the target.');
  } else if (input.deadlinePassed) {
    add('DEADLINE_PASSED', 'CRITICAL', `Deadline has passed with ${input.remaining} completes outstanding.`);
  } else if (input.observedPerDay === null) {
    add('PACE_UNAVAILABLE', 'INFO', 'Fewer than two snapshots: delivery pace cannot be observed yet.');
    return { level: 'INSUFFICIENT_DATA', reasons };
  } else if (input.observedPerDay <= 0) {
    add('NO_NET_PROGRESS', 'CRITICAL',
      `Recent net delivery pace is ${input.observedPerDay} per day with ${input.remaining} completes outstanding.`);
  } else if (input.projectedShortfall !== null && input.projectedShortfall > 0) {
    const share = input.projectedShortfall / input.target;
    const pct = roundTo(share * 100, 1);
    if (share >= rules.shortfall.criticalShareOfTarget) {
      add('PROJECTED_SHORTFALL_MAJOR', 'CRITICAL',
        `Baseline projection is ${input.projectedShortfall} completes short at the deadline (${pct}% of target) at the recent pace of ${input.observedPerDay}/day against ${input.requiredPerDay}/day required.`);
    } else {
      add('PROJECTED_SHORTFALL', 'AT_RISK',
        `Baseline projection is ${input.projectedShortfall} completes short at the deadline (${pct}% of target) at the recent pace of ${input.observedPerDay}/day against ${input.requiredPerDay}/day required.`);
    }
  }

  const worst = reasons.reduce((max, r) => Math.max(max, SEVERITY_RANK[r.severity] || 0), 0);
  if (worst === 3) return { level: 'CRITICAL', reasons };
  if (worst === 2) return { level: 'AT_RISK', reasons };
  if (worst === 1) return { level: 'WATCH', reasons };
  if (!reasons.some((r) => r.code === 'TARGET_REACHED')) {
    add('PACE_SUFFICIENT', 'INFO',
      `Recent pace of ${input.observedPerDay}/day meets the ${input.requiredPerDay}/day required; no rule fired.`);
  }
  return { level: 'ON_TRACK', reasons };
}

module.exports = {
  HOUR_MS,
  DAY_MS,
  CalculationError,
  roundTo,
  parseTimestamp,
  netValidCompletes,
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
  classifyRisk,
};
