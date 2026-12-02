import { describe, expect, it } from 'vitest';
import rulesModule from '../src/rules.js';

const { RULES, THRESHOLD_UNITS, INCIDENCE_POLICIES, OVERRIDE_BOUNDS, RISK_LEVELS, RISK_LABELS, STAGES, validateRuleOverrides, resolveRules } = rulesModule;

/** Every "section.name" threshold key of a rules object. */
const thresholdKeys = (rules) => Object.entries(rules)
  .filter(([, values]) => values && typeof values === 'object')
  .flatMap(([section, values]) => Object.keys(values).map((name) => `${section}.${name}`));

describe('RULES (Phase 1 provisional defaults)', () => {
  it('carries the Phase 1 rules version', () => {
    expect(RULES.version).toBe('phase1-provisional-1');
  });

  it('holds the approved provisional thresholds', () => {
    expect(RULES.freshness).toEqual({ expectedUpdateIntervalHours: 24, staleMultiplier: 2 });
    expect(RULES.pace).toEqual({ lookbackHours: 72 });
    expect(RULES.shortfall).toEqual({ criticalShareOfTarget: 0.1 });
    expect(RULES.rejection).toEqual({ watchRatePct: 5, atRiskRatePct: 10, minGrossCompletes: 30 });
    expect(RULES.incidence).toEqual({ watchRatio: 0.8, atRiskRatio: 0.6, minScreened: 50 });
    expect(RULES.loi).toEqual({ watchRatioAbove: 1.25 });
    expect(RULES.quota).toEqual({ watchLagPoints: 20, atRiskLagPoints: 40 });
    expect(RULES.overDelivery).toEqual({ tolerancePct: 5 });
  });

  it('cannot be changed at run time', () => {
    expect(Object.isFrozen(RULES)).toBe(true);
    for (const section of ['freshness', 'pace', 'shortfall', 'rejection', 'incidence', 'loi', 'quota', 'overDelivery']) {
      expect(Object.isFrozen(RULES[section])).toBe(true);
    }
    expect(() => { 'use strict'; RULES.rejection.minGrossCompletes = 1; }).toThrow(TypeError);
    expect(RULES.rejection.minGrossCompletes).toBe(30);
  });

  it('declares a unit for every threshold, and no unit for a threshold that does not exist', () => {
    expect(Object.keys(THRESHOLD_UNITS).sort()).toEqual(thresholdKeys(RULES).sort());
    for (const unit of Object.values(THRESHOLD_UNITS)) expect(unit.trim().length).toBeGreaterThan(0);
    expect(THRESHOLD_UNITS['rejection.minGrossCompletes']).toBe('gross completes (count)');
    expect(THRESHOLD_UNITS['rejection.atRiskRatePct']).toBe('percentage of gross completes');
    expect(THRESHOLD_UNITS['quota.watchLagPoints']).toBe('percentage points behind overall completion');
  });

  it('orders watch thresholds before at-risk thresholds', () => {
    expect(RULES.rejection.watchRatePct).toBeLessThan(RULES.rejection.atRiskRatePct);
    expect(RULES.incidence.atRiskRatio).toBeLessThan(RULES.incidence.watchRatio);
    expect(RULES.quota.watchLagPoints).toBeLessThan(RULES.quota.atRiskLagPoints);
  });

  it('lists risk levels most urgent first, each with a label, and the three fieldwork stages in order', () => {
    expect(RISK_LEVELS).toEqual(['CRITICAL', 'AT_RISK', 'INSUFFICIENT_DATA', 'SOFT_LAUNCH_REVIEW', 'WATCH', 'ON_TRACK', 'COMPLETED']);
    expect(Object.keys(RISK_LABELS).sort()).toEqual([...RISK_LEVELS].sort());
    expect(STAGES).toEqual(['SOFT_LAUNCH', 'FULL_LAUNCH', 'COMPLETED']);
  });
});

describe('INCIDENCE_POLICIES', () => {
  it('defines exactly Policy A and Policy B', () => {
    expect(Object.keys(INCIDENCE_POLICIES)).toEqual(['POLICY_A', 'POLICY_B']);
    expect(INCIDENCE_POLICIES.POLICY_A).toMatchObject({ code: 'POLICY_A', label: 'Policy A', denominator: 'completes + screening terminates' });
    expect(INCIDENCE_POLICIES.POLICY_B).toMatchObject({ code: 'POLICY_B', label: 'Policy B', denominator: 'completes + qualified over-quotas + screening terminates' });
  });
  it('states in Policy B that qualification must be established by the source', () => {
    expect(INCIDENCE_POLICIES.POLICY_B.definition).toMatch(/only when the source establishes/i);
    expect(INCIDENCE_POLICIES.POLICY_A.definition).toMatch(/Over-quotas, dropouts, technical failures and quality failures are excluded/);
  });
});

describe('OVERRIDE_BOUNDS', () => {
  it('only bounds thresholds that exist, with min <= default <= max', () => {
    for (const [key, [min, max]] of Object.entries(OVERRIDE_BOUNDS)) {
      const [section, name] = key.split('.');
      expect(RULES[section][name], key).toBeTypeOf('number');
      expect(min, key).toBeLessThanOrEqual(RULES[section][name]);
      expect(max, key).toBeGreaterThanOrEqual(RULES[section][name]);
      expect(THRESHOLD_UNITS[key], key).toBeTypeOf('string');
    }
  });
  it('does not let a threshold override change freshness or over-delivery (those are project settings)', () => {
    expect(Object.keys(OVERRIDE_BOUNDS).some((key) => key.startsWith('freshness.') || key.startsWith('overDelivery.'))).toBe(false);
  });
});

describe('validateRuleOverrides', () => {
  it('accepts no overrides', () => {
    expect(validateRuleOverrides(null)).toEqual([]);
    expect(validateRuleOverrides(undefined)).toEqual([]);
    expect(validateRuleOverrides({})).toEqual([]);
  });
  it('accepts values on the bounds', () => {
    expect(validateRuleOverrides({ 'rejection.minGrossCompletes': 1 })).toEqual([]);
    expect(validateRuleOverrides({ 'rejection.minGrossCompletes': 100000 })).toEqual([]);
    expect(validateRuleOverrides({ 'pace.lookbackHours': 720, 'incidence.minScreened': 1 })).toEqual([]);
  });
  it.each([['a string', 'rules'], ['an array', [5]], ['a number', 5]])('rejects %s instead of an object', (_label, value) => {
    expect(validateRuleOverrides(value)).toEqual(['ruleOverrides must be an object of "section.name": number']);
  });
  it('rejects a key that is not an overridable threshold', () => {
    expect(validateRuleOverrides({ 'rejection.madeUp': 5 })).toEqual(['ruleOverrides.rejection.madeUp is not an overridable threshold']);
    expect(validateRuleOverrides({ 'freshness.staleMultiplier': 3 })).toEqual(['ruleOverrides.freshness.staleMultiplier is not an overridable threshold']);
    expect(validateRuleOverrides({ version: 1 })).toEqual(['ruleOverrides.version is not an overridable threshold']);
  });
  it.each([
    ['rejection.atRiskRatePct', 0],
    ['rejection.atRiskRatePct', 100.1],
    ['rejection.minGrossCompletes', 0],
    ['incidence.minScreened', 100001],
    ['incidence.watchRatio', 1.5],
    ['loi.watchRatioAbove', 0.9],
    ['pace.lookbackHours', 721],
    ['quota.atRiskLagPoints', 101],
  ])('rejects %s = %s as out of bounds, naming the unit', (key, value) => {
    const [min, max] = OVERRIDE_BOUNDS[key];
    expect(validateRuleOverrides({ [key]: value })).toContain(`ruleOverrides.${key} must be a number between ${min} and ${max} (${THRESHOLD_UNITS[key]})`);
  });
  it.each([['text', '8'], ['NaN', NaN], ['Infinity', Infinity], ['null', null], ['a boolean', true]])('rejects %s as a value', (_label, value) => {
    expect(validateRuleOverrides({ 'rejection.atRiskRatePct': value }).join(' ')).toMatch(/rejection\.atRiskRatePct must be a number between/);
  });
  it('rejects overrides that would put watch above at-risk', () => {
    expect(validateRuleOverrides({ 'rejection.watchRatePct': 12 })).toEqual(['ruleOverrides: rejection watch threshold must not exceed the at-risk threshold']);
    expect(validateRuleOverrides({ 'rejection.atRiskRatePct': 4 })).toEqual(['ruleOverrides: rejection watch threshold must not exceed the at-risk threshold']);
    expect(validateRuleOverrides({ 'incidence.atRiskRatio': 0.9 })).toEqual(['ruleOverrides: incidence at-risk ratio must not exceed the watch ratio']);
    expect(validateRuleOverrides({ 'quota.watchLagPoints': 50 })).toEqual(['ruleOverrides: quota watch lag must not exceed the at-risk lag']);
  });
  it('accepts a consistent pair that would be inconsistent one at a time', () => {
    expect(validateRuleOverrides({ 'rejection.watchRatePct': 12, 'rejection.atRiskRatePct': 20 })).toEqual([]);
    expect(validateRuleOverrides({ 'quota.watchLagPoints': 50, 'quota.atRiskLagPoints': 60 })).toEqual([]);
  });
  it('reports every problem, not just the first', () => {
    expect(validateRuleOverrides({ 'rejection.madeUp': 1, 'incidence.minScreened': -1 })).toHaveLength(2);
  });
});

describe('resolveRules', () => {
  it('returns the global defaults, with nothing overridden, when there is no project', () => {
    const rules = resolveRules();
    expect(rules.version).toBe(RULES.version);
    expect(rules.overridden).toEqual([]);
    for (const key of thresholdKeys(RULES)) {
      const [section, name] = key.split('.');
      expect(rules[section][name], key).toBe(RULES[section][name]);
    }
  });
  it('applies the project\'s expected update interval', () => {
    const rules = resolveRules({ expectedUpdateIntervalHours: 8 });
    expect(rules.freshness).toEqual({ expectedUpdateIntervalHours: 8, staleMultiplier: 2 });
    expect(rules.overridden).toEqual(['freshness.expectedUpdateIntervalHours']);
  });
  it('applies the project\'s over-delivery tolerance, including zero', () => {
    expect(resolveRules({ overDeliveryTolerancePct: 10 }).overDelivery.tolerancePct).toBe(10);
    const strict = resolveRules({ overDeliveryTolerancePct: 0 });
    expect(strict.overDelivery.tolerancePct).toBe(0);
    expect(strict.overridden).toEqual(['overDelivery.tolerancePct']);
  });
  it('does not list a project setting that equals the default as overridden', () => {
    expect(resolveRules({ expectedUpdateIntervalHours: 24, overDeliveryTolerancePct: 5 }).overridden).toEqual([]);
  });
  it('ignores an unusable interval or tolerance and keeps the default', () => {
    for (const bad of [0, -8, null, undefined, '8', NaN]) {
      expect(resolveRules({ expectedUpdateIntervalHours: bad }).freshness.expectedUpdateIntervalHours).toBe(24);
    }
    for (const bad of [-1, null, undefined, '10']) {
      expect(resolveRules({ overDeliveryTolerancePct: bad }).overDelivery.tolerancePct).toBe(5);
    }
  });
  it('applies valid threshold overrides and lists them in a stable order', () => {
    const rules = resolveRules({ ruleOverrides: { 'rejection.atRiskRatePct': 8, 'incidence.minScreened': 100 } });
    expect(rules.rejection).toEqual({ watchRatePct: 5, atRiskRatePct: 8, minGrossCompletes: 30 });
    expect(rules.incidence.minScreened).toBe(100);
    expect(rules.overridden).toEqual(['incidence.minScreened', 'rejection.atRiskRatePct']);
  });
  it('applies none of a project\'s overrides when any one of them is invalid', () => {
    const rules = resolveRules({ ruleOverrides: { 'rejection.atRiskRatePct': 8, 'incidence.minScreened': 0 } });
    expect(rules.rejection.atRiskRatePct).toBe(10);
    expect(rules.incidence.minScreened).toBe(50);
    expect(rules.overridden).toEqual([]);
  });
  it('never changes the global rules or the base it was given', () => {
    const before = JSON.stringify(RULES);
    const rules = resolveRules({ expectedUpdateIntervalHours: 8, overDeliveryTolerancePct: 0, ruleOverrides: { 'pace.lookbackHours': 24 } });
    rules.rejection.minGrossCompletes = 1;
    expect(JSON.stringify(RULES)).toBe(before);
    expect(resolveRules().rejection.minGrossCompletes).toBe(30);
  });
  it('resolves on top of a custom base', () => {
    const base = { ...RULES, pace: { lookbackHours: 48 } };
    const rules = resolveRules({ ruleOverrides: { 'rejection.minGrossCompletes': 10 } }, base);
    expect(rules.pace.lookbackHours).toBe(48);
    expect(rules.rejection.minGrossCompletes).toBe(10);
    expect(base.rejection.minGrossCompletes).toBe(30);
  });
});
