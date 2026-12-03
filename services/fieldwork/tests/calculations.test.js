import { describe, expect, it } from 'vitest';
import calc from '../src/calculations.js';
import rulesModule from '../src/rules.js';

const { RULES } = rulesModule;
const T = (iso) => Date.parse(iso);
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;

describe('roundTo', () => {
  it('rounds half up and never returns negative zero', () => {
    expect(calc.roundTo(1.25, 1)).toBe(1.3);
    expect(calc.roundTo(57.075, 1)).toBe(57.1);
    expect(calc.roundTo(2.5, 0)).toBe(3);
    expect(calc.roundTo(-2.5, 0)).toBe(-2);
    expect(Object.is(calc.roundTo(-0.01, 1), 0)).toBe(true);
  });
});

describe('parseTimestamp', () => {
  it('accepts strict ISO 8601 UTC', () => {
    expect(calc.parseTimestamp('2026-12-03T09:00:00Z')).toBe(Date.UTC(2026, 11, 3, 9));
    expect(calc.parseTimestamp('2026-12-03T09:00:00.500Z')).toBe(Date.UTC(2026, 11, 3, 9, 0, 0, 500));
  });
  it.each(['2026-12-03', '2026-12-03T09:00:00', '2026-12-03T09:00:00+05:30', '2026-13-40T09:00:00Z', '', null, 1764752400000])(
    'rejects %s', (value) => {
      expect(() => calc.parseTimestamp(value)).toThrow(calc.CalculationError);
    });
  // Phase 1: timestamps now arrive from operators and CSV files, so a date that does not exist
  // must be refused, never moved to a neighbouring day (30 February is not 2 March).
  it.each(['2026-02-30T00:00:00Z', '2026-02-29T10:00:00Z', '2026-04-31T10:00:00Z', '2026-11-31T10:00:00Z', '2026-13-01T10:00:00Z', '2026-12-03T25:00:00Z'])(
    'rejects %s, a date that does not exist', (value) => {
      expect(() => calc.parseTimestamp(value)).toThrow(calc.CalculationError);
    });
  it('accepts 29 February in a leap year', () => {
    expect(calc.parseTimestamp('2028-02-29T10:00:00Z')).toBe(Date.UTC(2028, 1, 29, 10));
  });
});

describe('netValidCompletes', () => {
  it('is gross minus confirmed rejections', () => {
    expect(calc.netValidCompletes(492, 17)).toBe(475);
  });
  it('is zero for zero completes', () => {
    expect(calc.netValidCompletes(0, 0)).toBe(0);
  });
  it('never becomes negative, even if rejections exceed gross', () => {
    expect(calc.netValidCompletes(10, 25)).toBe(0);
  });
  it('stays unknown when an input is missing: missing is not zero', () => {
    expect(calc.netValidCompletes(null, 5)).toBeNull();
    expect(calc.netValidCompletes(100, undefined)).toBeNull();
  });
  it.each([[-1, 0], [10, -2], [10.5, 1], ['10', 1], [NaN, 0]])('rejects invalid counts %s, %s', (gross, rejected) => {
    expect(() => calc.netValidCompletes(gross, rejected)).toThrow(calc.CalculationError);
  });
});

describe('remainingSample, overDelivery and completionPct', () => {
  it('handles normal completion', () => {
    expect(calc.remainingSample(800, 475)).toBe(325);
    expect(calc.overDelivery(800, 475)).toBe(0);
    expect(calc.completionPct(800, 475)).toBe(59.4);
  });
  it('handles zero completes', () => {
    expect(calc.remainingSample(800, 0)).toBe(800);
    expect(calc.completionPct(800, 0)).toBe(0);
  });
  it('handles over-delivery: remaining never negative, completion not capped', () => {
    expect(calc.remainingSample(500, 512)).toBe(0);
    expect(calc.overDelivery(500, 512)).toBe(12);
    expect(calc.completionPct(500, 512)).toBe(102.4);
  });
  it('keeps unknown net as unknown', () => {
    expect(calc.remainingSample(500, null)).toBeNull();
    expect(calc.overDelivery(500, null)).toBeNull();
    expect(calc.completionPct(500, null)).toBeNull();
  });
  it.each([0, -100, 99.5, null, undefined, '500', NaN])('rejects invalid target %s', (target) => {
    expect(() => calc.remainingSample(target, 10)).toThrow(/positive integer/);
    expect(() => calc.completionPct(target, 10)).toThrow(calc.CalculationError);
    expect(() => calc.overDelivery(target, 10)).toThrow(calc.CalculationError);
  });
});

describe('rejectionRatePct', () => {
  it('is rejected over gross, one decimal', () => {
    expect(calc.rejectionRatePct(530, 108)).toBe(20.4);
    expect(calc.rejectionRatePct(655, 20)).toBe(3.1);
  });
  it('is zero when nothing was rejected', () => {
    expect(calc.rejectionRatePct(200, 0)).toBe(0);
  });
  it('is unknown, not zero and not a division by zero, when there are no gross completes', () => {
    expect(calc.rejectionRatePct(0, 0)).toBeNull();
  });
  it('can reach 100% when every complete was rejected', () => {
    expect(calc.rejectionRatePct(40, 40)).toBe(100);
  });
  it('is unknown when an input is missing', () => {
    expect(calc.rejectionRatePct(null, 3)).toBeNull();
    expect(calc.rejectionRatePct(50, null)).toBeNull();
  });
});

describe('remainingTime', () => {
  const now = T('2026-12-03T09:00:00Z');
  it('measures time to the deadline', () => {
    const time = calc.remainingTime(now, T('2026-12-05T17:00:00Z'));
    expect(time).toEqual({ ms: 56 * HOUR, hours: 56, days: 2.33, deadlinePassed: false });
  });
  it('is zero, never negative, once the deadline has passed', () => {
    expect(calc.remainingTime(now, T('2026-12-01T00:00:00Z'))).toEqual({ ms: 0, hours: 0, days: 0, deadlinePassed: true });
  });
  it('treats a deadline exactly at the reference time as passed', () => {
    expect(calc.remainingTime(now, now).deadlinePassed).toBe(true);
  });
  it('rejects non-finite times', () => {
    expect(() => calc.remainingTime(NaN, now)).toThrow(calc.CalculationError);
  });
});

describe('requiredPacePerDay', () => {
  it('is remaining sample over remaining days', () => {
    expect(calc.requiredPacePerDay(325, 56 * HOUR)).toBe(139.3);
  });
  it('is zero when nothing remains, whatever the time left', () => {
    expect(calc.requiredPacePerDay(0, 5 * DAY)).toBe(0);
    expect(calc.requiredPacePerDay(0, 0)).toBe(0);
  });
  it('is unknown, not infinite, when sample remains but time is zero or expired', () => {
    expect(calc.requiredPacePerDay(100, 0)).toBeNull();
    expect(calc.requiredPacePerDay(100, -5)).toBeNull();
  });
  it('is unknown when remaining sample is unknown', () => {
    expect(calc.requiredPacePerDay(null, 5 * DAY)).toBeNull();
  });
});

describe('observedNetPace', () => {
  const snap = (id, at, gross, rejected) => ({ snapshotId: id, snapshotAt: at, grossCompletes: gross, rejectedCompletes: rejected });
  const options = { lookbackHours: 72 };

  it('uses the earliest snapshot inside the look-back window as the baseline', () => {
    const pace = calc.observedNetPace([
      snap('S1', '2026-11-28T08:00:00Z', 100, 0),
      snap('S2', '2026-11-30T08:00:00Z', 372, 11),
      snap('S3', '2026-12-01T08:00:00Z', 468, 14),
      snap('S4', '2026-12-03T08:00:00Z', 655, 20),
    ], options);
    expect(pace).toMatchObject({
      perDay: 91.3, netChange: 274, elapsedHours: 72, fromSnapshotId: 'S2', toSnapshotId: 'S4', basis: 'LOOKBACK_WINDOW',
    });
    expect(pace.exactPerDay).toBeCloseTo(274 / 3, 10);
  });
  it('does not depend on the order snapshots are supplied in', () => {
    const list = [snap('A', '2026-12-01T00:00:00Z', 10, 0), snap('B', '2026-12-02T00:00:00Z', 40, 0), snap('C', '2026-12-03T00:00:00Z', 70, 0)];
    expect(calc.observedNetPace([...list].reverse(), options)).toEqual(calc.observedNetPace(list, options));
  });
  it('falls back to the previous snapshot when the window holds only the latest one', () => {
    const pace = calc.observedNetPace([snap('S1', '2026-11-20T00:00:00Z', 100, 0), snap('S2', '2026-11-30T00:00:00Z', 300, 0)], options);
    expect(pace).toMatchObject({ perDay: 20, fromSnapshotId: 'S1', basis: 'PREVIOUS_SNAPSHOT_OUTSIDE_WINDOW' });
  });
  it('reports zero pace when net delivery did not move', () => {
    const pace = calc.observedNetPace([snap('S1', '2026-12-01T00:00:00Z', 200, 5), snap('S2', '2026-12-02T00:00:00Z', 200, 5)], options);
    expect(pace.perDay).toBe(0);
    expect(pace.netChange).toBe(0);
  });
  it('reports a NEGATIVE pace when confirmed rejections outnumber new completes', () => {
    const pace = calc.observedNetPace([snap('S1', '2026-11-30T12:00:00Z', 405, 30), snap('S2', '2026-12-01T12:00:00Z', 470, 100)], options);
    expect(pace.netChange).toBe(-5);
    expect(pace.perDay).toBe(-5);
  });
  it('is unknown with fewer than two snapshots', () => {
    expect(calc.observedNetPace([], options).perDay).toBeNull();
    expect(calc.observedNetPace([snap('S1', '2026-12-01T00:00:00Z', 50, 0)], options)).toMatchObject({ perDay: null, basis: 'INSUFFICIENT_SNAPSHOTS' });
  });
  it('is unknown when both snapshots share one timestamp (no elapsed time, no division by zero)', () => {
    const pace = calc.observedNetPace([snap('S1', '2026-12-01T00:00:00Z', 50, 0), snap('S2', '2026-12-01T00:00:00Z', 60, 0)], options);
    expect(pace.perDay).toBeNull();
  });
  it('is unknown when completes are missing from a snapshot', () => {
    const pace = calc.observedNetPace([snap('S1', '2026-12-01T00:00:00Z', null, 0), snap('S2', '2026-12-02T00:00:00Z', 60, 0)], options);
    expect(pace).toMatchObject({ perDay: null, basis: 'MISSING_COMPLETES' });
  });
  it('rejects an invalid look-back window', () => {
    const list = [snap('S1', '2026-12-01T00:00:00Z', 50, 0), snap('S2', '2026-12-02T00:00:00Z', 60, 0)];
    expect(() => calc.observedNetPace(list, { lookbackHours: 0 })).toThrow(calc.CalculationError);
    expect(() => calc.observedNetPace(list, {})).toThrow(calc.CalculationError);
    expect(() => calc.observedNetPace(list, undefined)).toThrow(calc.CalculationError);
  });

  // ---- Phase 1
  it('uses a 72 hour rolling window by default', () => {
    expect(RULES.pace.lookbackHours).toBe(72);
  });
  it('includes a snapshot exactly on the window edge and excludes one just outside it', () => {
    const latest = snap('S3', '2026-12-03T08:00:00Z', 400, 0);
    const onEdge = calc.observedNetPace([snap('S1', '2026-11-30T08:00:00Z', 100, 0), snap('S2', '2026-12-02T08:00:00Z', 300, 0), latest], options);
    expect(onEdge).toMatchObject({ fromSnapshotId: 'S1', netChange: 300, elapsedHours: 72, perDay: 100, basis: 'LOOKBACK_WINDOW' });
    const justOutside = calc.observedNetPace([snap('S1', '2026-11-30T07:59:59Z', 100, 0), snap('S2', '2026-12-02T08:00:00Z', 300, 0), latest], options);
    expect(justOutside).toMatchObject({ fromSnapshotId: 'S2', netChange: 100, elapsedHours: 24, perDay: 100, basis: 'LOOKBACK_WINDOW' });
  });
  it('measures irregular intervals over the time that actually elapsed', () => {
    // Snapshots 7h, 19h and 17.5h apart: the pace is the net change over the 43.5h that really elapsed.
    const pace = calc.observedNetPace([
      snap('S1', '2026-12-01T08:00:00Z', 100, 0),
      snap('S2', '2026-12-01T15:00:00Z', 130, 2),
      snap('S3', '2026-12-02T10:00:00Z', 190, 4),
      snap('S4', '2026-12-03T03:30:00Z', 250, 5),
    ], options);
    expect(pace).toMatchObject({ fromSnapshotId: 'S1', toSnapshotId: 'S4', netChange: 145, elapsedHours: 43.5, perDay: 80, basis: 'LOOKBACK_WINDOW' });
    expect(pace.exactPerDay).toBeCloseTo(145 / (43.5 / 24), 10);
  });
  it('honours a project look-back override', () => {
    const list = [snap('S1', '2026-12-01T08:00:00Z', 100, 0), snap('S2', '2026-12-02T08:00:00Z', 300, 0), snap('S3', '2026-12-03T08:00:00Z', 340, 0)];
    expect(calc.observedNetPace(list, { lookbackHours: 72 })).toMatchObject({ fromSnapshotId: 'S1', perDay: 120 });
    expect(calc.observedNetPace(list, { lookbackHours: 24 })).toMatchObject({ fromSnapshotId: 'S2', perDay: 40 });
  });
  it('reports how many snapshots were excluded as zero when there is no full-launch boundary', () => {
    const list = [snap('S1', '2026-12-01T00:00:00Z', 50, 0), snap('S2', '2026-12-02T00:00:00Z', 60, 0)];
    expect(calc.observedNetPace(list, options).excludedBeforeStart).toBe(0);
    expect(calc.observedNetPace(list, { lookbackHours: 72, notBeforeMs: null }).excludedBeforeStart).toBe(0);
    expect(calc.observedNetPace([], options).excludedBeforeStart).toBe(0);
  });
  it('leaves pre-full-launch snapshots out of the calculation altogether', () => {
    const list = [
      snap('SOFT1', '2026-12-01T08:00:00Z', 10, 0),
      snap('SOFT2', '2026-12-01T20:00:00Z', 20, 0),
      snap('FULL1', '2026-12-02T08:00:00Z', 120, 0),
      snap('FULL2', '2026-12-03T08:00:00Z', 320, 0),
    ];
    const withSoftLaunch = calc.observedNetPace(list, options);
    expect(withSoftLaunch).toMatchObject({ fromSnapshotId: 'SOFT1', netChange: 310, perDay: 155, excludedBeforeStart: 0 });
    const fullLaunchOnly = calc.observedNetPace(list, { lookbackHours: 72, notBeforeMs: T('2026-12-02T00:00:00Z') });
    expect(fullLaunchOnly).toMatchObject({ fromSnapshotId: 'FULL1', toSnapshotId: 'FULL2', netChange: 200, elapsedHours: 24, perDay: 200, basis: 'LOOKBACK_WINDOW', excludedBeforeStart: 2 });
  });
  it('keeps a snapshot taken exactly at full launch', () => {
    const list = [snap('S1', '2026-12-02T00:00:00Z', 20, 0), snap('S2', '2026-12-03T00:00:00Z', 80, 0)];
    expect(calc.observedNetPace(list, { lookbackHours: 72, notBeforeMs: T('2026-12-02T00:00:00Z') })).toMatchObject({ perDay: 60, excludedBeforeStart: 0 });
  });
  it('never falls back to a pre-full-launch snapshot as the baseline', () => {
    const list = [snap('SOFT1', '2026-11-20T08:00:00Z', 10, 0), snap('FULL1', '2026-12-03T08:00:00Z', 320, 0)];
    const pace = calc.observedNetPace(list, { lookbackHours: 72, notBeforeMs: T('2026-12-01T00:00:00Z') });
    expect(pace).toEqual({
      perDay: null, exactPerDay: null, netChange: null, elapsedHours: null, fromSnapshotId: null, toSnapshotId: null,
      basis: 'INSUFFICIENT_SNAPSHOTS_SINCE_FULL_LAUNCH', excludedBeforeStart: 1,
    });
  });
  it('says INSUFFICIENT_SNAPSHOTS, not "since full launch", when nothing was excluded', () => {
    const pace = calc.observedNetPace([snap('S1', '2026-12-03T08:00:00Z', 50, 0)], { lookbackHours: 72, notBeforeMs: T('2026-12-01T00:00:00Z') });
    expect(pace).toMatchObject({ perDay: null, basis: 'INSUFFICIENT_SNAPSHOTS', excludedBeforeStart: 0 });
  });
  it('is unknown when every snapshot predates full launch', () => {
    const list = [snap('S1', '2026-12-01T00:00:00Z', 50, 0), snap('S2', '2026-12-02T00:00:00Z', 60, 0)];
    expect(calc.observedNetPace(list, { lookbackHours: 72, notBeforeMs: T('2026-12-03T00:00:00Z') })).toMatchObject({
      perDay: null, basis: 'INSUFFICIENT_SNAPSHOTS_SINCE_FULL_LAUNCH', excludedBeforeStart: 2,
    });
  });
  it('preserves a negative net change across a longer window (the QP-2605 series: net valid fell by 5)', () => {
    // Cumulative gross / confirmed rejected of QP-2605. A review between S05 and S06 confirmed 70 rejections.
    const series = [
      snap('S04', '2026-11-29T12:00:00Z', 330, 20),
      snap('S05', '2026-11-30T12:00:00Z', 405, 30),
      snap('S06', '2026-12-01T12:00:00Z', 470, 100),
    ];
    expect(calc.observedNetPace(series.slice(1), options)).toMatchObject({ netChange: -5, perDay: -5, elapsedHours: 24 });
    expect(calc.observedNetPace(series.slice(1), options).exactPerDay).toBe(-5);
    // Over 48 hours the net change is positive again (310 -> 370); the fall is not hidden, it is netted by observation.
    expect(calc.observedNetPace(series, options)).toMatchObject({ fromSnapshotId: 'S04', netChange: 60, perDay: 30 });
  });
});

describe('baselineProjection', () => {
  it('projects at constant pace and rounds whole completes down', () => {
    const projection = calc.baselineProjection({ target: 800, netValid: 475, pacePerDay: 121 / 3, remainingMs: 56 * HOUR });
    expect(projection).toEqual({ projectedNetAtDeadline: 569, projectedShortfall: 231, projectedCompletionPct: 71.1 });
  });
  it('reports no shortfall when the projection reaches the target, without capping the projection', () => {
    const projection = calc.baselineProjection({ target: 1000, netValid: 635, pacePerDay: 100, remainingMs: 6 * DAY });
    expect(projection.projectedNetAtDeadline).toBe(1235);
    expect(projection.projectedShortfall).toBe(0);
  });
  it('with zero pace the projection equals what is already delivered', () => {
    const projection = calc.baselineProjection({ target: 500, netValid: 300, pacePerDay: 0, remainingMs: 10 * DAY });
    expect(projection).toMatchObject({ projectedNetAtDeadline: 300, projectedShortfall: 200 });
  });
  it('with no time left the projection equals what is already delivered', () => {
    const projection = calc.baselineProjection({ target: 500, netValid: 300, pacePerDay: 80, remainingMs: 0 });
    expect(projection).toMatchObject({ projectedNetAtDeadline: 300, projectedShortfall: 200 });
    expect(calc.baselineProjection({ target: 500, netValid: 300, pacePerDay: 80, remainingMs: -DAY }).projectedNetAtDeadline).toBe(300);
  });
  it('a negative pace lowers the projection but never below zero, and never invents delivery', () => {
    expect(calc.baselineProjection({ target: 500, netValid: 300, pacePerDay: -20, remainingMs: 5 * DAY }).projectedNetAtDeadline).toBe(200);
    expect(calc.baselineProjection({ target: 500, netValid: 30, pacePerDay: -20, remainingMs: 5 * DAY })).toMatchObject({
      projectedNetAtDeadline: 0, projectedShortfall: 500,
    });
  });
  it('is unknown when delivery or pace is unknown', () => {
    const unknown = { projectedNetAtDeadline: null, projectedShortfall: null, projectedCompletionPct: null };
    expect(calc.baselineProjection({ target: 500, netValid: null, pacePerDay: 10, remainingMs: DAY })).toEqual(unknown);
    expect(calc.baselineProjection({ target: 500, netValid: 100, pacePerDay: null, remainingMs: DAY })).toEqual(unknown);
  });
  it('rejects an invalid target or a non-finite pace', () => {
    expect(() => calc.baselineProjection({ target: 0, netValid: 1, pacePerDay: 1, remainingMs: DAY })).toThrow(calc.CalculationError);
    expect(() => calc.baselineProjection({ target: 10, netValid: 1, pacePerDay: Infinity, remainingMs: DAY })).toThrow(calc.CalculationError);
  });
});

describe('dataFreshness', () => {
  const now = T('2026-12-03T09:00:00Z');
  // Phase 1: freshness is measured against the expected update interval (24h by default,
  // stale after 2 x the interval). The Phase 0 "AGING" status is now "OVERDUE".
  const thresholds = RULES.freshness;
  const limits = { overdueAfterHours: 24, staleAfterHours: 48 };
  it('uses a 24 hour interval and a stale multiplier of 2 by default', () => {
    expect(thresholds).toEqual({ expectedUpdateIntervalHours: 24, staleMultiplier: 2 });
  });
  it('is FRESH up to and including 24 hours', () => {
    expect(calc.dataFreshness(now, now - HOUR, thresholds)).toEqual({ status: 'FRESH', ageHours: 1, ...limits });
    expect(calc.dataFreshness(now, now - 24 * HOUR, thresholds).status).toBe('FRESH');
  });
  it('is OVERDUE between 24 and 48 hours', () => {
    expect(calc.dataFreshness(now, now - 24 * HOUR - 1, thresholds).status).toBe('OVERDUE');
    expect(calc.dataFreshness(now, now - 30 * HOUR, thresholds)).toEqual({ status: 'OVERDUE', ageHours: 30, ...limits });
    expect(calc.dataFreshness(now, now - 48 * HOUR, thresholds).status).toBe('OVERDUE');
  });
  it('is STALE beyond 48 hours', () => {
    expect(calc.dataFreshness(now, now - 48 * HOUR - 1, thresholds).status).toBe('STALE');
    expect(calc.dataFreshness(now, T('2026-11-29T11:00:00Z'), thresholds)).toEqual({ status: 'STALE', ageHours: 94, ...limits });
  });
  it('never reports the Phase 0 AGING status', () => {
    for (let hours = 0; hours <= 96; hours += 6) {
      expect(['FRESH', 'OVERDUE', 'STALE']).toContain(calc.dataFreshness(now, now - hours * HOUR, thresholds).status);
    }
  });
  it('is NO_DATA when there is no snapshot', () => {
    expect(calc.dataFreshness(now, null, thresholds)).toEqual({ status: 'NO_DATA', ageHours: null, ...limits });
    expect(calc.dataFreshness(now, undefined, thresholds).status).toBe('NO_DATA');
  });
  it('treats a snapshot stamped after the reference time as age zero, not negative', () => {
    expect(calc.dataFreshness(now, now + HOUR, thresholds)).toEqual({ status: 'FRESH', ageHours: 0, ...limits });
  });
  it('follows a project interval override: 8 hours means OVERDUE after 8h and STALE after 16h', () => {
    const eightHourly = { expectedUpdateIntervalHours: 8, staleMultiplier: 2 };
    expect(calc.dataFreshness(now, now - 8 * HOUR, eightHourly)).toEqual({ status: 'FRESH', ageHours: 8, overdueAfterHours: 8, staleAfterHours: 16 });
    expect(calc.dataFreshness(now, now - 8 * HOUR - 1, eightHourly).status).toBe('OVERDUE');
    expect(calc.dataFreshness(now, now - 16 * HOUR, eightHourly).status).toBe('OVERDUE');
    expect(calc.dataFreshness(now, now - 16 * HOUR - 1, eightHourly).status).toBe('STALE');
    // The same 20 hour old snapshot is fresh for a daily project and stale for an 8-hourly one.
    expect(calc.dataFreshness(now, now - 20 * HOUR, thresholds).status).toBe('FRESH');
    expect(calc.dataFreshness(now, now - 20 * HOUR, eightHourly).status).toBe('STALE');
  });
  it('honours a different stale multiplier', () => {
    const tripled = { expectedUpdateIntervalHours: 12, staleMultiplier: 3 };
    expect(calc.dataFreshness(now, now - 30 * HOUR, tripled)).toEqual({ status: 'OVERDUE', ageHours: 30, overdueAfterHours: 12, staleAfterHours: 36 });
    expect(calc.dataFreshness(now, now - 37 * HOUR, tripled).status).toBe('STALE');
  });
  it('is NO_DATA, never FRESH, when the interval settings are missing or unusable', () => {
    const recent = now - HOUR;
    expect(calc.dataFreshness(now, recent, undefined)).toEqual({ status: 'NO_DATA', ageHours: null, overdueAfterHours: null, staleAfterHours: null });
    expect(calc.dataFreshness(now, recent, { expectedUpdateIntervalHours: 0, staleMultiplier: 2 }).status).toBe('NO_DATA');
    expect(calc.dataFreshness(now, recent, { expectedUpdateIntervalHours: 24, staleMultiplier: 0.5 }).status).toBe('NO_DATA');
    expect(calc.dataFreshness(now, recent, { expectedUpdateIntervalHours: '24', staleMultiplier: 2 }).status).toBe('NO_DATA');
  });
});

describe('candidateIncidencePct (provisional definition A)', () => {
  it('is completes over completes plus terminates', () => {
    expect(calc.candidateIncidencePct(75, 682)).toBe(9.9);
    expect(calc.candidateIncidencePct(50, 50)).toBe(50);
  });
  it('is unknown when nobody has been screened or an input is missing', () => {
    expect(calc.candidateIncidencePct(0, 0)).toBeNull();
    expect(calc.candidateIncidencePct(null, 10)).toBeNull();
  });
});

describe('classifyRisk', () => {
  const base = {
    stage: 'FULL_LAUNCH', target: 1000, netValid: 600, remaining: 400, deadlinePassed: false,
    freshnessStatus: 'FRESH', freshnessAgeHours: 2, requiredPerDay: 50, observedPerDay: 80, projectedShortfall: 0,
    grossCompletes: 620, rejectionRatePct: 3.2, recentIncidenceRatio: 1, recentScreened: 500, loiRatio: 1, worstQuotaCell: null,
  };
  const classify = (overrides) => calc.classifyRisk({ ...base, ...overrides }, RULES);
  const codes = (result) => result.reasons.map((r) => r.code);

  it('is ON_TRACK only when data is current and no rule fires', () => {
    const result = classify({});
    expect(result.level).toBe('ON_TRACK');
    expect(codes(result)).toEqual(['PACE_SUFFICIENT']);
  });
  it('is CRITICAL for a projected shortfall of at least 10% of target', () => {
    expect(classify({ observedPerDay: 20, projectedShortfall: 100 }).level).toBe('CRITICAL');
    expect(codes(classify({ observedPerDay: 20, projectedShortfall: 250 }))).toContain('PROJECTED_SHORTFALL_MAJOR');
  });
  it('is AT_RISK for a smaller projected shortfall', () => {
    const result = classify({ observedPerDay: 45, projectedShortfall: 99 });
    expect(result.level).toBe('AT_RISK');
    expect(codes(result)).toContain('PROJECTED_SHORTFALL');
  });
  it('is CRITICAL when the deadline has passed with sample outstanding', () => {
    expect(codes(classify({ deadlinePassed: true, requiredPerDay: null }))).toContain('DEADLINE_PASSED');
    expect(classify({ deadlinePassed: true, requiredPerDay: null }).level).toBe('CRITICAL');
  });
  it('is CRITICAL when recent net pace is zero or negative with sample outstanding', () => {
    expect(classify({ observedPerDay: 0, projectedShortfall: 400 }).level).toBe('CRITICAL');
    expect(codes(classify({ observedPerDay: -5, projectedShortfall: 420 }))).toContain('NO_NET_PROGRESS');
  });
  it('never calls a project healthy when data is missing or stale', () => {
    expect(classify({ freshnessStatus: 'NO_DATA', netValid: null, remaining: null }).level).toBe('INSUFFICIENT_DATA');
    expect(classify({ freshnessStatus: 'STALE', freshnessAgeHours: 94 }).level).toBe('INSUFFICIENT_DATA');
    expect(classify({ observedPerDay: null, projectedShortfall: null }).level).toBe('INSUFFICIENT_DATA');
  });
  it('flags rejection rates at the watch and at-risk thresholds', () => {
    expect(classify({ rejectionRatePct: 4.9 }).level).toBe('ON_TRACK');
    expect(classify({ rejectionRatePct: 5 }).level).toBe('WATCH');
    expect(classify({ rejectionRatePct: 10 }).level).toBe('AT_RISK');
  });
  it('does not grade a rejection rate built on too few completes', () => {
    expect(classify({ grossCompletes: 12, rejectionRatePct: 25 }).level).toBe('ON_TRACK');
  });
  it('flags provisional incidence, LOI and quota signals', () => {
    expect(codes(classify({ recentIncidenceRatio: 0.5 }))).toContain('INCIDENCE_WELL_BELOW_EXPECTED');
    expect(classify({ recentIncidenceRatio: 0.7 }).level).toBe('WATCH');
    expect(classify({ recentIncidenceRatio: 0.5, recentScreened: 10 }).level).toBe('ON_TRACK');
    expect(codes(classify({ loiRatio: 1.3 }))).toContain('LOI_ABOVE_EXPECTED');
    expect(classify({ worstQuotaCell: { label: '55+', lagPoints: 28.1 } }).level).toBe('WATCH');
    expect(classify({ worstQuotaCell: { label: '55+', lagPoints: 41 } }).level).toBe('AT_RISK');
    expect(classify({ recentIncidenceRatio: 0.5 }).reasons.every((r) => r.provisional === (r.code !== 'PACE_SUFFICIENT'))).toBe(true);
  });
  it('flags overdue data as WATCH (Phase 0 called this AGING / DATA_AGING)', () => {
    const result = classify({ freshnessStatus: 'OVERDUE', freshnessAgeHours: 30 });
    expect(result.level).toBe('WATCH');
    expect(codes(result)).toEqual(['DATA_OVERDUE']);
    expect(codes(result)).not.toContain('DATA_AGING');
  });
  it('reviews a soft launch without applying delivery pace rules', () => {
    const result = classify({ stage: 'SOFT_LAUNCH', observedPerDay: 1, projectedShortfall: 900, loiRatio: 1.6 });
    expect(result.level).toBe('SOFT_LAUNCH_REVIEW');
    expect(codes(result)).toEqual(['LOI_ABOVE_EXPECTED', 'SOFT_LAUNCH_REVIEW']);
  });
  it('reports completed fieldwork as COMPLETED, noting a close below target', () => {
    expect(classify({ stage: 'COMPLETED', remaining: 0 }).level).toBe('COMPLETED');
    expect(codes(classify({ stage: 'COMPLETED', remaining: 14 }))).toContain('CLOSED_BELOW_TARGET');
  });
  it('is ON_TRACK once the target is reached', () => {
    const result = classify({ remaining: 0, netValid: 1000, requiredPerDay: 0 });
    expect(result.level).toBe('ON_TRACK');
    expect(codes(result)).toEqual(['TARGET_REACHED']);
  });
  it('takes the most severe reason as the level and keeps every reason', () => {
    const result = classify({ observedPerDay: 20, projectedShortfall: 300, rejectionRatePct: 12, loiRatio: 1.4 });
    expect(result.level).toBe('CRITICAL');
    expect(codes(result)).toEqual(['HIGH_REJECTION_RATE', 'LOI_ABOVE_EXPECTED', 'PROJECTED_SHORTFALL_MAJOR']);
  });
});
