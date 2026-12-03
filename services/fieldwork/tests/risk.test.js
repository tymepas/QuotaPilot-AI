import { describe, expect, it } from 'vitest';
import calc from '../src/calculations.js';
import rulesModule from '../src/rules.js';

const { RULES, resolveRules, RISK_LEVELS } = rulesModule;

/** A healthy full-launch project: nothing fires. Each test changes only what it is about. */
const base = {
  stage: 'FULL_LAUNCH', target: 1000, netValid: 600, remaining: 400, deadlinePassed: false,
  freshnessStatus: 'FRESH', freshnessAgeHours: 2, requiredPerDay: 50, observedPerDay: 80, projectedShortfall: 0,
  grossCompletes: 620, rejectionRatePct: 3.2, recentIncidenceRatio: 1, recentScreened: 500, loiRatio: 1, worstQuotaCell: null,
};
const classify = (overrides = {}, rules = RULES) => calc.classifyRisk({ ...base, ...overrides }, rules);
const codes = (result) => result.reasons.map((r) => r.code);
const reason = (result, code) => result.reasons.find((r) => r.code === code);
const SEVERITY_TO_LEVEL = { CRITICAL: 'CRITICAL', AT_RISK: 'AT_RISK', WATCH: 'WATCH' };

describe('classifyRisk: minimum volume for the rejection rate (30 gross completes)', () => {
  it('grades the rejection rate from exactly 30 gross completes', () => {
    expect(codes(classify({ grossCompletes: 30, rejectionRatePct: 12 }))).toContain('HIGH_REJECTION_RATE');
    expect(classify({ grossCompletes: 30, rejectionRatePct: 12 }).level).toBe('AT_RISK');
    expect(codes(classify({ grossCompletes: 30, rejectionRatePct: 6 }))).toContain('ELEVATED_REJECTION_RATE');
    expect(classify({ grossCompletes: 30, rejectionRatePct: 6 }).level).toBe('WATCH');
  });
  it('shows, but does not grade, a high rate on 29 gross completes', () => {
    const result = classify({ grossCompletes: 29, rejectionRatePct: 24.1 });
    expect(codes(result)).toEqual(['REJECTION_RATE_BELOW_MINIMUM_VOLUME', 'PACE_SUFFICIENT']);
    expect(codes(result)).not.toContain('HIGH_REJECTION_RATE');
    expect(codes(result)).not.toContain('ELEVATED_REJECTION_RATE');
    expect(result.level).toBe('ON_TRACK');
    expect(reason(result, 'REJECTION_RATE_BELOW_MINIMUM_VOLUME')).toEqual({
      code: 'REJECTION_RATE_BELOW_MINIMUM_VOLUME',
      severity: 'INFO',
      message: 'Rejection rate is 24.1% on 29 gross completes, below the 30 needed before it is graded.',
      provisional: true,
      evidence: { metric: 'rejectionRatePct', observed: 24.1, threshold: 5, unit: 'percentage of gross completes', denominator: 29, minimumDenominator: 30 },
    });
  });
  it('says nothing about a low rate on a low volume', () => {
    expect(codes(classify({ grossCompletes: 12, rejectionRatePct: 4.9 }))).toEqual(['PACE_SUFFICIENT']);
  });
  it('says nothing when the rate is unknown', () => {
    expect(codes(classify({ grossCompletes: 0, rejectionRatePct: null }))).toEqual(['PACE_SUFFICIENT']);
    expect(codes(classify({ grossCompletes: null, rejectionRatePct: null }))).toEqual(['PACE_SUFFICIENT']);
  });
});

describe('classifyRisk: minimum volume for incidence (50 screened)', () => {
  it('grades incidence from exactly 50 screened', () => {
    expect(codes(classify({ recentIncidenceRatio: 0.5, recentScreened: 50 }))).toContain('INCIDENCE_WELL_BELOW_EXPECTED');
    expect(codes(classify({ recentIncidenceRatio: 0.7, recentScreened: 50 }))).toContain('INCIDENCE_BELOW_EXPECTED');
  });
  it('shows, but does not grade, low incidence on 49 screened', () => {
    const result = classify({ recentIncidenceRatio: 0.5, recentScreened: 49 });
    expect(codes(result)).toEqual(['INCIDENCE_BELOW_MINIMUM_VOLUME', 'PACE_SUFFICIENT']);
    expect(result.level).toBe('ON_TRACK');
    expect(reason(result, 'INCIDENCE_BELOW_MINIMUM_VOLUME')).toEqual({
      code: 'INCIDENCE_BELOW_MINIMUM_VOLUME',
      severity: 'INFO',
      message: 'Recent incidence (Policy A) is 50% of expected on 49 screened, below the 50 needed before it is graded.',
      provisional: true,
      evidence: {
        metric: 'incidenceRatioToExpected', observed: 0.5, threshold: 0.8, unit: 'ratio of observed to expected incidence',
        policy: 'Policy A', denominator: 49, minimumDenominator: 50,
      },
    });
  });
  it('says nothing about incidence at or above the watch ratio on a low volume', () => {
    expect(codes(classify({ recentIncidenceRatio: 0.8, recentScreened: 10 }))).toEqual(['PACE_SUFFICIENT']);
  });
  it('applies the ratio thresholds at their edges: below 0.8 is watch, below 0.6 is at risk', () => {
    expect(codes(classify({ recentIncidenceRatio: 0.8 }))).toEqual(['PACE_SUFFICIENT']);
    expect(codes(classify({ recentIncidenceRatio: 0.79 }))).toEqual(['INCIDENCE_BELOW_EXPECTED']);
    expect(codes(classify({ recentIncidenceRatio: 0.6 }))).toEqual(['INCIDENCE_BELOW_EXPECTED']);
    expect(codes(classify({ recentIncidenceRatio: 0.59 }))).toEqual(['INCIDENCE_WELL_BELOW_EXPECTED']);
  });
  it('names the incidence policy in the message and the evidence', () => {
    const a = reason(classify({ recentIncidenceRatio: 0.5 }), 'INCIDENCE_WELL_BELOW_EXPECTED');
    expect(a.message).toBe('Recent incidence (Policy A) is 50% of the expected incidence.');
    expect(a.evidence).toEqual({
      metric: 'incidenceRatioToExpected', observed: 0.5, threshold: 0.6, unit: 'ratio of observed to expected incidence',
      policy: 'Policy A', denominator: 500, minimumDenominator: 50,
    });
    const b = reason(classify({ recentIncidenceRatio: 0.66, incidencePolicyLabel: 'Policy B' }), 'INCIDENCE_BELOW_EXPECTED');
    expect(b.message).toBe('Recent incidence (Policy B) is 66% of the expected incidence.');
    expect(b.evidence).toMatchObject({ policy: 'Policy B', threshold: 0.8 });
  });
});

describe('classifyRisk: source-reported incidence stays separate from calculated incidence', () => {
  const noCounts = { recentIncidenceRatio: null, recentScreened: null };
  it('is used only when no calculated incidence exists, and then at WATCH at most', () => {
    const result = classify({ ...noCounts, sourceReportedIncidenceRatio: 0.3 });
    expect(codes(result)).toEqual(['SOURCE_REPORTED_INCIDENCE_BELOW_EXPECTED']);
    expect(result.level).toBe('WATCH');
    expect(reason(result, 'SOURCE_REPORTED_INCIDENCE_BELOW_EXPECTED')).toEqual({
      code: 'SOURCE_REPORTED_INCIDENCE_BELOW_EXPECTED',
      severity: 'WATCH',
      message: 'Source-reported incidence is 30% of the expected incidence; the underlying counts were not provided.',
      provisional: true,
      evidence: { metric: 'sourceReportedIncidenceRatioToExpected', observed: 0.3, threshold: 0.8, unit: 'ratio of observed to expected incidence', denominator: null },
    });
  });
  it('does not fire when the source-reported rate is in line with expectation, or absent', () => {
    expect(codes(classify({ ...noCounts, sourceReportedIncidenceRatio: 0.8 }))).toEqual(['PACE_SUFFICIENT']);
    expect(codes(classify({ ...noCounts, sourceReportedIncidenceRatio: null }))).toEqual(['PACE_SUFFICIENT']);
    expect(codes(classify(noCounts))).toEqual(['PACE_SUFFICIENT']);
  });
  it('never overrides or supplements a calculated incidence', () => {
    expect(codes(classify({ recentIncidenceRatio: 1, recentScreened: 500, sourceReportedIncidenceRatio: 0.2 }))).toEqual(['PACE_SUFFICIENT']);
    expect(codes(classify({ recentIncidenceRatio: 0.5, recentScreened: 500, sourceReportedIncidenceRatio: 1 }))).toEqual(['INCIDENCE_WELL_BELOW_EXPECTED']);
    expect(codes(classify({ recentIncidenceRatio: 0.5, recentScreened: 10, sourceReportedIncidenceRatio: 0.2 }))).toEqual(['INCIDENCE_BELOW_MINIMUM_VOLUME', 'PACE_SUFFICIENT']);
  });
});

describe('classifyRisk: evidence on every reason that fires', () => {
  it('gives the rejection rate with its threshold, unit and denominator', () => {
    expect(reason(classify({ rejectionRatePct: 12 }), 'HIGH_REJECTION_RATE')).toEqual({
      code: 'HIGH_REJECTION_RATE',
      severity: 'AT_RISK',
      message: 'Rejection rate is 12% of gross completes (at-risk threshold 10%).',
      provisional: true,
      evidence: { metric: 'rejectionRatePct', observed: 12, threshold: 10, unit: 'percentage of gross completes', denominator: 620, minimumDenominator: 30 },
    });
    expect(reason(classify({ rejectionRatePct: 5 }), 'ELEVATED_REJECTION_RATE')).toMatchObject({
      severity: 'WATCH',
      message: 'Rejection rate is 5% of gross completes (watch threshold 5%).',
      evidence: { observed: 5, threshold: 5, denominator: 620 },
    });
  });
  it('gives the LOI ratio with its threshold; exactly 1.25 does not fire', () => {
    expect(codes(classify({ loiRatio: 1.25 }))).toEqual(['PACE_SUFFICIENT']);
    expect(reason(classify({ loiRatio: 1.26 }), 'LOI_ABOVE_EXPECTED')).toEqual({
      code: 'LOI_ABOVE_EXPECTED',
      severity: 'WATCH',
      message: 'Observed median LOI is 126% of the expected LOI.',
      provisional: true,
      evidence: { metric: 'loiRatioToExpected', observed: 1.26, threshold: 1.25, unit: 'ratio of observed to expected LOI' },
    });
  });
  it('gives the lagging quota cell with its group', () => {
    expect(codes(classify({ worstQuotaCell: { label: '55+', lagPoints: 19.9 } }))).toEqual(['PACE_SUFFICIENT']);
    expect(reason(classify({ worstQuotaCell: { label: '55+', lagPoints: 28.1, groupName: 'Age band' } }), 'QUOTA_CELL_LAGGING')).toEqual({
      code: 'QUOTA_CELL_LAGGING',
      severity: 'WATCH',
      message: 'Quota cell "55+" is 28.1 points behind overall completion.',
      provisional: true,
      evidence: { metric: 'quotaCellLagPoints', observed: 28.1, threshold: 20, unit: 'percentage points behind overall completion', cell: '55+', group: 'Age band' },
    });
    expect(reason(classify({ worstQuotaCell: { label: '55+', lagPoints: 40 } }), 'QUOTA_CELL_FAR_BEHIND')).toMatchObject({
      severity: 'AT_RISK', evidence: { observed: 40, threshold: 40, cell: '55+', group: null },
    });
  });
  it('gives the projected shortfall as an illustrative share of target', () => {
    const major = reason(classify({ observedPerDay: 40.3, requiredPerDay: 139.3, projectedShortfall: 231, target: 800 }), 'PROJECTED_SHORTFALL_MAJOR');
    expect(major).toEqual({
      code: 'PROJECTED_SHORTFALL_MAJOR',
      severity: 'CRITICAL',
      message: 'Baseline projection is 231 completes short at the deadline (28.9% of target) at the recent pace of 40.3/day against 139.3/day required.',
      provisional: true,
      evidence: {
        metric: 'projectedShortfallShareOfTarget', observed: 0.289, threshold: 0.1, unit: 'ratio of projected shortfall to target sample',
        projectedShortfall: 231, observedPerDay: 40.3, requiredPerDay: 139.3, illustrative: true,
      },
    });
    const minor = reason(classify({ observedPerDay: 45, projectedShortfall: 99 }), 'PROJECTED_SHORTFALL');
    expect(minor).toMatchObject({ severity: 'AT_RISK', evidence: { observed: 0.099, threshold: 0.1, illustrative: true } });
  });
  it('treats a shortfall of exactly 10% of target as critical', () => {
    expect(codes(classify({ observedPerDay: 20, projectedShortfall: 100 }))).toEqual(['PROJECTED_SHORTFALL_MAJOR']);
    expect(codes(classify({ observedPerDay: 20, projectedShortfall: 99 }))).toEqual(['PROJECTED_SHORTFALL']);
  });
  it('gives the pace for no net progress and for sufficient pace', () => {
    expect(reason(classify({ observedPerDay: -5, projectedShortfall: 420 }), 'NO_NET_PROGRESS')).toEqual({
      code: 'NO_NET_PROGRESS',
      severity: 'CRITICAL',
      message: 'Recent net delivery pace is -5 per day with 400 completes outstanding.',
      provisional: false,
      evidence: { metric: 'observedNetPacePerDay', observed: -5, threshold: 0, unit: 'net valid completes per day' },
    });
    expect(reason(classify(), 'PACE_SUFFICIENT')).toEqual({
      code: 'PACE_SUFFICIENT',
      severity: 'INFO',
      message: 'Recent pace of 80/day meets the 50/day required; no rule fired.',
      provisional: false,
      evidence: { metric: 'observedNetPacePerDay', observed: 80, threshold: 50, unit: 'net valid completes per day' },
    });
  });
  it('gives the outstanding sample when the deadline has passed', () => {
    expect(reason(classify({ deadlinePassed: true, requiredPerDay: null }), 'DEADLINE_PASSED')).toEqual({
      code: 'DEADLINE_PASSED',
      severity: 'CRITICAL',
      message: 'Fieldwork deadline has passed with 400 completes outstanding.',
      provisional: false,
      evidence: { metric: 'outstandingSample', observed: 400, unit: 'net valid completes' },
    });
  });
  it('gives every graded reason a metric, an observed value and a unit, across many inputs', () => {
    const inputs = [
      { rejectionRatePct: 12 }, { rejectionRatePct: 6 }, { recentIncidenceRatio: 0.5 }, { recentIncidenceRatio: 0.7 }, { loiRatio: 1.6 },
      { worstQuotaCell: { label: 'X', lagPoints: 25 } }, { worstQuotaCell: { label: 'X', lagPoints: 45 } },
      { freshnessStatus: 'OVERDUE', freshnessAgeHours: 30 }, { observedPerDay: 0, projectedShortfall: 400 }, { observedPerDay: 20, projectedShortfall: 300 },
      { observedPerDay: 45, projectedShortfall: 50 }, { deadlinePassed: true }, { recentIncidenceRatio: null, recentScreened: null, sourceReportedIncidenceRatio: 0.4 },
      { remaining: 0, netValid: 1060, overDelivery: { beyondTolerance: true, excessBeyondTolerance: 10, tolerancePct: 5, allowedMaximum: 1050 } },
      { stage: 'SOFT_LAUNCH', loiRatio: 1.6, recentIncidenceRatio: 0.5 },
      { rejectionRatePct: 12, loiRatio: 1.4, observedPerDay: 20, projectedShortfall: 300, worstQuotaCell: { label: 'X', lagPoints: 45 } },
    ];
    let graded = 0;
    for (const input of inputs) {
      for (const r of classify(input).reasons.filter((x) => x.severity !== 'INFO')) {
        graded += 1;
        expect(r.evidence, r.code).not.toBeNull();
        expect(r.evidence.metric, r.code).toBeTypeOf('string');
        expect(r.evidence.observed, r.code).toBeTypeOf('number');
        expect(r.evidence.unit, r.code).toBeTypeOf('string');
        expect(r.message.length, r.code).toBeGreaterThan(10);
      }
    }
    expect(graded).toBeGreaterThanOrEqual(inputs.length);
  });
});

describe('classifyRisk: explainable rules, no opaque score', () => {
  const samples = [
    {}, { rejectionRatePct: 12 }, { loiRatio: 1.6 }, { observedPerDay: 20, projectedShortfall: 300 }, { freshnessStatus: 'STALE', freshnessAgeHours: 94 },
    { freshnessStatus: 'NO_DATA', netValid: null }, { stage: 'SOFT_LAUNCH' }, { stage: 'COMPLETED', remaining: 0 }, { observedPerDay: null },
    { rejectionRatePct: 6, worstQuotaCell: { label: 'X', lagPoints: 45 } },
  ];
  it('returns only a level and its reasons: no score, weight or probability', () => {
    for (const input of samples) {
      const result = classify(input);
      expect(Object.keys(result).sort()).toEqual(['level', 'reasons']);
      expect(RISK_LEVELS).toContain(result.level);
      for (const r of result.reasons) {
        expect(Object.keys(r).sort()).toEqual(['code', 'evidence', 'message', 'provisional', 'severity']);
        expect(['CRITICAL', 'AT_RISK', 'WATCH', 'INFO']).toContain(r.severity);
        expect(JSON.stringify(r)).not.toMatch(/score|weight|probab|confidence/i);
      }
      expect(result.reasons.length).toBeGreaterThan(0);
    }
  });
  it('sets the level of a full-launch project to its most severe reason, nothing else', () => {
    const inputs = [
      { rejectionRatePct: 12 }, { rejectionRatePct: 6 }, { loiRatio: 1.6 }, { observedPerDay: 20, projectedShortfall: 300 },
      { rejectionRatePct: 6, worstQuotaCell: { label: 'X', lagPoints: 45 } }, { rejectionRatePct: 12, observedPerDay: 0, projectedShortfall: 400 },
    ];
    for (const input of inputs) {
      const result = classify(input);
      const worst = ['CRITICAL', 'AT_RISK', 'WATCH'].find((severity) => result.reasons.some((r) => r.severity === severity));
      expect(result.level).toBe(SEVERITY_TO_LEVEL[worst]);
    }
  });
  it('is deterministic: the same input gives the same result', () => {
    for (const input of samples) expect(classify(input)).toEqual(classify(input));
  });
});

describe('classifyRisk: stale, overdue and missing data', () => {
  const perfect = { observedPerDay: 500, requiredPerDay: 1, projectedShortfall: 0, rejectionRatePct: 0, recentIncidenceRatio: 1.5, loiRatio: 0.9 };

  it('never calls a stale project ON_TRACK, however good its last known figures were', () => {
    for (const stage of ['FULL_LAUNCH', 'SOFT_LAUNCH']) {
      const result = classify({ ...perfect, stage, freshnessStatus: 'STALE', freshnessAgeHours: 94 });
      expect(result.level).toBe('INSUFFICIENT_DATA');
      expect(result.level).not.toBe('ON_TRACK');
      expect(codes(result)).toEqual(['STALE_DATA']);
    }
    expect(classify({ ...perfect, remaining: 0, netValid: 1000, freshnessStatus: 'STALE', freshnessAgeHours: 60 }).level).toBe('INSUFFICIENT_DATA');
  });
  it('never calls a project with no data ON_TRACK', () => {
    for (const stage of ['FULL_LAUNCH', 'SOFT_LAUNCH']) {
      expect(classify({ ...perfect, stage, freshnessStatus: 'NO_DATA', netValid: null, remaining: null })).toEqual({
        level: 'INSUFFICIENT_DATA',
        reasons: [{ code: 'NO_SNAPSHOTS', severity: 'INFO', message: 'No fieldwork snapshot is available, so delivery cannot be assessed.', provisional: false, evidence: null }],
      });
    }
    // Unknown net valid alone is enough, whatever the freshness says.
    expect(classify({ ...perfect, freshnessStatus: 'FRESH', netValid: null }).level).toBe('INSUFFICIENT_DATA');
    // NO_DATA freshness alone is enough, whatever the figures say.
    expect(classify({ ...perfect, freshnessStatus: 'NO_DATA' }).level).toBe('INSUFFICIENT_DATA');
  });
  it('states the age of stale data against the default 48 hour limit', () => {
    expect(reason(classify({ freshnessStatus: 'STALE', freshnessAgeHours: 94 }), 'STALE_DATA')).toEqual({
      code: 'STALE_DATA',
      severity: 'INFO',
      message: 'Latest snapshot is 94 hours old (stale after 48h); current delivery is unknown.',
      provisional: false,
      evidence: { metric: 'snapshotAgeHours', observed: 94, threshold: 48, unit: 'hours' },
    });
  });
  it('states the project\'s own stale limit when it has a shorter update interval', () => {
    const rules = resolveRules({ expectedUpdateIntervalHours: 8 });
    const stale = reason(classify({ freshnessStatus: 'STALE', freshnessAgeHours: 20 }, rules), 'STALE_DATA');
    expect(stale.message).toBe('Latest snapshot is 20 hours old (stale after 16h); current delivery is unknown.');
    expect(stale.evidence.threshold).toBe(16);
    const explicit = reason(classify({ freshnessStatus: 'STALE', freshnessAgeHours: 20, freshnessStaleAfterHours: 16 }), 'STALE_DATA');
    expect(explicit.evidence.threshold).toBe(16);
  });
  it('still shows a passed deadline on stale data, without pretending to know current delivery', () => {
    const result = classify({ freshnessStatus: 'STALE', freshnessAgeHours: 94, deadlinePassed: true });
    expect(result.level).toBe('INSUFFICIENT_DATA');
    expect(codes(result)).toEqual(['STALE_DATA', 'DEADLINE_PASSED']);
    expect(reason(result, 'DEADLINE_PASSED').message).toBe('Fieldwork deadline has passed with 400 completes outstanding at the last snapshot.');
  });
  it('watches an overdue project, with the expected interval as evidence, and never calls it ON_TRACK', () => {
    const result = classify({ ...perfect, freshnessStatus: 'OVERDUE', freshnessAgeHours: 30 });
    expect(result.level).toBe('WATCH');
    expect(result.reasons).toEqual([{
      code: 'DATA_OVERDUE',
      severity: 'WATCH',
      message: 'Latest snapshot is 30 hours old; an update was expected every 24h.',
      provisional: false,
      evidence: { metric: 'snapshotAgeHours', observed: 30, threshold: 24, unit: 'hours' },
    }]);
    const eightHourly = classify({ freshnessStatus: 'OVERDUE', freshnessAgeHours: 10 }, resolveRules({ expectedUpdateIntervalHours: 8 }));
    expect(reason(eightHourly, 'DATA_OVERDUE').message).toBe('Latest snapshot is 10 hours old; an update was expected every 8h.');
    expect(reason(eightHourly, 'DATA_OVERDUE').evidence.threshold).toBe(8);
  });
  it('still reports delivery problems on overdue data', () => {
    const result = classify({ freshnessStatus: 'OVERDUE', freshnessAgeHours: 30, observedPerDay: 20, projectedShortfall: 300 });
    expect(result.level).toBe('CRITICAL');
    expect(codes(result)).toEqual(['DATA_OVERDUE', 'PROJECTED_SHORTFALL_MAJOR']);
  });
  it('is INSUFFICIENT_DATA when pace cannot be observed, and says whether that is since full launch', () => {
    const plain = classify({ observedPerDay: null, projectedShortfall: null, paceBasis: 'INSUFFICIENT_SNAPSHOTS' });
    expect(plain.level).toBe('INSUFFICIENT_DATA');
    expect(reason(plain, 'PACE_UNAVAILABLE').message).toBe('Fewer than two snapshots: delivery pace cannot be observed yet.');
    const sinceLaunch = classify({ observedPerDay: null, projectedShortfall: null, paceBasis: 'INSUFFICIENT_SNAPSHOTS_SINCE_FULL_LAUNCH' });
    expect(sinceLaunch.level).toBe('INSUFFICIENT_DATA');
    expect(reason(sinceLaunch, 'PACE_UNAVAILABLE').message).toBe('Fewer than two snapshots since full launch: full-launch delivery pace cannot be observed yet.');
  });
  it('keeps quality signals visible even when pace is unavailable', () => {
    const result = classify({ observedPerDay: null, projectedShortfall: null, rejectionRatePct: 12 });
    expect(result.level).toBe('INSUFFICIENT_DATA');
    expect(codes(result)).toEqual(['HIGH_REJECTION_RATE', 'PACE_UNAVAILABLE']);
  });
});

describe('classifyRisk: soft launch, over-delivery and completed fieldwork', () => {
  it('does not project or grade delivery pace during soft launch', () => {
    const result = classify({ stage: 'SOFT_LAUNCH', observedPerDay: 0, projectedShortfall: 950, deadlinePassed: false });
    expect(result.level).toBe('SOFT_LAUNCH_REVIEW');
    expect(codes(result)).toEqual(['SOFT_LAUNCH_REVIEW']);
    for (const code of ['NO_NET_PROGRESS', 'PROJECTED_SHORTFALL', 'PROJECTED_SHORTFALL_MAJOR', 'PACE_UNAVAILABLE', 'PACE_SUFFICIENT']) {
      expect(codes(result)).not.toContain(code);
    }
    expect(classify({ stage: 'SOFT_LAUNCH', observedPerDay: null }).level).toBe('SOFT_LAUNCH_REVIEW');
  });
  it('still shows quality, incidence and LOI signals during soft launch', () => {
    const result = classify({ stage: 'SOFT_LAUNCH', rejectionRatePct: 12, recentIncidenceRatio: 0.5, loiRatio: 1.6 });
    expect(result.level).toBe('SOFT_LAUNCH_REVIEW');
    expect(codes(result)).toEqual(['HIGH_REJECTION_RATE', 'INCIDENCE_WELL_BELOW_EXPECTED', 'LOI_ABOVE_EXPECTED', 'SOFT_LAUNCH_REVIEW']);
  });
  it('watches over-delivery beyond the tolerance while fieldwork is open', () => {
    const overDelivery = { beyondTolerance: true, excessBeyondTolerance: 10, tolerancePct: 5, allowedMaximum: 1050 };
    const result = classify({ remaining: 0, netValid: 1060, requiredPerDay: 0, overDelivery });
    expect(result.level).toBe('WATCH');
    expect(codes(result)).toEqual(['OVER_DELIVERY_BEYOND_TOLERANCE', 'TARGET_REACHED']);
    expect(reason(result, 'OVER_DELIVERY_BEYOND_TOLERANCE')).toEqual({
      code: 'OVER_DELIVERY_BEYOND_TOLERANCE',
      severity: 'WATCH',
      message: 'Net valid completes exceed the target by more than the 5% tolerance (10 beyond the allowed 1050).',
      provisional: true,
      evidence: { metric: 'excessBeyondTolerance', observed: 10, threshold: 5, unit: 'percentage of target sample' },
    });
  });
  it('does not flag over-delivery inside the tolerance', () => {
    const overDelivery = { beyondTolerance: false, excessBeyondTolerance: 0, tolerancePct: 5, allowedMaximum: 1050 };
    const result = classify({ remaining: 0, netValid: 1040, requiredPerDay: 0, overDelivery });
    expect(result.level).toBe('ON_TRACK');
    expect(codes(result)).toEqual(['TARGET_REACHED']);
  });
  it('notes over-delivery beyond tolerance on completed fieldwork as information only', () => {
    const overDelivery = { beyondTolerance: true, excessBeyondTolerance: 30, tolerancePct: 5, allowedMaximum: 525 };
    const result = classify({ stage: 'COMPLETED', target: 500, netValid: 555, remaining: 0, overDelivery });
    expect(result.level).toBe('COMPLETED');
    expect(codes(result)).toEqual(['FIELDWORK_COMPLETED', 'OVER_DELIVERY_BEYOND_TOLERANCE']);
    expect(reason(result, 'OVER_DELIVERY_BEYOND_TOLERANCE').severity).toBe('INFO');
  });
  it('applies no delivery or freshness rules to completed fieldwork', () => {
    const result = classify({ stage: 'COMPLETED', remaining: 14, freshnessStatus: 'STALE', freshnessAgeHours: 500, rejectionRatePct: 50, observedPerDay: 0, deadlinePassed: true });
    expect(result.level).toBe('COMPLETED');
    expect(codes(result)).toEqual(['FIELDWORK_COMPLETED', 'CLOSED_BELOW_TARGET']);
    expect(reason(result, 'CLOSED_BELOW_TARGET').evidence).toEqual({ metric: 'outstandingSample', observed: 14, unit: 'net valid completes' });
  });
});

describe('classifyRisk: project-level rule overrides', () => {
  it('applies a stricter at-risk rejection threshold (the QP-2605 override of 8%)', () => {
    const strict = resolveRules({ ruleOverrides: { 'rejection.atRiskRatePct': 8 } });
    expect(classify({ rejectionRatePct: 9 }).level).toBe('WATCH');
    const result = classify({ rejectionRatePct: 9 }, strict);
    expect(result.level).toBe('AT_RISK');
    expect(reason(result, 'HIGH_REJECTION_RATE')).toMatchObject({
      message: 'Rejection rate is 9% of gross completes (at-risk threshold 8%).',
      evidence: { observed: 9, threshold: 8 },
    });
  });
  it('applies a lower minimum volume for rejection and incidence grading', () => {
    const low = resolveRules({ ruleOverrides: { 'rejection.minGrossCompletes': 10, 'incidence.minScreened': 10 } });
    expect(classify({ grossCompletes: 12, rejectionRatePct: 25 }).level).toBe('ON_TRACK');
    const rejection = classify({ grossCompletes: 12, rejectionRatePct: 25 }, low);
    expect(rejection.level).toBe('AT_RISK');
    expect(reason(rejection, 'HIGH_REJECTION_RATE').evidence).toMatchObject({ denominator: 12, minimumDenominator: 10 });
    expect(classify({ recentIncidenceRatio: 0.5, recentScreened: 12 }).level).toBe('ON_TRACK');
    const incidence = classify({ recentIncidenceRatio: 0.5, recentScreened: 12 }, low);
    expect(incidence.level).toBe('AT_RISK');
    expect(reason(incidence, 'INCIDENCE_WELL_BELOW_EXPECTED').evidence).toMatchObject({ denominator: 12, minimumDenominator: 10 });
  });
  it('applies a higher minimum volume too', () => {
    const high = resolveRules({ ruleOverrides: { 'rejection.minGrossCompletes': 1000 } });
    const result = classify({ grossCompletes: 620, rejectionRatePct: 25 }, high);
    expect(result.level).toBe('ON_TRACK');
    expect(reason(result, 'REJECTION_RATE_BELOW_MINIMUM_VOLUME').evidence).toMatchObject({ denominator: 620, minimumDenominator: 1000 });
  });
  it('applies overridden shortfall, LOI and quota thresholds', () => {
    const relaxed = resolveRules({ ruleOverrides: { 'shortfall.criticalShareOfTarget': 0.3, 'loi.watchRatioAbove': 1.5, 'quota.watchLagPoints': 30 } });
    expect(classify({ observedPerDay: 20, projectedShortfall: 250 }).level).toBe('CRITICAL');
    expect(classify({ observedPerDay: 20, projectedShortfall: 250 }, relaxed).level).toBe('AT_RISK');
    expect(classify({ loiRatio: 1.4 }).level).toBe('WATCH');
    expect(classify({ loiRatio: 1.4 }, relaxed).level).toBe('ON_TRACK');
    expect(classify({ worstQuotaCell: { label: 'X', lagPoints: 25 } }).level).toBe('WATCH');
    expect(classify({ worstQuotaCell: { label: 'X', lagPoints: 25 } }, relaxed).level).toBe('ON_TRACK');
  });
});

describe('softLaunchFindings', () => {
  // QP-2607 at its latest snapshot.
  const metrics = {
    expectedIncidencePct: 15, observedIncidencePct: 9.9, incidenceDenominator: 523, incidencePolicyLabel: 'Policy A', sourceReportedIncidencePct: null,
    expectedLoiMinutes: 12, observedLoiMinutes: 19.5, grossCompletes: 52, rejectionRatePct: 3.8, pendingReviewCompletes: null,
  };
  const findings = (overrides = {}, rules = RULES) => calc.softLaunchFindings({ ...metrics, ...overrides }, rules);
  const finding = (list, code) => list.find((f) => f.code === code);

  it('reports incidence, LOI, quality and sample, each with its evidence', () => {
    expect(findings()).toEqual([
      {
        code: 'INCIDENCE', status: 'ATTENTION', message: 'Incidence (Policy A) is 9.9% against 15% expected.',
        evidence: { observedPct: 9.9, expectedPct: 15, ratioToExpected: 0.66, denominator: 523, minimumDenominator: 50, basis: 'CALCULATED' },
      },
      {
        code: 'LOI', status: 'ATTENTION', message: 'Median LOI is 19.5 minutes against 12 expected.',
        evidence: { observedMinutes: 19.5, expectedMinutes: 12, ratioToExpected: 1.63, threshold: 1.25 },
      },
      {
        code: 'QUALITY', status: 'WITHIN_EXPECTATION', message: 'Confirmed rejections are 3.8% of 52 gross completes.',
        evidence: { rejectionRatePct: 3.8, grossCompletes: 52, minimumDenominator: 30, watchThresholdPct: 5, pendingReviewCompletes: null },
      },
      { code: 'SAMPLE', status: 'INFORMATION', message: '52 gross completes observed during soft launch.', evidence: { grossCompletes: 52 } },
    ]);
  });
  it('is within expectation when incidence and LOI are in line', () => {
    const list = findings({ observedIncidencePct: 14, observedLoiMinutes: 12.5 });
    expect(finding(list, 'INCIDENCE').status).toBe('WITHIN_EXPECTATION');
    expect(finding(list, 'LOI').status).toBe('WITHIN_EXPECTATION');
  });
  it('marks incidence on fewer than 50 screened as LOW_VOLUME rather than grading it', () => {
    const low = finding(findings({ incidenceDenominator: 49 }), 'INCIDENCE');
    expect(low.status).toBe('LOW_VOLUME');
    expect(low.message).toBe('Incidence (Policy A) is 9.9% against 15% expected, on 49 screened (fewer than the 50 used as a minimum).');
    expect(finding(findings({ incidenceDenominator: 50 }), 'INCIDENCE').status).toBe('ATTENTION');
  });
  it('marks a rejection rate on fewer than 30 gross completes as LOW_VOLUME, and flags it from 30', () => {
    const low = finding(findings({ grossCompletes: 29, rejectionRatePct: 20.7 }), 'QUALITY');
    expect(low.status).toBe('LOW_VOLUME');
    expect(low.message).toBe('Confirmed rejections are 20.7% of 29 gross completes (fewer than the 30 used as a minimum).');
    expect(finding(findings({ grossCompletes: 30, rejectionRatePct: 20 }), 'QUALITY').status).toBe('ATTENTION');
    expect(finding(findings({ grossCompletes: 30, rejectionRatePct: 5 }), 'QUALITY').status).toBe('ATTENTION');
    expect(finding(findings({ grossCompletes: 30, rejectionRatePct: 4.9 }), 'QUALITY').status).toBe('WITHIN_EXPECTATION');
  });
  it('carries pending review completes as evidence without grading them', () => {
    expect(finding(findings({ pendingReviewCompletes: 7 }), 'QUALITY').evidence.pendingReviewCompletes).toBe(7);
    expect(finding(findings({ pendingReviewCompletes: 7 }), 'QUALITY').status).toBe('WITHIN_EXPECTATION');
  });
  it('keeps everything unknown, not zero, when nothing was reported', () => {
    const list = findings({ observedIncidencePct: null, incidenceDenominator: null, observedLoiMinutes: null, grossCompletes: null, rejectionRatePct: null });
    expect(list.map((f) => [f.code, f.status])).toEqual([['INCIDENCE', 'UNKNOWN'], ['LOI', 'UNKNOWN'], ['QUALITY', 'UNKNOWN'], ['SAMPLE', 'UNKNOWN']]);
    expect(finding(list, 'INCIDENCE').evidence).toEqual({ observedPct: null, expectedPct: 15 });
    expect(finding(list, 'LOI').evidence).toEqual({ observedMinutes: null, expectedMinutes: 12 });
    expect(finding(list, 'SAMPLE').message).toBe('No completes have been reported.');
  });
  it('uses a source-reported incidence only when none can be calculated, and labels it as such', () => {
    const low = finding(findings({ observedIncidencePct: null, incidenceDenominator: null, sourceReportedIncidencePct: 9 }), 'INCIDENCE');
    expect(low).toEqual({
      code: 'INCIDENCE', status: 'ATTENTION',
      message: 'Source-reported incidence is 9% against 15% expected; the counts behind it were not provided.',
      evidence: { observedPct: 9, expectedPct: 15, ratioToExpected: 0.6, basis: 'SOURCE_REPORTED' },
    });
    const fine = finding(findings({ observedIncidencePct: null, incidenceDenominator: null, sourceReportedIncidencePct: 14 }), 'INCIDENCE');
    expect(fine.status).toBe('INFORMATION');
    expect(fine.evidence.basis).toBe('SOURCE_REPORTED');
    // A calculated incidence wins: the source-reported figure is not mixed into it.
    const calculated = finding(findings({ sourceReportedIncidencePct: 30 }), 'INCIDENCE');
    expect(calculated.evidence).toMatchObject({ observedPct: 9.9, basis: 'CALCULATED' });
  });
  it('follows project rule overrides', () => {
    const rules = resolveRules({ ruleOverrides: { 'incidence.minScreened': 1000, 'loi.watchRatioAbove': 2 } });
    const list = findings({}, rules);
    expect(finding(list, 'INCIDENCE').status).toBe('LOW_VOLUME');
    expect(finding(list, 'LOI').status).toBe('WITHIN_EXPECTATION');
  });
  it('informs a decision but never makes one', () => {
    for (const list of [findings(), findings({ observedIncidencePct: 14, observedLoiMinutes: 12 }), findings({ rejectionRatePct: 40 })]) {
      expect(JSON.stringify(list)).not.toMatch(/"(GO|HOLD|REVIEW_REQUIRED)"/);
      expect(list.some((f) => 'decision' in f || 'recommendation' in f)).toBe(false);
    }
  });
});
