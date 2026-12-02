'use strict';
/**
 * Phase 0 risk rules and calculation settings.
 *
 * These are transparent, configurable INITIAL values chosen for the synthetic demo.
 * They are provisional project settings, not market research industry standards.
 * See docs/BUSINESS_RULES.md for the open business questions behind each one.
 */

const RULES = Object.freeze({
  version: 'phase0-provisional-1',

  /** Data freshness, by age of the latest snapshot at the reference time. */
  freshness: Object.freeze({
    freshMaxHours: 24, // age <= 24h            -> FRESH
    agingMaxHours: 48, // 24h < age <= 48h      -> AGING ; age > 48h -> STALE
  }),

  /** Recent observed net delivery pace. */
  pace: Object.freeze({
    lookbackHours: 72, // window ending at the latest snapshot
  }),

  /** Baseline projected shortfall, as a share of the target sample. */
  shortfall: Object.freeze({
    criticalShareOfTarget: 0.1, // shortfall >= 10% of target -> CRITICAL, any smaller shortfall -> AT_RISK
  }),

  /** Confirmed rejected completes as a percentage of gross completes. */
  rejection: Object.freeze({
    watchRatePct: 5,
    atRiskRatePct: 10,
    minGrossCompletes: 30, // below this the rate is reported but not used for risk
  }),

  /** PROVISIONAL: recent candidate incidence divided by expected incidence. */
  incidence: Object.freeze({
    watchRatio: 0.8,
    atRiskRatio: 0.6,
    minScreened: 50, // completes + terminates needed before the ratio is used for risk
  }),

  /** PROVISIONAL: observed median LOI divided by expected LOI. */
  loi: Object.freeze({
    watchRatioAbove: 1.25,
  }),

  /** PROVISIONAL: a quota cell's completion lagging overall completion, in percentage points. */
  quota: Object.freeze({
    watchLagPoints: 20,
    atRiskLagPoints: 40,
  }),
});

/** Risk levels in display priority order (most urgent first). */
const RISK_LEVELS = Object.freeze([
  'CRITICAL',
  'AT_RISK',
  'INSUFFICIENT_DATA',
  'SOFT_LAUNCH_REVIEW',
  'WATCH',
  'ON_TRACK',
  'COMPLETED',
]);

const RISK_LABELS = Object.freeze({
  CRITICAL: 'Critical',
  AT_RISK: 'At risk',
  INSUFFICIENT_DATA: 'Insufficient data',
  SOFT_LAUNCH_REVIEW: 'Soft launch review',
  WATCH: 'Watch',
  ON_TRACK: 'On track',
  COMPLETED: 'Completed',
});

const STAGES = Object.freeze(['SOFT_LAUNCH', 'FULL_LAUNCH', 'COMPLETED']);

module.exports = { RULES, RISK_LEVELS, RISK_LABELS, STAGES };
