import { describe, expect, it } from 'vitest';
import analytics from '../src/analytics.js';
import { freshSeed, REFERENCE_MS } from './helpers/harness.js';

const NOW = REFERENCE_MS;
const projectOf = (ds, id) => ds.projects.find((p) => p.projectId === id);
const codes = (list) => list.map((f) => f.code);

/** A minimal dataset with one project and the given snapshots: enough for every analytical view. */
function single(projectOverrides = {}, snapshots = [], extra = {}) {
  const project = {
    projectId: 'QP-9100', projectName: 'Synthetic test project', clientName: 'Test Client', market: 'United Kingdom', marketCode: 'GB',
    fieldworkStage: 'FULL_LAUNCH', targetSample: 400, expectedIncidencePct: 40, incidencePolicy: 'POLICY_A', expectedLoiMinutes: 10, currency: 'GBP',
    clientCpi: null, budget: null, startAt: '2026-11-20T00:00:00Z', fullLaunchAt: '2026-11-20T00:00:00Z', deadlineAt: '2026-12-10T00:00:00Z',
    clientDeliveryAt: null, timezone: 'Europe/London', expectedUpdateIntervalHours: 24, overDeliveryTolerancePct: 5, ruleOverrides: null, quotaGroups: [],
    ...projectOverrides,
  };
  return {
    revision: 0, projects: [project],
    snapshots: snapshots.map((s, i) => ({ projectId: project.projectId, snapshotId: `${project.projectId}-S${String(i + 1).padStart(2, '0')}`, status: 'ACTIVE', ...s })),
    quotaObservations: [], vendors: [], allocations: [], vendorObservations: [], commitments: [], softLaunchReviews: [], ...extra,
  };
}

describe('survey performance: traffic outcomes', () => {
  it('gives shares of starts only for reported outcomes and names what is missing; rejections stay inside gross completes', () => {
    const view = analytics.buildSurveyPerformance(freshSeed(), projectOf(freshSeed(), 'QP-2601'), NOW);
    const t = view.traffic;
    expect(t.complete).toBe(false);
    expect(t.unreported).toEqual(['technicalFailures']);
    expect(t.categories.find((c) => c.key === 'technicalFailures')).toEqual({ key: 'technicalFailures', label: 'Technical failures', count: null, reported: false, shareOfStartsPct: null });
    expect(t.categories.map((c) => c.key)).not.toContain('rejectedCompletes');
    expect(t.inProgress).toMatchObject({ exact: null, isExact: false, shareOfStartsPct: null });
    expect(t.inProgress.upperBound).toBeGreaterThanOrEqual(0);
    const gross = t.categories.find((c) => c.key === 'grossCompletes');
    expect(gross.shareOfStartsPct).toBe(Math.round((655 / t.starts) * 1000) / 10);
    expect(t.qualityOfGrossCompletes).toEqual({ grossCompletes: 655, confirmedRejections: 20, pendingReview: null, netValidCompletes: 635, reviewedOrAcceptedNotPending: null });
    expect(t.note).toMatch(/do not add up to 100%/);
  });

  it('is exact when every outcome is reported, and keeps a reported zero as zero', () => {
    const ds = single({}, [{ snapshotAt: '2026-12-01T10:00:00Z', starts: 100, grossCompletes: 40, rejectedCompletes: 0, terminates: 50, overQuotas: 0, dropouts: 5, technicalFailures: 0 }]);
    const t = analytics.buildSurveyPerformance(ds, ds.projects[0], NOW).traffic;
    expect(t.complete).toBe(true);
    expect(t.inProgress).toMatchObject({ exact: 5, upperBound: null, isExact: true, shareOfStartsPct: 5 });
    expect(t.categories.map((c) => [c.key, c.count, c.shareOfStartsPct])).toEqual([
      ['grossCompletes', 40, 40], ['terminates', 50, 50], ['overQuotas', 0, 0], ['dropouts', 5, 5], ['technicalFailures', 0, 0],
    ]);
  });
});

describe('survey performance: incidence', () => {
  it('compares the recent window with the window before it under one definition, with points and relative deviation', () => {
    const view = analytics.buildSurveyPerformance(freshSeed(), projectOf(freshSeed(), 'QP-2603'), NOW);
    expect(view.incidence).toMatchObject({ policy: 'POLICY_A', expectedPct: 20 });
    expect(view.incidence.recent).toMatchObject({ pct: 9.9, numerator: 75, denominator: 757, fromSnapshotId: 'QP-2603-S04', toSnapshotId: 'QP-2603-S07', graded: true, deviation: { points: -10.1, relativePct: -50.5 } });
    expect(view.incidence.earlier).toMatchObject({ pct: 18.5, denominator: 758, toSnapshotId: 'QP-2603-S04', graded: true });
    expect(view.incidence.comparability.compatible).toBe(true);
    const declining = view.findings.find((f) => f.code === 'INCIDENCE_DECLINING');
    expect(declining).toMatchObject({ severity: 'WATCH', basis: 'CALCULATED', evidence: { earlierPct: 18.5, recentPct: 9.9, fromSnapshotId: 'QP-2603-S04', toSnapshotId: 'QP-2603-S07' } });
    expect(declining.evidence.observed).toBe(-8.6);
    expect(declining.hypotheses.length).toBeGreaterThan(0);
    expect(declining.hypothesisNote).toMatch(/not treated as cause/);
    expect(view.findings.find((f) => f.code === 'INCIDENCE_BELOW_EXPECTED')).toMatchObject({ severity: 'AT_RISK', evidence: { observed: 9.9, ratioToExpected: 0.5, denominator: 757 } });
  });

  it('derives interval incidence from differences of cumulative counts, never by averaging rates', () => {
    const view = analytics.buildSurveyPerformance(freshSeed(), projectOf(freshSeed(), 'QP-2603'), NOW);
    for (const i of view.intervals.filter((x) => x.incidence.pct !== null)) {
      expect(i.incidence.numerator).toBe(i.changes.grossCompletes);
      expect(i.incidence.denominator).toBe(i.changes.grossCompletes + i.changes.terminates);
    }
    // The first interval ends before full launch (soft launch day) and says so.
    expect(view.intervals[0]).toMatchObject({ fromSnapshotId: 'QP-2603-S01', beforeFullLaunch: false });
    expect(view.series[0]).toMatchObject({ snapshotId: 'QP-2603-S01', beforeFullLaunch: true });
  });

  it('flags a definition change instead of drawing it as a trend (Policy B needs qualified over-quotas)', () => {
    const base = { rejectedCompletes: 0, overQuotas: 10, starts: 900 };
    const ds = single({ incidencePolicy: 'POLICY_B' }, [
      { snapshotAt: '2026-11-28T10:00:00Z', grossCompletes: 100, terminates: 150, qualifiedOverQuotas: 5, ...base },
      { snapshotAt: '2026-11-29T10:00:00Z', grossCompletes: 160, terminates: 240, qualifiedOverQuotas: null, ...base },
      { snapshotAt: '2026-11-30T10:00:00Z', grossCompletes: 220, terminates: 330, qualifiedOverQuotas: 9, ...base },
    ]);
    const view = analytics.buildSurveyPerformance(ds, ds.projects[0], NOW);
    expect(view.incidence.comparability.compatible).toBe(false);
    expect(view.incidence.comparability.definitionBreaks.map((b) => [b.atSnapshotId, b.from, b.to])).toEqual([
      ['QP-9100-S02', 'POLICY_B', 'NOT_CALCULABLE'], ['QP-9100-S03', 'NOT_CALCULABLE', 'POLICY_B'],
    ]);
    expect(view.intervals.map((i) => i.incidence.reason)).toEqual(['DEFINITION_CHANGED', 'DEFINITION_CHANGED']);
    expect(view.series.map((s) => s.cumulativeIncidencePct)).toEqual([Math.round((105 / 255) * 1000) / 10, null, Math.round((229 / 559) * 1000) / 10]);
    expect(codes(view.findings)).toContain('INCIDENCE_DEFINITION_CHANGED');
  });

  it('keeps an interval below the minimum volume ungraded, and a zero denominator unknown', () => {
    const ds = single({}, [
      { snapshotAt: '2026-11-28T10:00:00Z', grossCompletes: 10, rejectedCompletes: 0, terminates: 10 },
      { snapshotAt: '2026-11-29T10:00:00Z', grossCompletes: 12, rejectedCompletes: 0, terminates: 14 },
      { snapshotAt: '2026-11-30T10:00:00Z', grossCompletes: 12, rejectedCompletes: 0, terminates: 14 },
    ]);
    const view = analytics.buildSurveyPerformance(ds, ds.projects[0], NOW);
    expect(view.intervals[0].incidence).toMatchObject({ pct: 33.3, denominator: 6, belowMinimumVolume: true });
    expect(view.intervals[1].incidence).toMatchObject({ pct: null, denominator: 0, reason: 'NOBODY_SCREENED' });
  });

  it('keeps source-reported incidence separate from the calculated rate', () => {
    const view = analytics.buildSurveyPerformance(freshSeed(), projectOf(freshSeed(), 'QP-2606'), NOW);
    expect(view.incidence.sourceReported).toMatchObject({ pct: 29.9 });
    expect(view.incidence.sourceReported.note).toMatch(/never compared or combined/);
    expect(view.incidence.cumulative.pct).not.toBe(29.9);
  });
});

describe('survey performance: LOI', () => {
  it('keeps the statistic and its unit, and never averages medians', () => {
    const view = analytics.buildSurveyPerformance(freshSeed(), projectOf(freshSeed(), 'QP-2607'), NOW);
    expect(view.loi).toMatchObject({ statistic: 'MEDIAN', unit: 'minutes', expectedMinutes: 12, observedMinutes: 19.5, ratioToExpected: 1.63, deviationMinutes: 7.5, deviationPct: 62.5, aboveTolerance: true });
    expect(view.loi.note).toMatch(/never averaged/);
    expect(view.findings.find((f) => f.code === 'LOI_ABOVE_TOLERANCE')).toMatchObject({ severity: 'WATCH', basis: 'OBSERVED' });
  });

  it('says when LOI stopped being reported, without treating it as zero', () => {
    const view = analytics.buildSurveyPerformance(freshSeed(), projectOf(freshSeed(), 'QP-2606'), NOW);
    expect(view.loi).toMatchObject({ observedMinutes: null, lastReportedMinutes: 16.3, lastReportedAt: '2026-11-26T11:00:00Z', aboveTolerance: null });
    expect(view.loi.series.slice(-3).map((s) => s.medianLoiMinutes)).toEqual([null, null, null]);
    expect(codes(view.findings)).toContain('LOI_NOT_REPORTED_RECENTLY');
  });
});

describe('calendar days in the project time zone', () => {
  it('shows a day without an observation as no figure, never zero, and does not pin a multi-day change on one day', () => {
    // Sydney: observations every two days, so most changes span two local days.
    const view = analytics.buildSurveyPerformance(freshSeed(), projectOf(freshSeed(), 'QP-2608'), NOW);
    const days = view.calendarDays.days;
    expect(view.calendarDays).toMatchObject({ supported: true, timezone: 'Australia/Sydney' });
    expect(days.map((d) => d.kind)).toEqual(['FIRST_OBSERVED_DAY', 'NO_OBSERVATION', 'MULTI_DAY_INTERVAL', 'NO_OBSERVATION', 'MULTI_DAY_INTERVAL',
      'NO_OBSERVATION', 'MULTI_DAY_INTERVAL', 'NO_OBSERVATION', 'MULTI_DAY_INTERVAL', 'CONSECUTIVE_DAY_CHANGE']);
    const empty = days[1];
    expect(empty).toMatchObject({ date: '2026-11-16', observationCount: 0, cumulative: null, change: null });
    const multi = days[2];
    expect(multi.change).toMatchObject({ spansDays: 2, intervalHours: 48, netValidCompletes: 117, estimatedNetPerDay: 58.5 });
    expect(multi.change.estimateLabel).toMatch(/^ESTIMATE/);
    expect(days[9].change).toMatchObject({ spansDays: 1, estimatedNetPerDay: null, estimateLabel: null, netValidCompletes: 18 });
  });

  it('buckets by local date, not UTC date (Sydney is ahead of UTC)', () => {
    const view = analytics.buildSurveyPerformance(freshSeed(), projectOf(freshSeed(), 'QP-2608'), NOW);
    // The first snapshot was observed at 2026-11-14T22:00Z, which is 15 November in Sydney.
    expect(view.calendarDays.days[0]).toMatchObject({ date: '2026-11-15', lastSnapshotId: 'QP-2608-S01', startUtc: '2026-11-14T13:00:00Z' });
  });

  it('gives a 23-hour or 25-hour day across a daylight-saving change and keeps pace in elapsed UTC time', () => {
    const ds = single({ timezone: 'Europe/London', startAt: '2026-10-20T00:00:00Z', fullLaunchAt: '2026-10-20T00:00:00Z', deadlineAt: '2026-11-10T00:00:00Z' }, [
      { snapshotAt: '2026-10-24T22:30:00Z', grossCompletes: 100, rejectedCompletes: 0 },
      { snapshotAt: '2026-10-25T23:30:00Z', grossCompletes: 150, rejectedCompletes: 0 },
      { snapshotAt: '2026-10-27T10:00:00Z', grossCompletes: 200, rejectedCompletes: 2 },
    ]);
    const now = Date.parse('2026-10-27T12:00:00Z');
    const view = analytics.buildSurveyPerformance(ds, ds.projects[0], now);
    const days = view.calendarDays.days;
    // 22:30Z on 24 October is 23:30 BST; 23:30Z on 25 October is 23:30 GMT: the 25th lasted 25 hours.
    expect(days.map((d) => [d.date, d.dayLengthHours, d.kind])).toEqual([
      ['2026-10-24', 24, 'FIRST_OBSERVED_DAY'], ['2026-10-25', 25, 'CONSECUTIVE_DAY_CHANGE'], ['2026-10-26', 24, 'NO_OBSERVATION'], ['2026-10-27', 24, 'MULTI_DAY_INTERVAL'],
    ]);
    expect(days[1].change).toMatchObject({ intervalHours: 25, netValidCompletes: 50 });
    expect(days[3].change).toMatchObject({ spansDays: 2, netValidCompletes: 48 });
    expect(view.intervals.map((i) => i.hours)).toEqual([25, 34.5]);
  });

  it('declines to bucket a zone it has no rules for, rather than guess', () => {
    const ds = single({ timezone: 'Africa/Casablanca' }, [{ snapshotAt: '2026-12-01T10:00:00Z', grossCompletes: 10, rejectedCompletes: 0 }]);
    const view = analytics.buildSurveyPerformance(ds, ds.projects[0], NOW);
    expect(view.calendarDays).toMatchObject({ supported: false, reason: 'TIMEZONE_RULES_NOT_AVAILABLE', days: [] });
    expect(view.series[0].localDate).toBeNull();
  });
});

describe('irregular, falling and corrected observations', () => {
  it('measures intervals by actual elapsed time and keeps a fall in net valid as observed', () => {
    const view = analytics.buildSurveyPerformance(freshSeed(), projectOf(freshSeed(), 'QP-2605'), NOW);
    const fell = view.intervals.find((i) => i.netValidFell);
    expect(fell).toMatchObject({ fromSnapshotId: 'QP-2605-S05', toSnapshotId: 'QP-2605-S06', changes: { netValidCompletes: -5, rejectedCompletes: 70, grossCompletes: 65 } });
    expect(view.findings.find((f) => f.code === 'NET_VALID_FELL')).toMatchObject({ basis: 'OBSERVED', evidence: { netChange: -5 } });
  });

  it('drives every series from current observations only and lists superseded ones', () => {
    const ds = freshSeed();
    const s = ds.snapshots.find((x) => x.snapshotId === 'QP-2601-S07');
    ds.snapshots.push({ ...s, snapshotId: 'QP-2601-S08', grossCompletes: 640, rejectedCompletes: 20, corrects: 'QP-2601-S07' });
    s.status = 'SUPERSEDED';
    s.supersededBy = 'QP-2601-S08';
    const view = analytics.buildSurveyPerformance(ds, projectOf(ds, 'QP-2601'), NOW);
    expect(view.series.map((x) => x.snapshotId)).not.toContain('QP-2601-S07');
    expect(view.series.at(-1)).toMatchObject({ snapshotId: 'QP-2601-S08', netValidCompletes: 620 });
    expect(view.corrections).toMatchObject({ supersededCount: 1, superseded: [{ snapshotId: 'QP-2601-S07', supersededBy: 'QP-2601-S08' }] });
  });
});

describe('completion checkpoints', () => {
  it('names the first observation at or above each checkpoint and never invents a crossing time', () => {
    const view = analytics.buildSurveyPerformance(freshSeed(), projectOf(freshSeed(), 'QP-2603'), NOW);
    expect(view.checkpoints.thresholdsPct).toEqual([30, 50, 70]);
    const [c30, c50, c70] = view.checkpoints.items;
    expect(c30).toMatchObject({ checkpointPct: 30, thresholdCompletes: 120, reached: true, observation: { snapshotId: 'QP-2603-S04', reachedAfter: '2026-11-28T13:00:00Z', reachedBy: '2026-11-29T13:00:00Z', netValidCompletes: 137 } });
    expect(c50).toMatchObject({ reached: true, observation: { snapshotId: 'QP-2603-S07', netValidCompletes: 210, localDate: '2026-12-02' } });
    expect(c70).toEqual({ checkpointPct: 70, thresholdCompletes: 280, reached: false, remainingToCheckpoint: 70, observation: null });
    expect(view.checkpoints.note).toMatch(/not known and is not estimated/);
  });

  it('notes when net valid later fell back below a checkpoint', () => {
    const ds = single({ targetSample: 100 }, [
      { snapshotAt: '2026-11-28T10:00:00Z', grossCompletes: 31, rejectedCompletes: 0 },
      { snapshotAt: '2026-11-29T10:00:00Z', grossCompletes: 32, rejectedCompletes: 5 },
    ]);
    const c30 = analytics.buildSurveyPerformance(ds, ds.projects[0], NOW).checkpoints.items[0];
    expect(c30.observation).toMatchObject({ snapshotId: 'QP-9100-S01', fellBelowLaterAt: '2026-11-29T10:00:00Z' });
  });
});

describe('quota intelligence', () => {
  it('projects each hard cell from its own pace and grades a critical interlocked cell', () => {
    const q = analytics.buildQuotaIntelligence(freshSeed(), projectOf(freshSeed(), 'QP-2605'), NOW);
    const cell = q.groups[0].cells.find((c) => c.cellId === 'M_18_44');
    expect(cell).toMatchObject({ enforcement: 'HARD', target: 150, validCompletes: 41, remainingSample: 109, status: 'CRITICAL', pace: { observedPerDay: 2.3, fromObservationId: expect.any(String) } });
    expect(cell.projection).toMatchObject({ projectedAtDeadline: 51, projectedShortfall: 99, targetCappedAttainment: 51 });
    expect(q.groups[0].matrix).toEqual({
      rowDimension: 'Gender', columnDimension: 'Age', rows: ['Female', 'Male'], columns: ['18-44', '45+'], cells: [['F_18_44', 'F_45P'], ['M_18_44', 'M_45P']],
    });
    expect(q.outstandingHardRequirements[0]).toMatchObject({ cellId: 'M_18_44', status: 'CRITICAL', projectedShortfall: 99 });
    expect(q.findings.find((f) => f.code === 'HARD_CELL_PROJECTED_SHORTFALL_MAJOR')).toMatchObject({ severity: 'CRITICAL', basis: 'PROJECTION', evidence: { cellId: 'M_18_44', illustrative: true } });
  });

  it('records falls of a cell count as reopened requirements', () => {
    const q = analytics.buildQuotaIntelligence(freshSeed(), projectOf(freshSeed(), 'QP-2605'), NOW);
    const m = q.groups[0].cells.find((c) => c.cellId === 'M_18_44');
    expect(m.falls).toEqual([{ fromObservationId: expect.any(String), toObservationId: expect.any(String), fromAt: '2026-11-30T12:00:00Z', toAt: '2026-12-01T12:00:00Z', fall: 3 }]);
    expect(m.reopenedBy).toBe(0);
  });

  it('never treats a soft target as a delivery constraint', () => {
    const q = analytics.buildQuotaIntelligence(freshSeed(), projectOf(freshSeed(), 'QP-2604'), NOW);
    const metro = q.groups.find((g) => g.groupId === 'metro').cells[0];
    expect(metro.enforcement).toBe('SOFT');
    expect(['WATCH', 'ON_TRACK', 'MET', 'NOT_PROJECTED']).toContain(metro.status);
    expect(q.outstandingHardRequirements.map((c) => c.cellId)).not.toContain('METRO');
    expect(q.summary).toMatchObject({ hardCells: 3, softCells: 1, critical: 1 });
  });

  it('never adds overlapping groups and does not infer joint feasibility from marginals', () => {
    const q = analytics.buildQuotaIntelligence(freshSeed(), projectOf(freshSeed(), 'QP-2604'), NOW);
    expect(q.jointFeasibility.status).toBe('NOT_ESTABLISHED');
    expect(q.jointFeasibility.unobservedPairs).toEqual([['Age band', 'Metro minimum']]);
    expect(q.groups.find((g) => g.groupId === 'metro').remainingSample).toBeNull();
    expect(q.groups.find((g) => g.groupId === 'age-band').remainingSample).toBe(1200 - 847);
    expect(q).not.toHaveProperty('totalOutstanding');
  });

  it('treats intersections as observed when an interlocked group covers the marginal dimensions', () => {
    const q = analytics.buildQuotaIntelligence(freshSeed(), projectOf(freshSeed(), 'QP-2601'), NOW);
    expect(q.jointFeasibility.status).toBe('OBSERVED');
  });

  it('does not call a project delivered when the total is covered but a hard cell is unmet', () => {
    const q = analytics.buildQuotaIntelligence(freshSeed(), projectOf(freshSeed(), 'QP-2608'), NOW);
    expect(q).toMatchObject({ targetCovered: true, deliveryStatus: 'TARGET_COVERED_HARD_QUOTA_UNMET', netValidCompletes: 512 });
    expect(q.groups[0].cells.find((c) => c.cellId === 'A18_34')).toMatchObject({ status: 'CLOSED_UNMET', remainingSample: 12 });
    expect(q.findings.find((f) => f.code === 'TARGET_COVERED_HARD_QUOTA_UNMET')).toMatchObject({ severity: 'INFO', basis: 'OBSERVED' });
  });

  it('keeps a cell without observations unknown', () => {
    const ds = freshSeed();
    ds.quotaObservations = ds.quotaObservations.filter((q) => q.cellId !== 'A55P');
    const q = analytics.buildQuotaIntelligence(ds, projectOf(ds, 'QP-2604'), NOW);
    expect(q.groups[0].cells.find((c) => c.cellId === 'A55P')).toMatchObject({ validCompletes: null, remainingSample: null, status: 'INSUFFICIENT_DATA', projection: null });
    expect(codes(q.findings)).toContain('HARD_CELL_NOT_REPORTED');
  });
});

describe('vendor intelligence', () => {
  it('compares rejection rates only above the minimum volume, against the pooled rate of the other vendors', () => {
    const v = analytics.buildVendorIntelligence(freshSeed(), projectOf(freshSeed(), 'QP-2605'), NOW);
    expect(v.comparison.rejection.rows).toEqual([
      { vendorId: 'VN-103', vendorName: 'SampleHarbor', rejectionRatePct: 29.7, grossCompletes: 310, othersPooledRatePct: 7.3, gapPoints: 22.4 },
      { vendorId: 'VN-101', vendorName: 'Panelwise Global', rejectionRatePct: 7.3, grossCompletes: 220, othersPooledRatePct: 29.7, gapPoints: -22.4 },
    ]);
    const f = v.findings.find((x) => x.code === 'VENDOR_REJECTION_ABOVE_PEERS');
    expect(f).toMatchObject({ severity: 'WATCH', evidence: { vendorId: 'VN-103', gapPoints: 22.4 } });
    expect(f.hypothesisNote).toMatch(/not by itself evidence that the vendor is at fault/);
    expect(v).not.toHaveProperty('score');
  });

  it('reports missing vendor data as missing, never as poor performance', () => {
    const v = analytics.buildVendorIntelligence(freshSeed(), projectOf(freshSeed(), 'QP-2602'), NOW);
    const silent = v.vendors.find((x) => x.vendorId === 'VN-104');
    expect(silent).toMatchObject({ latest: null, coverage: { reporting: false } });
    expect(v.findings.find((x) => x.code === 'VENDOR_NOT_REPORTING')).toMatchObject({ severity: 'INFO', basis: 'MISSING_DATA' });
    const traffic = analytics.buildVendorIntelligence(freshSeed(), projectOf(freshSeed(), 'QP-2601'), NOW);
    expect(traffic.comparison.incidence.notComparable).toEqual([{ vendorId: 'VN-102', reason: 'SCREENING_TERMINATES_NOT_REPORTED' }]);
  });

  it('keeps allocation, remaining allocation and additional capacity apart, with commitment timing', () => {
    const v = analytics.buildVendorIntelligence(freshSeed(), projectOf(freshSeed(), 'QP-2602'), NOW);
    const p = v.vendors.find((x) => x.vendorId === 'VN-101');
    expect(p.capacityBreakdown).toMatchObject({ allocatedCompletes: 500, deliveredValidCompletes: 304, remainingAllocation: 196, confirmedAdditional: 120, unconfirmedAdditional: 0 });
    expect(p.commitments[0]).toMatchObject({ commitmentId: 'CM-2602-01', cpiBasis: 'VALID_COMPLETE', timing: 'BEFORE_DEADLINE', scope: 'PROJECT' });
    expect(v.vendors.find((x) => x.vendorId === 'VN-104').commitments[0]).toMatchObject({ status: 'UNKNOWN', timing: 'NOT_STATED' });
    expect(codes(v.findings)).toContain('COMMITMENT_CAPACITY_UNKNOWN');
  });

  it('marks a commitment whose promised date has passed as OVERDUE, apart from one due after the deadline', () => {
    const ds = freshSeed();
    ds.commitments.find((c) => c.commitmentId === 'CM-2602-01').deliverBy = '2026-12-02T12:00:00Z';
    ds.commitments.find((c) => c.commitmentId === 'CM-2602-02').deliverBy = '2026-12-06T12:00:00Z';
    const v = analytics.buildVendorIntelligence(ds, projectOf(ds, 'QP-2602'), NOW);
    const all = v.vendors.flatMap((x) => x.commitments);
    expect(all.find((c) => c.commitmentId === 'CM-2602-01').timing).toBe('OVERDUE');
    expect(all.find((c) => c.commitmentId === 'CM-2602-02').timing).toBe('AFTER_DEADLINE');
    expect(v.findings.find((f) => f.code === 'COMMITMENT_OVERDUE')).toMatchObject({ severity: 'WATCH', evidence: { commitmentId: 'CM-2602-01' } });
  });

  it('groups CPIs by currency and declared billing basis, and never converts', () => {
    const v = analytics.buildVendorIntelligence(freshSeed(), projectOf(freshSeed(), 'QP-2601'), NOW);
    expect(v.comparison.cpi.groups).toEqual([
      { currency: 'GBP', cpiBasis: 'VALID_COMPLETE', vendors: [{ vendorId: 'VN-101', cpi: 2.6 }] },
      { currency: 'GBP', cpiBasis: null, vendors: [{ vendorId: 'VN-102', cpi: 2.9 }] },
    ]);
  });

  it('pools rates across projects from counts, and sums only each project\'s latest observation', () => {
    const all = analytics.buildPortfolioVendors(freshSeed(), NOW);
    const vn101 = all.vendors.find((v) => v.vendorId === 'VN-101');
    expect(vn101.projects.map((p) => p.projectId)).toEqual(['QP-2601', 'QP-2602', 'QP-2605']);
    expect(vn101.totals).toMatchObject({ validCompletes: 381 + 304 + 204, pooledGrossCompletes: 393 + 314 + 220, pooledRejectionRatePct: Math.round(((12 + 10 + 16) / (393 + 314 + 220)) * 1000) / 10 });
    expect(all.notes.join(' ')).toMatch(/No universal vendor score/);
  });
});

describe('quality intelligence', () => {
  it('keeps the replacement requirement inside the outstanding sample and lists reopened quota requirements', () => {
    const q = analytics.buildQualityIntelligence(freshSeed(), projectOf(freshSeed(), 'QP-2605'), NOW);
    expect(q.position).toMatchObject({ grossCompletes: 530, confirmedRejections: 108, pendingReview: 26, netValidCompletes: 422, outstandingSample: 178, replacementRequirement: 108, outstandingNotYetDelivered: 70, netValidIfAllPendingRejected: 396 });
    expect(q.position.replacementRequirement + q.position.outstandingNotYetDelivered).toBe(q.position.outstandingSample);
    expect(q.reopenedQuotaRequirements.map((r) => [r.cellId, r.totalFall, r.stillBelowPeakBy])).toEqual([['F_18_44', 1, 0], ['F_45P', 1, 0], ['M_18_44', 3, 0]]);
    expect(q.vendors.coverage).toEqual({ allocated: 2, reportingRejections: 2 });
    expect(codes(q.findings)).toEqual(expect.arrayContaining(['REJECTION_RATE_ABOVE_THRESHOLD', 'NET_VALID_FELL', 'PENDING_REVIEW_OUTSTANDING', 'HARD_QUOTA_REQUIREMENT_REOPENED']));
  });

  it('labels interval rejections as confirmations, not an interval rejection rate', () => {
    const q = analytics.buildQualityIntelligence(freshSeed(), projectOf(freshSeed(), 'QP-2605'), NOW);
    expect(q.intervals.find((i) => i.netValidFell)).toMatchObject({ grossAdded: 65, rejectionsConfirmed: 70, netChange: -5 });
    expect(q.intervalNote).toMatch(/not a rejection rate/);
  });
});

describe('explainable delivery forecast', () => {
  it('explains the baseline step by step and keeps vendor capacity out of it', () => {
    const f = analytics.buildDeliveryForecast(freshSeed(), projectOf(freshSeed(), 'QP-2602'), NOW);
    expect(f).toMatchObject({ state: 'BASELINE', pace: { observedPerDay: 40.3, requiredPerDay: 139.3, fromSnapshotId: 'QP-2602-S06', toSnapshotId: 'QP-2602-S09' } });
    expect(f.baseline).toMatchObject({ kind: 'BASELINE_CONSTANT_PACE', rawProjectedNetAtDeadline: 569, targetCappedAttainment: 569, projectedShortfall: 231, projectedExcess: 0, boundedAtZero: false });
    expect(f.explanation).toContain('Baseline: 475 + 40.3/day x 2.33 days = 569 (rounded down); shortfall 231.');
    expect(f.assumptions.join(' ')).toMatch(/Vendor capacity and commitments are not part of the baseline/);
    expect(f.evidence.note).toMatch(/No probability is given/);
    expect(f).not.toHaveProperty('confidence');
  });

  it('distinguishes raw projection from target-capped attainment when delivery exceeds the target', () => {
    const f = analytics.buildDeliveryForecast(freshSeed(), projectOf(freshSeed(), 'QP-2601'), NOW);
    expect(f.baseline).toMatchObject({ rawProjectedNetAtDeadline: 1213, targetCappedAttainment: 1000, projectedExcess: 213, projectedShortfall: 0 });
    expect(f.timeToTarget.beforeDeadline).toBe(true);
  });

  it('reports aggregate coverage and hard quota feasibility separately', () => {
    const f = analytics.buildDeliveryForecast(freshSeed(), projectOf(freshSeed(), 'QP-2604'), NOW);
    expect(f.baseline.projectedShortfall).toBe(0);
    expect(f.quota.hardQuotaFeasibility).toBe('SOME_PROJECTED_SHORT');
    expect(f.quota.hardCellsProjectedShort.map((c) => [c.cellId, c.projectedShortfall])).toEqual([['A55P', 49]]);
  });

  it.each([
    ['QP-2606', 'STALE_DATA', 'NOT_AVAILABLE'],
    ['QP-2607', 'SOFT_LAUNCH', 'NOT_APPLICABLE'],
    ['QP-2608', 'COMPLETED', 'NOT_APPLICABLE'],
  ])('%s: %s, no projection', (id, state, kind) => {
    const f = analytics.buildDeliveryForecast(freshSeed(), projectOf(freshSeed(), id), NOW);
    expect(f.state).toBe(state);
    expect(f.baseline).toMatchObject({ kind, illustrative: true });
    expect(f.baseline.rawProjectedNetAtDeadline).toBeUndefined();
  });

  it('handles no history, a single snapshot, an expired deadline and a met target', () => {
    const none = single({}, []);
    expect(analytics.buildDeliveryForecast(none, none.projects[0], NOW)).toMatchObject({ state: 'NO_HISTORY', evidence: { level: 'INSUFFICIENT' } });
    const one = single({}, [{ snapshotAt: '2026-12-02T10:00:00Z', grossCompletes: 50, rejectedCompletes: 0 }]);
    expect(analytics.buildDeliveryForecast(one, one.projects[0], NOW)).toMatchObject({ state: 'INSUFFICIENT_HISTORY', evidence: { level: 'INSUFFICIENT' } });
    const expired = single({ deadlineAt: '2026-12-02T00:00:00Z' }, [
      { snapshotAt: '2026-12-01T10:00:00Z', grossCompletes: 50, rejectedCompletes: 0 }, { snapshotAt: '2026-12-02T23:00:00Z', grossCompletes: 70, rejectedCompletes: 0 },
    ]);
    expect(analytics.buildDeliveryForecast(expired, expired.projects[0], NOW)).toMatchObject({ state: 'DEADLINE_PASSED', time: { deadlinePassed: true, remainingHours: 0 } });
    const met = single({ targetSample: 60 }, [
      { snapshotAt: '2026-12-01T10:00:00Z', grossCompletes: 50, rejectedCompletes: 0 }, { snapshotAt: '2026-12-02T23:00:00Z', grossCompletes: 70, rejectedCompletes: 0 },
    ]);
    expect(analytics.buildDeliveryForecast(met, met.projects[0], NOW)).toMatchObject({ state: 'TARGET_MET', timeToTarget: { daysNeededAtObservedPace: null } });
  });

  it('keeps a negative pace as observed and floors the projection at zero', () => {
    const ds = single({ deadlineAt: '2026-12-20T00:00:00Z' }, [
      { snapshotAt: '2026-12-01T09:00:00Z', grossCompletes: 50, rejectedCompletes: 0 },
      { snapshotAt: '2026-12-03T09:00:00Z', grossCompletes: 52, rejectedCompletes: 40 },
    ]);
    const f = analytics.buildDeliveryForecast(ds, ds.projects[0], NOW);
    expect(f.pace).toMatchObject({ observedPerDay: -19, negative: true });
    expect(f.baseline).toMatchObject({ rawProjectedNetAtDeadline: 0, boundedAtZero: true, projectedShortfall: 400 });
    expect(f.timeToTarget.daysNeededAtObservedPace).toBeNull();
  });

  it('marks evidence as limited when observation intervals are irregular', () => {
    const ds = single({}, [
      { snapshotAt: '2026-11-25T09:00:00Z', grossCompletes: 50, rejectedCompletes: 0 },
      { snapshotAt: '2026-12-02T09:00:00Z', grossCompletes: 150, rejectedCompletes: 0 },
      { snapshotAt: '2026-12-03T08:00:00Z', grossCompletes: 170, rejectedCompletes: 0 },
    ]);
    const f = analytics.buildDeliveryForecast(ds, ds.projects[0], NOW);
    expect(f.evidence.level).toBe('LIMITED');
    expect(f.evidence.intervalHours).toEqual([168, 23]);
    expect(f.evidence.reasons.join(' ')).toMatch(/irregular/);
  });
});

describe('delivery outlook: aggregate and mandatory quota risk kept apart', () => {
  it.each([
    ['QP-2601', 'ON_TRACK', false],
    ['QP-2602', 'AGGREGATE_SHORT', false],
    ['QP-2604', 'AGGREGATE_ON_TRACK_HARD_QUOTA_SHORT', true],
    ['QP-2605', 'AGGREGATE_SHORT', true],
    ['QP-2606', 'NOT_PROJECTED', false],
    ['QP-2608', 'CLOSED_HARD_QUOTA_UNMET', true],
  ])('%s: %s', (id, status, risk) => {
    const f = analytics.buildDeliveryForecast(freshSeed(), projectOf(freshSeed(), id), NOW);
    expect(f.deliveryOutlook).toMatchObject({ status, mandatoryQuotaRisk: risk });
  });

  it('names the critical mandatory cell even when the total is on track', () => {
    const f = analytics.buildDeliveryForecast(freshSeed(), projectOf(freshSeed(), 'QP-2604'), NOW);
    expect(f.baseline.projectedShortfall).toBe(0);
    expect(f.deliveryOutlook).toMatchObject({ aggregate: 'ON_TRACK', hardQuota: 'SOME_PROJECTED_SHORT', criticalHardCells: [{ cellId: 'A55P', projectedShortfall: 49 }] });
    expect(f.deliveryOutlook.message).toMatch(/delivery as specified is not established/);
  });

  it('separates confirmed incremental capacity from confirmed capacity already in normal delivery', () => {
    const v = analytics.buildVendorIntelligence(freshSeed(), projectOf(freshSeed(), 'QP-2605'), NOW);
    expect(v.vendors.find((x) => x.vendorId === 'VN-101').capacityBreakdown).toMatchObject({ confirmedAdditional: 40, confirmedIncremental: 0, confirmedIncludedInBaseline: 40 });
    const v2 = analytics.buildVendorIntelligence(freshSeed(), projectOf(freshSeed(), 'QP-2602'), NOW);
    expect(v2.vendors.find((x) => x.vendorId === 'VN-101').capacityBreakdown).toMatchObject({ confirmedIncremental: 120, confirmedIncludedInBaseline: 0 });
    expect(v2.vendors.find((x) => x.vendorId === 'VN-101').commitments[0].capacityBasis).toBe('INCREMENTAL');
  });
});

describe('calendar days outside the verified time-zone range', () => {
  it('fail explicitly instead of using an unverified offset', () => {
    const ds = single({ startAt: '2024-12-20T00:00:00Z', fullLaunchAt: '2024-12-20T00:00:00Z', deadlineAt: '2025-01-10T00:00:00Z' }, [
      { snapshotAt: '2024-12-30T10:00:00Z', grossCompletes: 5, rejectedCompletes: 0 },
      { snapshotAt: '2025-01-02T10:00:00Z', grossCompletes: 9, rejectedCompletes: 0 },
    ]);
    const view = analytics.buildSurveyPerformance(ds, ds.projects[0], Date.parse('2025-01-03T00:00:00Z'));
    expect(view.calendarDays).toMatchObject({ supported: false, reason: 'DATE_OUTSIDE_SUPPORTED_RANGE', days: [] });
    expect(view.series.map((s) => s.localDate)).toEqual([null, '2025-01-02']);
  });
});

describe('portfolio command centre', () => {
  const portfolio = (filters = {}) => {
    const parsed = analytics.parsePortfolioFilters(filters);
    expect(parsed.errors).toEqual([]);
    return analytics.buildPortfolioIntelligence(freshSeed(), NOW, parsed.filters);
  };

  it('aggregates active projects only, with reporting coverage, and keeps the Phase 1 totals', () => {
    const p = portfolio();
    expect(p.kpis).toMatchObject({
      activeProjects: 7, onTrack: 1, watch: 1, atRisk: 2, watchOrAtRisk: 3, critical: 1, insufficientData: 1, softLaunchReview: 1, targetSample: 5300,
      netValidCompletes: { value: 3025, projectsReporting: 7, projectsInScope: 7, complete: true },
      confirmedRejections: { value: 182, projectsReporting: 7 },
      outstandingSample: { value: 2275 },
      pendingReview: { value: 26, projectsReporting: 1, projectsInScope: 7, complete: false },
      completionPct: 57.1,
      freshness: { FRESH: 6, OVERDUE: 0, STALE: 1, NO_DATA: 0 },
    });
    expect(p.kpis.upcomingDeadlines).toMatchObject({ horizonDays: 3, count: 1, projects: [{ projectId: 'QP-2602', projectedShortfall: 231 }] });
    expect(p.kpis.criticalQuotaCells).toEqual({ count: 2, projectIds: ['QP-2605', 'QP-2604'] });
    expect(p.kpis.projectsRequiringIntervention.projectIds).toEqual(['QP-2602', 'QP-2605', 'QP-2604', 'QP-2603', 'QP-2606']);
    expect(p.scope).toMatchObject({ projectsInScope: 8, activeProjectsInScope: 7, completedProjectsInScope: 1 });
  });

  it('builds a deterministic, rule-based attention queue with evidence and links', () => {
    const p = portfolio();
    const items = p.attention.items;
    expect(items[0]).toMatchObject({ projectId: 'QP-2602', code: 'PROJECTED_SHORTFALL_MAJOR', severity: 'CRITICAL', title: 'Deadline in 2.33 days with projected shortfall', source: 'RULE_BASED', link: { view: 'recovery', href: '/projects/QP-2602/recovery' } });
    expect(items.map((i) => i.code)).toContain('HARD_QUOTA_CELL_BEHIND_PACE');
    expect(items.map((i) => i.code)).toContain('VENDOR_REJECTION_ABOVE_PEERS:VN-103');
    expect(items.find((i) => i.projectId === 'QP-2606')).toMatchObject({ code: 'STALE_DATA', severity: 'AT_RISK' });
    expect(items.find((i) => i.projectId === 'QP-2607' && i.code === 'SOFT_LAUNCH_REVIEW')).toMatchObject({ severity: 'WATCH' });
    // A cell covered by a Phase 2 quota item is not listed again under its Phase 1 lag reason.
    expect(items.filter((i) => i.projectId === 'QP-2605' && /QUOTA/.test(i.code)).map((i) => i.code)).toEqual(['HARD_QUOTA_CELL_BEHIND_PACE']);
    for (const i of items) expect(i.evidence === null || typeof i.evidence === 'object').toBe(true);
    expect(items.every((i) => i.projectId !== 'QP-2608')).toBe(true);
    expect(p.attention.note).toMatch(/Not AI-generated/);
    expect(portfolio().attention).toEqual(p.attention);
  });

  it('applies filters to the rows AND to the aggregates', () => {
    const p = portfolio({ market: 'United States' });
    expect(p.projects.map((r) => r.projectId).sort()).toEqual(['QP-2603', 'QP-2605']);
    expect(p.kpis).toMatchObject({ activeProjects: 2, targetSample: 1000, netValidCompletes: { value: 210 + 422 } });
    expect(p.attention.items.every((i) => ['QP-2603', 'QP-2605'].includes(i.projectId))).toBe(true);
    expect(portfolio({ deadlineWithinDays: 3 }).projects.map((r) => r.projectId)).toEqual(['QP-2602']);
    expect(portfolio({ search: 'snack' }).projects.map((r) => r.projectId)).toEqual(['QP-2604']);
    expect(portfolio({ stage: 'COMPLETED' }).kpis.activeProjects).toBe(0);
    expect(portfolio({ freshness: 'STALE' }).projects.map((r) => r.projectId)).toEqual(['QP-2606']);
  });

  it('sorts with unknown values last in either direction', () => {
    const asc = portfolio({ sort: 'projectedShortfall', direction: 'ASC' }).projects.map((r) => r.projectedShortfall);
    const desc = portfolio({ sort: 'projectedShortfall', direction: 'DESC' }).projects.map((r) => r.projectedShortfall);
    expect(asc.slice(-3)).toEqual([null, null, null]);
    expect(desc.slice(-3)).toEqual([null, null, null]);
    expect(desc[0]).toBe(231);
  });

  it('refuses unknown filters by name and invalid values', () => {
    expect(analytics.parsePortfolioFilters({ riskLevel: 'CRITICAL' }).errors).toEqual([expect.objectContaining({ field: 'riskLevel', code: 'UNKNOWN_FIELD' })]);
    expect(analytics.parsePortfolioFilters({ risk: 'TERRIBLE' }).errors).toEqual([expect.objectContaining({ field: 'risk', code: 'INVALID_OPTION' })]);
    expect(analytics.parsePortfolioFilters({ deadlineWithinDays: -1 }).errors).toEqual([expect.objectContaining({ code: 'OUT_OF_RANGE' })]);
  });

  it('adds the observed and expected IR and LOI to every row without recalculating them elsewhere', () => {
    const row = portfolio().projects.find((r) => r.projectId === 'QP-2606');
    expect(row).toMatchObject({ expectedIncidencePct: 30, incidenceBasis: 'CALCULATED', expectedLoiMinutes: 16, observedLoiMinutes: null, projectionKind: 'NOT_AVAILABLE' });
  });
});
