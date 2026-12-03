import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import serviceModule from '../index.js';
import seedModule from '../tools/build-seed.js';
import datasetModule from '../src/dataset.js';
import performance from '../src/performance.js';
import rulesModule from '../src/rules.js';
import { ALL_WRITE_METHODS, ENV_KEYS, freshSeed } from './helpers/harness.js';

const { FieldworkService, FieldworkOperations } = serviceModule;
const { buildSeed, SEED_FILE } = seedModule;
const { validateDataset } = datasetModule;
const { RULES, RISK_LEVELS } = rulesModule;

const NOW = Date.parse('2026-12-03T09:00:00Z');
const call = (method, ...args) => JSON.parse(FieldworkService[method](...args));

/**
 * Each test gets its own copy of the seed, so nothing touches the real data folder.
 * The runtime mode is left unset, which is the demo mode: the fixed dataset reference clock,
 * exactly the conditions the Phase 0 figures below were calculated under. Changes stay disabled.
 */
let dataFile;
let savedEnv;
beforeEach(() => {
  savedEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  for (const key of ENV_KEYS) delete process.env[key];
  dataFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'quotapilot-test-')), 'fieldwork.json');
  fs.writeFileSync(dataFile, JSON.stringify(freshSeed()));
  process.env.QUOTAPILOT_DATA_FILE = dataFile;
});
afterEach(() => {
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
  fs.rmSync(path.dirname(dataFile), { recursive: true, force: true });
});

describe('synthetic dataset', () => {
  it('is reproducible: the same seed gives byte-identical output', () => {
    expect(JSON.stringify(buildSeed())).toBe(JSON.stringify(buildSeed()));
  });
  it('matches the committed seed file', () => {
    expect(JSON.parse(fs.readFileSync(SEED_FILE, 'utf8'))).toEqual(buildSeed());
  });
  it('is internally consistent under its metric definitions', () => {
    expect(validateDataset(buildSeed())).toEqual([]);
  });
  it('covers every planned scenario with fictional, synthetic records', () => {
    const dataset = buildSeed();
    expect(dataset.synthetic).toBe(true);
    expect(dataset.projects).toHaveLength(8);
    expect(dataset.snapshots).toHaveLength(52);
    expect(dataset.projects.map((p) => p.scenario)).toEqual([
      'HEALTHY', 'DEADLINE_PACE_SHORTFALL', 'DECLINING_INCIDENCE', 'QUOTA_IMBALANCE', 'QUALITY_REJECTIONS', 'STALE_DATA',
      'SOFT_LAUNCH_REVIEW', 'COMPLETED',
    ]);
    // Phase 1 keeps every other grain in a collection of its own, and starts with an empty history.
    expect(dataset).toMatchObject({ schemaVersion: 2, datasetId: 'quotapilot-synthetic-phase1', revision: 0, softLaunchReviews: [], imports: [], usedGrants: [], auditEvents: [] });
    expect([dataset.quotaObservations.length, dataset.vendors.length, dataset.allocations.length, dataset.vendorObservations.length, dataset.commitments.length]).toEqual([112, 4, 9, 26, 6]);
  });
  it('keeps missing LOI as null rather than zero', () => {
    const stale = buildSeed().snapshots.filter((s) => s.projectId === 'QP-2606');
    expect(stale.at(-1).medianLoiMinutes).toBeNull();
    // Phase 1 no longer stores an availability flag on each snapshot: the performance view reports it.
    expect(stale.at(-1)).not.toHaveProperty('dataAvailability');
    const { data } = call('getProjectPerformance', 'QP-2606');
    expect(data.availability.find((a) => a.key === 'loi')).toEqual({ key: 'loi', label: 'Median LOI', status: 'NOT_REPORTED', detail: null });
    expect(call('getProjectSnapshots', 'QP-2606').data.snapshots.at(-1).medianLoiMinutes).toBeNull();
  });
});

describe('validateDataset', () => {
  const broken = (mutate) => {
    const dataset = freshSeed();
    mutate(dataset);
    return validateDataset(dataset);
  };
  it('rejects non-synthetic data', () => {
    expect(broken((d) => { d.synthetic = false; })).toContain('dataset.synthetic must be true: only synthetic data is allowed');
  });
  it('rejects an invalid target', () => {
    expect(broken((d) => { d.projects[0].targetSample = 0; }).join(' ')).toMatch(/targetSample must be a positive integer/);
  });
  it('rejects rejections above gross completes', () => {
    expect(broken((d) => { d.snapshots[0].rejectedCompletes = 9999; }).join(' ')).toMatch(/rejectedCompletes exceeds grossCompletes/);
  });
  it('rejects starts below the sum of outcomes', () => {
    expect(broken((d) => { d.snapshots[0].starts = 1; }).join(' ')).toMatch(/starts is below the sum of its outcomes/);
  });
  it('rejects a falling cumulative count', () => {
    expect(broken((d) => { d.snapshots[1].grossCompletes = 1; }).join(' ')).toMatch(/cumulative grossCompletes fell/);
  });
  it('rejects quota cells that do not sum to net valid completes', () => {
    // Phase 1 stores quota cells as their own observations (QO-00001 is cell F of QP-2601's first snapshot: 47 of 93).
    expect(broken((d) => { d.quotaObservations[0].validCompletes += 1; })).toEqual([
      'QP-2601: quota group "Gender" at 2026-11-27T08:00:00Z sums to 94, but net valid completes are 93',
    ]);
  });
  it('accepts a legitimate fall in net valid completes', () => {
    const series = performance.buildSnapshotSeries(performance.snapshotsOf(buildSeed(), 'QP-2605'));
    expect(series.map((s) => s.netChangeSincePrevious)).toEqual([null, 81, 79, 72, 65, -5, 52]);
    expect(validateDataset(buildSeed())).toEqual([]);
  });
});

describe('FieldworkService', () => {
  it('reports health with its runtime and dataset', () => {
    const { ok, data, meta } = call('getServiceHealth');
    expect(ok).toBe(true);
    expect(data).toMatchObject({
      status: 'OK', readOnly: true, rulesVersion: RULES.version,
      runtime: { pid: process.pid, nodeVersion: process.version },
      dataset: { synthetic: true, projectCount: 8, snapshotCount: 52, source: 'RUNTIME_STORE' },
    });
    // Phase 1 names the clock after the runtime mode. The demo clock is still the dataset reference time.
    expect(meta).toMatchObject({ synthetic: true, mode: 'demo', storeKind: 'DEMO_WORKSPACE', clockMode: 'DEMO_REFERENCE_TIME', referenceTime: '2026-12-03T09:00:00Z', revision: 0 });
    expect(data.clock).toEqual({ mode: 'DEMO_REFERENCE_TIME', referenceTime: '2026-12-03T09:00:00Z', fixed: true });
    expect(data.writes.enabled).toBe(false);
  });

  it('gives the known portfolio totals for the fixture', () => {
    const { data } = call('getPortfolioOverview');
    expect(data.activeProjectCount).toBe(7);
    expect(data.completedProjectCount).toBe(1);
    expect(data.sample).toMatchObject({
      totalTargetSample: 5300, netValidCompletes: 3025, outstandingSample: 2275, completionPct: 57.1,
      projectsWithUnknownDelivery: 0, projectsWithStaleData: 1,
    });
    expect(data.needsAttentionCount).toBe(4);
    expect(Object.fromEntries(data.riskDistribution.map((r) => [r.level, r.count]))).toEqual({
      CRITICAL: 1, AT_RISK: 2, INSUFFICIENT_DATA: 1, SOFT_LAUNCH_REVIEW: 1, WATCH: 1, ON_TRACK: 1, COMPLETED: 1,
    });
    expect(data.riskDistribution.map((r) => r.level)).toEqual([...RISK_LEVELS]);
    // Phase 1 renamed the middle freshness state from AGING to OVERDUE; the counts are unchanged.
    expect(data.freshness.counts).toEqual({ FRESH: 6, OVERDUE: 0, STALE: 1, NO_DATA: 0 });
    expect(data.nextDeadlines.map((d) => d.projectId)).toEqual(['QP-2602', 'QP-2605', 'QP-2604']);
    // Phase 1 also states how much of those totals rests on the one stale project.
    expect(data.sample.stale).toMatchObject({
      projectCount: 1, projectIds: ['QP-2606'], targetSample: 700, netValidCompletes: 386, outstandingSample: 314,
      shareOfTargetPct: 13.2, shareOfNetValidPct: 12.8, shareOfOutstandingPct: 13.8,
    });
  });

  it('lists projects in priority order with the expected risk levels', () => {
    const { data } = call('listProjects');
    expect(data.total).toBe(8);
    expect(data.projects.map((p) => [p.priorityRank, p.projectId, p.riskLevel])).toEqual([
      [1, 'QP-2602', 'CRITICAL'],
      [2, 'QP-2605', 'AT_RISK'],
      [3, 'QP-2603', 'AT_RISK'],
      [4, 'QP-2606', 'INSUFFICIENT_DATA'],
      [5, 'QP-2607', 'SOFT_LAUNCH_REVIEW'],
      [6, 'QP-2604', 'WATCH'],
      [7, 'QP-2601', 'ON_TRACK'],
      [8, 'QP-2608', 'COMPLETED'],
    ]);
  });

  it('calculates the deadline-pressure project exactly', () => {
    const { data } = call('getProjectPerformance', 'QP-2602');
    expect(data.observed).toMatchObject({
      grossCompletes: 492, rejectedCompletes: 17, netValidCompletes: 475, remainingSample: 325, completionPct: 59.4, rejectionRatePct: 3.5,
    });
    expect(data.schedule).toMatchObject({ remainingHours: 56, remainingDays: 2.33, deadlinePassed: false });
    expect(data.pace).toMatchObject({ requiredPerDay: 139.3, observedPerDay: 40.3, observedNetChange: 121, observedElapsedHours: 72 });
    expect(data.projection).toMatchObject({
      kind: 'BASELINE_CONSTANT_PACE', illustrative: true, projectedNetAtDeadline: 569, projectedShortfall: 231,
    });
    expect(data.risk.level).toBe('CRITICAL');
    expect(data.risk.reasons.map((r) => r.code)).toEqual(['PROJECTED_SHORTFALL_MAJOR']);
  });

  it('explains each scenario with the right reasons', () => {
    const reasons = (id) => call('getProjectPerformance', id).data.risk.reasons.map((r) => r.code);
    expect(reasons('QP-2601')).toEqual(['PACE_SUFFICIENT']);
    expect(reasons('QP-2603')).toEqual(['INCIDENCE_WELL_BELOW_EXPECTED', 'PROJECTED_SHORTFALL']);
    expect(reasons('QP-2604')).toEqual(['QUOTA_CELL_LAGGING']);
    // Phase 2 gave QP-2605 an interlocked Gender x Age quota with one cell far behind; its risk level is unchanged.
    expect(reasons('QP-2605')).toEqual(['HIGH_REJECTION_RATE', 'QUOTA_CELL_FAR_BEHIND', 'PROJECTED_SHORTFALL']);
    expect(reasons('QP-2606')).toEqual(['STALE_DATA']);
    expect(reasons('QP-2607')).toEqual(['INCIDENCE_BELOW_EXPECTED', 'LOI_ABOVE_EXPECTED', 'SOFT_LAUNCH_REVIEW']);
    expect(reasons('QP-2608')).toEqual(['FIELDWORK_COMPLETED']);
  });

  it('makes no projection from stale data, a soft launch or closed fieldwork', () => {
    const projection = (id) => call('getProjectPerformance', id).data.projection;
    expect(projection('QP-2606')).toMatchObject({ kind: 'NOT_AVAILABLE', projectedShortfall: null });
    expect(projection('QP-2607')).toMatchObject({ kind: 'NOT_APPLICABLE', projectedShortfall: null });
    expect(projection('QP-2608')).toMatchObject({ kind: 'NOT_APPLICABLE', projectedShortfall: null });
  });

  it('reports over-delivery on the completed project without a negative remainder', () => {
    const { data } = call('getProjectPerformance', 'QP-2608');
    expect(data.observed).toMatchObject({ netValidCompletes: 512, remainingSample: 0, overDelivery: 12, completionPct: 102.4 });
    expect(data.freshness.status).toBe('NOT_APPLICABLE');
  });

  it('keeps each quota group on its own and never sums across groups', () => {
    // Phase 1 allows several quota groups per project. The Phase 0 age-band figures are now the first group.
    const { data } = call('getProjectPerformance', 'QP-2604');
    expect(data.quota).toMatchObject({ tracked: true, reported: true, groupCount: 2 });
    expect(data.quota.groups.map((g) => [g.groupId, g.dimensions])).toEqual([['age-band', ['Age band']], ['metro', ['City tier']]]);
    const [ageBand, metro] = data.quota.groups;
    expect(ageBand.cells.map((c) => [c.label, c.netValidCompletes, c.completionPct, c.lagPoints])).toEqual([
      ['18-34', 400, 83.3, -12.7], ['35-54', 345, 71.9, -1.3], ['55+', 102, 42.5, 28.1],
    ]);
    expect(ageBand.cells.reduce((sum, c) => sum + c.netValidCompletes, 0)).toBe(data.observed.netValidCompletes);
    expect(ageBand.reconciliation).toMatchObject({ applicable: true, targetsMatchProject: true, completesMatchProject: true, cellTargetTotal: 1200, cellCompletesTotal: 847 });
    // The overlapping metro group is reported beside it and is not reconciled against, or added to, the project total.
    expect(metro.cells.map((c) => [c.cellId, c.netValidCompletes, c.completionPct, c.lagPoints])).toEqual([['METRO', 520, 74.3, -3.7]]);
    expect(metro.reconciliation.applicable).toBe(false);
    expect(data.quota.worstCell).toMatchObject({ groupId: 'age-band', cellId: 'A55P', lagPoints: 28.1 });
    expect(data.quota).not.toHaveProperty('cells');
    expect(data.observed.netValidCompletes).toBe(847);
    expect(call('getProjectPerformance', 'QP-2602').data.quota).toMatchObject({ tracked: false, reported: false, groupCount: 0, groups: [], worstCell: null });
  });

  it('returns project details and snapshot history', () => {
    const details = call('getProjectDetails', 'QP-2601');
    expect(details.data.project).toMatchObject({ projectId: 'QP-2601', clientName: 'Northbank Mutual', targetSample: 1000, currency: 'GBP' });
    expect(details.data.performance.projectId).toBe('QP-2601');
    const history = call('getProjectSnapshots', 'QP-2601');
    expect(history.data.total).toBe(7);
    expect(history.data.snapshots[0].netChangeSincePrevious).toBeNull();
    expect(history.data.snapshots.at(-1)).toMatchObject({ snapshotId: 'QP-2601-S07', netValidCompletes: 635, netChangeSincePrevious: 92, hoursSincePrevious: 24 });
    // The seed reports no technical-failure counts, so the exact in-progress figure is unknown
    // (never derived by taking the missing count as zero) and only an upper bound is stated.
    for (const s of history.data.snapshots) {
      expect(s.technicalFailures).toBeNull();
      expect(s.inProgress).toBeNull();
      expect(s.inProgressUnreported).toEqual(['technicalFailures']);
      expect(Number.isInteger(s.inProgressUpperBound) && s.inProgressUpperBound >= 0).toBe(true);
      expect(s.inProgressUpperBound).toBe(s.starts - s.grossCompletes - s.terminates - s.overQuotas - s.dropouts);
    }
  });

  it('normalises project IDs and handles unknown or invalid ones explicitly', () => {
    expect(call('getProjectDetails', ' qp-2601 ').data.project.projectId).toBe('QP-2601');
    expect(call('getProjectDetails', 'QP-9999')).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect(call('getProjectSnapshots', 'QP-9999').error.code).toBe('NOT_FOUND');
    expect(call('getProjectPerformance', 'QP-9999').error.code).toBe('NOT_FOUND');
    for (const bad of ['', '   ', 'nope', '../etc', 42, null, undefined]) {
      expect(call('getProjectDetails', bad)).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
    }
  });

  it('is deterministic across repeated calls', () => {
    for (const [method, ...args] of [['getPortfolioOverview'], ['listProjects'], ['getProjectPerformance', 'QP-2605'], ['getProjectSnapshots', 'QP-2603']]) {
      expect(FieldworkService[method](...args)).toBe(FieldworkService[method](...args));
    }
  });

  it('returns a clear error envelope instead of throwing when the data is invalid or unreadable', () => {
    fs.writeFileSync(dataFile, '{ not json');
    expect(call('listProjects')).toMatchObject({ ok: false, error: { code: 'DATA_UNREADABLE' } });
    const dataset = freshSeed();
    dataset.projects[0].targetSample = -5;
    fs.writeFileSync(dataFile, JSON.stringify(dataset));
    expect(call('getPortfolioOverview')).toMatchObject({ ok: false, error: { code: 'DATA_INVALID' } });
  });

  it('exposes only read-only methods', () => {
    const staticMethods = (cls) => Object.getOwnPropertyNames(cls).filter((name) => typeof cls[name] === 'function').sort();
    const methods = staticMethods(FieldworkService);
    // The six Phase 0 reads are all still here; Phase 1 added five more reads and three previews that save nothing;
    // Phase 2 added eight analytical and simulation methods, which save nothing either.
    expect(methods).toEqual(expect.arrayContaining(['getPortfolioOverview', 'getProjectDetails', 'getProjectPerformance', 'getProjectSnapshots', 'getServiceHealth', 'listProjects']));
    expect(methods).toEqual([
      'getAuditTrail', 'getDeliveryForecast', 'getImportTemplate', 'getPortfolioIntelligence', 'getPortfolioOverview', 'getProjectDetails', 'getProjectPerformance',
      'getProjectSnapshots', 'getProjectVendors', 'getQualityIntelligence', 'getQuotaIntelligence', 'getRecoveryAction', 'getRecoveryOptions', 'getRegistrationOptions',
      'getServiceHealth', 'getSurveyPerformance', 'getVendorIntelligence', 'listImportTemplates', 'listProjects', 'listRecoveryActions', 'previewCsvImport',
      'previewProjectRegistration', 'previewRecoveryAction', 'previewSnapshot', 'simulateRecoveryScenario',
    ]);
    // Every mutation lives on a separate class, and each is refused here: changes are not enabled.
    // Phase 3 added the two mutations of internal recovery actions to that class.
    expect(staticMethods(FieldworkOperations)).toEqual([...ALL_WRITE_METHODS].sort());
    const before = fs.readFileSync(dataFile, 'utf8');
    for (const method of methods) FieldworkService[method]('QP-2601', 'QP-2601');
    // Every method of the class, including the two Phase 3 mutations.
    for (const method of ALL_WRITE_METHODS) {
      expect(JSON.parse(FieldworkOperations[method]('QP-2601', 'QP-2601', 'QP-2601'))).toMatchObject({ ok: false, error: { code: 'WRITES_DISABLED' } });
    }
    expect(fs.readFileSync(dataFile, 'utf8')).toBe(before);
    expect(fs.readdirSync(path.dirname(dataFile))).toEqual(['fieldwork.json']);
  });
});

describe('performance with an injected clock and edge-case data', () => {
  const project = (overrides = {}) => ({
    projectId: 'QP-0001', projectName: 'Edge', fieldworkStage: 'FULL_LAUNCH', targetSample: 200, expectedIncidencePct: 30,
    expectedLoiMinutes: 10, startAt: '2026-11-25T09:00:00Z', deadlineAt: '2026-12-08T09:00:00Z', quotaGroups: [], ...overrides,
  });
  const snap = (id, at, gross, rejected, extra = {}) => ({
    projectId: 'QP-0001', snapshotId: id, snapshotAt: at, starts: gross * 4, grossCompletes: gross, rejectedCompletes: rejected,
    terminates: gross * 2, overQuotas: 0, dropouts: 0, medianLoiMinutes: 10, status: 'ACTIVE', ...extra,
  });

  it('a project with no snapshots is INSUFFICIENT_DATA with unknown figures, not zeros', () => {
    const view = performance.buildProjectPerformance(project(), [], NOW, RULES);
    expect(view.observed).toMatchObject({ netValidCompletes: null, remainingSample: null, completionPct: null, rejectionRatePct: null });
    expect(view.pace.requiredPerDay).toBeNull();
    expect(view.projection.projectedShortfall).toBeNull();
    expect(view.freshness.status).toBe('NO_DATA');
    expect(view.risk.level).toBe('INSUFFICIENT_DATA');
  });

  it('a project with a single fresh snapshot cannot be called on track', () => {
    const view = performance.buildProjectPerformance(project(), [snap('S1', '2026-12-03T06:00:00Z', 90, 0)], NOW, RULES);
    expect(view.pace.observedPerDay).toBeNull();
    expect(view.risk.level).toBe('INSUFFICIENT_DATA');
    expect(view.risk.reasons.map((r) => r.code)).toEqual(['PACE_UNAVAILABLE']);
  });

  it('an expired deadline with sample outstanding is CRITICAL and has no required pace', () => {
    const view = performance.buildProjectPerformance(
      project({ deadlineAt: '2026-12-03T08:00:00Z' }),
      [snap('S1', '2026-12-02T06:00:00Z', 100, 0), snap('S2', '2026-12-03T06:00:00Z', 150, 0)], NOW, RULES);
    expect(view.schedule).toMatchObject({ remainingHours: 0, deadlinePassed: true });
    expect(view.pace.requiredPerDay).toBeNull();
    expect(view.projection.projectedNetAtDeadline).toBe(150);
    expect(view.risk.level).toBe('CRITICAL');
  });

  it('the same data gives a different, later answer under a later clock', () => {
    const snapshots = [snap('S1', '2026-12-02T06:00:00Z', 100, 0), snap('S2', '2026-12-03T06:00:00Z', 150, 0)];
    const early = performance.buildProjectPerformance(project(), snapshots, NOW, RULES);
    const late = performance.buildProjectPerformance(project(), snapshots, NOW + 3 * 24 * 3600 * 1000, RULES);
    expect(early.freshness.status).toBe('FRESH');
    expect(late.freshness.status).toBe('STALE');
    expect(late.risk.level).toBe('INSUFFICIENT_DATA');
  });

  it('uses the system clock only when asked to', () => {
    expect(call('getServiceHealth').meta.clockMode).toBe('DEMO_REFERENCE_TIME');
    // Phase 1 replaced QUOTAPILOT_CLOCK=system with the operational runtime mode. The old switch does nothing now.
    process.env.QUOTAPILOT_CLOCK = 'system';
    try {
      expect(call('getServiceHealth').meta).toMatchObject({ clockMode: 'DEMO_REFERENCE_TIME', referenceTime: '2026-12-03T09:00:00Z' });
    } finally {
      delete process.env.QUOTAPILOT_CLOCK;
    }
    process.env.QUOTAPILOT_MODE = 'operational';
    const { meta } = call('getServiceHealth');
    expect(meta.clockMode).toBe('SYSTEM');
    expect(Math.abs(Date.parse(meta.referenceTime) - Date.now())).toBeLessThan(60_000);
  });
});
