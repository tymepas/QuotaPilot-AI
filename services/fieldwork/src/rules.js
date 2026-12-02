'use strict';
/**
 * Phase 1 product policies: risk thresholds and calculation settings.
 *
 * These are the product owner's approved PROVISIONAL defaults. They are product policies,
 * not market research industry standards, and the minimum-volume thresholds are
 * configurable heuristics, not statistically validated guarantees.
 *
 * Every threshold declares its unit (THRESHOLD_UNITS). A project may override individual
 * thresholds (project.ruleOverrides); resolveRules() returns the rules that apply to one
 * project and lists what was overridden. See docs/BUSINESS_RULES.md.
 */

const RULES = Object.freeze({
  version: 'phase1-provisional-1',

  /** Data freshness against the project's expected update interval. */
  freshness: Object.freeze({
    expectedUpdateIntervalHours: 24, // age >  interval      -> OVERDUE
    staleMultiplier: 2, //              age >  2 x interval  -> STALE
  }),

  /** Recent observed net delivery pace. */
  pace: Object.freeze({
    lookbackHours: 72, // rolling calendar-time window ending at the latest observation
  }),

  /** Baseline projected shortfall, as a share of the target sample. */
  shortfall: Object.freeze({
    criticalShareOfTarget: 0.1, // shortfall >= 10% of target -> CRITICAL, any smaller shortfall -> AT_RISK
  }),

  /** Confirmed rejected completes as a percentage of gross completes. */
  rejection: Object.freeze({
    watchRatePct: 5,
    atRiskRatePct: 10,
    minGrossCompletes: 30, // denominator: gross completes. Below this the rate is shown, not graded
  }),

  /** Recent incidence divided by expected incidence. */
  incidence: Object.freeze({
    watchRatio: 0.8,
    atRiskRatio: 0.6,
    minScreened: 50, // denominator of the selected IR policy. Below this the rate is shown, not graded
  }),

  /** Observed median LOI divided by expected LOI. */
  loi: Object.freeze({
    watchRatioAbove: 1.25,
  }),

  /** A quota cell's completion lagging overall completion, in percentage points. */
  quota: Object.freeze({
    watchLagPoints: 20,
    atRiskLagPoints: 40,
  }),

  /** Net valid completes above target, as a percentage of target. */
  overDelivery: Object.freeze({
    tolerancePct: 5,
  }),
});

/** Unit of every threshold, so nobody has to guess whether "10" is a rate, a ratio or points. */
const THRESHOLD_UNITS = Object.freeze({
  'freshness.expectedUpdateIntervalHours': 'hours',
  'freshness.staleMultiplier': 'multiple of the expected update interval',
  'pace.lookbackHours': 'hours',
  'shortfall.criticalShareOfTarget': 'ratio of projected shortfall to target sample (0.1 = 10%)',
  'rejection.watchRatePct': 'percentage of gross completes',
  'rejection.atRiskRatePct': 'percentage of gross completes',
  'rejection.minGrossCompletes': 'gross completes (count)',
  'incidence.watchRatio': 'ratio of observed incidence to expected incidence (0.8 = 80% of expected)',
  'incidence.atRiskRatio': 'ratio of observed incidence to expected incidence',
  'incidence.minScreened': 'respondents in the denominator of the selected IR policy (count)',
  'loi.watchRatioAbove': 'ratio of observed median LOI to expected LOI (1.25 = 125% of expected)',
  'quota.watchLagPoints': 'percentage points behind overall completion',
  'quota.atRiskLagPoints': 'percentage points behind overall completion',
  'overDelivery.tolerancePct': 'percentage of target sample',
});

/** Incidence-rate policies. Policy B is only valid when the source establishes that over-quotas qualified. */
const INCIDENCE_POLICIES = Object.freeze({
  POLICY_A: Object.freeze({
    code: 'POLICY_A',
    label: 'Policy A',
    definition: 'Completes / (completes + screening terminates). Over-quotas, dropouts, technical failures and quality failures are excluded from both sides.',
    denominator: 'completes + screening terminates',
  }),
  POLICY_B: Object.freeze({
    code: 'POLICY_B',
    label: 'Policy B',
    definition: '(Completes + qualified over-quotas) / (completes + qualified over-quotas + screening terminates). Used only when the source establishes that the over-quota respondents qualified.',
    denominator: 'completes + qualified over-quotas + screening terminates',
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

/** Bounds a project-level override must respect: [min, max], inclusive. */
const OVERRIDE_BOUNDS = Object.freeze({
  'pace.lookbackHours': [1, 720],
  'shortfall.criticalShareOfTarget': [0.01, 1],
  'rejection.watchRatePct': [0.1, 100],
  'rejection.atRiskRatePct': [0.1, 100],
  'rejection.minGrossCompletes': [1, 100000],
  'incidence.watchRatio': [0.01, 1],
  'incidence.atRiskRatio': [0.01, 1],
  'incidence.minScreened': [1, 100000],
  'loi.watchRatioAbove': [1, 10],
  'quota.watchLagPoints': [1, 100],
  'quota.atRiskLagPoints': [1, 100],
});

/**
 * Checks a project's ruleOverrides object. Keys are "section.name", values are numbers within bounds.
 * @param {unknown} overrides
 * @returns {string[]} problems; empty when valid (null/undefined is valid: no overrides)
 */
function validateRuleOverrides(overrides) {
  if (overrides === null || overrides === undefined) return [];
  if (typeof overrides !== 'object' || Array.isArray(overrides)) return ['ruleOverrides must be an object of "section.name": number'];
  const problems = [];
  for (const [key, value] of Object.entries(overrides)) {
    const bounds = OVERRIDE_BOUNDS[key];
    if (!bounds) { problems.push(`ruleOverrides.${key} is not an overridable threshold`); continue; }
    if (typeof value !== 'number' || !Number.isFinite(value) || value < bounds[0] || value > bounds[1]) {
      problems.push(`ruleOverrides.${key} must be a number between ${bounds[0]} and ${bounds[1]} (${THRESHOLD_UNITS[key]})`);
    }
  }
  const merged = { ...flatten(RULES), ...overrides };
  if (merged['rejection.watchRatePct'] > merged['rejection.atRiskRatePct']) problems.push('ruleOverrides: rejection watch threshold must not exceed the at-risk threshold');
  if (merged['incidence.atRiskRatio'] > merged['incidence.watchRatio']) problems.push('ruleOverrides: incidence at-risk ratio must not exceed the watch ratio');
  if (merged['quota.watchLagPoints'] > merged['quota.atRiskLagPoints']) problems.push('ruleOverrides: quota watch lag must not exceed the at-risk lag');
  return problems;
}

function flatten(rules) {
  const flat = {};
  for (const [section, values] of Object.entries(rules)) {
    if (values && typeof values === 'object') for (const [name, value] of Object.entries(values)) flat[`${section}.${name}`] = value;
  }
  return flat;
}

/**
 * The rules that apply to one project: global defaults, then the project's own settings
 * (expected update interval, over-delivery tolerance) and its validated threshold overrides.
 * @param {any} [project]
 * @param {typeof RULES} [base]
 * @returns {typeof RULES & { overridden: string[] }}
 */
function resolveRules(project, base = RULES) {
  const resolved = {};
  for (const [section, values] of Object.entries(base)) {
    resolved[section] = values && typeof values === 'object' ? { ...values } : values;
  }
  const overridden = [];
  const set = (key, value) => {
    const [section, name] = key.split('.');
    if (resolved[section][name] !== value) overridden.push(key);
    resolved[section][name] = value;
  };
  if (project) {
    if (typeof project.expectedUpdateIntervalHours === 'number' && project.expectedUpdateIntervalHours > 0) {
      set('freshness.expectedUpdateIntervalHours', project.expectedUpdateIntervalHours);
    }
    if (typeof project.overDeliveryTolerancePct === 'number' && project.overDeliveryTolerancePct >= 0) {
      set('overDelivery.tolerancePct', project.overDeliveryTolerancePct);
    }
    if (project.ruleOverrides && validateRuleOverrides(project.ruleOverrides).length === 0) {
      for (const [key, value] of Object.entries(project.ruleOverrides)) set(key, value);
    }
  }
  resolved.overridden = overridden.sort();
  return resolved;
}

module.exports = {
  RULES, THRESHOLD_UNITS, INCIDENCE_POLICIES, RISK_LEVELS, RISK_LABELS, STAGES, OVERRIDE_BOUNDS,
  validateRuleOverrides, resolveRules,
};
