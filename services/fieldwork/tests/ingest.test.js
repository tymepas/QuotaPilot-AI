import { describe, expect, it } from 'vitest';
import ingestModule from '../src/ingest.js';
import model from '../src/model.js';
import calc from '../src/calculations.js';
import performance from '../src/performance.js';
import rulesModule from '../src/rules.js';
import { REFERENCE_MS, freshSeed, registration } from './helpers/harness.js';

// Quota observations in the synthetic seed (66 in Phase 1; Phase 2 added QP-2605's interlocked quota and QP-2608's closing quota).
const SEED_QUOTA_OBSERVATIONS = 112;
const { applyRegistration, applySnapshot, applyCsvImport, applySoftLaunchReview, applyStageUpdate, importIdOf, seriesProblems, FUTURE_TOLERANCE_MS } = ingestModule;
const { RULES } = rulesModule;

const ctx = { referenceNowMs: REFERENCE_MS, clockMode: 'TEST_CLOCK' };
const meta = { recordedAt: '2026-12-05T10:00:00.000Z', actor: 'operator-1', requestId: 'req_unit' };
const NO_COUNTS = { created: 0, updated: 0, unchanged: 0, corrected: 0 };
const counts = (overrides) => ({ ...NO_COUNTS, ...overrides });
const codes = (result) => result.errors.map((e) => e.code);
const located = (result) => result.errors.map((e) => [e.row, e.field, e.code]);
const copy = (value) => JSON.parse(JSON.stringify(value));
const projectOf = (ds, projectId) => ds.projects.find((p) => p.projectId === projectId);
const csvFile = (header, rows) => `${[header, ...rows].join('\n')}\n`;
const evidenceFrom = (ds) => (project) => performance.softLaunchEvidence(project, performance.snapshotsOf(ds, project.projectId), RULES);

/** A new QP-2601 observation half an hour after its latest seeded snapshot (gross 655, rejected 20 at 08:00). Net valid 641. */
const snapshot = (overrides = {}) => ({
  projectId: 'QP-2601', snapshotAt: '2026-12-03T08:30:00Z', starts: 2060, grossCompletes: 662, rejectedCompletes: 21, terminates: 1215,
  overQuotas: 27, dropouts: 145, medianLoiMinutes: 12.4, ...overrides,
});
/** A new QP-2604 observation three hours after its latest seeded snapshot (gross 865, rejected 18 at 05:00). Net valid 862. */
const snapshot2604 = (overrides = {}) => ({ projectId: 'QP-2604', snapshotAt: '2026-12-03T08:00:00Z', grossCompletes: 880, rejectedCompletes: 18, ...overrides });
const quota = (cells) => Object.entries(cells).map(([cellId, validCompletes]) => ({ cellId, validCompletes }));
const vendor = (overrides = {}) => ({ vendorId: 'VN-102', grossCompletes: 525, rejectedCompletes: 11, ...overrides });

describe('constants', () => {
  it('allows observations up to five minutes ahead of the reference clock', () => {
    expect(FUTURE_TOLERANCE_MS).toBe(5 * 60 * 1000);
  });
});

describe('applyRegistration', () => {
  it('starts monitoring a project and records who registered it and when', () => {
    const ds = freshSeed();
    const before = copy(ds);
    const result = applyRegistration(ds, registration(), ctx, meta);
    expect(result).toMatchObject({ ok: true, errors: [], counts: counts({ created: 1 }), changesNothing: false, projectIds: ['QP-2701'] });
    expect(result.created.projects).toEqual(['QP-2701']);
    expect(ds.projects).toHaveLength(9);
    expect(ds.projects.at(-1)).toEqual({
      projectId: 'QP-2701', projectName: 'Pet Food Usage Study', clientName: 'Pawline', market: 'Canada', marketCode: 'CA', audience: null,
      fieldworkStage: 'FULL_LAUNCH', targetSample: 300, expectedIncidencePct: 30, incidencePolicy: 'POLICY_A', expectedLoiMinutes: 10, currency: 'CAD',
      clientCpi: null, budget: null, startAt: '2026-11-30T12:00:00Z', fullLaunchAt: '2026-11-30T12:00:00Z', deadlineAt: '2026-12-12T22:00:00Z',
      clientDeliveryAt: null, timezone: 'America/Toronto', expectedUpdateIntervalHours: 24, overDeliveryTolerancePct: 5, countingConvention: 'CUMULATIVE',
      ruleOverrides: null,
      quotaGroups: [{
        groupId: 'region', name: 'Region', kind: 'MARGINAL', dimensions: ['Region'], mutuallyExclusive: true, exhaustive: true,
        cells: [
          { cellId: 'EAST', label: 'East', attributes: { Region: 'East' }, target: 150, enforcement: 'HARD' },
          { cellId: 'WEST', label: 'West', attributes: { Region: 'West' }, target: 150, enforcement: 'HARD' },
        ],
      }],
      closedAt: null, rulesVersion: RULES.version, registeredAt: meta.recordedAt, registeredBy: 'operator-1',
      source: { kind: 'MANUAL', importId: null, requestId: 'req_unit', recordedBy: 'operator-1' },
      stageHistory: [{ stage: 'FULL_LAUNCH', effectiveAt: '2026-11-30T12:00:00Z', recordedAt: meta.recordedAt, recordedBy: 'operator-1' }],
    });
    expect(model.validateDataset(ds)).toEqual([]);
    // Registration only starts monitoring: every other collection and every other project is untouched.
    expect({ ...ds, projects: ds.projects.slice(0, 8) }).toEqual(before);
  });
  it('describes the change for the audit trail', () => {
    const result = applyRegistration(freshSeed(), registration(), ctx, meta);
    expect(result.audit).toEqual({
      operation: 'registerProject', eventType: 'CHANGE', actor: 'operator-1', requestId: 'req_unit', importId: null, projectIds: ['QP-2701'], rulesVersion: RULES.version,
      summary: {
        counts: counts({ created: 1 }), created: { projects: { count: 1, ids: ['QP-2701'] } }, updated: [], superseded: [],
        after: { projectId: 'QP-2701', projectName: 'Pet Food Usage Study', fieldworkStage: 'FULL_LAUNCH', targetSample: 300, deadlineAt: '2026-12-12T22:00:00Z', quotaGroups: 1 },
      },
    });
  });
  it('registers a soft launch with its stage history starting at the fieldwork start', () => {
    const ds = freshSeed();
    const result = applyRegistration(ds, registration({ fieldworkStage: 'SOFT_LAUNCH', fullLaunchAt: null }), ctx, meta);
    expect(result.ok).toBe(true);
    expect(ds.projects.at(-1)).toMatchObject({ fieldworkStage: 'SOFT_LAUNCH', fullLaunchAt: null, stageHistory: [{ stage: 'SOFT_LAUNCH', effectiveAt: '2026-11-30T12:00:00Z' }] });
    expect(located(applyRegistration(freshSeed(), registration({ fieldworkStage: 'SOFT_LAUNCH' }), ctx, meta))).toEqual([[null, 'fullLaunchAt', 'INCONSISTENT_STAGE']]);
  });

  describe('only a survey that is already in fieldwork', () => {
    it('refuses a completed survey', () => {
      const ds = freshSeed();
      const before = copy(ds);
      const result = applyRegistration(ds, registration({ fieldworkStage: 'COMPLETED' }), ctx, meta);
      expect(result.ok).toBe(false);
      expect(result.errors).toEqual([{ row: null, field: 'fieldworkStage', code: 'NOT_IN_FIELDWORK', message: 'Only a survey that is in fieldwork (soft launch or full launch) can be registered for monitoring.' }]);
      expect(ds).toEqual(before);
    });
    it('refuses a survey whose fieldwork has not started yet', () => {
      const ds = freshSeed();
      const before = copy(ds);
      const result = applyRegistration(ds, registration({ fieldworkStage: 'SOFT_LAUNCH', startAt: '2026-12-04T12:00:00Z', fullLaunchAt: null }), ctx, meta);
      expect(located(result)).toEqual([[null, 'startAt', 'NOT_IN_FIELDWORK']]);
      expect(result.errors[0].message).toBe('The fieldwork start is later than the service\'s current time (2026-12-03T09:00:00Z). It must be a time that has already been observed. This workspace runs on a fixed reference clock. Register the project once it is in fieldwork.');
      expect(ds).toEqual(before);
    });
    it('judges "started" by the reference clock given, with a five minute tolerance', () => {
      const soft = (startAt) => registration({ fieldworkStage: 'SOFT_LAUNCH', startAt, fullLaunchAt: null });
      expect(applyRegistration(freshSeed(), soft('2026-12-03T09:05:00Z'), ctx, meta).ok).toBe(true);
      expect(codes(applyRegistration(freshSeed(), soft('2026-12-03T09:05:01Z'), ctx, meta))).toEqual(['NOT_IN_FIELDWORK']);
      const later = { referenceNowMs: Date.parse('2026-12-05T00:00:00Z'), clockMode: 'SYSTEM' };
      expect(applyRegistration(freshSeed(), soft('2026-12-04T12:00:00Z'), later, meta).ok).toBe(true);
      const earlier = { referenceNowMs: Date.parse('2026-11-30T00:00:00Z'), clockMode: 'SYSTEM' };
      const refused = applyRegistration(freshSeed(), registration(), earlier, meta);
      expect(located(refused)).toEqual([[null, 'startAt', 'NOT_IN_FIELDWORK'], [null, 'fullLaunchAt', 'IN_THE_FUTURE']]);
      // The system clock is not described as a fixed reference clock.
      expect(refused.errors[0].message).toContain('(2026-11-30T00:00:00Z)');
      expect(refused.errors[0].message).not.toContain('fixed reference clock');
    });
    it('refuses a full-launch time that has not happened yet', () => {
      const result = applyRegistration(freshSeed(), registration({ fullLaunchAt: '2026-12-04T12:00:00Z' }), ctx, meta);
      expect(located(result)).toEqual([[null, 'fullLaunchAt', 'IN_THE_FUTURE']]);
    });
  });

  describe('optional financial fields', () => {
    it('leaves CPI and budget unknown (null) when they are not given, and says so', () => {
      for (const blank of [{}, { clientCpi: null, budget: null }, { clientCpi: '', budget: '   ' }, { clientCpi: undefined }]) {
        const ds = freshSeed();
        const result = applyRegistration(ds, registration(blank), ctx, meta);
        expect(result.ok).toBe(true);
        expect(ds.projects.at(-1).clientCpi).toBeNull();
        expect(ds.projects.at(-1).budget).toBeNull();
        expect(result.warnings).toEqual([{ row: null, code: 'FINANCIALS_UNKNOWN', message: 'No CPI or budget was given. They stay unknown; monitoring does not need them.' }]);
      }
    });
    it('keeps zero as zero, and one known figure does not make the other zero', () => {
      const zero = freshSeed();
      const zeroResult = applyRegistration(zero, registration({ clientCpi: 0, budget: '0' }), ctx, meta);
      expect([zero.projects.at(-1).clientCpi, zero.projects.at(-1).budget]).toEqual([0, 0]);
      expect(zeroResult.warnings).toEqual([]);
      const one = freshSeed();
      expect(applyRegistration(one, registration({ clientCpi: 3.75 }), ctx, meta).warnings).toEqual([]);
      expect([one.projects.at(-1).clientCpi, one.projects.at(-1).budget]).toEqual([3.75, null]);
    });
  });

  it('warns, without refusing, about an unknown full-launch time and a deadline that has passed', () => {
    const ds = freshSeed();
    const result = applyRegistration(ds, registration({ fullLaunchAt: null, deadlineAt: '2026-12-02T00:00:00Z', clientCpi: 3.5 }), ctx, meta);
    expect(result.ok).toBe(true);
    expect(result.warnings.map((w) => w.code)).toEqual(['FULL_LAUNCH_TIME_UNKNOWN', 'DEADLINE_PASSED']);
    expect(model.validateDataset(ds)).toEqual([]);
  });

  describe('duplicates', () => {
    it('refuses an ID that is already registered with different details', () => {
      const ds = freshSeed();
      const before = copy(ds);
      for (const input of [registration({ projectId: 'QP-2601' }), registration({ projectId: ' qp-2601 ' })]) {
        const result = applyRegistration(ds, input, ctx, meta);
        expect(result.errors).toEqual([{ row: null, field: 'projectId', code: 'DUPLICATE_PROJECT', message: 'Project QP-2601 is already registered with different details. Choose another ID.' }]);
      }
      expect(ds).toEqual(before);
    });
    it('refuses a second registration that differs in any detail', () => {
      const ds = freshSeed();
      applyRegistration(ds, registration(), ctx, meta);
      const stored = copy(ds);
      for (const change of [{ targetSample: 301, quotaGroups: [] }, { projectName: 'Pet Food Usage Study 2' }, { clientCpi: 2 }, { quotaGroups: [] }, { deadlineAt: '2026-12-13T22:00:00Z' }]) {
        expect(codes(applyRegistration(ds, registration(change), ctx, meta))).toEqual(['DUPLICATE_PROJECT']);
      }
      expect(ds).toEqual(stored);
    });
    it('treats an identical re-registration as unchanged and overwrites nothing', () => {
      const ds = freshSeed();
      applyRegistration(ds, registration(), ctx, meta);
      const stored = copy(ds);
      const again = applyRegistration(ds, registration({ projectId: 'qp-2701' }), ctx, { recordedAt: '2026-12-06T00:00:00.000Z', actor: 'operator-2', requestId: 'req_other' });
      expect(again).toMatchObject({ ok: true, errors: [], warnings: [], counts: counts({ unchanged: 1 }), changesNothing: true, projectIds: ['QP-2701'] });
      expect(again.created.projects).toEqual([]);
      expect(ds).toEqual(stored);
      expect(projectOf(ds, 'QP-2701')).toMatchObject({ registeredBy: 'operator-1', registeredAt: meta.recordedAt });
    });
  });

  describe('quota structure', () => {
    const cell = (cellId, target, extra = {}) => ({ cellId, label: cellId, attributes: { Region: cellId }, target, ...extra });
    const group = (cells, extra = {}) => ({ groupId: 'region', name: 'Region', kind: 'MARGINAL', dimensions: ['Region'], cells, ...extra });

    it('refuses a mutually exclusive and exhaustive group whose targets do not add up to the target sample', () => {
      const ds = freshSeed();
      const before = copy(ds);
      const result = applyRegistration(ds, registration({ quotaGroups: [group([cell('EAST', 150), cell('WEST', 100)])] }), ctx, meta);
      expect(result.errors).toEqual([{
        row: null, field: 'quotaGroups[0].cells', code: 'TARGETS_DO_NOT_RECONCILE',
        message: 'Group "Region" is mutually exclusive and exhaustive, so its cell targets must sum to the target sample (250 given, 300 expected).',
      }]);
      expect(ds).toEqual(before);
      expect(codes(applyRegistration(freshSeed(), registration({ quotaGroups: [group([cell('EAST', 150), cell('WEST', 151)])] }), ctx, meta))).toEqual(['TARGETS_DO_NOT_RECONCILE']);
    });
    it('does not reconcile a group that is not both mutually exclusive and exhaustive', () => {
      for (const flags of [{ exhaustive: false }, { mutuallyExclusive: false }, { exhaustive: 'no', mutuallyExclusive: 'no' }]) {
        const ds = freshSeed();
        const result = applyRegistration(ds, registration({ quotaGroups: [group([cell('EAST', 150), cell('WEST', 100)], flags)] }), ctx, meta);
        expect(result.ok).toBe(true);
        expect(model.validateDataset(ds)).toEqual([]);
      }
    });
    it('reconciles overlapping groups one at a time and never adds them together', () => {
      const interlocked = {
        groupId: 'region-age', name: 'Region x Age', kind: 'INTERLOCKED', dimensions: ['Region', 'Age'],
        cells: [
          { cellId: 'E_YOUNG', label: 'East 18-44', attributes: { Region: 'East', Age: '18-44' }, target: 80 },
          { cellId: 'E_OLD', label: 'East 45+', attributes: { Region: 'East', Age: '45+' }, target: 70 },
          { cellId: 'W_YOUNG', label: 'West 18-44', attributes: { Region: 'West', Age: '18-44' }, target: 90 },
          { cellId: 'W_OLD', label: 'West 45+', attributes: { Region: 'West', Age: '45+' }, target: 60, enforcement: 'soft' },
        ],
      };
      const ds = freshSeed();
      // Two groups of 300 each for a target of 300: 600 across groups is fine, because groups overlap.
      const result = applyRegistration(ds, registration({ quotaGroups: [registration().quotaGroups[0], interlocked] }), ctx, meta);
      expect(result.ok).toBe(true);
      const stored = ds.projects.at(-1).quotaGroups;
      expect(stored.map((g) => [g.groupId, g.kind, g.cells.map((c) => c.cellId)])).toEqual([
        ['region', 'MARGINAL', ['EAST', 'WEST']],
        ['region-age', 'INTERLOCKED', ['E_YOUNG', 'E_OLD', 'W_YOUNG', 'W_OLD']],
      ]);
      expect(stored[1].cells.map((c) => c.enforcement)).toEqual(['HARD', 'HARD', 'HARD', 'SOFT']);
      // One group wrong is reported for that group only.
      interlocked.cells[0].target = 81;
      const refused = applyRegistration(freshSeed(), registration({ quotaGroups: [registration().quotaGroups[0], interlocked] }), ctx, meta);
      expect(located(refused)).toEqual([[null, 'quotaGroups[1].cells', 'TARGETS_DO_NOT_RECONCILE']]);
    });
    it('accepts a project with no quota groups', () => {
      const ds = freshSeed();
      expect(applyRegistration(ds, registration({ quotaGroups: [] }), ctx, meta).ok).toBe(true);
      expect(ds.projects.at(-1).quotaGroups).toEqual([]);
      expect(applyRegistration(freshSeed(), registration({ quotaGroups: undefined }), ctx, meta).ok).toBe(true);
    });
  });

  it('reports every field problem at once and saves nothing', () => {
    const ds = freshSeed();
    const before = copy(ds);
    const result = applyRegistration(ds, { projectId: 'QP-2702' }, ctx, meta);
    expect(result.ok).toBe(false);
    expect(result.errors.map((e) => `${e.field}:${e.code}`)).toEqual([
      'projectName:REQUIRED', 'clientName:REQUIRED', 'market:REQUIRED', 'fieldworkStage:REQUIRED', 'targetSample:REQUIRED', 'expectedIncidencePct:REQUIRED',
      'expectedLoiMinutes:REQUIRED', 'currency:REQUIRED', 'startAt:REQUIRED', 'deadlineAt:REQUIRED', 'timezone:REQUIRED',
    ]);
    expect(result.counts).toEqual(NO_COUNTS);
    expect(result.changesNothing).toBe(false);
    expect(ds).toEqual(before);
    for (const junk of [null, undefined, 'text', 42, []]) expect(applyRegistration(ds, junk, ctx, meta).ok).toBe(false);
    expect(ds).toEqual(before);
  });
  it('refuses text that a spreadsheet would run as a formula', () => {
    const result = applyRegistration(freshSeed(), registration({ projectName: '=HYPERLINK("http://example.test")', clientName: '@client', market: '+44' }), ctx, meta);
    expect(located(result)).toEqual([[null, 'projectName', 'FORMULA_NOT_ALLOWED'], [null, 'clientName', 'FORMULA_NOT_ALLOWED'], [null, 'market', 'FORMULA_NOT_ALLOWED']]);
  });
});

describe('applySnapshot: one project observation', () => {
  it('stores the observation with its own time and, separately, the time it was recorded', () => {
    const ds = freshSeed();
    const before = copy(ds);
    const result = applySnapshot(ds, snapshot(), ctx, meta);
    expect(result).toMatchObject({ ok: true, errors: [], warnings: [], counts: counts({ created: 1 }), changesNothing: false, projectIds: ['QP-2601'] });
    expect(result.created.snapshots).toEqual(['QP-2601-S08']);
    expect(ds.snapshots).toHaveLength(53);
    expect(ds.snapshots.at(-1)).toEqual({
      projectId: 'QP-2601', snapshotAt: '2026-12-03T08:30:00Z', starts: 2060, grossCompletes: 662, rejectedCompletes: 21, pendingReviewCompletes: null,
      terminates: 1215, overQuotas: 27, qualifiedOverQuotas: null, dropouts: 145, technicalFailures: null, medianLoiMinutes: 12.4, reportedIncidencePct: null,
      snapshotId: 'QP-2601-S08', counting: 'CUMULATIVE', recordedAt: meta.recordedAt, source: { kind: 'MANUAL', importId: null, requestId: 'req_unit', recordedBy: 'operator-1' },
      status: 'ACTIVE', corrects: null, supersededBy: null,
    });
    expect(ds.snapshots.at(-1).snapshotAt).not.toBe(ds.snapshots.at(-1).recordedAt);
    expect(model.validateDataset(ds)).toEqual([]);
    expect({ ...ds, snapshots: ds.snapshots.slice(0, 52) }).toEqual(before);
    expect(result.audit).toMatchObject({
      operation: 'recordSnapshot', actor: 'operator-1', requestId: 'req_unit', importId: null, projectIds: ['QP-2601'], rulesVersion: RULES.version,
      summary: { counts: counts({ created: 1 }), created: { snapshots: { count: 1, ids: ['QP-2601-S08'] } }, updated: [], superseded: [], snapshotAt: '2026-12-03T08:30:00Z', correctsSnapshotId: null },
    });
  });
  it('keeps a blank count unknown and a zero count zero', () => {
    const ds = freshSeed();
    const result = applySnapshot(ds, snapshot({ starts: '', terminates: null, overQuotas: undefined, dropouts: '  ', pendingReviewCompletes: 0, technicalFailures: '0', medianLoiMinutes: '' }), ctx, meta);
    expect(result.ok).toBe(true);
    expect(ds.snapshots.at(-1)).toMatchObject({
      starts: null, terminates: null, overQuotas: null, dropouts: null, pendingReviewCompletes: 0, technicalFailures: 0, medianLoiMinutes: null, reportedIncidencePct: null,
    });
  });
  it('keeps source-reported incidence apart from the counts incidence is calculated from', () => {
    const ds = freshSeed();
    applySnapshot(ds, snapshot({ reportedIncidencePct: 41.5 }), ctx, meta);
    const stored = ds.snapshots.at(-1);
    expect(stored.reportedIncidencePct).toBe(41.5);
    expect(calc.incidenceRate('POLICY_A', { completes: stored.grossCompletes, terminates: stored.terminates, qualifiedOverQuotas: stored.qualifiedOverQuotas }).pct).toBe(35.3);
  });
  it('accepts a fall in net valid completes when confirmed rejections outnumber new completes', () => {
    const ds = freshSeed();
    const result = applySnapshot(ds, snapshot({ starts: null, terminates: null, overQuotas: null, dropouts: null, grossCompletes: 656, rejectedCompletes: 30 }), ctx, meta);
    expect(result.ok).toBe(true);
    const series = performance.buildSnapshotSeries(performance.snapshotsOf(ds, 'QP-2601'));
    expect(series.at(-1)).toMatchObject({ netValidCompletes: 626, netChangeSincePrevious: -9, grossChangeSincePrevious: 1, rejectedChangeSincePrevious: 10 });
    expect(model.validateDataset(ds)).toEqual([]);
  });
  it('lets pending review fall as reviews are resolved', () => {
    const ds = freshSeed();
    expect(applySnapshot(ds, snapshot({ pendingReviewCompletes: 30 }), ctx, meta).ok).toBe(true);
    expect(applySnapshot(ds, snapshot({ snapshotAt: '2026-12-03T08:45:00Z', pendingReviewCompletes: 4 }), ctx, meta).ok).toBe(true);
    expect(model.validateDataset(ds)).toEqual([]);
  });

  describe('when the observation was made', () => {
    it('refuses an observation later than the reference clock (five minutes of tolerance)', () => {
      const ds = freshSeed();
      const before = copy(ds);
      const result = applySnapshot(ds, snapshot({ snapshotAt: '2026-12-03T09:05:01Z' }), ctx, meta);
      expect(result.errors).toEqual([{
        row: null, field: 'snapshotAt', code: 'IN_THE_FUTURE',
        message: 'snapshotAt is later than the service\'s current time (2026-12-03T09:00:00Z). It must be a time that has already been observed. This workspace runs on a fixed reference clock.',
      }]);
      expect(ds).toEqual(before);
      expect(applySnapshot(freshSeed(), snapshot({ snapshotAt: '2026-12-03T09:05:00Z' }), ctx, meta).ok).toBe(true);
    });
    it('uses the reference clock it is given, not the time of recording', () => {
      const late = snapshot({ snapshotAt: '2026-12-03T12:00:00Z' });
      expect(codes(applySnapshot(freshSeed(), late, ctx, meta))).toEqual(['IN_THE_FUTURE']);
      expect(applySnapshot(freshSeed(), late, { referenceNowMs: Date.parse('2026-12-03T12:00:00Z'), clockMode: 'TEST_CLOCK' }, meta).ok).toBe(true);
      // recordedAt is far later than the reference clock here and is simply stored.
      const ds = freshSeed();
      applySnapshot(ds, snapshot(), ctx, { ...meta, recordedAt: '2027-01-01T00:00:00.000Z' });
      expect(ds.snapshots.at(-1)).toMatchObject({ snapshotAt: '2026-12-03T08:30:00Z', recordedAt: '2027-01-01T00:00:00.000Z' });
    });
    it('refuses an observation from before fieldwork started', () => {
      const result = applySnapshot(freshSeed(), snapshot({ snapshotAt: '2026-11-26T07:59:59Z', grossCompletes: 0, rejectedCompletes: 0, starts: null, terminates: null, overQuotas: null, dropouts: null }), ctx, meta);
      expect(result.errors).toEqual([{ row: null, field: 'snapshotAt', code: 'BEFORE_FIELDWORK_START', message: 'snapshotAt is before the project\'s fieldwork start (2026-11-26T08:00:00Z).' }]);
    });
    it('refuses a project that is not registered', () => {
      const result = applySnapshot(freshSeed(), snapshot({ projectId: 'QP-9999' }), ctx, meta);
      expect(result.errors).toEqual([{ row: null, field: 'projectId', code: 'UNKNOWN_PROJECT', message: 'Project QP-9999 is not registered. Register it before recording observations.' }]);
    });
  });

  it('reports field problems before touching the data', () => {
    const ds = freshSeed();
    const before = copy(ds);
    expect(located(applySnapshot(ds, snapshot({ grossCompletes: '', snapshotAt: '03/12/2026' }), ctx, meta))).toEqual([[null, 'snapshotAt', 'INVALID_TIMESTAMP'], [null, 'grossCompletes', 'REQUIRED']]);
    expect(located(applySnapshot(ds, snapshot({ rejectedCompletes: 700 }), ctx, meta))).toEqual([[null, 'rejectedCompletes', 'EXCEEDS_GROSS']]);
    expect(located(applySnapshot(ds, snapshot({ pendingReviewCompletes: 642 }), ctx, meta))).toEqual([[null, 'pendingReviewCompletes', 'EXCEEDS_UNREVIEWED']]);
    expect(located(applySnapshot(ds, snapshot({ quota: 'F=1', vendors: {} }), ctx, meta))).toEqual([[null, 'quota', 'INVALID_FORMAT'], [null, 'vendors', 'INVALID_FORMAT']]);
    expect(located(applySnapshot(ds, null, ctx, meta))).toEqual([
      [null, 'projectId', 'REQUIRED'], [null, 'snapshotAt', 'REQUIRED'], [null, 'grossCompletes', 'REQUIRED'], [null, 'rejectedCompletes', 'REQUIRED'],
    ]);
    expect(ds).toEqual(before);
  });
  it('refuses a date that does not exist instead of storing the observation under another day', () => {
    const ds = freshSeed();
    const before = copy(ds);
    // 31 November does not exist. It must not be read as 1 December (or any other day) and stored there.
    const result = applySnapshot(ds, { projectId: 'QP-2601', snapshotAt: '2026-11-31T10:00:00Z', grossCompletes: 500, rejectedCompletes: 15 }, ctx, meta);
    expect(located(result)).toEqual([[null, 'snapshotAt', 'INVALID_TIMESTAMP']]);
    expect(ds.snapshots.map((s) => s.snapshotAt)).not.toContain('2026-12-01T10:00:00Z');
    expect(ds).toEqual(before);
  });
});

describe('applySnapshot: history policy', () => {
  const stored = () => {
    const ds = freshSeed();
    applySnapshot(ds, snapshot(), ctx, meta);
    return ds;
  };

  it('an identical observation is unchanged: safe to send again', () => {
    const ds = stored();
    const before = copy(ds);
    const again = applySnapshot(ds, snapshot(), ctx, { ...meta, recordedAt: '2026-12-06T00:00:00.000Z', actor: 'operator-2' });
    expect(again).toMatchObject({ ok: true, errors: [], counts: counts({ unchanged: 1 }), changesNothing: true });
    expect(again.created.snapshots).toEqual([]);
    expect(ds).toEqual(before);
    // Text and number forms of the same values are the same observation.
    expect(applySnapshot(ds, snapshot({ grossCompletes: '662', rejectedCompletes: '21', projectId: 'qp-2601', snapshotAt: '2026-12-03T08:30:00.000Z' }), ctx, meta).counts).toEqual(counts({ unchanged: 1 }));
    expect(ds).toEqual(before);
  });
  it('a different observation at the same time is a conflict and overwrites nothing', () => {
    const ds = stored();
    const before = copy(ds);
    for (const change of [{ grossCompletes: 663 }, { medianLoiMinutes: 12.5 }, { pendingReviewCompletes: 0 }, { reportedIncidencePct: 30 }]) {
      const result = applySnapshot(ds, snapshot(change), ctx, meta);
      expect(result.ok).toBe(false);
      expect(result.errors).toEqual([{
        row: null, field: 'snapshotAt', code: 'CONFLICT',
        message: 'A different snapshot (QP-2601-S08) is already stored for QP-2601 at 2026-12-03T08:30:00Z. Stored observations are not overwritten: record a correction of QP-2601-S08 instead.',
      }]);
    }
    expect(ds).toEqual(before);
  });
  it('an explicit correction keeps the old record, marks it superseded and links the two', () => {
    const ds = stored();
    const result = applySnapshot(ds, snapshot({ grossCompletes: 663, correctsSnapshotId: 'QP-2601-S08' }), ctx, { ...meta, recordedAt: '2026-12-05T11:00:00.000Z' });
    expect(result).toMatchObject({ ok: true, counts: counts({ corrected: 1 }), changesNothing: false, projectIds: ['QP-2601'] });
    expect(result.created.snapshots).toEqual(['QP-2601-S09']);
    const [old, replacement] = ds.snapshots.slice(-2);
    expect(old).toMatchObject({ snapshotId: 'QP-2601-S08', grossCompletes: 662, status: 'SUPERSEDED', supersededBy: 'QP-2601-S09', supersededAt: '2026-12-05T11:00:00.000Z', recordedAt: meta.recordedAt, corrects: null });
    expect(replacement).toMatchObject({ snapshotId: 'QP-2601-S09', grossCompletes: 663, status: 'ACTIVE', corrects: 'QP-2601-S08', supersededBy: null, recordedAt: '2026-12-05T11:00:00.000Z' });
    expect(ds.snapshots).toHaveLength(54);
    expect(model.validateDataset(ds)).toEqual([]);
    expect(result.audit.summary).toMatchObject({ correctsSnapshotId: 'QP-2601-S08', created: { snapshots: { count: 1, ids: ['QP-2601-S09'] } } });
    expect(result.audit.summary.superseded).toEqual([{
      collection: 'snapshots', id: 'QP-2601-S08',
      before: { starts: 2060, grossCompletes: 662, rejectedCompletes: 21, pendingReviewCompletes: null, terminates: 1215, overQuotas: 27, qualifiedOverQuotas: null, dropouts: 145, technicalFailures: null, medianLoiMinutes: 12.4, reportedIncidencePct: null },
      after: { starts: 2060, grossCompletes: 663, rejectedCompletes: 21, pendingReviewCompletes: null, terminates: 1215, overQuotas: 27, qualifiedOverQuotas: null, dropouts: 145, technicalFailures: null, medianLoiMinutes: 12.4, reportedIncidencePct: null },
    }]);
    // Calculations use the current record only; the history still shows both.
    expect(performance.snapshotsOf(ds, 'QP-2601').map((s) => s.snapshotId)).toEqual(['QP-2601-S01', 'QP-2601-S02', 'QP-2601-S03', 'QP-2601-S04', 'QP-2601-S05', 'QP-2601-S06', 'QP-2601-S07', 'QP-2601-S09']);
    const history = performance.buildSnapshotSeries(ds.snapshots.filter((s) => s.projectId === 'QP-2601'));
    expect(history.slice(-2).map((s) => [s.snapshotId, s.status, s.corrects, s.supersededBy, s.netChangeSincePrevious])).toEqual([
      ['QP-2601-S08', 'SUPERSEDED', null, 'QP-2601-S09', null], ['QP-2601-S09', 'ACTIVE', 'QP-2601-S08', null, 7],
    ]);
  });
  it('a correction can move the observation to its true time', () => {
    const ds = stored();
    const result = applySnapshot(ds, snapshot({ snapshotAt: '2026-12-03T08:40:00Z', correctsSnapshotId: 'QP-2601-S08' }), ctx, meta);
    expect(result.counts).toEqual(counts({ corrected: 1 }));
    expect(ds.snapshots.slice(-2).map((s) => [s.snapshotId, s.snapshotAt, s.status])).toEqual([
      ['QP-2601-S08', '2026-12-03T08:30:00Z', 'SUPERSEDED'], ['QP-2601-S09', '2026-12-03T08:40:00Z', 'ACTIVE'],
    ]);
    expect(model.validateDataset(ds)).toEqual([]);
  });
  it('a correction that changes nothing is unchanged', () => {
    const ds = stored();
    const before = copy(ds);
    expect(applySnapshot(ds, snapshot({ correctsSnapshotId: 'QP-2601-S08' }), ctx, meta)).toMatchObject({ ok: true, counts: counts({ unchanged: 1 }), changesNothing: true });
    expect(ds).toEqual(before);
  });
  it('a correction must name a current snapshot of the same project', () => {
    const ds = stored();
    applySnapshot(ds, snapshot({ grossCompletes: 663, correctsSnapshotId: 'QP-2601-S08' }), ctx, meta);
    const before = copy(ds);
    for (const id of ['QP-2601-S08', 'QP-2601-S99', 'QP-2602-S09', 'nonsense']) {
      const result = applySnapshot(ds, snapshot({ grossCompletes: 664, correctsSnapshotId: id }), ctx, meta);
      expect(result.errors).toEqual([{ row: null, field: 'correctsSnapshotId', code: 'UNKNOWN_SNAPSHOT', message: `Snapshot ${id} is not a current snapshot of QP-2601.` }]);
    }
    expect(ds).toEqual(before);
  });
  it('a correction cannot be moved onto the time of another snapshot', () => {
    const ds = stored();
    const before = copy(ds);
    const result = applySnapshot(ds, snapshot({ snapshotAt: '2026-12-03T08:00:00Z', correctsSnapshotId: 'QP-2601-S08' }), ctx, meta);
    expect(result.errors).toEqual([{ row: null, field: 'snapshotAt', code: 'CONFLICT', message: 'Another snapshot (QP-2601-S07) already exists at 2026-12-03T08:00:00Z.' }]);
    expect(ds).toEqual(before);
  });
  it('a correction must itself fit the cumulative series', () => {
    const ds = stored();
    expect(located(applySnapshot(ds, snapshot({ grossCompletes: 650, correctsSnapshotId: 'QP-2601-S08' }), ctx, meta))).toEqual([[null, 'grossCompletes', 'CUMULATIVE_DECREASE']]);
    // Correcting an earlier snapshot above its later neighbour is refused too.
    const s06 = ds.snapshots.find((s) => s.snapshotId === 'QP-2601-S06');
    const result = applySnapshot(ds, { ...snapshot(), snapshotAt: s06.snapshotAt, starts: null, terminates: null, overQuotas: null, dropouts: null, grossCompletes: 656, rejectedCompletes: 17, correctsSnapshotId: 'QP-2601-S06' }, ctx, meta);
    expect(located(result)).toEqual([[null, 'grossCompletes', 'EXCEEDS_LATER_OBSERVATION']]);
  });

  describe('out-of-order (historical) observations', () => {
    const historical = (overrides) => snapshot({ snapshotAt: '2026-12-02T20:00:00Z', starts: null, terminates: null, overQuotas: null, dropouts: null, grossCompletes: 600, rejectedCompletes: 18, ...overrides });

    it('accepts one that fits between its neighbours', () => {
      const ds = freshSeed();
      const result = applySnapshot(ds, historical(), ctx, meta);
      expect(result).toMatchObject({ ok: true, counts: counts({ created: 1 }) });
      expect(model.validateDataset(ds)).toEqual([]);
      expect(performance.snapshotsOf(ds, 'QP-2601').map((s) => s.snapshotId).slice(-3)).toEqual(['QP-2601-S06', 'QP-2601-S08', 'QP-2601-S07']);
    });
    it('refuses a cumulative count below the earlier observation', () => {
      const ds = freshSeed();
      const before = copy(ds);
      const result = applySnapshot(ds, historical({ grossCompletes: 559 }), ctx, meta);
      expect(result.errors).toEqual([{
        row: null, field: 'grossCompletes', code: 'CUMULATIVE_DECREASE',
        message: 'grossCompletes is 559, but the earlier snapshot at 2026-12-02T08:00:00Z already reported 560. Cumulative counts cannot fall: check the value, or correct the earlier observation.',
      }]);
      expect(ds).toEqual(before);
    });
    it('refuses a cumulative count above the later observation', () => {
      const ds = freshSeed();
      const before = copy(ds);
      const result = applySnapshot(ds, historical({ grossCompletes: 700 }), ctx, meta);
      expect(result.errors).toEqual([{
        row: null, field: 'grossCompletes', code: 'EXCEEDS_LATER_OBSERVATION',
        message: 'grossCompletes is 700, but a later snapshot at 2026-12-03T08:00:00Z reports 655. A historical observation must fit between its neighbours.',
      }]);
      expect(ds).toEqual(before);
    });
    it('checks every cumulative count, and reports each one that does not fit', () => {
      // Neighbours: S06 starts 1749, rejected 17, terminates 1030, dropouts 121; S07 starts 2040, rejected 20, terminates 1204, dropouts 144.
      const result = applySnapshot(freshSeed(), historical({ grossCompletes: 600, rejectedCompletes: 25, terminates: 1300, dropouts: 100 }), ctx, meta);
      expect(located(result)).toEqual([
        [null, 'rejectedCompletes', 'EXCEEDS_LATER_OBSERVATION'], [null, 'terminates', 'EXCEEDS_LATER_OBSERVATION'], [null, 'dropouts', 'CUMULATIVE_DECREASE'],
      ]);
      expect(located(applySnapshot(freshSeed(), historical({ starts: 1700 }), ctx, meta))).toEqual([[null, 'starts', 'CUMULATIVE_DECREASE']]);
      expect(located(applySnapshot(freshSeed(), historical({ starts: 2041 }), ctx, meta))).toEqual([[null, 'starts', 'EXCEEDS_LATER_OBSERVATION']]);
    });
    it('refuses the latest observation when a count has fallen', () => {
      const result = applySnapshot(freshSeed(), snapshot({ grossCompletes: 654, rejectedCompletes: 20 }), ctx, meta);
      expect(located(result)).toEqual([[null, 'grossCompletes', 'CUMULATIVE_DECREASE']]);
    });
    it('never treats an unknown count as zero when comparing', () => {
      expect(seriesProblems(
        [{ at: '2026-12-01T00:00:00Z', starts: null, gross: 10 }, { at: '2026-12-03T00:00:00Z', starts: 50, gross: 30 }],
        { at: '2026-12-02T00:00:00Z', starts: 40, gross: null }, ['starts', 'gross'], 'at', 'snapshot')).toEqual([]);
      expect(seriesProblems(
        [{ at: '2026-12-01T00:00:00Z', starts: 45, gross: 10 }, { at: '2026-12-03T00:00:00Z', starts: null, gross: 30 }],
        { at: '2026-12-02T00:00:00Z', starts: 40, gross: 31 }, ['starts', 'gross'], 'at', 'snapshot').map((p) => [p.field, p.code])).toEqual([
        ['starts', 'CUMULATIVE_DECREASE'], ['gross', 'EXCEEDS_LATER_OBSERVATION'],
      ]);
    });
  });
});

describe('applySnapshot: quota observations', () => {
  it('stores each cell as its own QUOTA-grain observation under the stable cell ID', () => {
    const ds = freshSeed();
    const result = applySnapshot(ds, snapshot({ quota: quota({ F: 325, M: 316 }) }), ctx, meta);
    expect(result).toMatchObject({ ok: true, counts: counts({ created: 3 }) });
    expect(result.created.quotaObservations).toEqual(['QO-00113', 'QO-00114']);
    expect(ds.quotaObservations.slice(-2)).toEqual([
      { observationId: 'QO-00113', grain: 'QUOTA', projectId: 'QP-2601', cellId: 'F', observedAt: '2026-12-03T08:30:00Z', validCompletes: 325, recordedAt: meta.recordedAt, source: { kind: 'MANUAL', importId: null, requestId: 'req_unit', recordedBy: 'operator-1' }, status: 'ACTIVE', corrects: null, supersededBy: null },
      { observationId: 'QO-00114', grain: 'QUOTA', projectId: 'QP-2601', cellId: 'M', observedAt: '2026-12-03T08:30:00Z', validCompletes: 316, recordedAt: meta.recordedAt, source: { kind: 'MANUAL', importId: null, requestId: 'req_unit', recordedBy: 'operator-1' }, status: 'ACTIVE', corrects: null, supersededBy: null },
    ]);
    expect(model.validateDataset(ds)).toEqual([]);
  });
  it('refuses a mutually exclusive and exhaustive group whose cells do not add up to net valid completes', () => {
    const result = applySnapshot(freshSeed(), snapshot({ quota: quota({ F: 325, M: 315 }) }), ctx, meta);
    expect(result.ok).toBe(false);
    expect(result.errors).toEqual([{
      row: null, field: 'quota', code: 'QUOTA_DOES_NOT_RECONCILE',
      message: 'Quota group "Gender" of QP-2601 is mutually exclusive and exhaustive, so its cells must add up to net valid completes at 2026-12-03T08:30:00Z: cells total 640, net valid is 641.',
    }]);
    expect(codes(applySnapshot(freshSeed(), snapshot({ quota: quota({ F: 325, M: 317 }) }), ctx, meta))).toEqual(['QUOTA_DOES_NOT_RECONCILE']);
  });
  it('reconciles against net valid, not gross: rejected completes are not in any cell', () => {
    // Gross is 662, net valid 641.
    expect(codes(applySnapshot(freshSeed(), snapshot({ quota: quota({ F: 335, M: 327 }) }), ctx, meta))).toEqual(['QUOTA_DOES_NOT_RECONCILE']);
    expect(applySnapshot(freshSeed(), snapshot({ quota: quota({ F: 325, M: 316 }) }), ctx, meta).ok).toBe(true);
  });
  it('reconciles each overlapping group on its own and names the one that is wrong', () => {
    const both = { F: 325, M: 316, F_18_44: 170, F_45P: 155, M_18_44: 164, M_45P: 152 };
    const ds = freshSeed();
    // Marginal 641 + interlocked 641 = 1282 across groups, which is never compared with anything.
    expect(applySnapshot(ds, snapshot({ quota: quota(both) }), ctx, meta)).toMatchObject({ ok: true, counts: counts({ created: 7 }) });
    expect(model.validateDataset(ds)).toEqual([]);
    const result = applySnapshot(freshSeed(), snapshot({ quota: quota({ ...both, M_18_44: 163 }) }), ctx, meta);
    expect(result.errors.map((e) => e.message)).toEqual([
      'Quota group "Gender x Age" of QP-2601 is mutually exclusive and exhaustive, so its cells must add up to net valid completes at 2026-12-03T08:30:00Z: cells total 640, net valid is 641.',
    ]);
  });
  it('does not reconcile a group until every one of its cells is reported', () => {
    const ds = freshSeed();
    expect(applySnapshot(ds, snapshot({ quota: quota({ F: 325 }) }), ctx, meta)).toMatchObject({ ok: true, counts: counts({ created: 2 }) });
    expect(model.validateDataset(ds)).toEqual([]);
    // Completing the group later is checked against the same snapshot.
    expect(applySnapshot(copy(ds), snapshot({ quota: quota({ M: 316 }) }), ctx, meta)).toMatchObject({ ok: true, counts: counts({ created: 1, unchanged: 1 }) });
    expect(codes(applySnapshot(copy(ds), snapshot({ quota: quota({ M: 300 }) }), ctx, meta))).toEqual(['QUOTA_DOES_NOT_RECONCILE']);
  });
  it('treats an empty cell value as not reported, and zero as zero', () => {
    const blank = freshSeed();
    const blankResult = applySnapshot(blank, snapshot({ quota: [{ cellId: 'F', validCompletes: '' }, { cellId: 'M', validCompletes: 316 }] }), ctx, meta);
    expect(blankResult).toMatchObject({ ok: true, counts: counts({ created: 2 }) });
    expect(blank.quotaObservations.slice(SEED_QUOTA_OBSERVATIONS).map((q) => [q.cellId, q.validCompletes])).toEqual([['M', 316]]);

    const zero = freshSeed();
    const zeroResult = applySnapshot(zero, snapshot({ quota: [{ cellId: 'F', validCompletes: 0 }, { cellId: 'M', validCompletes: '641' }] }), ctx, meta);
    expect(zeroResult).toMatchObject({ ok: true, counts: counts({ created: 3 }) });
    expect(zero.quotaObservations.slice(SEED_QUOTA_OBSERVATIONS).map((q) => [q.cellId, q.validCompletes])).toEqual([['F', 0], ['M', 641]]);
    // Had the blank been read as zero, the first submission would have failed to reconcile (0 + 316 is not 641).
    expect(codes(applySnapshot(freshSeed(), snapshot({ quota: quota({ F: 0, M: 316 }) }), ctx, meta))).toEqual(['QUOTA_DOES_NOT_RECONCILE']);
  });
  it('never reconciles a group that is not exhaustive, and never adds overlapping groups together', () => {
    const ds = freshSeed();
    // Age band (exhaustive) totals 862 = net valid. METRO overlaps it: 862 + 530 = 1392 is not a meaningful number.
    const result = applySnapshot(ds, snapshot2604({ quota: quota({ A18_34: 410, A35_54: 350, A55P: 102, METRO: 530 }) }), ctx, meta);
    expect(result).toMatchObject({ ok: true, counts: counts({ created: 5 }) });
    expect(model.validateDataset(ds)).toEqual([]);
    expect(applySnapshot(freshSeed(), snapshot2604({ quota: quota({ METRO: 1 }) }), ctx, meta).ok).toBe(true);
    expect(applySnapshot(freshSeed(), snapshot2604({ quota: quota({ METRO: 862 }) }), ctx, meta).ok).toBe(true);
    expect(codes(applySnapshot(freshSeed(), snapshot2604({ quota: quota({ A18_34: 410, A35_54: 350, A55P: 101, METRO: 530 }) }), ctx, meta))).toEqual(['QUOTA_DOES_NOT_RECONCILE']);
  });
  it('refuses a cell with more valid completes than the whole project', () => {
    const result = applySnapshot(freshSeed(), snapshot2604({ quota: quota({ METRO: 863 }) }), ctx, meta);
    expect(result.errors).toEqual([{ row: null, field: 'quota[0].validCompletes', code: 'EXCEEDS_PROJECT', message: 'Cell "METRO" has 863 valid completes, more than the project\'s 862 net valid completes at that time.' }]);
  });
  it('locates each quota row problem', () => {
    const result = applySnapshot(freshSeed(), snapshot({
      quota: [
        { cellId: 'F', validCompletes: 325 }, { cellId: 'F', validCompletes: 325 }, { cellId: 'X', validCompletes: 1 }, { cellId: 'M', validCompletes: '' },
        { cellId: 'M_45P', validCompletes: 700 }, { validCompletes: 3 }, { cellId: 'F_45P', validCompletes: -1 }, { cellId: 'F_18_44', validCompletes: 'many' },
      ],
    }), ctx, meta);
    expect(located(result)).toEqual([
      [null, 'quota[1].cellId', 'DUPLICATE'], [null, 'quota[2].cellId', 'UNKNOWN_QUOTA_CELL'], [null, 'quota[4].validCompletes', 'EXCEEDS_PROJECT'],
      [null, 'quota[5].cellId', 'REQUIRED'], [null, 'quota[6].validCompletes', 'OUT_OF_RANGE'], [null, 'quota[7].validCompletes', 'INVALID_NUMBER'],
    ]);
  });
  it('re-sending the same quota figures is unchanged; different figures at the same time are a conflict', () => {
    const ds = freshSeed();
    const latest = { projectId: 'QP-2604', snapshotAt: '2026-12-03T05:00:00Z', starts: 2106, grossCompletes: 865, rejectedCompletes: 18, terminates: 1045, overQuotas: 41, dropouts: 151, medianLoiMinutes: 10.3 };
    const before = copy(ds);
    const same = applySnapshot(ds, { ...latest, quota: quota({ A18_34: 400, A35_54: 345, A55P: 102, METRO: 520 }) }, ctx, meta);
    expect(same).toMatchObject({ ok: true, counts: counts({ unchanged: 5 }), changesNothing: true });
    expect(ds).toEqual(before);
    const different = applySnapshot(ds, { ...latest, quota: quota({ A55P: 103 }) }, ctx, meta);
    expect(different.errors).toEqual([{ row: null, field: 'quota[0].validCompletes', code: 'CONFLICT', message: 'Cell "A55P" already has 102 valid completes recorded at 2026-12-03T05:00:00Z. Stored observations are not overwritten.' }]);
  });
  it('a correction supersedes the quota figures it changes and must still reconcile', () => {
    const ds = freshSeed();
    applySnapshot(ds, snapshot({ quota: quota({ F: 325, M: 316 }) }), ctx, meta);
    // Correcting the project figure alone leaves the stored cells at 641 against a net valid of 642.
    expect(codes(applySnapshot(copy(ds), snapshot({ grossCompletes: 663, correctsSnapshotId: 'QP-2601-S08' }), ctx, meta))).toEqual(['QUOTA_DOES_NOT_RECONCILE']);
    const result = applySnapshot(ds, snapshot({ grossCompletes: 663, correctsSnapshotId: 'QP-2601-S08', quota: quota({ F: 326, M: 316 }) }), ctx, meta);
    expect(result).toMatchObject({ ok: true, counts: counts({ corrected: 2, unchanged: 1 }) });
    expect(ds.quotaObservations.slice(SEED_QUOTA_OBSERVATIONS).map((q) => [q.observationId, q.cellId, q.validCompletes, q.status, q.corrects, q.supersededBy])).toEqual([
      ['QO-00113', 'F', 325, 'SUPERSEDED', null, 'QO-00115'], ['QO-00114', 'M', 316, 'ACTIVE', null, null], ['QO-00115', 'F', 326, 'ACTIVE', 'QO-00113', null],
    ]);
    expect(result.audit.summary.superseded.map((s) => [s.collection, s.id])).toEqual([['snapshots', 'QP-2601-S08'], ['quotaObservations', 'QO-00113']]);
    expect(model.validateDataset(ds)).toEqual([]);
  });
});

describe('applySnapshot: vendor observations', () => {
  it('stores VENDOR and VENDOR_QUOTA observations as separate grains', () => {
    const ds = freshSeed();
    const result = applySnapshot(ds, snapshot2604({
      vendors: [vendor(), vendor({ vendorId: 'VN-104', grossCompletes: 350, rejectedCompletes: 7 }), vendor({ quotaCellId: 'A55P', grossCompletes: 74, rejectedCompletes: 2 })],
    }), ctx, meta);
    expect(result).toMatchObject({ ok: true, counts: counts({ created: 4 }) });
    expect(result.created.vendorObservations).toEqual(['VO-00027', 'VO-00028', 'VO-00029']);
    expect(ds.vendorObservations.slice(-3).map((o) => [o.observationId, o.grain, o.vendorId, o.quotaCellId, o.observedAt, o.grossCompletes, o.rejectedCompletes, o.starts, o.counting, o.status])).toEqual([
      ['VO-00027', 'VENDOR', 'VN-102', null, '2026-12-03T08:00:00Z', 525, 11, null, 'CUMULATIVE', 'ACTIVE'],
      ['VO-00028', 'VENDOR', 'VN-104', null, '2026-12-03T08:00:00Z', 350, 7, null, 'CUMULATIVE', 'ACTIVE'],
      ['VO-00029', 'VENDOR_QUOTA', 'VN-102', 'A55P', '2026-12-03T08:00:00Z', 74, 2, null, 'CUMULATIVE', 'ACTIVE'],
    ]);
    expect(ds.vendorObservations.at(-1).source).toEqual({ kind: 'MANUAL', importId: null, requestId: 'req_unit', recordedBy: 'operator-1' });
    expect(model.validateDataset(ds)).toEqual([]);
    const view = performance.buildProjectVendors(ds, projectOf(ds, 'QP-2604'));
    expect(view.grains).toEqual({ vendor: 8, vendorQuota: 3 });
    const vn102 = view.vendors.find((v) => v.vendorId === 'VN-102');
    expect(vn102.latest).toMatchObject({ observationId: 'VO-00027', grossCompletes: 525 });
    expect(vn102.byQuota).toMatchObject([{ cellId: 'A55P', grossCompletes: 74, validCompletes: 72 }]);
  });
  it('refuses a vendor that is not allocated to the project, and one that is not known at all', () => {
    const ds = freshSeed();
    const before = copy(ds);
    const result = applySnapshot(ds, snapshot2604({ vendors: [vendor({ vendorId: 'VN-101' }), vendor({ vendorId: 'VN-999' })] }), ctx, meta);
    expect(result.errors).toEqual([
      { row: null, field: 'vendors[0].vendorId', code: 'VENDOR_NOT_ALLOCATED', message: 'Vendor VN-101 is not allocated to QP-2604. Import the vendor allocation first.' },
      { row: null, field: 'vendors[1].vendorId', code: 'UNKNOWN_VENDOR', message: 'Vendor VN-999 is not known. Import a vendor allocation for it first.' },
    ]);
    expect(ds.vendorObservations).toEqual(before.vendorObservations);
  });
  it('refuses one vendor reporting more gross completes than the whole project', () => {
    const result = applySnapshot(freshSeed(), snapshot2604({ vendors: [vendor({ grossCompletes: 881 })] }), ctx, meta);
    expect(result.errors).toEqual([{ row: null, field: 'vendors[0].grossCompletes', code: 'EXCEEDS_PROJECT', message: 'Vendor gross completes (881) exceed the project\'s 880 gross completes at that time.' }]);
    expect(applySnapshot(freshSeed(), snapshot2604({ vendors: [vendor({ grossCompletes: 880 })] }), ctx, meta).ok).toBe(true);
  });
  it('refuses vendors that together report more gross completes than the project', () => {
    const result = applySnapshot(freshSeed(), snapshot2604({ vendors: [vendor({ grossCompletes: 530 }), vendor({ vendorId: 'VN-104', grossCompletes: 351, rejectedCompletes: 7 })] }), ctx, meta);
    expect(result.errors).toEqual([{ row: null, field: 'vendors', code: 'VENDORS_EXCEED_PROJECT', message: 'Vendor gross completes for QP-2604 at 2026-12-03T08:00:00Z add up to 881, more than the project\'s 880.' }]);
    expect(applySnapshot(freshSeed(), snapshot2604({ vendors: [vendor({ grossCompletes: 530 }), vendor({ vendorId: 'VN-104', grossCompletes: 350, rejectedCompletes: 7 })] }), ctx, meta).ok).toBe(true);
  });
  it('never adds the vendor-by-quota grain to the vendor grain', () => {
    const ds = freshSeed();
    // 530 + 350 = 880 at vendor grain. The 300 in a quota cell is the same respondents seen at another grain, not 300 more.
    const result = applySnapshot(ds, snapshot2604({
      vendors: [vendor({ grossCompletes: 530 }), vendor({ vendorId: 'VN-104', grossCompletes: 350, rejectedCompletes: 7 }), vendor({ quotaCellId: 'A55P', grossCompletes: 300, rejectedCompletes: 2 })],
    }), ctx, meta);
    expect(result.ok).toBe(true);
    expect(model.validateDataset(ds)).toEqual([]);
  });
  it('keeps each vendor grain as its own cumulative series', () => {
    // VN-102 stood at 519 gross (vendor grain) and 72 (cell A55P) at 05:00.
    expect(located(applySnapshot(freshSeed(), snapshot2604({ vendors: [vendor({ grossCompletes: 518 })] }), ctx, meta))).toEqual([[null, 'vendors[0].grossCompletes', 'CUMULATIVE_DECREASE']]);
    expect(located(applySnapshot(freshSeed(), snapshot2604({ vendors: [vendor({ quotaCellId: 'A55P', grossCompletes: 71, rejectedCompletes: 2 })] }), ctx, meta))).toEqual([[null, 'vendors[0].grossCompletes', 'CUMULATIVE_DECREASE']]);
    expect(applySnapshot(freshSeed(), snapshot2604({ vendors: [vendor({ quotaCellId: 'A55P', grossCompletes: 72, rejectedCompletes: 2 })] }), ctx, meta).ok).toBe(true);
    // A first observation in another cell starts its own series.
    expect(applySnapshot(freshSeed(), snapshot2604({ vendors: [vendor({ quotaCellId: 'A18_34', grossCompletes: 5, rejectedCompletes: 0 })] }), ctx, meta).ok).toBe(true);
  });
  it('locates each vendor row problem', () => {
    const result = applySnapshot(freshSeed(), snapshot2604({
      vendors: [
        vendor({ quotaCellId: 'NOPE' }), vendor(), vendor(), vendor({ vendorId: 'bad' }), vendor({ vendorId: 'VN-104', grossCompletes: 350, cpi: 100 }),
        vendor({ vendorId: 'VN-104', grossCompletes: '' }), vendor({ vendorId: 'VN-104', quotaCellId: 'A55P', grossCompletes: 40, rejectedCompletes: 41 }),
      ],
    }), ctx, meta);
    expect(located(result)).toEqual([
      [null, 'vendors[0].quotaCellId', 'UNKNOWN_QUOTA_CELL'], [null, 'vendors[2].vendorId', 'DUPLICATE'], [null, 'vendors[3].vendorId', 'INVALID_FORMAT'],
      [null, 'vendors[4].currency', 'REQUIRED'], [null, 'vendors[5].grossCompletes', 'REQUIRED'], [null, 'vendors[6].rejectedCompletes', 'EXCEEDS_GROSS'],
    ]);
  });
  it('keeps what a vendor did not report as unknown', () => {
    const ds = freshSeed();
    applySnapshot(ds, snapshot2604({ vendors: [{ vendorId: 'vn-102', grossCompletes: 525 }] }), ctx, meta);
    expect(ds.vendorObservations.at(-1)).toMatchObject({
      vendorId: 'VN-102', grossCompletes: 525, rejectedCompletes: null, starts: null, pendingReviewCompletes: null, terminates: null, cpi: null, currency: null, medianLoiMinutes: null, reportedIncidencePct: null,
    });
    expect(calc.vendorMetrics(ds.vendorObservations.at(-1), 'POLICY_A').validCompletes).toBeNull();
  });
});

describe('importIdOf', () => {
  const text = 'project_id,snapshot_at,gross_completes,rejected_completes\nQP-2601,2026-12-03T08:30:00Z,662,21\n';
  it('is a stable identifier of the import type and exact content', () => {
    const id = importIdOf('project-snapshots', text);
    expect(id).toMatch(/^imp_[0-9a-f]{32}$/);
    expect(importIdOf('project-snapshots', text)).toBe(id);
  });
  it('ignores a byte-order mark, line-end style and surrounding blank space', () => {
    const id = importIdOf('project-snapshots', text);
    expect(importIdOf('project-snapshots', `﻿${text}`)).toBe(id);
    expect(importIdOf('project-snapshots', text.replaceAll('\n', '\r\n'))).toBe(id);
    expect(importIdOf('project-snapshots', text.replaceAll('\n', '\r'))).toBe(id);
    expect(importIdOf('project-snapshots', `${text}\n\n  `)).toBe(id);
  });
  it('changes with the import type and with any change of content', () => {
    const id = importIdOf('project-snapshots', text);
    expect(importIdOf('quota-observations', text)).not.toBe(id);
    expect(importIdOf('project-snapshots', text.replace('662', '663'))).not.toBe(id);
    expect(importIdOf('project-snapshots', text.replace('QP-2601', 'qp-2601'))).not.toBe(id);
    expect(importIdOf('project-snapshots', '')).not.toBe(importIdOf('project-snapshots', text));
  });
});

describe('applyCsvImport: project snapshots', () => {
  const KIND = 'project-snapshots';
  const HEADER = 'project_id,snapshot_at,gross_completes,rejected_completes';
  const FULL = 'project_id,snapshot_at,starts,gross_completes,rejected_completes,pending_review_completes,median_loi_minutes';
  const good = csvFile(FULL, ['QP-2601,2026-12-03T08:30:00Z,2060,662,21,0,12.4', 'QP-2602,2026-12-03T08:00:00Z,,500,17,,']);

  it('imports every row, remembers the file and marks each record with its import', () => {
    const ds = freshSeed();
    const result = applyCsvImport(ds, KIND, good, ctx, meta);
    const importId = importIdOf(KIND, good);
    expect(result).toMatchObject({
      ok: true, errors: [], warnings: [], counts: counts({ created: 2 }), changesNothing: false, projectIds: ['QP-2601', 'QP-2602'],
      importId, kind: KIND, rowCount: 2, alreadyImported: null,
    });
    expect(result.created.snapshots).toEqual(['QP-2601-S08', 'QP-2602-S10']);
    const [first, second] = ds.snapshots.slice(-2);
    expect(first).toMatchObject({ snapshotId: 'QP-2601-S08', snapshotAt: '2026-12-03T08:30:00Z', starts: 2060, grossCompletes: 662, rejectedCompletes: 21, pendingReviewCompletes: 0, medianLoiMinutes: 12.4, terminates: null, recordedAt: meta.recordedAt, status: 'ACTIVE' });
    expect(second).toMatchObject({ snapshotId: 'QP-2602-S10', starts: null, grossCompletes: 500, rejectedCompletes: 17, pendingReviewCompletes: null, medianLoiMinutes: null });
    for (const record of [first, second]) expect(record.source).toEqual({ kind: 'CSV', importId, requestId: 'req_unit', recordedBy: 'operator-1' });
    expect(ds.imports).toEqual([{
      importId, kind: KIND, rowCount: 2, counts: counts({ created: 2 }), projectIds: ['QP-2601', 'QP-2602'], importedAt: meta.recordedAt, importedBy: 'operator-1', requestId: 'req_unit',
    }]);
    expect(result.audit).toMatchObject({
      operation: 'importCsv', actor: 'operator-1', requestId: 'req_unit', importId, projectIds: ['QP-2601', 'QP-2602'], rulesVersion: RULES.version,
      summary: { counts: counts({ created: 2 }), created: { snapshots: { count: 2, ids: ['QP-2601-S08', 'QP-2602-S10'] } }, kind: KIND, rowCount: 2 },
    });
    expect(model.validateDataset(ds)).toEqual([]);
  });
  it('reads an empty cell as not reported and "0" as zero', () => {
    const ds = freshSeed();
    const file = csvFile('project_id,snapshot_at,starts,gross_completes,rejected_completes,pending_review_completes,screening_terminates,over_quotas,dropouts,technical_failures,median_loi_minutes,reported_incidence_pct', [
      'QP-2607,2026-12-03T08:00:00Z,,60,2,0,,,,0,,0',
    ]);
    expect(applyCsvImport(ds, KIND, file, ctx, meta).ok).toBe(true);
    expect(ds.snapshots.at(-1)).toMatchObject({
      starts: null, grossCompletes: 60, rejectedCompletes: 2, pendingReviewCompletes: 0, terminates: null, overQuotas: null, qualifiedOverQuotas: null, dropouts: null,
      technicalFailures: 0, medianLoiMinutes: null, reportedIncidencePct: 0,
    });
  });
  it('recognises a file that was already imported and changes nothing', () => {
    const ds = freshSeed();
    const first = applyCsvImport(ds, KIND, good, ctx, meta);
    expect(first).toMatchObject({ ok: true, eventType: 'CHANGE', audit: { operation: 'importCsv', eventType: 'CHANGE' } });
    expect(first.projectIds.length).toBeGreaterThan(0);
    const before = copy(ds);
    const again = applyCsvImport(ds, KIND, good, ctx, { recordedAt: '2026-12-06T00:00:00.000Z', actor: 'operator-2', requestId: 'req_other' });
    // The replay is recorded as a replay: same import ID, the projects of the original import,
    // the second operator as its actor, and a pointer to what it repeated.
    expect(again.audit).toMatchObject({
      operation: 'importCsv', eventType: 'REPLAY', actor: 'operator-2', importId: first.importId, projectIds: first.projectIds,
      summary: { counts: NO_COUNTS, kind: KIND, rowCount: 2, replayOf: { importId: first.importId, importedAt: meta.recordedAt, importedBy: 'operator-1' } },
    });
    // Deterministic: a third attempt gives the same answer.
    const third = applyCsvImport(ds, KIND, good, ctx, { recordedAt: '2026-12-06T00:00:00.000Z', actor: 'operator-2', requestId: 'req_other' });
    expect(third).toEqual(again);
    expect(again).toMatchObject({
      ok: true, errors: [], counts: NO_COUNTS, changesNothing: true, eventType: 'REPLAY', projectIds: first.projectIds, importId: importIdOf(KIND, good), kind: KIND, rowCount: 2,
      alreadyImported: { importedAt: meta.recordedAt, importedBy: 'operator-1', counts: counts({ created: 2 }) },
    });
    expect(ds).toEqual(before);
    // The same file saved by another program (BOM, CRLF) is the same import.
    const resaved = applyCsvImport(ds, KIND, `﻿${good.replaceAll('\n', '\r\n')}`, ctx, meta);
    expect(resaved.alreadyImported).not.toBeNull();
    expect(ds).toEqual(before);
  });
  it('a different file with the same observations creates no duplicates', () => {
    const ds = freshSeed();
    applyCsvImport(ds, KIND, good, ctx, meta);
    const snapshotsBefore = copy(ds.snapshots);
    const reordered = csvFile(HEADER, ['QP-2602,2026-12-03T08:00:00Z,500,17']);
    const result = applyCsvImport(ds, KIND, reordered, ctx, meta);
    expect(result).toMatchObject({ ok: true, counts: counts({ unchanged: 1 }), changesNothing: true, alreadyImported: null });
    expect(ds.snapshots).toEqual(snapshotsBefore);
  });
  it('reports every bad row by its file line and column name, and imports nothing', () => {
    const ds = freshSeed();
    const file = csvFile(HEADER, [
      'QP-2601,2026-12-03T08:30:00Z,abc,21',
      'QP-2601,03/12/2026 08:45,663,21',
      'QP-9999,2026-12-03T08:30:00Z,10,1',
      ',2026-12-03T08:30:00Z,10,',
      'QP-2601,2026-12-03T08:50:00Z,600,21',
      'QP-2601,2026-12-03T08:55:00Z,670.5,21',
      'QP-2601,2026-12-03T08:56:00Z,-3,0',
      'QP-2601,2026-12-03T08:57:00Z,670,671',
      'QP-2602,2026-12-03T08:00:00Z,500,17',
    ]);
    const result = applyCsvImport(ds, KIND, file, ctx, meta);
    expect(result.ok).toBe(false);
    expect(result.rowCount).toBe(9);
    expect(result.alreadyImported).toBeNull();
    expect(located(result)).toEqual([
      [2, 'gross_completes', 'INVALID_NUMBER'],
      [3, 'snapshot_at', 'INVALID_TIMESTAMP'],
      [4, 'project_id', 'UNKNOWN_PROJECT'],
      [5, 'project_id', 'REQUIRED'], [5, 'rejected_completes', 'REQUIRED'],
      [6, 'gross_completes', 'CUMULATIVE_DECREASE'],
      [7, 'gross_completes', 'INVALID_INTEGER'],
      [8, 'gross_completes', 'OUT_OF_RANGE'],
      [9, 'rejected_completes', 'EXCEEDS_GROSS'],
    ]);
    for (const error of result.errors) expect(error.message.length).toBeGreaterThan(10);
    // The good last row does not rescue the batch: the file is not recorded as imported.
    expect(ds.imports).toEqual([]);
  });
  it.each([
    ['2026-12-03 08:30:00', 'a space instead of T'],
    ['2026-12-03T08:30:00', 'no time zone'],
    ['2026-12-03T08:30:00+05:30', 'an offset instead of Z'],
    ['2026-12-03T08:30Z', 'no seconds'],
    ['03/12/2026 08:30', 'a local date format'],
    ['2026-12-03', 'a date only'],
    ['1764750600', 'an epoch number'],
    ['2026-13-03T08:30:00Z', 'month 13'],
    ['2026-12-03T25:30:00Z', 'hour 25'],
    ['yesterday', 'a word'],
  ])('refuses the timestamp %j (%s)', (value) => {
    const result = applyCsvImport(freshSeed(), KIND, csvFile(HEADER, [`QP-2601,${value},662,21`]), ctx, meta);
    expect(located(result)).toEqual([[2, 'snapshot_at', 'INVALID_TIMESTAMP']]);
    expect(result.errors[0].message).toBe('snapshotAt must be an ISO 8601 UTC timestamp such as 2026-12-03T09:00:00Z.');
  });
  it.each([['abc'], ['1e3'], ['"1,000"'], ['12 units'], ['0x10'], ['=662'], ['+662'], ['Infinity'], ['NaN']])('refuses the count %s', (value) => {
    const result = applyCsvImport(freshSeed(), KIND, csvFile(HEADER, [`QP-2601,2026-12-03T08:30:00Z,${value},21`]), ctx, meta);
    expect(located(result)).toEqual([[2, 'gross_completes', 'INVALID_NUMBER']]);
  });
  it('refuses a row that repeats an earlier row of the same file', () => {
    const file = csvFile(HEADER, ['QP-2601,2026-12-03T08:30:00Z,662,21', 'QP-2602,2026-12-03T08:00:00Z,500,17', 'QP-2601,2026-12-03T08:30:00Z,662,21', 'qp-2601,2026-12-03T08:30:00.000Z,663,21']);
    const result = applyCsvImport(freshSeed(), KIND, file, ctx, meta);
    expect(result.errors).toEqual([
      { row: 4, field: null, code: 'DUPLICATE_ROW', message: 'This row repeats row 2 (same key). Each observation may appear once per file.' },
      { row: 5, field: null, code: 'DUPLICATE_ROW', message: 'This row repeats row 2 (same key). Each observation may appear once per file.' },
    ]);
  });
  it('applies the history policy to imported rows', () => {
    const ds = freshSeed();
    const file = csvFile(HEADER, [
      'QP-2601,2026-12-03T08:00:00Z,655,20', // identical to the stored S07 except for the columns this file leaves out
      'QP-2602,2026-12-03T07:30:00Z,493,17', // differs from the stored S09
      'QP-2604,2026-12-02T17:00:00Z,900,15', // historical, above its later neighbour
    ]);
    const result = applyCsvImport(ds, KIND, file, ctx, meta);
    expect(located(result)).toEqual([
      [2, 'snapshot_at', 'CONFLICT'], [3, 'snapshot_at', 'CONFLICT'], [4, 'gross_completes', 'EXCEEDS_LATER_OBSERVATION'],
    ]);
  });
  it('accepts rows of one project in any order when the set is consistent', () => {
    const ds = freshSeed();
    const file = csvFile(HEADER, ['QP-2601,2026-12-03T08:50:00Z,670,21', 'QP-2601,2026-12-03T08:30:00Z,662,21', 'QP-2601,2026-12-03T08:40:00Z,665,21']);
    expect(applyCsvImport(ds, KIND, file, ctx, meta)).toMatchObject({ ok: true, counts: counts({ created: 3 }) });
    expect(model.validateDataset(ds)).toEqual([]);
    expect(performance.snapshotsOf(ds, 'QP-2601').slice(-3).map((s) => s.grossCompletes)).toEqual([662, 665, 670]);
  });
  it('refuses rows later than the reference clock or before fieldwork started', () => {
    const file = csvFile(HEADER, ['QP-2601,2026-12-03T09:06:00Z,662,21', 'QP-2607,2026-12-02T05:59:00Z,0,0']);
    expect(located(applyCsvImport(freshSeed(), KIND, file, ctx, meta))).toEqual([[2, 'snapshot_at', 'IN_THE_FUTURE'], [3, 'snapshot_at', 'BEFORE_FIELDWORK_START']]);
  });
  it('passes file-level problems through with their location', () => {
    const ds = freshSeed();
    const before = copy(ds);
    expect(located(applyCsvImport(ds, KIND, '', ctx, meta))).toEqual([[null, null, 'EMPTY_FILE']]);
    expect(located(applyCsvImport(ds, KIND, `${HEADER}\n`, ctx, meta))).toEqual([[null, null, 'NO_DATA_ROWS']]);
    expect(located(applyCsvImport(ds, KIND, 'project_id,snapshot_at,gross_completes\nQP-2601,2026-12-03T08:30:00Z,662\n', ctx, meta))).toEqual([[1, 'rejected_completes', 'MISSING_COLUMN']]);
    expect(located(applyCsvImport(ds, KIND, `${HEADER},notes\nQP-2601,2026-12-03T08:30:00Z,662,21,ok\n`, ctx, meta))).toEqual([[1, 'notes', 'UNKNOWN_COLUMN']]);
    expect(located(applyCsvImport(ds, KIND, `${HEADER},gross_completes\nQP-2601,2026-12-03T08:30:00Z,662,21,662\n`, ctx, meta))).toEqual([[1, 'gross_completes', 'DUPLICATE_COLUMN']]);
    expect(located(applyCsvImport(ds, KIND, `${HEADER}\nQP-2601,2026-12-03T08:30:00Z,662\n`, ctx, meta))).toEqual([[2, null, 'WRONG_CELL_COUNT']]);
    expect(located(applyCsvImport(ds, KIND, `${HEADER}\n"QP-2601,2026-12-03T08:30:00Z,662,21\n`, ctx, meta))).toEqual([[2, null, 'UNTERMINATED_QUOTE']]);
    expect(located(applyCsvImport(ds, KIND, `${HEADER}\n${'QP-2601,2026-12-03T08:30:00Z,662,21\n'.repeat(2001)}`, ctx, meta))).toEqual([[null, null, 'TOO_MANY_ROWS']]);
    expect(located(applyCsvImport(ds, KIND, `${HEADER}\n${'x'.repeat(256 * 1024)}`, ctx, meta))).toEqual([[null, null, 'FILE_TOO_LARGE']]);
    expect(ds).toEqual(before);
  });
  it('reads quoted cells, CRLF line ends and a byte-order mark', () => {
    const ds = freshSeed();
    const file = '﻿project_id,snapshot_at,gross_completes,rejected_completes\r\n"QP-2601","2026-12-03T08:30:00Z","662","21"\r\n';
    expect(applyCsvImport(ds, KIND, file, ctx, meta)).toMatchObject({ ok: true, counts: counts({ created: 1 }) });
    expect(ds.snapshots.at(-1)).toMatchObject({ projectId: 'QP-2601', grossCompletes: 662 });
  });
});

describe('applyCsvImport: quota observations', () => {
  const KIND = 'quota-observations';
  const HEADER = 'project_id,quota_cell_id,observed_at,valid_completes';
  const cells = (values, at = '2026-12-03T08:00:00Z') => csvFile(HEADER, Object.entries(values).map(([cell, value]) => `QP-2604,${cell},${at},${value}`));

  it('stores one QUOTA-grain observation per row', () => {
    const ds = freshSeed();
    const file = cells({ A18_34: 410, A35_54: 350, A55P: 102, METRO: 530 });
    const result = applyCsvImport(ds, KIND, file, ctx, meta);
    expect(result).toMatchObject({ ok: true, counts: counts({ created: 4 }), projectIds: ['QP-2604'], rowCount: 4 });
    expect(ds.quotaObservations.slice(-4).map((q) => [q.observationId, q.grain, q.cellId, q.observedAt, q.validCompletes, q.source.kind, q.source.importId])).toEqual([
      ['QO-00113', 'QUOTA', 'A18_34', '2026-12-03T08:00:00Z', 410, 'CSV', result.importId],
      ['QO-00114', 'QUOTA', 'A35_54', '2026-12-03T08:00:00Z', 350, 'CSV', result.importId],
      ['QO-00115', 'QUOTA', 'A55P', '2026-12-03T08:00:00Z', 102, 'CSV', result.importId],
      ['QO-00116', 'QUOTA', 'METRO', '2026-12-03T08:00:00Z', 530, 'CSV', result.importId],
    ]);
    expect(model.validateDataset(ds)).toEqual([]);
  });
  it('reconciles a fully observed exclusive and exhaustive group with the project snapshot of the same time', () => {
    const withSnapshot = () => {
      const ds = freshSeed();
      applySnapshot(ds, snapshot2604(), ctx, meta); // net valid 862 at 08:00
      return ds;
    };
    expect(applyCsvImport(withSnapshot(), KIND, cells({ A18_34: 410, A35_54: 350, A55P: 102, METRO: 530 }), ctx, meta).ok).toBe(true);
    const result = applyCsvImport(withSnapshot(), KIND, cells({ A18_34: 410, A35_54: 350, A55P: 101, METRO: 530 }), ctx, meta);
    expect(result.errors).toEqual([{
      row: null, field: 'quota', code: 'QUOTA_DOES_NOT_RECONCILE',
      message: 'Quota group "Age band" of QP-2604 is mutually exclusive and exhaustive, so its cells must add up to net valid completes at 2026-12-03T08:00:00Z: cells total 861, net valid is 862.',
    }]);
    // The non-exhaustive METRO group alone is never reconciled.
    expect(applyCsvImport(withSnapshot(), KIND, cells({ METRO: 3 }), ctx, meta).ok).toBe(true);
    expect(located(applyCsvImport(withSnapshot(), KIND, cells({ METRO: 863 }), ctx, meta))).toEqual([[2, 'valid_completes', 'EXCEEDS_PROJECT']]);
  });
  it('checks referential integrity row by row', () => {
    const file = csvFile(HEADER, [
      'QP-9999,A55P,2026-12-03T08:00:00Z,1', 'QP-2604,A65P,2026-12-03T08:00:00Z,1', 'QP-2602,A55P,2026-12-03T08:00:00Z,1', 'QP-2604,F,2026-12-03T08:00:00Z,1',
    ]);
    const result = applyCsvImport(freshSeed(), KIND, file, ctx, meta);
    expect(located(result)).toEqual([
      [2, 'project_id', 'UNKNOWN_PROJECT'], [3, 'quota_cell_id', 'UNKNOWN_QUOTA_CELL'], [4, 'quota_cell_id', 'UNKNOWN_QUOTA_CELL'], [5, 'quota_cell_id', 'UNKNOWN_QUOTA_CELL'],
    ]);
    expect(result.errors[1].message).toBe('Quota cell "A65P" is not defined for QP-2604.');
  });
  it('requires a value, accepts zero, and refuses a repeated or conflicting row', () => {
    const ds = freshSeed();
    const before = copy(ds);
    const file = csvFile(HEADER, [
      'QP-2604,A55P,2026-12-03T08:00:00Z,', 'QP-2604,A18_34,2026-12-03T08:00:00Z,0', 'QP-2604,A18_34,2026-12-03T08:00:00Z,0',
      'QP-2604,A55P,2026-12-03T05:00:00Z,102', 'QP-2604,A35_54,2026-12-03T05:00:00Z,346',
    ]);
    const result = applyCsvImport(ds, KIND, file, ctx, meta);
    expect(located(result)).toEqual([[2, 'valid_completes', 'REQUIRED'], [4, null, 'DUPLICATE_ROW'], [6, 'valid_completes', 'CONFLICT']]);
    // A refused file saves nothing, so it counts nothing, although rows 3 and 5 are acceptable on their own.
    expect(result.counts).toEqual(NO_COUNTS);
    expect(ds.imports).toEqual(before.imports);
    const zero = freshSeed();
    expect(applyCsvImport(zero, KIND, csvFile(HEADER, ['QP-2604,A18_34,2026-12-03T08:00:00Z,0']), ctx, meta).ok).toBe(true);
    expect(zero.quotaObservations.at(-1).validCompletes).toBe(0);
  });
});

describe('applyCsvImport: vendor allocations', () => {
  const KIND = 'vendor-allocations';
  const HEADER = 'vendor_id,vendor_name,project_id,allocated_completes,cpi,currency,status';

  it('creates a new vendor with its allocation, and allocates a known vendor to another project', () => {
    const ds = freshSeed();
    const file = csvFile(HEADER, ['VN-201,"Fieldline Panels, Ltd",QP-2601,150,2.75,gbp,', 'vn-103,,QP-2601,,,,paused']);
    const result = applyCsvImport(ds, KIND, file, ctx, meta);
    expect(result).toMatchObject({ ok: true, counts: counts({ created: 3 }), projectIds: ['QP-2601'] });
    expect(result.created).toMatchObject({ vendors: ['VN-201'], allocations: ['QP-2601:VN-201', 'QP-2601:VN-103'] });
    expect(ds.vendors.at(-1)).toEqual({ vendorId: 'VN-201', vendorName: 'Fieldline Panels, Ltd', recordedAt: meta.recordedAt, source: { kind: 'CSV', importId: result.importId, requestId: 'req_unit', recordedBy: 'operator-1' } });
    expect(ds.allocations.slice(-2).map(({ source: _source, ...rest }) => rest)).toEqual([
      // The file has no cpi_basis column, so the billing basis stays not declared: it is never assumed.
      { allocationId: 'QP-2601:VN-201', projectId: 'QP-2601', vendorId: 'VN-201', allocatedCompletes: 150, cpi: 2.75, currency: 'GBP', cpiBasis: null, status: 'ACTIVE', recordedAt: meta.recordedAt },
      // What was not stated stays unknown: no allocation size, CPI or currency is invented.
      { allocationId: 'QP-2601:VN-103', projectId: 'QP-2601', vendorId: 'VN-103', allocatedCompletes: null, cpi: null, currency: null, cpiBasis: null, status: 'PAUSED', recordedAt: meta.recordedAt },
    ]);
    expect(model.validateDataset(ds)).toEqual([]);
  });
  it('updates an allocation in place and records what changed', () => {
    const ds = freshSeed();
    const header = 'vendor_id,vendor_name,project_id,allocated_completes,cpi,currency,cpi_basis,status';
    const result = applyCsvImport(ds, KIND, csvFile(header, ['VN-101,Panelwise Global,QP-2601,650,2.6,GBP,VALID_COMPLETE,ACTIVE', 'VN-102,,QP-2601,400,2.9,GBP,,ACTIVE']), ctx, meta);
    expect(result).toMatchObject({ ok: true, counts: counts({ updated: 1, unchanged: 1 }), changesNothing: false, projectIds: ['QP-2601'] });
    expect(result.audit.summary.updated).toEqual([{
      collection: 'allocations', id: 'QP-2601:VN-101',
      before: { allocatedCompletes: 600, cpi: 2.6, currency: 'GBP', cpiBasis: 'VALID_COMPLETE', status: 'ACTIVE' }, after: { allocatedCompletes: 650, cpi: 2.6, currency: 'GBP', cpiBasis: 'VALID_COMPLETE', status: 'ACTIVE' },
    }]);
    expect(ds.allocations.find((a) => a.allocationId === 'QP-2601:VN-101')).toMatchObject({ allocatedCompletes: 650, recordedAt: meta.recordedAt, source: { kind: 'CSV' } });
    expect(ds.allocations.find((a) => a.allocationId === 'QP-2601:VN-102')).toMatchObject({ allocatedCompletes: 400, recordedAt: '2026-11-26T08:20:00Z', source: { kind: 'SEED' } });
    expect(ds.allocations).toHaveLength(9);
  });
  it('locates every row problem', () => {
    const ds = freshSeed();
    const before = copy(ds);
    const file = csvFile(HEADER, [
      'VN-202,,QP-2601,100,,,',
      'VN-101,Another Name,QP-2601,600,2.6,GBP,ACTIVE',
      'VN-101,,QP-9999,100,,,',
      'VN-101,,QP-2601,100,2.6,,',
      'VN-101,,QP-2604,ten,,,',
      'VN-101,,QP-2607,100,,,SLEEPING',
      'PANEL-1,Panel One,QP-2601,100,,,',
      ',Panel One,,100,,,',
      'VN-102,,QP-2601,400,2.9,GBP,ACTIVE',
      'VN-102,,QP-2601,401,2.9,GBP,ACTIVE',
    ]);
    const result = applyCsvImport(ds, KIND, file, ctx, meta);
    expect(located(result)).toEqual([
      [2, 'vendor_name', 'REQUIRED'], [3, 'vendor_name', 'CONFLICT'], [4, 'project_id', 'UNKNOWN_PROJECT'], [5, 'currency', 'REQUIRED'],
      [6, 'allocated_completes', 'INVALID_NUMBER'], [7, 'status', 'INVALID_OPTION'], [8, 'vendor_id', 'INVALID_FORMAT'],
      [9, 'vendor_id', 'REQUIRED'], [9, 'project_id', 'REQUIRED'], [11, null, 'DUPLICATE_ROW'],
    ]);
    expect(result.errors[0].message).toBe('vendor_name is required the first time VN-202 is used.');
    expect(result.errors[1].message).toBe('VN-101 is already registered as "Panelwise Global". Vendor names are not overwritten by an import.');
    expect(ds.vendors).toEqual(before.vendors);
    expect(ds.imports).toEqual([]);
  });
  it('rejects formula text on input, in every text column', () => {
    const file = csvFile(HEADER, [
      'VN-201,"=HYPERLINK(""http://example.test"",""Panel"")",QP-2601,100,,,',
      'VN-202,+441234567890,QP-2601,100,,,',
      'VN-203,-Panel,QP-2601,100,,,',
      'VN-204,@SUM(A1:A9),QP-2601,100,,,',
      '=VN-205,Panel,QP-2601,100,,,',
      'VN-206,Panel,=QP-2601,100,,,',
      'VN-207,Panel,QP-2601,=100,,,',
      'VN-208,Panel,QP-2601,100,=2.5,GBP,',
      'VN-209,Panel,QP-2601,100,2.5,=GBP,',
      'VN-210,Panel,QP-2601,100,,,=ACTIVE',
      'VN-211,Panel = Co. - North @ 5+,QP-2601,100,,,',
    ]);
    const ds = freshSeed();
    const result = applyCsvImport(ds, KIND, file, ctx, meta);
    expect(located(result)).toEqual([
      [2, 'vendor_name', 'FORMULA_NOT_ALLOWED'], [3, 'vendor_name', 'FORMULA_NOT_ALLOWED'], [4, 'vendor_name', 'FORMULA_NOT_ALLOWED'], [5, 'vendor_name', 'FORMULA_NOT_ALLOWED'],
      [6, 'vendor_id', 'FORMULA_NOT_ALLOWED'], [7, 'project_id', 'FORMULA_NOT_ALLOWED'], [8, 'allocated_completes', 'INVALID_NUMBER'], [9, 'cpi', 'INVALID_NUMBER'],
      // Row 10: the refused currency leaves the CPI without one, which is reported as well.
      [10, 'currency', 'FORMULA_NOT_ALLOWED'], [10, 'currency', 'REQUIRED'], [11, 'status', 'INVALID_OPTION'],
    ]);
    expect(result.errors[0].message).toBe('vendorName must not start with =, +, -, @ or a control character.');
    // A formula character that is not the first character is ordinary text (row 12 has no error).
    expect(ds.vendors.at(-1)).toMatchObject({ vendorId: 'VN-211', vendorName: 'Panel = Co. - North @ 5+' });
    expect(ds.imports).toEqual([]);
  });
});

describe('applyCsvImport: vendor observations', () => {
  const KIND = 'vendor-observations';
  const HEADER = 'project_id,vendor_id,quota_cell_id,observed_at,gross_completes,rejected_completes';
  const AT = '2026-12-03T08:00:00Z';

  it('stores the VENDOR and VENDOR_QUOTA grains separately, even for the same vendor at the same time', () => {
    const ds = freshSeed();
    const file = csvFile(HEADER, [`QP-2604,VN-102,,${AT},525,11`, `QP-2604,VN-102,A55P,${AT},74,2`, `QP-2604,VN-104,,${AT},350,`]);
    const result = applyCsvImport(ds, KIND, file, ctx, meta);
    expect(result).toMatchObject({ ok: true, counts: counts({ created: 3 }), projectIds: ['QP-2604'] });
    expect(ds.vendorObservations.slice(-3).map((o) => [o.observationId, o.grain, o.vendorId, o.quotaCellId, o.grossCompletes, o.rejectedCompletes, o.source.kind])).toEqual([
      ['VO-00027', 'VENDOR', 'VN-102', null, 525, 11, 'CSV'], ['VO-00028', 'VENDOR_QUOTA', 'VN-102', 'A55P', 74, 2, 'CSV'], ['VO-00029', 'VENDOR', 'VN-104', null, 350, null, 'CSV'],
    ]);
    expect(model.validateDataset(ds)).toEqual([]);
    expect(performance.buildProjectVendors(ds, projectOf(ds, 'QP-2604')).grains).toEqual({ vendor: 8, vendorQuota: 3 });
  });
  it('checks referential integrity and the cumulative series row by row', () => {
    const ds = freshSeed();
    const file = csvFile(HEADER, [
      `QP-2604,VN-101,,${AT},10,0`, `QP-2604,VN-999,,${AT},10,0`, `QP-9999,VN-102,,${AT},10,0`, `QP-2604,VN-102,NOPE,${AT},10,0`,
      `QP-2604,VN-102,,${AT},518,11`, 'QP-2604,VN-104,,2026-12-03T05:00:00Z,347,7', 'QP-2604,VN-104,,2026-12-03T05:00:00Z,346,7',
      `QP-2604,VN-104,A55P,${AT},,1`, `QP-2607,VN-102,,${AT},5,0`,
    ]);
    const result = applyCsvImport(ds, KIND, file, ctx, meta);
    expect(located(result)).toEqual([
      [2, 'vendor_id', 'VENDOR_NOT_ALLOCATED'], [3, 'vendor_id', 'UNKNOWN_VENDOR'], [4, 'project_id', 'UNKNOWN_PROJECT'], [5, 'quota_cell_id', 'UNKNOWN_QUOTA_CELL'],
      [6, 'gross_completes', 'CUMULATIVE_DECREASE'], [7, 'observed_at', 'CONFLICT'], [8, null, 'DUPLICATE_ROW'], [9, 'gross_completes', 'REQUIRED'],
      [10, 'vendor_id', 'VENDOR_NOT_ALLOCATED'],
    ]);
    expect(ds.imports).toEqual([]);
  });
  it('refuses vendor gross completes above the project at the same time, singly or together', () => {
    const withSnapshot = () => {
      const ds = freshSeed();
      applySnapshot(ds, snapshot2604(), ctx, meta); // gross 880 at 08:00
      return ds;
    };
    expect(located(applyCsvImport(withSnapshot(), KIND, csvFile(HEADER, [`QP-2604,VN-102,,${AT},881,11`]), ctx, meta))).toEqual([[2, 'gross_completes', 'EXCEEDS_PROJECT']]);
    const together = applyCsvImport(withSnapshot(), KIND, csvFile(HEADER, [`QP-2604,VN-102,,${AT},530,11`, `QP-2604,VN-104,,${AT},351,7`]), ctx, meta);
    expect(together.errors).toEqual([{ row: null, field: 'vendors', code: 'VENDORS_EXCEED_PROJECT', message: 'Vendor gross completes for QP-2604 at 2026-12-03T08:00:00Z add up to 881, more than the project\'s 880.' }]);
    // The vendor-by-quota grain is not part of that sum.
    expect(applyCsvImport(withSnapshot(), KIND, csvFile(HEADER, [`QP-2604,VN-102,,${AT},530,11`, `QP-2604,VN-104,,${AT},350,7`, `QP-2604,VN-104,A55P,${AT},200,1`]), ctx, meta).ok).toBe(true);
  });
  it('re-importing stored observations in a new file is unchanged', () => {
    const ds = freshSeed();
    const observationsBefore = copy(ds.vendorObservations);
    const full = 'project_id,vendor_id,quota_cell_id,observed_at,starts,gross_completes,rejected_completes,screening_terminates,dropouts,cpi,currency';
    const result = applyCsvImport(ds, KIND, csvFile(full, ['QP-2604,VN-102,,2026-12-03T05:00:00Z,1222,519,11,609,90,95,INR', 'QP-2604,VN-102,A55P,2026-12-03T05:00:00Z,,72,2,,,,']), ctx, meta);
    expect(result).toMatchObject({ ok: true, counts: counts({ unchanged: 2 }), changesNothing: true });
    expect(ds.vendorObservations).toEqual(observationsBefore);
  });
});

describe('applyCsvImport: vendor commitments', () => {
  const KIND = 'vendor-commitments';
  const HEADER = 'commitment_id,vendor_id,project_id,quota_cell_id,additional_valid_completes,deliver_by,cpi,currency,status,source_note,updated_at';
  // The stored seed commitment declares its billing basis, so an identical row states it too.
  const HEADER_WITH_BASIS = 'commitment_id,vendor_id,project_id,quota_cell_id,additional_valid_completes,deliver_by,cpi,currency,cpi_basis,capacity_basis,status,source_note,updated_at';
  const STORED = 'CM-2602-01,VN-101,QP-2602,,120,2026-12-05T12:00:00Z,4.1,EUR,VALID_COMPLETE,INCREMENTAL,CONFIRMED,Confirmed by the vendor account manager by email.,2026-12-02T15:00:00Z';

  it('keeps confirmed, unconfirmed and unknown capacity apart', () => {
    const ds = freshSeed();
    const file = csvFile(HEADER, [
      'CM-2601-01,VN-101,QP-2601,,50,2026-12-08T12:00:00Z,2.8,GBP,confirmed,Confirmed by email.,2026-12-03T08:00:00Z',
      'CM-2601-02,VN-102,QP-2601,F,30,,,,UNCONFIRMED,"Verbal estimate, not in writing.",2026-12-03T08:10:00Z',
      'CM-2601-03,VN-102,QP-2601,,,,,,UNKNOWN,,2026-12-03T08:20:00Z',
      'CM-2601-04,VN-101,QP-2601,,,,,,DECLINED,,2026-12-03T08:30:00Z',
    ]);
    const result = applyCsvImport(ds, KIND, file, ctx, meta);
    expect(result).toMatchObject({ ok: true, counts: counts({ created: 4 }), projectIds: ['QP-2601'] });
    expect(ds.commitments.slice(-4).map(({ source: _source, recordedAt: _recordedAt, ...rest }) => rest)).toEqual([
      { commitmentId: 'CM-2601-01', vendorId: 'VN-101', projectId: 'QP-2601', quotaCellId: null, additionalValidCompletes: 50, deliverBy: '2026-12-08T12:00:00Z', cpi: 2.8, currency: 'GBP', cpiBasis: null, capacityBasis: null, status: 'CONFIRMED', sourceNote: 'Confirmed by email.', updatedAt: '2026-12-03T08:00:00Z' },
      { commitmentId: 'CM-2601-02', vendorId: 'VN-102', projectId: 'QP-2601', quotaCellId: 'F', additionalValidCompletes: 30, deliverBy: null, cpi: null, currency: null, cpiBasis: null, capacityBasis: null, status: 'UNCONFIRMED', sourceNote: 'Verbal estimate, not in writing.', updatedAt: '2026-12-03T08:10:00Z' },
      { commitmentId: 'CM-2601-03', vendorId: 'VN-102', projectId: 'QP-2601', quotaCellId: null, additionalValidCompletes: null, deliverBy: null, cpi: null, currency: null, cpiBasis: null, capacityBasis: null, status: 'UNKNOWN', sourceNote: null, updatedAt: '2026-12-03T08:20:00Z' },
      { commitmentId: 'CM-2601-04', vendorId: 'VN-101', projectId: 'QP-2601', quotaCellId: null, additionalValidCompletes: null, deliverBy: null, cpi: null, currency: null, cpiBasis: null, capacityBasis: null, status: 'DECLINED', sourceNote: null, updatedAt: '2026-12-03T08:30:00Z' },
    ]);
    expect(model.validateDataset(ds)).toEqual([]);
    expect(performance.buildProjectVendors(ds, projectOf(ds, 'QP-2601')).capacity).toEqual({
      confirmedAdditionalCompletes: 50, unconfirmedAdditionalCompletes: 30, confirmedCount: 1, unconfirmedCount: 1, unknownCount: 1, declinedCount: 1,
    });
  });
  it('a confirmed commitment must state its size; an unconfirmed one may leave it unknown', () => {
    const file = csvFile(HEADER, ['CM-2601-01,VN-101,QP-2601,,,,,,CONFIRMED,,2026-12-03T08:00:00Z', 'CM-2601-02,VN-101,QP-2601,,,,,,UNCONFIRMED,,2026-12-03T08:00:00Z']);
    const ds = freshSeed();
    const result = applyCsvImport(ds, KIND, file, ctx, meta);
    expect(located(result)).toEqual([[2, 'additional_valid_completes', 'REQUIRED']]);
    expect(result.errors[0].message).toBe('A confirmed commitment must state the additional valid completes.');
    expect(ds.commitments.at(-1)).toMatchObject({ commitmentId: 'CM-2601-02', additionalValidCompletes: null });
  });
  it('an identical row is unchanged', () => {
    const ds = freshSeed();
    const before = copy(ds.commitments);
    expect(applyCsvImport(ds, KIND, csvFile(HEADER_WITH_BASIS, [STORED]), ctx, meta)).toMatchObject({ ok: true, counts: counts({ unchanged: 1 }), changesNothing: true });
    expect(ds.commitments).toEqual(before);
  });
  it('a change needs a later updated_at, so older information never replaces newer', () => {
    const ds = freshSeed();
    const before = copy(ds.commitments);
    for (const updatedAt of ['2026-12-02T15:00:00Z', '2026-12-02T14:59:59Z', '2026-11-30T00:00:00Z']) {
      const row = STORED.replace(',120,', ',90,').replace('2026-12-02T15:00:00Z', updatedAt);
      const result = applyCsvImport(ds, KIND, csvFile(HEADER_WITH_BASIS, [row]), ctx, meta);
      expect(result.errors).toEqual([{
        row: 2, field: 'updated_at', code: 'STALE_UPDATE',
        message: 'CM-2602-01 was last updated at 2026-12-02T15:00:00Z. A change needs a later updated_at, so older information never replaces newer.',
      }]);
    }
    expect(ds.commitments).toEqual(before);
  });
  it('a later update replaces the commitment and records what changed', () => {
    const ds = freshSeed();
    const row = STORED.replace(',120,', ',150,').replace(',CONFIRMED,', ',UNCONFIRMED,').replace('2026-12-02T15:00:00Z', '2026-12-03T08:00:00Z');
    const result = applyCsvImport(ds, KIND, csvFile(HEADER_WITH_BASIS, [row]), ctx, meta);
    expect(result).toMatchObject({ ok: true, counts: counts({ updated: 1 }), projectIds: ['QP-2602'] });
    expect(ds.commitments).toHaveLength(6);
    expect(ds.commitments.find((c) => c.commitmentId === 'CM-2602-01')).toMatchObject({ additionalValidCompletes: 150, status: 'UNCONFIRMED', updatedAt: '2026-12-03T08:00:00Z', recordedAt: meta.recordedAt, source: { kind: 'CSV', importId: result.importId } });
    expect(result.audit.summary.updated).toMatchObject([{
      collection: 'commitments', id: 'CM-2602-01',
      before: { additionalValidCompletes: 120, status: 'CONFIRMED', updatedAt: '2026-12-02T15:00:00Z' }, after: { additionalValidCompletes: 150, status: 'UNCONFIRMED', updatedAt: '2026-12-03T08:00:00Z' },
    }]);
    expect(performance.buildProjectVendors(ds, projectOf(ds, 'QP-2602')).capacity).toMatchObject({ confirmedAdditionalCompletes: 0, unconfirmedAdditionalCompletes: 230, unknownCount: 1 });
  });
  it('locates every row problem', () => {
    const ds = freshSeed();
    const before = copy(ds.commitments);
    const file = csvFile(HEADER, [
      'CM-2602-01,VN-103,QP-2602,,120,,,,CONFIRMED,,2026-12-03T08:00:00Z',
      'CM-9001,VN-999,QP-2602,,10,,,,UNCONFIRMED,,2026-12-03T08:00:00Z',
      'CM-9002,VN-101,QP-9999,,10,,,,UNCONFIRMED,,2026-12-03T08:00:00Z',
      'CM-9003,VN-102,QP-2604,A65P,10,,,,UNCONFIRMED,,2026-12-03T08:00:00Z',
      'CM-9004,VN-102,QP-2604,,10,,,,UNCONFIRMED,,2026-12-03T09:06:00Z',
      'CM-9005,VN-102,QP-2604,,10,,,,MAYBE,,2026-12-03T08:00:00Z',
      'CM-9006,VN-102,QP-2604,,10,next week,5,,UNCONFIRMED,,',
      'CM-9007,VN-102,QP-2604,,10,,,,UNCONFIRMED,=cmd|calc,2026-12-03T08:00:00Z',
      'CM-9008,VN-102,QP-2604,,10,2027-01-15T00:00:00Z,,,UNCONFIRMED,,2026-12-03T08:00:00Z',
      'CM-9008,VN-102,QP-2604,,11,,,,UNCONFIRMED,,2026-12-03T08:00:00Z',
    ]);
    const result = applyCsvImport(ds, KIND, file, ctx, meta);
    expect(located(result)).toEqual([
      [2, 'commitment_id', 'CONFLICT'], [3, 'vendor_id', 'UNKNOWN_VENDOR'], [4, 'project_id', 'UNKNOWN_PROJECT'], [5, 'quota_cell_id', 'UNKNOWN_QUOTA_CELL'],
      [6, 'updated_at', 'IN_THE_FUTURE'], [7, 'status', 'INVALID_OPTION'],
      [8, 'deliver_by', 'INVALID_TIMESTAMP'], [8, 'updated_at', 'REQUIRED'], [8, 'currency', 'REQUIRED'],
      [9, 'source_note', 'FORMULA_NOT_ALLOWED'], [11, null, 'DUPLICATE_ROW'],
    ]);
    expect(result.errors[0].message).toBe('CM-2602-01 already belongs to VN-101 on QP-2602.');
    // Row 10 is fine: a delivery promise is about the future. Nothing stored before was touched.
    expect(ds.commitments.slice(0, 6)).toEqual(before);
    expect(ds.imports).toEqual([]);
  });
});

describe('applyCsvImport: unknown import type', () => {
  it('is reported as a file-level problem', () => {
    const ds = freshSeed();
    const before = copy(ds);
    const result = applyCsvImport(ds, 'everything', 'a,b\n1,2\n', ctx, meta);
    expect(located(result)).toEqual([[null, null, 'UNKNOWN_TEMPLATE']]);
    expect(ds).toEqual(before);
  });
});

describe('applySoftLaunchReview', () => {
  it.each(['GO', 'HOLD', 'REVIEW_REQUIRED'])('records the decision %s with its reason and the evidence at that time', (decision) => {
    const ds = freshSeed();
    const before = copy(ds);
    const result = applySoftLaunchReview(ds, { projectId: 'QP-2607', decision, reason: 'Incidence is well below plan; LOI is long.' }, ctx, meta, evidenceFrom(ds));
    expect(result).toMatchObject({ ok: true, errors: [], counts: counts({ created: 1 }), projectIds: ['QP-2607'], reviewId: 'SLR-0001' });
    expect(ds.softLaunchReviews).toEqual([{
      reviewId: 'SLR-0001', projectId: 'QP-2607', decision, reason: 'Incidence is well below plan; LOI is long.', decidedBy: 'operator-1', decidedAt: meta.recordedAt,
      basedOnSnapshotId: 'QP-2607-S03',
      metrics: {
        expectedIncidencePct: 15, observedIncidencePct: 9.9, incidenceDenominator: 523, incidencePolicyLabel: 'Policy A', sourceReportedIncidencePct: null,
        expectedLoiMinutes: 12, observedLoiMinutes: 19.5, grossCompletes: 52, rejectedCompletes: 2, netValidCompletes: 50, rejectionRatePct: 3.8,
        pendingReviewCompletes: null, targetSample: 600,
      },
      findings: [
        expect.objectContaining({ code: 'INCIDENCE', status: 'ATTENTION' }), expect.objectContaining({ code: 'LOI', status: 'ATTENTION' }),
        expect.objectContaining({ code: 'QUALITY', status: 'WITHIN_EXPECTATION' }), expect.objectContaining({ code: 'SAMPLE', status: 'INFORMATION' }),
      ],
      rulesVersion: RULES.version,
    }]);
    // A review records a person's decision. It changes no project, stage or observation.
    expect({ ...ds, softLaunchReviews: [] }).toEqual(before);
    expect(model.validateDataset(ds)).toEqual([]);
    expect(result.audit).toMatchObject({ operation: 'recordSoftLaunchReview', actor: 'operator-1', projectIds: ['QP-2607'], summary: { decision, basedOnSnapshotId: 'QP-2607-S03', created: { softLaunchReviews: { count: 1, ids: ['SLR-0001'] } } } });
  });
  it('accepts the decision in any case and numbers reviews in order', () => {
    const ds = freshSeed();
    expect(applySoftLaunchReview(ds, { projectId: ' qp-2607 ', decision: 'hold', reason: 'Wait for more completes.' }, ctx, meta, evidenceFrom(ds)).reviewId).toBe('SLR-0001');
    expect(applySoftLaunchReview(ds, { projectId: 'QP-2607', decision: 'Go', reason: 'Checks passed after the screener fix.' }, ctx, meta, evidenceFrom(ds)).reviewId).toBe('SLR-0002');
    expect(ds.softLaunchReviews.map((r) => [r.reviewId, r.decision])).toEqual([['SLR-0001', 'HOLD'], ['SLR-0002', 'GO']]);
    expect(projectOf(ds, 'QP-2607').fieldworkStage).toBe('SOFT_LAUNCH');
  });
  it('captures the evidence as it stood: a later snapshot does not rewrite an earlier review', () => {
    const ds = freshSeed();
    applySoftLaunchReview(ds, { projectId: 'QP-2607', decision: 'HOLD', reason: 'Early read.' }, ctx, meta, evidenceFrom(ds));
    applySnapshot(ds, { projectId: 'QP-2607', snapshotAt: '2026-12-03T08:00:00Z', grossCompletes: 70, rejectedCompletes: 2, medianLoiMinutes: 13 }, ctx, meta);
    applySoftLaunchReview(ds, { projectId: 'QP-2607', decision: 'GO', reason: 'LOI is now close to plan.' }, ctx, meta, evidenceFrom(ds));
    expect(ds.softLaunchReviews.map((r) => [r.basedOnSnapshotId, r.metrics.grossCompletes, r.metrics.observedLoiMinutes])).toEqual([
      ['QP-2607-S03', 52, 19.5], ['QP-2607-S04', 70, 13],
    ]);
  });
  it('needs a decision and a reason', () => {
    const ds = freshSeed();
    const before = copy(ds);
    expect(located(applySoftLaunchReview(ds, { projectId: 'QP-2607', decision: 'MAYBE' }, ctx, meta, evidenceFrom(ds)))).toEqual([[null, 'decision', 'INVALID_OPTION'], [null, 'reason', 'REQUIRED']]);
    expect(located(applySoftLaunchReview(ds, { projectId: 'QP-2607', decision: 'GO', reason: '   ' }, ctx, meta, evidenceFrom(ds)))).toEqual([[null, 'reason', 'REQUIRED']]);
    expect(located(applySoftLaunchReview(ds, { projectId: 'QP-2607', reason: 'No decision given.' }, ctx, meta, evidenceFrom(ds)))).toEqual([[null, 'decision', 'REQUIRED']]);
    expect(located(applySoftLaunchReview(ds, { projectId: 'QP-2607', decision: 'GO', reason: 'x'.repeat(1001) }, ctx, meta, evidenceFrom(ds)))).toEqual([[null, 'reason', 'TOO_LONG']]);
    expect(located(applySoftLaunchReview(ds, {}, ctx, meta, evidenceFrom(ds)))).toEqual([[null, 'projectId', 'REQUIRED'], [null, 'decision', 'REQUIRED'], [null, 'reason', 'REQUIRED']]);
    expect(ds).toEqual(before);
  });
  it('applies only to a project that is in soft launch', () => {
    const ds = freshSeed();
    const before = copy(ds);
    for (const projectId of ['QP-2601', 'QP-2608']) {
      const result = applySoftLaunchReview(ds, { projectId, decision: 'GO', reason: 'Looks fine.' }, ctx, meta, evidenceFrom(ds));
      expect(result.errors).toEqual([{ row: null, field: 'projectId', code: 'NOT_IN_SOFT_LAUNCH', message: `${projectId} is not in soft launch, so there is no soft launch to review.` }]);
    }
    expect(located(applySoftLaunchReview(ds, { projectId: 'QP-9999', decision: 'GO', reason: 'Looks fine.' }, ctx, meta, evidenceFrom(ds)))).toEqual([[null, 'projectId', 'UNKNOWN_PROJECT']]);
    expect(ds).toEqual(before);
  });
  it('records a review of a soft launch that has no observations yet, with unknown figures rather than zeros', () => {
    const ds = freshSeed();
    applyRegistration(ds, registration({ fieldworkStage: 'SOFT_LAUNCH', fullLaunchAt: null }), ctx, meta);
    const result = applySoftLaunchReview(ds, { projectId: 'QP-2701', decision: 'REVIEW_REQUIRED', reason: 'No data received yet.' }, ctx, meta, evidenceFrom(ds));
    expect(result.ok).toBe(true);
    expect(ds.softLaunchReviews[0]).toMatchObject({
      basedOnSnapshotId: null,
      metrics: { observedIncidencePct: null, observedLoiMinutes: null, grossCompletes: null, rejectedCompletes: null, netValidCompletes: null, rejectionRatePct: null },
    });
  });
});

describe('applyStageUpdate', () => {
  const update = (overrides = {}) => ({ projectId: 'QP-2607', fieldworkStage: 'FULL_LAUNCH', effectiveAt: '2026-12-03T08:00:00Z', ...overrides });

  it('moves a soft launch to full launch and keeps the stage history', () => {
    const ds = freshSeed();
    const before = copy(ds);
    const result = applyStageUpdate(ds, update(), ctx, meta);
    expect(result).toMatchObject({ ok: true, errors: [], counts: counts({ updated: 1 }), changesNothing: false, projectIds: ['QP-2607'] });
    expect(projectOf(ds, 'QP-2607')).toMatchObject({
      fieldworkStage: 'FULL_LAUNCH', fullLaunchAt: '2026-12-03T08:00:00Z', closedAt: null,
      stageHistory: [
        { stage: 'SOFT_LAUNCH', effectiveAt: '2026-12-02T06:00:00Z', recordedAt: '2026-12-02T06:20:00Z', recordedBy: 'seed' },
        { stage: 'FULL_LAUNCH', effectiveAt: '2026-12-03T08:00:00Z', recordedAt: meta.recordedAt, recordedBy: 'operator-1' },
      ],
    });
    expect(result.audit).toMatchObject({
      operation: 'updateFieldworkStage', actor: 'operator-1', projectIds: ['QP-2607'],
      summary: {
        stage: 'FULL_LAUNCH', effectiveAt: '2026-12-03T08:00:00Z',
        updated: [{ collection: 'projects', id: 'QP-2607', before: { fieldworkStage: 'SOFT_LAUNCH', fullLaunchAt: null, closedAt: null }, after: { fieldworkStage: 'FULL_LAUNCH', fullLaunchAt: '2026-12-03T08:00:00Z', closedAt: null } }],
      },
    });
    expect(model.validateDataset(ds)).toEqual([]);
    // It records what happened; no observation is created or changed.
    expect({ ...ds, projects: before.projects }).toEqual(before);
  });
  it('moves forward to completed and records when fieldwork closed', () => {
    const ds = freshSeed();
    applyStageUpdate(ds, update(), ctx, meta);
    const result = applyStageUpdate(ds, update({ fieldworkStage: 'completed', effectiveAt: '2026-12-03T08:30:00Z' }), ctx, meta);
    expect(result.ok).toBe(true);
    expect(projectOf(ds, 'QP-2607')).toMatchObject({ fieldworkStage: 'COMPLETED', fullLaunchAt: '2026-12-03T08:00:00Z', closedAt: '2026-12-03T08:30:00Z' });
    expect(projectOf(ds, 'QP-2607').stageHistory.map((s) => s.stage)).toEqual(['SOFT_LAUNCH', 'FULL_LAUNCH', 'COMPLETED']);
    expect(model.validateDataset(ds)).toEqual([]);
  });
  it('only moves forward: the same stage or an earlier one is refused', () => {
    const ds = freshSeed();
    const before = copy(ds);
    const refusals = [
      ['QP-2607', 'SOFT_LAUNCH', 'SOFT_LAUNCH'], ['QP-2601', 'FULL_LAUNCH', 'FULL_LAUNCH'], ['QP-2601', 'SOFT_LAUNCH', 'FULL_LAUNCH'],
      ['QP-2608', 'COMPLETED', 'COMPLETED'], ['QP-2608', 'FULL_LAUNCH', 'COMPLETED'], ['QP-2608', 'SOFT_LAUNCH', 'COMPLETED'],
    ];
    for (const [projectId, fieldworkStage, current] of refusals) {
      const result = applyStageUpdate(ds, update({ projectId, fieldworkStage, effectiveAt: '2026-12-03T08:00:00Z' }), ctx, meta);
      expect(result.errors).toEqual([{ row: null, field: 'fieldworkStage', code: 'INVALID_TRANSITION', message: `${projectId} is already at ${current}. A stage can only move forward.` }]);
    }
    expect(ds).toEqual(before);
  });
  it('refuses a stage change that has not happened yet, or that predates fieldwork', () => {
    const ds = freshSeed();
    const before = copy(ds);
    expect(located(applyStageUpdate(ds, update({ effectiveAt: '2026-12-03T09:05:01Z' }), ctx, meta))).toEqual([[null, 'effectiveAt', 'IN_THE_FUTURE']]);
    expect(located(applyStageUpdate(ds, update({ effectiveAt: '2026-12-02T05:59:59Z' }), ctx, meta))).toEqual([[null, 'effectiveAt', 'BEFORE_FIELDWORK_START']]);
    expect(ds).toEqual(before);
    expect(applyStageUpdate(ds, update({ effectiveAt: '2026-12-03T09:05:00Z' }), ctx, meta).ok).toBe(true);
  });
  it('reports missing or malformed fields and unknown projects', () => {
    const ds = freshSeed();
    const before = copy(ds);
    expect(located(applyStageUpdate(ds, {}, ctx, meta))).toEqual([[null, 'projectId', 'REQUIRED'], [null, 'fieldworkStage', 'REQUIRED'], [null, 'effectiveAt', 'REQUIRED']]);
    expect(located(applyStageUpdate(ds, update({ fieldworkStage: 'PAUSED', effectiveAt: 'today' }), ctx, meta))).toEqual([[null, 'fieldworkStage', 'INVALID_OPTION'], [null, 'effectiveAt', 'INVALID_TIMESTAMP']]);
    expect(located(applyStageUpdate(ds, update({ projectId: 'QP-9999' }), ctx, meta))).toEqual([[null, 'projectId', 'UNKNOWN_PROJECT']]);
    expect(ds).toEqual(before);
  });
});
