import { describe, expect, it } from 'vitest';
import calc from '../src/calculations.js';

describe('incidenceRate: Policy A = completes / (completes + screening terminates)', () => {
  it('calculates the rate and reports both sides of the fraction', () => {
    expect(calc.incidenceRate('POLICY_A', { completes: 75, terminates: 682 })).toEqual({
      policy: 'POLICY_A', pct: 9.9, numerator: 75, denominator: 757, reason: null,
    });
    expect(calc.incidenceRate('POLICY_A', { completes: 50, terminates: 50 }).pct).toBe(50);
    expect(calc.incidenceRate('POLICY_A', { completes: 10, terminates: 0 }).pct).toBe(100);
    expect(calc.incidenceRate('POLICY_A', { completes: 0, terminates: 40 })).toMatchObject({ pct: 0, numerator: 0, denominator: 40 });
  });
  it('leaves qualified over-quotas out of both sides', () => {
    const without = calc.incidenceRate('POLICY_A', { completes: 100, terminates: 300 });
    const withQualified = calc.incidenceRate('POLICY_A', { completes: 100, terminates: 300, qualifiedOverQuotas: 100 });
    expect(without.pct).toBe(25);
    expect(withQualified).toEqual(without);
  });
  it('is the figure candidateIncidencePct returns (the Phase 0 name)', () => {
    expect(calc.candidateIncidencePct(75, 682)).toBe(calc.incidenceRate('POLICY_A', { completes: 75, terminates: 682 }).pct);
  });
});

describe('incidenceRate: Policy B = (completes + qualified OQ) / (completes + qualified OQ + screening terminates)', () => {
  it('adds qualified over-quotas to both sides', () => {
    expect(calc.incidenceRate('POLICY_B', { completes: 100, terminates: 300, qualifiedOverQuotas: 100 })).toEqual({
      policy: 'POLICY_B', pct: 40, numerator: 200, denominator: 500, reason: null,
    });
  });
  it('matches the completed seed project QP-2608, and differs from Policy A on the same counts', () => {
    const counts = { completes: 530, terminates: 528, qualifiedOverQuotas: 22 };
    expect(calc.incidenceRate('POLICY_B', counts)).toMatchObject({ pct: 51.1, numerator: 552, denominator: 1080 });
    expect(calc.incidenceRate('POLICY_A', counts)).toMatchObject({ pct: 50.1, numerator: 530, denominator: 1058 });
  });
  it('is UNKNOWN, with the reason, when qualification is not established: never treated as zero, never a silent fall-back to Policy A', () => {
    for (const missing of [null, undefined]) {
      const result = calc.incidenceRate('POLICY_B', { completes: 100, terminates: 300, qualifiedOverQuotas: missing });
      expect(result).toEqual({ policy: 'POLICY_B', pct: null, numerator: null, denominator: null, reason: 'QUALIFIED_OVER_QUOTAS_NOT_ESTABLISHED' });
    }
    expect(calc.incidenceRate('POLICY_B', { completes: 100, terminates: 300 }).pct).toBeNull();
    expect(calc.incidenceRate('POLICY_A', { completes: 100, terminates: 300 }).pct).toBe(25);
  });
  it('treats an established zero as zero: then, and only then, it equals Policy A', () => {
    expect(calc.incidenceRate('POLICY_B', { completes: 100, terminates: 300, qualifiedOverQuotas: 0 })).toEqual({
      policy: 'POLICY_B', pct: 25, numerator: 100, denominator: 400, reason: null,
    });
  });
});

describe('incidenceRate: unknown and invalid inputs', () => {
  it.each(['POLICY_A', 'POLICY_B'])('%s: a zero denominator gives null, never a division by zero', (policy) => {
    const result = calc.incidenceRate(policy, { completes: 0, terminates: 0, qualifiedOverQuotas: 0 });
    expect(result).toEqual({ policy, pct: null, numerator: 0, denominator: 0, reason: 'NOBODY_SCREENED' });
    expect(Number.isNaN(result.pct)).toBe(false);
  });
  it.each(['POLICY_A', 'POLICY_B'])('%s: a missing count stays unknown and says which one', (policy) => {
    expect(calc.incidenceRate(policy, { completes: null, terminates: 10, qualifiedOverQuotas: 1 })).toMatchObject({ pct: null, reason: 'COMPLETES_NOT_REPORTED' });
    expect(calc.incidenceRate(policy, { completes: 10, terminates: undefined, qualifiedOverQuotas: 1 })).toMatchObject({ pct: null, reason: 'SCREENING_TERMINATES_NOT_REPORTED' });
    expect(calc.incidenceRate(policy, {})).toMatchObject({ pct: null, denominator: null, reason: 'COMPLETES_NOT_REPORTED' });
    expect(calc.incidenceRate(policy, undefined)).toMatchObject({ pct: null, reason: 'COMPLETES_NOT_REPORTED' });
  });
  it('rejects an unknown policy instead of guessing one', () => {
    for (const policy of ['POLICY_C', 'policy_a', '', null, undefined]) {
      expect(() => calc.incidenceRate(policy, { completes: 1, terminates: 1 })).toThrow(/POLICY_A or POLICY_B/);
    }
  });
  it.each([
    [{ completes: -1, terminates: 5 }],
    [{ completes: 5, terminates: -1 }],
    [{ completes: 5.5, terminates: 5 }],
    [{ completes: '5', terminates: 5 }],
    [{ completes: 5, terminates: NaN }],
  ])('rejects invalid counts %j', (counts) => {
    expect(() => calc.incidenceRate('POLICY_A', counts)).toThrow(calc.CalculationError);
  });
  it('rejects an invalid qualified over-quota count under Policy B', () => {
    expect(() => calc.incidenceRate('POLICY_B', { completes: 5, terminates: 5, qualifiedOverQuotas: -2 })).toThrow(calc.CalculationError);
    expect(() => calc.incidenceRate('POLICY_B', { completes: 5, terminates: 5, qualifiedOverQuotas: 1.5 })).toThrow(calc.CalculationError);
  });
});

describe('conversionRatePct: completes / starts, a different measure from incidence', () => {
  it('is completes over starts, one decimal', () => {
    expect(calc.conversionRatePct(655, 2040)).toBe(32.1);
    expect(calc.conversionRatePct(0, 100)).toBe(0);
    expect(calc.conversionRatePct(100, 100)).toBe(100);
  });
  it('is unknown without starts, and never divides by zero', () => {
    expect(calc.conversionRatePct(10, 0)).toBeNull();
    expect(calc.conversionRatePct(0, 0)).toBeNull();
    expect(calc.conversionRatePct(null, 100)).toBeNull();
    expect(calc.conversionRatePct(100, null)).toBeNull();
    expect(calc.conversionRatePct(100, undefined)).toBeNull();
  });
  it('rejects invalid counts', () => {
    expect(() => calc.conversionRatePct(-1, 10)).toThrow(calc.CalculationError);
    expect(() => calc.conversionRatePct(1, 10.5)).toThrow(calc.CalculationError);
  });
  it('is not the incidence rate on the same snapshot (QP-2601: 655 completes, 1204 terminates, 2040 starts)', () => {
    const incidence = calc.incidenceRate('POLICY_A', { completes: 655, terminates: 1204 }).pct;
    const conversion = calc.conversionRatePct(655, 2040);
    expect(incidence).toBe(35.2);
    expect(conversion).toBe(32.1);
    expect(incidence).not.toBe(conversion);
  });
});

describe('qualityPosition', () => {
  it('separates gross, confirmed rejected, pending review and net valid (QP-2605: 530 gross, 108 rejected, 26 pending)', () => {
    expect(calc.qualityPosition({ target: 600, gross: 530, rejected: 108, pendingReview: 26 })).toEqual({
      netValidCompletes: 422,
      outstandingSample: 178,
      replacementRequirement: 108,
      outstandingNotYetDelivered: 70,
      pendingReviewCompletes: 26,
      netValidIfAllPendingRejected: 396,
    });
  });
  it('does NOT deduct completes pending review from net valid or add them to outstanding', () => {
    const none = calc.qualityPosition({ target: 600, gross: 530, rejected: 108, pendingReview: 0 });
    const many = calc.qualityPosition({ target: 600, gross: 530, rejected: 108, pendingReview: 300 });
    const unknown = calc.qualityPosition({ target: 600, gross: 530, rejected: 108 });
    for (const position of [none, many, unknown]) {
      expect(position).toMatchObject({ netValidCompletes: 422, outstandingSample: 178, replacementRequirement: 108, outstandingNotYetDelivered: 70 });
    }
    expect(none.pendingReviewCompletes).toBe(0);
    expect(many.pendingReviewCompletes).toBe(300);
  });
  it('keeps unknown pending review as unknown, not zero', () => {
    for (const missing of [null, undefined]) {
      const position = calc.qualityPosition({ target: 600, gross: 530, rejected: 108, pendingReview: missing });
      expect(position.pendingReviewCompletes).toBeNull();
      expect(position.netValidIfAllPendingRejected).toBeNull();
    }
  });
  it('counts the replacement requirement inside the outstanding sample, never on top of it', () => {
    for (const [target, gross, rejected] of [[600, 530, 108], [1000, 655, 20], [100, 120, 30], [500, 530, 18], [200, 0, 0], [50, 40, 40]]) {
      const p = calc.qualityPosition({ target, gross, rejected });
      expect(p.replacementRequirement + p.outstandingNotYetDelivered, `${target}/${gross}/${rejected}`).toBe(p.outstandingSample);
      expect(p.replacementRequirement).toBeLessThanOrEqual(rejected);
      expect(p.replacementRequirement).toBeLessThanOrEqual(p.outstandingSample);
      expect(p.outstandingSample).toBe(Math.max(0, target - (gross - rejected)));
    }
  });
  it('caps the replacement requirement at the outstanding sample', () => {
    // 30 rejected, but only 10 are still needed to reach the target.
    expect(calc.qualityPosition({ target: 100, gross: 120, rejected: 30 })).toMatchObject({
      netValidCompletes: 90, outstandingSample: 10, replacementRequirement: 10, outstandingNotYetDelivered: 0,
    });
  });
  it('needs no replacement once the target is reached, and outstanding is never negative', () => {
    expect(calc.qualityPosition({ target: 500, gross: 530, rejected: 18 })).toMatchObject({
      netValidCompletes: 512, outstandingSample: 0, replacementRequirement: 0, outstandingNotYetDelivered: 0,
    });
    expect(calc.qualityPosition({ target: 10, gross: 5000, rejected: 0 }).outstandingSample).toBe(0);
  });
  it('has nothing to replace when nothing was rejected', () => {
    expect(calc.qualityPosition({ target: 200, gross: 80, rejected: 0 })).toMatchObject({
      netValidCompletes: 80, outstandingSample: 120, replacementRequirement: 0, outstandingNotYetDelivered: 120,
    });
  });
  it('never reports a negative "net valid if all pending were rejected"', () => {
    expect(calc.qualityPosition({ target: 100, gross: 10, rejected: 4, pendingReview: 6 }).netValidIfAllPendingRejected).toBe(0);
    expect(calc.qualityPosition({ target: 100, gross: 10, rejected: 4, pendingReview: 9 }).netValidIfAllPendingRejected).toBe(0);
  });
  it('stays unknown when gross or rejected is unknown, but still reports what was given', () => {
    expect(calc.qualityPosition({ target: 600, gross: null, rejected: 5, pendingReview: 7 })).toEqual({
      netValidCompletes: null, outstandingSample: null, replacementRequirement: null, outstandingNotYetDelivered: null,
      pendingReviewCompletes: 7, netValidIfAllPendingRejected: null,
    });
    expect(calc.qualityPosition({ target: 600, gross: 100, rejected: undefined }).netValidCompletes).toBeNull();
  });
  it('rejects an invalid target or an invalid pending count', () => {
    expect(() => calc.qualityPosition({ target: 0, gross: 1, rejected: 0 })).toThrow(calc.CalculationError);
    expect(() => calc.qualityPosition({ target: 100, gross: 10, rejected: 0, pendingReview: -1 })).toThrow(calc.CalculationError);
    expect(() => calc.qualityPosition({ target: 100, gross: 10, rejected: 0, pendingReview: 2.5 })).toThrow(calc.CalculationError);
  });
});

describe('overDeliveryAssessment', () => {
  it('allows delivery up to target x (1 + tolerance): 5% of 500 is 525', () => {
    expect(calc.overDeliveryAssessment(500, 512, 5)).toEqual({
      tolerancePct: 5, allowedMaximum: 525, overDelivery: 12, overDeliveryPct: 2.4, excessBeyondTolerance: 0, beyondTolerance: false,
    });
    expect(calc.overDeliveryAssessment(500, 525, 5)).toMatchObject({ overDelivery: 25, overDeliveryPct: 5, excessBeyondTolerance: 0, beyondTolerance: false });
  });
  it('flags, and keeps, delivery beyond the tolerance', () => {
    expect(calc.overDeliveryAssessment(500, 526, 5)).toEqual({
      tolerancePct: 5, allowedMaximum: 525, overDelivery: 26, overDeliveryPct: 5.2, excessBeyondTolerance: 1, beyondTolerance: true,
    });
  });
  it('is configurable: zero tolerance flags the first complete above target, 10% allows more', () => {
    expect(calc.overDeliveryAssessment(500, 500, 0)).toMatchObject({ allowedMaximum: 500, beyondTolerance: false });
    expect(calc.overDeliveryAssessment(500, 501, 0)).toMatchObject({ allowedMaximum: 500, excessBeyondTolerance: 1, beyondTolerance: true });
    expect(calc.overDeliveryAssessment(500, 540, 10)).toMatchObject({ allowedMaximum: 550, excessBeyondTolerance: 0, beyondTolerance: false });
    expect(calc.overDeliveryAssessment(500, 540, 5)).toMatchObject({ allowedMaximum: 525, excessBeyondTolerance: 15, beyondTolerance: true });
  });
  it('rounds the allowed maximum down to whole completes, without floating-point drift', () => {
    expect(calc.overDeliveryAssessment(333, 349, 5)).toMatchObject({ allowedMaximum: 349, beyondTolerance: false });
    expect(calc.overDeliveryAssessment(333, 350, 5)).toMatchObject({ allowedMaximum: 349, excessBeyondTolerance: 1, beyondTolerance: true });
    expect(calc.overDeliveryAssessment(1000, 0, 5).allowedMaximum).toBe(1050);
    expect(calc.overDeliveryAssessment(1200, 0, 5).allowedMaximum).toBe(1260);
    expect(calc.overDeliveryAssessment(700, 0, 5).allowedMaximum).toBe(735);
  });
  it('reports no over-delivery below target: never a negative number', () => {
    expect(calc.overDeliveryAssessment(500, 100, 5)).toMatchObject({ overDelivery: 0, overDeliveryPct: 0, excessBeyondTolerance: 0, beyondTolerance: false });
  });
  it('stays unknown when net valid is unknown', () => {
    expect(calc.overDeliveryAssessment(500, null, 5)).toEqual({
      tolerancePct: 5, allowedMaximum: 525, overDelivery: null, overDeliveryPct: null, excessBeyondTolerance: null, beyondTolerance: null,
    });
  });
  it.each([-1, NaN, Infinity, '5', null, undefined])('rejects tolerance %s', (tolerance) => {
    expect(() => calc.overDeliveryAssessment(500, 510, tolerance)).toThrow(calc.CalculationError);
  });
  it('rejects an invalid target', () => {
    expect(() => calc.overDeliveryAssessment(0, 10, 5)).toThrow(calc.CalculationError);
  });
});

describe('quotaGroupView', () => {
  const ageBand = {
    groupId: 'age-band', name: 'Age band', kind: 'MARGINAL', dimensions: ['Age band'], mutuallyExclusive: true, exhaustive: true,
    cells: [
      { cellId: 'A18_34', label: '18-34', attributes: { 'Age band': '18-34' }, target: 480, enforcement: 'HARD' },
      { cellId: 'A35_54', label: '35-54', attributes: { 'Age band': '35-54' }, target: 480, enforcement: 'HARD' },
      { cellId: 'A55P', label: '55+', attributes: { 'Age band': '55+' }, target: 240, enforcement: 'HARD' },
    ],
  };
  const metro = {
    groupId: 'metro', name: 'Metro minimum', kind: 'MARGINAL', dimensions: ['City tier'], mutuallyExclusive: true, exhaustive: false,
    cells: [{ cellId: 'METRO', label: 'Metro cities', attributes: { 'City tier': 'Metro cities' }, target: 700, enforcement: 'SOFT' }],
  };
  const interlocked = {
    groupId: 'gender-age', name: 'Gender x Age', kind: 'INTERLOCKED', dimensions: ['Gender', 'Age'], mutuallyExclusive: true, exhaustive: true,
    cells: [
      { cellId: 'F_18_44', label: 'Female, 18-44', attributes: { Gender: 'Female', Age: '18-44' }, target: 260 },
      { cellId: 'F_45P', label: 'Female, 45+', attributes: { Gender: 'Female', Age: '45+' }, target: 240 },
      { cellId: 'M_18_44', label: 'Male, 18-44', attributes: { Gender: 'Male', Age: '18-44' }, target: 260 },
      { cellId: 'M_45P', label: 'Male, 45+', attributes: { Gender: 'Male', Age: '45+' }, target: 240 },
    ],
  };
  // QP-2604 at its latest snapshot: 847 net valid of 1200 = 70.6%.
  const context = { projectTarget: 1200, projectNetValid: 847, overallCompletionPct: 70.6 };
  const completes = { A18_34: 400, A35_54: 345, A55P: 102 };
  const row = (c) => [c.cellId, c.netValidCompletes, c.remainingSample, c.completionPct, c.lagPoints];

  it('shows each cell of a marginal group with its completion and its lag behind the project', () => {
    const view = calc.quotaGroupView(ageBand, completes, context);
    expect(view.cells.map(row)).toEqual([
      ['A18_34', 400, 80, 83.3, -12.7],
      ['A35_54', 345, 135, 71.9, -1.3],
      ['A55P', 102, 138, 42.5, 28.1],
    ]);
    expect(view).toMatchObject({ groupId: 'age-band', name: 'Age band', kind: 'MARGINAL', dimensions: ['Age band'], cellsReported: 3, cellCount: 3 });
    expect(view.worstCell).toEqual({ cellId: 'A55P', label: '55+', lagPoints: 28.1, enforcement: 'HARD' });
  });
  it('keeps the registered group and cell IDs, labels and attributes unchanged (stable IDs)', () => {
    const view = calc.quotaGroupView(interlocked, { F_18_44: 168, F_45P: 154, M_18_44: 162, M_45P: 151 }, { projectTarget: 1000, projectNetValid: 635, overallCompletionPct: 63.5 });
    expect(view.groupId).toBe('gender-age');
    expect(view.kind).toBe('INTERLOCKED');
    expect(view.dimensions).toEqual(['Gender', 'Age']);
    expect(view.cells.map((c) => c.cellId)).toEqual(['F_18_44', 'F_45P', 'M_18_44', 'M_45P']);
    expect(view.cells[1]).toMatchObject({ label: 'Female, 45+', attributes: { Gender: 'Female', Age: '45+' }, target: 240 });
  });
  it('carries hard and soft enforcement, defaulting to HARD', () => {
    expect(calc.quotaGroupView(metro, { METRO: 520 }, context).cells[0].enforcement).toBe('SOFT');
    expect(calc.quotaGroupView(interlocked, {}, context).cells.every((c) => c.enforcement === 'HARD')).toBe(true);
  });
  it('reconciles a mutually exclusive AND exhaustive group with the project', () => {
    const view = calc.quotaGroupView(ageBand, completes, context);
    expect(view.reconciliation).toEqual({
      applicable: true, reason: null, targetsMatchProject: true, completesMatchProject: true, cellTargetTotal: 1200, cellCompletesTotal: 847,
    });
    expect(view.remainingSample).toBe(353);
  });
  it('reports a mismatch instead of hiding it', () => {
    const view = calc.quotaGroupView(ageBand, { ...completes, A55P: 101 }, context);
    expect(view.reconciliation).toMatchObject({ applicable: true, completesMatchProject: false, cellCompletesTotal: 846 });
    const wrongTarget = calc.quotaGroupView(ageBand, completes, { ...context, projectTarget: 1000 });
    expect(wrongTarget.reconciliation).toMatchObject({ targetsMatchProject: false, cellTargetTotal: 1200 });
  });
  it.each([
    ['not exhaustive', { exhaustive: false }],
    ['not mutually exclusive', { mutuallyExclusive: false }],
    ['neither', { mutuallyExclusive: false, exhaustive: false }],
    ['undeclared', { mutuallyExclusive: undefined, exhaustive: undefined }],
  ])('does not reconcile, or total, a group that is %s', (_label, flags) => {
    const view = calc.quotaGroupView({ ...ageBand, ...flags }, completes, context);
    expect(view.reconciliation).toEqual({
      applicable: false,
      reason: 'Group is not declared both mutually exclusive and exhaustive, so its cells are not reconciled with the project total.',
      targetsMatchProject: null, completesMatchProject: null, cellTargetTotal: null, cellCompletesTotal: null,
    });
    expect(view.remainingSample).toBeNull();
    // The individual cells are still shown.
    expect(view.cells.map((c) => c.netValidCompletes)).toEqual([400, 345, 102]);
  });
  it('does not reconcile the soft, non-exhaustive metro minimum of QP-2604', () => {
    const view = calc.quotaGroupView(metro, { METRO: 520 }, context);
    expect(view.cells.map(row)).toEqual([['METRO', 520, 180, 74.3, -3.7]]);
    expect(view.reconciliation.applicable).toBe(false);
    expect(view.remainingSample).toBeNull();
    expect(view.worstCell).toBeNull();
  });
  it('keeps an unreported cell unknown (not zero) and then makes no total', () => {
    const view = calc.quotaGroupView(ageBand, { A18_34: 400, A35_54: 345 }, context);
    expect(view.cells[2]).toMatchObject({ cellId: 'A55P', netValidCompletes: null, remainingSample: null, overDelivery: null, completionPct: null, lagPoints: null });
    expect(view.cellsReported).toBe(2);
    expect(view.reconciliation).toMatchObject({ applicable: true, targetsMatchProject: true, completesMatchProject: null, cellCompletesTotal: null });
    expect(view.remainingSample).toBeNull();
  });
  it('treats a reported zero as zero', () => {
    const view = calc.quotaGroupView(ageBand, { A18_34: 0, A35_54: 0, A55P: 0 }, { projectTarget: 1200, projectNetValid: 0, overallCompletionPct: 0 });
    expect(view.cells.map((c) => c.netValidCompletes)).toEqual([0, 0, 0]);
    expect(view.cells.map((c) => c.completionPct)).toEqual([0, 0, 0]);
    expect(view.reconciliation).toMatchObject({ completesMatchProject: true, cellCompletesTotal: 0 });
    expect(view.remainingSample).toBe(1200);
    expect(view.worstCell).toBeNull();
  });
  it('has no lag when the project completion at that time is unknown', () => {
    const view = calc.quotaGroupView(ageBand, completes, { projectTarget: 1200, projectNetValid: null, overallCompletionPct: null });
    expect(view.cells.map((c) => c.lagPoints)).toEqual([null, null, null]);
    expect(view.cells.map((c) => c.completionPct)).toEqual([83.3, 71.9, 42.5]);
    expect(view.reconciliation.completesMatchProject).toBeNull();
    expect(view.worstCell).toBeNull();
  });
  it('shows a full cell as over-delivered, never as negative remaining, and never as the worst cell', () => {
    const group = { ...ageBand, cells: [{ cellId: 'X', label: 'X', target: 100 }, { cellId: 'Y', label: 'Y', target: 100 }], exhaustive: false };
    const view = calc.quotaGroupView(group, { X: 110, Y: 20 }, { projectTarget: 500, projectNetValid: 300, overallCompletionPct: 60 });
    expect(view.cells[0]).toMatchObject({ remainingSample: 0, overDelivery: 10, completionPct: 110, lagPoints: -50 });
    expect(view.worstCell).toMatchObject({ cellId: 'Y', lagPoints: 40 });
  });
  it('handles no observations at all', () => {
    for (const none of [{}, null, undefined]) {
      const view = calc.quotaGroupView(ageBand, none, context);
      expect(view.cellsReported).toBe(0);
      expect(view.cells.every((c) => c.netValidCompletes === null)).toBe(true);
      expect(view.remainingSample).toBeNull();
    }
  });
  it('rejects an invalid cell count or cell target', () => {
    expect(() => calc.quotaGroupView(ageBand, { A18_34: -1 }, context)).toThrow(calc.CalculationError);
    expect(() => calc.quotaGroupView(ageBand, { A18_34: 1.5 }, context)).toThrow(calc.CalculationError);
    expect(() => calc.quotaGroupView({ ...ageBand, cells: [{ cellId: 'Z', label: 'Z', target: 0 }] }, {}, context)).toThrow(calc.CalculationError);
  });
});

describe('vendorMetrics', () => {
  it('derives the figures of one vendor observation (VN-101 on QP-2602)', () => {
    expect(calc.vendorMetrics({ grossCompletes: 314, rejectedCompletes: 10, starts: 1417, terminates: 994, allocatedCompletes: 500 }, 'POLICY_A')).toEqual({
      validCompletes: 304,
      rejectionRatePct: 3.2,
      conversionRatePct: 22.2,
      calculatedIncidencePct: 24,
      incidenceDenominator: 1308,
      incidenceUnavailableReason: null,
      allocationFilledPct: 60.8,
      allocationRemaining: 196,
    });
  });
  it('keeps traffic figures unknown for a vendor that reports completes only', () => {
    expect(calc.vendorMetrics({ grossCompletes: 262, rejectedCompletes: 8, starts: null, terminates: null, allocatedCompletes: 400 }, 'POLICY_A')).toEqual({
      validCompletes: 254,
      rejectionRatePct: 3.1,
      conversionRatePct: null,
      calculatedIncidencePct: null,
      incidenceDenominator: null,
      incidenceUnavailableReason: 'SCREENING_TERMINATES_NOT_REPORTED',
      allocationFilledPct: 63.5,
      allocationRemaining: 146,
    });
  });
  it('keeps valid completes unknown when rejections were not reported', () => {
    expect(calc.vendorMetrics({ grossCompletes: 100, rejectedCompletes: null, allocatedCompletes: 200 }, 'POLICY_A')).toMatchObject({
      validCompletes: null, rejectionRatePct: null, allocationFilledPct: null, allocationRemaining: null,
    });
  });
  it('has no allocation figures without an allocation, and never divides by a zero allocation', () => {
    expect(calc.vendorMetrics({ grossCompletes: 100, rejectedCompletes: 5 }, 'POLICY_A')).toMatchObject({ validCompletes: 95, allocationFilledPct: null, allocationRemaining: null });
    expect(calc.vendorMetrics({ grossCompletes: 100, rejectedCompletes: 5, allocatedCompletes: null }, 'POLICY_A')).toMatchObject({ allocationFilledPct: null, allocationRemaining: null });
    expect(calc.vendorMetrics({ grossCompletes: 100, rejectedCompletes: 5, allocatedCompletes: 0 }, 'POLICY_A')).toMatchObject({ allocationFilledPct: null, allocationRemaining: 0 });
  });
  it('shows an over-filled allocation above 100% with nothing remaining', () => {
    expect(calc.vendorMetrics({ grossCompletes: 125, rejectedCompletes: 5, allocatedCompletes: 100 }, 'POLICY_A')).toMatchObject({ allocationFilledPct: 120, allocationRemaining: 0 });
  });
  it('applies the project incidence policy, and Policy B stays unknown without qualified over-quotas', () => {
    const obs = { grossCompletes: 100, rejectedCompletes: 0, terminates: 300, starts: 500 };
    expect(calc.vendorMetrics(obs, 'POLICY_A').calculatedIncidencePct).toBe(25);
    expect(calc.vendorMetrics(obs, 'POLICY_B')).toMatchObject({ calculatedIncidencePct: null, incidenceUnavailableReason: 'QUALIFIED_OVER_QUOTAS_NOT_ESTABLISHED' });
    expect(calc.vendorMetrics({ ...obs, qualifiedOverQuotas: 100 }, 'POLICY_B')).toMatchObject({ calculatedIncidencePct: 40, incidenceDenominator: 500 });
  });
});

describe('commitmentSummary', () => {
  const seedCommitments = [
    { status: 'CONFIRMED', additionalValidCompletes: 120 },
    { status: 'UNCONFIRMED', additionalValidCompletes: 80 },
    { status: 'UNKNOWN', additionalValidCompletes: null },
  ];
  it('keeps confirmed, unconfirmed and unknown capacity apart (QP-2602)', () => {
    expect(calc.commitmentSummary(seedCommitments)).toEqual({
      confirmedAdditionalCompletes: 120,
      unconfirmedAdditionalCompletes: 80,
      confirmedCount: 1,
      unconfirmedCount: 1,
      unknownCount: 1,
      declinedCount: 0,
    });
  });
  it('never offers a merged total', () => {
    const summary = calc.commitmentSummary(seedCommitments);
    expect(Object.values(summary)).not.toContain(200);
    expect(Object.keys(summary).some((key) => /total/i.test(key))).toBe(false);
  });
  it('adds up several commitments of the same firmness only', () => {
    const summary = calc.commitmentSummary([
      { status: 'CONFIRMED', additionalValidCompletes: 60 },
      { status: 'CONFIRMED', additionalValidCompletes: 40 },
      { status: 'UNCONFIRMED', additionalValidCompletes: 15 },
      { status: 'DECLINED', additionalValidCompletes: null },
    ]);
    expect(summary).toMatchObject({ confirmedAdditionalCompletes: 100, confirmedCount: 2, unconfirmedAdditionalCompletes: 15, unconfirmedCount: 1, unknownCount: 0, declinedCount: 1 });
  });
  it('counts an unconfirmed estimate with no number as unknown capacity, not as zero completes of capacity', () => {
    const summary = calc.commitmentSummary([{ status: 'UNCONFIRMED', additionalValidCompletes: null }]);
    expect(summary).toMatchObject({ unconfirmedAdditionalCompletes: 0, unconfirmedCount: 1, unknownCount: 1 });
  });
  it('does not count a declined vendor as unknown capacity, or a declined number as capacity', () => {
    const summary = calc.commitmentSummary([{ status: 'DECLINED', additionalValidCompletes: null }, { status: 'DECLINED', additionalValidCompletes: 50 }]);
    expect(summary).toEqual({
      confirmedAdditionalCompletes: 0, unconfirmedAdditionalCompletes: 0, confirmedCount: 0, unconfirmedCount: 0, unknownCount: 0, declinedCount: 2,
    });
  });
  it('is all zeros for no commitments', () => {
    expect(calc.commitmentSummary([])).toEqual({
      confirmedAdditionalCompletes: 0, unconfirmedAdditionalCompletes: 0, confirmedCount: 0, unconfirmedCount: 0, unknownCount: 0, declinedCount: 0,
    });
  });
  it('rejects an invalid count', () => {
    expect(() => calc.commitmentSummary([{ status: 'CONFIRMED', additionalValidCompletes: -5 }])).toThrow(calc.CalculationError);
  });
});
