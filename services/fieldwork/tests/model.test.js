import { describe, expect, it } from 'vitest';
import model from '../src/model.js';
import { freshSeed, registration } from './helpers/harness.js';

// A deep copy every time: see freshSeed() for why buildSeed() is not edited in place.
const buildSeed = freshSeed;
const {
  FieldReader, normaliseProjectInput, normaliseQuotaGroups, normaliseSnapshotInput, normaliseVendorObservationInput,
  normaliseAllocationInput, normaliseCommitmentInput, validateDataset,
} = model;

const codes = (errors) => errors.map((e) => `${e.field}:${e.code}`);
const read = (input) => new FieldReader(input);

describe('store schema', () => {
  it('is version 2', () => {
    expect(model.SCHEMA_VERSION).toBe(2);
  });
  it('lists the supported option values', () => {
    expect(model.QUOTA_KINDS).toEqual(['MARGINAL', 'INTERLOCKED']);
    expect(model.ENFORCEMENTS).toEqual(['HARD', 'SOFT']);
    expect(model.COMMITMENT_STATUSES).toEqual(['CONFIRMED', 'UNCONFIRMED', 'UNKNOWN', 'DECLINED']);
    expect(model.REVIEW_DECISIONS).toEqual(['GO', 'HOLD', 'REVIEW_REQUIRED']);
  });
  it('lets pending review fall in a cumulative series, but no other count', () => {
    expect(model.MONOTONIC_FIELDS).not.toContain('pendingReviewCompletes');
    expect(model.SNAPSHOT_COUNT_FIELDS).toContain('pendingReviewCompletes');
    expect(model.MONOTONIC_FIELDS).toEqual(expect.arrayContaining(['grossCompletes', 'rejectedCompletes', 'terminates', 'starts']));
  });
});

describe('FieldReader', () => {
  it('reads blank as "not provided" (null) and zero as zero', () => {
    for (const blank of ['', '   ', null, undefined]) {
      const r = read({ n: blank, t: blank });
      expect(r.count('n')).toBeNull();
      expect(r.number('n')).toBeNull();
      expect(r.text('t')).toBeNull();
      expect(r.timestamp('t')).toBeNull();
      expect(r.errors).toEqual([]);
    }
    expect(read({ n: '0' }).count('n')).toBe(0);
    expect(read({ n: 0 }).count('n')).toBe(0);
    expect(read({ n: '0.0' }).number('n')).toBe(0);
  });
  it('reports a blank required field', () => {
    const r = read({ a: '', b: null });
    expect(r.text('a', { required: true })).toBeNull();
    expect(r.count('b', { required: true })).toBeNull();
    expect(r.timestamp('c', { required: true })).toBeNull();
    expect(r.oneOf('d', ['X'], { required: true })).toBeNull();
    expect(codes(r.errors)).toEqual(['a:REQUIRED', 'b:REQUIRED', 'c:REQUIRED', 'd:REQUIRED']);
  });
  it('trims text, can upper-case it, and enforces length and pattern', () => {
    expect(read({ t: '  hello  ' }).text('t')).toBe('hello');
    expect(read({ t: ' qp-2601 ' }).text('t', { upper: true })).toBe('QP-2601');
    expect(read({ t: 42 }).text('t')).toBe('42');
    const long = read({ t: 'x'.repeat(201) });
    expect(long.text('t')).toBeNull();
    expect(codes(long.errors)).toEqual(['t:TOO_LONG']);
    const pattern = read({ t: 'abc' });
    expect(pattern.text('t', { pattern: /^\d+$/, patternHint: 'must be digits' })).toBeNull();
    expect(pattern.errors).toEqual([{ field: 't', code: 'INVALID_FORMAT', message: 't must be digits.' }]);
    const object = read({ t: { nested: true } });
    expect(object.text('t')).toBeNull();
    expect(codes(object.errors)).toEqual(['t:INVALID_TEXT']);
  });
  it.each(['=1+1', '+SUM(A1)', '-2+3', '@cmd', '  =HYPERLINK("http://x")', '\t=1+1'])('refuses text a spreadsheet would run as a formula: %j', (value) => {
    const r = read({ t: value });
    expect(r.text('t')).toBeNull();
    expect(r.errors).toEqual([{ field: 't', code: 'FORMULA_NOT_ALLOWED', message: 't must not start with =, +, -, @ or a control character.' }]);
  });
  it('accepts ordinary text containing those characters after the first one', () => {
    expect(read({ t: 'Snack Brand Health Monitor - Q4' }).text('t')).toBe('Snack Brand Health Monitor - Q4');
    expect(read({ t: 'a=b+c@d' }).text('t')).toBe('a=b+c@d');
  });
  it('refuses control characters inside text', () => {
    const r = read({ t: 'bad\u0001value' });
    expect(r.text('t')).toBeNull();
    expect(codes(r.errors)).toEqual(['t:INVALID_TEXT']);
  });
  it('reads numbers from numbers and plain decimal text only', () => {
    expect(read({ n: 12.5 }).number('n')).toBe(12.5);
    expect(read({ n: ' 12.5 ' }).number('n')).toBe(12.5);
    expect(read({ n: '-3' }).number('n')).toBe(-3);
    for (const bad of ['abc', '1e3', '1,000', '12%', '+5', '=5', '0x10', true, {}, NaN, Infinity]) {
      const r = read({ n: bad });
      expect(r.number('n')).toBeNull();
      expect(codes(r.errors), String(bad)).toEqual(['n:INVALID_NUMBER']);
    }
  });
  it('enforces whole numbers and ranges', () => {
    const fraction = read({ n: '1.5' });
    expect(fraction.number('n', { integer: true })).toBeNull();
    expect(codes(fraction.errors)).toEqual(['n:INVALID_INTEGER']);
    const low = read({ n: 0 });
    expect(low.number('n', { min: 0, minExclusive: true })).toBeNull();
    expect(low.errors[0]).toEqual({ field: 'n', code: 'OUT_OF_RANGE', message: 'n must be greater than 0.' });
    const high = read({ n: 101 });
    expect(high.number('n', { max: 100 })).toBeNull();
    expect(high.errors[0].message).toBe('n must be at most 100.');
    expect(read({ n: 100 }).number('n', { min: 0, max: 100 })).toBe(100);
  });
  it('reads counts as non-negative whole numbers', () => {
    expect(read({ n: '7' }).count('n')).toBe(7);
    for (const [bad, code] of [[-1, 'OUT_OF_RANGE'], ['-1', 'OUT_OF_RANGE'], [1.5, 'INVALID_INTEGER'], ['seven', 'INVALID_NUMBER'], [100000001, 'OUT_OF_RANGE']]) {
      const r = read({ n: bad });
      expect(r.count('n')).toBeNull();
      expect(codes(r.errors), String(bad)).toEqual([`n:${code}`]);
    }
  });
  it('reads strict ISO 8601 UTC timestamps and normalises them', () => {
    expect(read({ t: '2026-12-03T09:00:00Z' }).timestamp('t')).toBe('2026-12-03T09:00:00Z');
    expect(read({ t: ' 2026-12-03T09:00:00.000Z ' }).timestamp('t')).toBe('2026-12-03T09:00:00Z');
    expect(read({ t: '2026-12-03T09:00:00.500Z' }).timestamp('t')).toBe('2026-12-03T09:00:00.500Z');
  });
  it.each(['2026-12-03', '2026-12-03 09:00:00', '2026-12-03T09:00:00', '2026-12-03T09:00:00+05:30', '03/12/2026', '2026-13-40T09:00:00Z', 'yesterday', 1764752400000])(
    'refuses the timestamp %j', (value) => {
      const r = read({ t: value });
      expect(r.timestamp('t')).toBeNull();
      expect(r.errors).toEqual([{ field: 't', code: 'INVALID_TIMESTAMP', message: 't must be an ISO 8601 UTC timestamp such as 2026-12-03T09:00:00Z.' }]);
    });
  it('reads options case-insensitively, with a fallback when blank', () => {
    expect(read({ o: ' soft ' }).oneOf('o', ['HARD', 'SOFT'])).toBe('SOFT');
    expect(read({ o: '' }).oneOf('o', ['HARD', 'SOFT'], { fallback: 'HARD' })).toBe('HARD');
    const r = read({ o: 'MAYBE' });
    expect(r.oneOf('o', ['HARD', 'SOFT'])).toBeNull();
    expect(r.errors).toEqual([{ field: 'o', code: 'INVALID_OPTION', message: 'o must be one of: HARD, SOFT.' }]);
  });
  it('reads booleans from true/false, yes/no and 1/0', () => {
    for (const yes of [true, 'true', 'TRUE', 'yes', '1', 1]) expect(read({ b: yes }).boolean('b')).toBe(true);
    for (const no of [false, 'false', 'No', '0', 0]) expect(read({ b: no }).boolean('b', { fallback: true })).toBe(false);
    expect(read({}).boolean('b', { fallback: true })).toBe(true);
    expect(read({}).boolean('b')).toBe(false);
    const r = read({ b: 'maybe' });
    expect(r.boolean('b')).toBeNull();
    expect(codes(r.errors)).toEqual(['b:INVALID_BOOLEAN']);
  });
  it('treats a missing or non-object input as an empty record', () => {
    for (const input of [null, undefined, 'text', 5]) {
      const r = read(input);
      expect(r.text('a')).toBeNull();
      expect(r.errors).toEqual([]);
    }
  });
});

describe('normaliseProjectInput', () => {
  it('normalises a valid registration and fills the documented defaults', () => {
    const { project, errors } = normaliseProjectInput(registration());
    expect(errors).toEqual([]);
    expect(project).toEqual({
      projectId: 'QP-2701', projectName: 'Pet Food Usage Study', clientName: 'Pawline', market: 'Canada', marketCode: 'CA', audience: null,
      fieldworkStage: 'FULL_LAUNCH', targetSample: 300, expectedIncidencePct: 30, incidencePolicy: 'POLICY_A', expectedLoiMinutes: 10, currency: 'CAD',
      clientCpi: null, budget: null,
      startAt: '2026-11-30T12:00:00Z', fullLaunchAt: '2026-11-30T12:00:00Z', deadlineAt: '2026-12-12T22:00:00Z', clientDeliveryAt: null,
      timezone: 'America/Toronto', expectedUpdateIntervalHours: 24, overDeliveryTolerancePct: 5, countingConvention: 'CUMULATIVE', ruleOverrides: null,
      quotaGroups: [{
        groupId: 'region', name: 'Region', kind: 'MARGINAL', dimensions: ['Region'], mutuallyExclusive: true, exhaustive: true,
        cells: [
          { cellId: 'EAST', label: 'East', attributes: { Region: 'East' }, target: 150, enforcement: 'HARD' },
          { cellId: 'WEST', label: 'West', attributes: { Region: 'West' }, target: 150, enforcement: 'HARD' },
        ],
      }],
    });
  });
  it('normalises case and whitespace of IDs, codes and options', () => {
    const { project, errors } = normaliseProjectInput(registration({ projectId: ' qp-2701 ', marketCode: 'ca', currency: 'cad', fieldworkStage: 'full_launch', incidencePolicy: 'policy_b' }));
    expect(errors).toEqual([]);
    expect(project).toMatchObject({ projectId: 'QP-2701', marketCode: 'CA', currency: 'CAD', fieldworkStage: 'FULL_LAUNCH', incidencePolicy: 'POLICY_B' });
  });
  it('lists every missing required field', () => {
    const { errors } = normaliseProjectInput({});
    expect(codes(errors)).toEqual([
      'projectId:REQUIRED', 'projectName:REQUIRED', 'clientName:REQUIRED', 'market:REQUIRED', 'fieldworkStage:REQUIRED', 'targetSample:REQUIRED',
      'expectedIncidencePct:REQUIRED', 'expectedLoiMinutes:REQUIRED', 'currency:REQUIRED', 'startAt:REQUIRED', 'deadlineAt:REQUIRED', 'timezone:REQUIRED',
    ]);
    expect(normaliseProjectInput(null).errors).toHaveLength(12);
  });
  it('keeps optional financial fields unknown (null) when not given, and zero when zero is given', () => {
    for (const blank of [undefined, null, '']) {
      const { project, errors } = normaliseProjectInput(registration({ clientCpi: blank, budget: blank }));
      expect(errors).toEqual([]);
      expect(project.clientCpi).toBeNull();
      expect(project.budget).toBeNull();
    }
    const given = normaliseProjectInput(registration({ clientCpi: 0, budget: '4200.50' }));
    expect(given.errors).toEqual([]);
    expect(given.project).toMatchObject({ clientCpi: 0, budget: 4200.5 });
    expect(codes(normaliseProjectInput(registration({ clientCpi: -1 })).errors)).toEqual(['clientCpi:OUT_OF_RANGE']);
  });
  it('keeps the project\'s own update interval and over-delivery tolerance', () => {
    const { project, errors } = normaliseProjectInput(registration({ expectedUpdateIntervalHours: 8, overDeliveryTolerancePct: 0 }));
    expect(errors).toEqual([]);
    expect(project).toMatchObject({ expectedUpdateIntervalHours: 8, overDeliveryTolerancePct: 0 });
    expect(codes(normaliseProjectInput(registration({ expectedUpdateIntervalHours: 0 })).errors)).toEqual(['expectedUpdateIntervalHours:OUT_OF_RANGE']);
    expect(codes(normaliseProjectInput(registration({ overDeliveryTolerancePct: 101 })).errors)).toEqual(['overDeliveryTolerancePct:OUT_OF_RANGE']);
  });
  it.each([
    ['projectId', 'PROJECT 1', 'INVALID_FORMAT'],
    ['projectId', '=QP-2701', 'FORMULA_NOT_ALLOWED'],
    ['projectName', '=cmd|calc', 'FORMULA_NOT_ALLOWED'],
    ['clientName', '@evil', 'FORMULA_NOT_ALLOWED'],
    ['marketCode', 'CAN', 'INVALID_FORMAT'],
    ['currency', 'dollars', 'INVALID_FORMAT'],
    ['fieldworkStage', 'PAUSED', 'INVALID_OPTION'],
    ['incidencePolicy', 'POLICY_C', 'INVALID_OPTION'],
    ['targetSample', 0, 'OUT_OF_RANGE'],
    ['targetSample', 10.5, 'INVALID_INTEGER'],
    ['targetSample', 'many', 'INVALID_NUMBER'],
    ['expectedIncidencePct', 0, 'OUT_OF_RANGE'],
    ['expectedIncidencePct', 100.5, 'OUT_OF_RANGE'],
    ['expectedLoiMinutes', 0, 'OUT_OF_RANGE'],
    ['startAt', '2026-11-30', 'INVALID_TIMESTAMP'],
    ['timezone', 'Mars/Olympus_Mons', 'INVALID_TIMEZONE'],
    ['timezone', 'EST5EDT; DROP', 'INVALID_TIMEZONE'],
  ])('rejects %s = %j with %s', (field, value, code) => {
    const { errors } = normaliseProjectInput(registration({ [field]: value, quotaGroups: [] }));
    expect(codes(errors)).toContain(`${field}:${code}`);
  });
  it('accepts UTC and IANA time zones and a 100% expected incidence', () => {
    expect(normaliseProjectInput(registration({ timezone: 'UTC' })).errors).toEqual([]);
    expect(normaliseProjectInput(registration({ timezone: 'Asia/Kolkata' })).errors).toEqual([]);
    expect(normaliseProjectInput(registration({ expectedIncidencePct: 100 })).errors).toEqual([]);
  });
  it('checks the order of the schedule', () => {
    const check = (overrides) => codes(normaliseProjectInput(registration(overrides)).errors);
    expect(check({ deadlineAt: '2026-11-30T12:00:00Z' })).toContain('deadlineAt:INVALID_ORDER');
    expect(check({ fullLaunchAt: '2026-11-29T12:00:00Z' })).toEqual(['fullLaunchAt:INVALID_ORDER']);
    expect(check({ fullLaunchAt: '2026-12-13T00:00:00Z' })).toEqual(['fullLaunchAt:INVALID_ORDER']);
    expect(check({ clientDeliveryAt: '2026-12-12T21:00:00Z' })).toEqual(['clientDeliveryAt:INVALID_ORDER']);
    expect(check({ clientDeliveryAt: '2026-12-12T22:00:00Z' })).toEqual([]);
  });
  it('refuses a full-launch time on a project that is still in soft launch', () => {
    const { errors } = normaliseProjectInput(registration({ fieldworkStage: 'SOFT_LAUNCH' }));
    expect(codes(errors)).toEqual(['fullLaunchAt:INCONSISTENT_STAGE']);
    expect(normaliseProjectInput(registration({ fieldworkStage: 'SOFT_LAUNCH', fullLaunchAt: null })).errors).toEqual([]);
  });
  it('validates rule overrides against their bounds and keeps valid ones', () => {
    const valid = normaliseProjectInput(registration({ ruleOverrides: { 'rejection.atRiskRatePct': 8, 'incidence.minScreened': '100', 'pace.lookbackHours': '' } }));
    expect(valid.errors).toEqual([]);
    expect(valid.project.ruleOverrides).toEqual({ 'rejection.atRiskRatePct': 8, 'incidence.minScreened': 100 });
    expect(normaliseProjectInput(registration({ ruleOverrides: {} })).project.ruleOverrides).toBeNull();
    expect(normaliseProjectInput(registration({ ruleOverrides: { 'pace.lookbackHours': '' } })).project.ruleOverrides).toBeNull();

    const outOfBounds = normaliseProjectInput(registration({ ruleOverrides: { 'rejection.minGrossCompletes': 0 } }));
    expect(outOfBounds.errors).toEqual([{
      field: 'ruleOverrides', code: 'INVALID_OVERRIDE',
      message: 'ruleOverrides.rejection.minGrossCompletes must be a number between 1 and 100000 (gross completes (count))',
    }]);
    expect(codes(normaliseProjectInput(registration({ ruleOverrides: { 'made.up': 1 } })).errors)).toEqual(['ruleOverrides:INVALID_OVERRIDE']);
    expect(codes(normaliseProjectInput(registration({ ruleOverrides: [8] })).errors)).toEqual(['ruleOverrides:INVALID_OVERRIDE']);
    expect(codes(normaliseProjectInput(registration({ ruleOverrides: 'strict' })).errors)).toEqual(['ruleOverrides:INVALID_OVERRIDE']);
    expect(codes(normaliseProjectInput(registration({ ruleOverrides: { 'rejection.watchRatePct': 50 } })).errors)).toEqual(['ruleOverrides:INVALID_OVERRIDE']);
  });
  it('refuses everything the caller is not allowed to set (actor, role, approval, audit fields)', () => {
    const claims = {
      actor: 'mallory', role: 'admin', approved: true, registeredBy: 'mallory', registeredAt: '2020-01-01T00:00:00Z', rulesVersion: 'made-up',
      source: { kind: 'SEED' }, stageHistory: [], closedAt: '2020-01-01T00:00:00Z', countingConvention: 'INCREMENTAL',
    };
    const { project, errors } = normaliseProjectInput(registration(claims));
    // Each one is reported by name. None is silently dropped, and none reaches the record.
    expect(errors.map((e) => [e.field, e.code])).toEqual(Object.keys(claims).map((field) => [field, 'UNKNOWN_FIELD']));
    for (const field of ['actor', 'role', 'approved', 'registeredBy', 'registeredAt', 'rulesVersion', 'source', 'stageHistory', 'closedAt']) {
      expect(project).not.toHaveProperty(field);
    }
    expect(project.countingConvention).toBe('CUMULATIVE');
  });
});

describe('normaliseQuotaGroups', () => {
  const cell = (cellId, value, target, extra = {}) => ({ cellId, label: value, attributes: { Region: value }, target, ...extra });
  const group = (overrides = {}) => ({
    groupId: 'region', name: 'Region', kind: 'MARGINAL', dimensions: ['Region'], cells: [cell('EAST', 'East', 150), cell('WEST', 'West', 150)], ...overrides,
  });
  const check = (groups, target = 300) => codes(normaliseQuotaGroups(groups, target).errors);

  it('accepts no quota groups', () => {
    for (const none of [undefined, null, '', []]) expect(normaliseQuotaGroups(none, 300)).toEqual({ groups: [], errors: [] });
  });
  it('refuses anything that is not a list', () => {
    expect(check({ groupId: 'x' })).toEqual(['quotaGroups:INVALID_FORMAT']);
    expect(check('region')).toEqual(['quotaGroups:INVALID_FORMAT']);
  });
  it('normalises a marginal group: one dimension, mutually exclusive and exhaustive by default, hard cells by default', () => {
    const { groups, errors } = normaliseQuotaGroups([group()], 300);
    expect(errors).toEqual([]);
    expect(groups).toEqual([{
      groupId: 'region', name: 'Region', kind: 'MARGINAL', dimensions: ['Region'], mutuallyExclusive: true, exhaustive: true,
      cells: [
        { cellId: 'EAST', label: 'East', attributes: { Region: 'East' }, target: 150, enforcement: 'HARD' },
        { cellId: 'WEST', label: 'West', attributes: { Region: 'West' }, target: 150, enforcement: 'HARD' },
      ],
    }]);
  });
  it('normalises an interlocked group: each cell is one combination of two or more dimensions', () => {
    const interlocked = {
      groupId: 'gender-age', name: 'Gender x Age', kind: 'interlocked', dimensions: ['Gender', 'Age'],
      cells: [
        { cellId: 'F_18_44', label: 'Female, 18-44', attributes: { Gender: 'Female', Age: '18-44' }, target: 80 },
        { cellId: 'F_45P', label: 'Female, 45+', attributes: { Gender: 'Female', Age: '45+' }, target: 70 },
        { cellId: 'M_18_44', label: 'Male, 18-44', attributes: { Gender: 'Male', Age: '18-44' }, target: 80 },
        { cellId: 'M_45P', label: 'Male, 45+', attributes: { Gender: 'Male', Age: '45+' }, target: 70 },
      ],
    };
    const { groups, errors } = normaliseQuotaGroups([interlocked], 300);
    expect(errors).toEqual([]);
    expect(groups[0]).toMatchObject({ kind: 'INTERLOCKED', dimensions: ['Gender', 'Age'], mutuallyExclusive: true, exhaustive: true });
    expect(groups[0].cells.map((c) => c.attributes)).toEqual([
      { Gender: 'Female', Age: '18-44' }, { Gender: 'Female', Age: '45+' }, { Gender: 'Male', Age: '18-44' }, { Gender: 'Male', Age: '45+' },
    ]);
  });
  it('keeps group and cell IDs exactly as registered, in the registered order (stable IDs)', () => {
    const { groups } = normaliseQuotaGroups([group({ groupId: 'Region_2026', cells: [cell('z-West', 'West', 100), cell('A_East', 'East', 200)] })], 300);
    expect(groups[0].groupId).toBe('Region_2026');
    expect(groups[0].cells.map((c) => c.cellId)).toEqual(['z-West', 'A_East']);
  });
  it('requires the number of dimensions to fit the kind', () => {
    expect(check([group({ dimensions: ['Region', 'Age'] })])).toContain('quotaGroups[0].dimensions:INVALID_DIMENSIONS');
    expect(check([group({ dimensions: [] })])).toContain('quotaGroups[0].dimensions:INVALID_DIMENSIONS');
    expect(check([group({ kind: 'INTERLOCKED' })])).toContain('quotaGroups[0].dimensions:INVALID_DIMENSIONS');
    expect(check([group({ kind: 'NESTED' })])).toContain('quotaGroups[0].kind:INVALID_OPTION');
  });
  it('carries hard and soft enforcement per cell', () => {
    const { groups, errors } = normaliseQuotaGroups([group({ cells: [cell('EAST', 'East', 150, { enforcement: 'soft' }), cell('WEST', 'West', 150, { enforcement: 'HARD' })] })], 300);
    expect(errors).toEqual([]);
    expect(groups[0].cells.map((c) => c.enforcement)).toEqual(['SOFT', 'HARD']);
    expect(check([group({ cells: [cell('EAST', 'East', 150, { enforcement: 'FIRM' }), cell('WEST', 'West', 150)] })])).toEqual(['quotaGroups[0].cells[0].enforcement:INVALID_OPTION']);
  });
  it('REJECTS a mutually exclusive and exhaustive group whose cell targets do not sum to the target sample', () => {
    const { errors } = normaliseQuotaGroups([group({ cells: [cell('EAST', 'East', 150), cell('WEST', 'West', 140)] })], 300);
    expect(errors).toEqual([{
      field: 'quotaGroups[0].cells', code: 'TARGETS_DO_NOT_RECONCILE',
      message: 'Group "Region" is mutually exclusive and exhaustive, so its cell targets must sum to the target sample (290 given, 300 expected).',
    }]);
    expect(check([group()], 301)).toEqual(['quotaGroups[0].cells:TARGETS_DO_NOT_RECONCILE']);
    expect(check([group()], 300)).toEqual([]);
  });
  it('does not reconcile targets of a group that is not exhaustive, or not mutually exclusive', () => {
    expect(check([group({ exhaustive: false, cells: [cell('EAST', 'East', 40)] })])).toEqual([]);
    expect(check([group({ mutuallyExclusive: false, cells: [cell('EAST', 'East', 200), cell('WEST', 'West', 250)] })])).toEqual([]);
    expect(check([group({ mutuallyExclusive: 'no', exhaustive: 'no', cells: [cell('EAST', 'East', 999)] })])).toEqual([]);
    const { groups } = normaliseQuotaGroups([group({ exhaustive: false, cells: [cell('EAST', 'East', 40)] })], 300);
    expect(groups[0]).toMatchObject({ mutuallyExclusive: true, exhaustive: false });
  });
  it('checks every reconcilable group on its own: two overlapping groups are each compared with the target, never added together', () => {
    const gender = { groupId: 'gender', name: 'Gender', kind: 'MARGINAL', dimensions: ['Gender'], cells: [
      { cellId: 'F', label: 'Female', attributes: { Gender: 'Female' }, target: 150 }, { cellId: 'M', label: 'Male', attributes: { Gender: 'Male' }, target: 150 }] };
    // Both groups partition the same 300 respondents; together their cells "sum" to 600, which is not an error.
    expect(check([group(), gender], 300)).toEqual([]);
    expect(check([group(), gender], 600)).toEqual(['quotaGroups[0].cells:TARGETS_DO_NOT_RECONCILE', 'quotaGroups[1].cells:TARGETS_DO_NOT_RECONCILE']);
  });
  it('refuses two cells of a mutually exclusive group with the same attribute values, but allows them in an overlapping group', () => {
    const cells = [cell('EAST', 'East', 150), cell('EAST2', 'East', 150)];
    expect(check([group({ cells })])).toEqual(['quotaGroups[0].cells[1].attributes:OVERLAPPING_CELLS']);
    expect(check([group({ cells, mutuallyExclusive: false })])).toEqual([]);
  });
  it('requires unique group IDs, and cell IDs unique across the whole project', () => {
    expect(check([group({ exhaustive: false }), group({ exhaustive: false, cells: [cell('NORTH', 'North', 10)] })])).toEqual(['quotaGroups[1].groupId:DUPLICATE']);
    const other = { groupId: 'other', name: 'Other', kind: 'MARGINAL', dimensions: ['Region'], exhaustive: false, cells: [cell('EAST', 'East', 10)] };
    const { errors } = normaliseQuotaGroups([group(), other], 300);
    expect(errors).toEqual([{ field: 'quotaGroups[1].cells[0].cellId', code: 'DUPLICATE', message: 'Quota cell ID EAST is used more than once in this project.' }]);
  });
  it('validates each cell', () => {
    expect(check([group({ cells: [] })])).toContain('quotaGroups[0].cells:REQUIRED');
    expect(check([group({ exhaustive: false, cells: [cell('EAST', 'East', 0)] })])).toEqual(['quotaGroups[0].cells[0].target:OUT_OF_RANGE']);
    expect(check([group({ exhaustive: false, cells: [cell('EAST', 'East', 1.5)] })])).toEqual(['quotaGroups[0].cells[0].target:INVALID_INTEGER']);
    expect(check([group({ exhaustive: false, cells: [cell('BAD ID', 'East', 10)] })])).toEqual(['quotaGroups[0].cells[0].cellId:INVALID_FORMAT']);
    expect(check([group({ exhaustive: false, cells: [{ cellId: 'EAST', attributes: { Region: 'East' }, target: 10 }] })])).toEqual(['quotaGroups[0].cells[0].label:REQUIRED']);
    expect(check([group({ exhaustive: false, cells: [{ cellId: 'EAST', label: 'East', attributes: {}, target: 10 }] })])).toEqual(['quotaGroups[0].cells[0].attributes:REQUIRED']);
    expect(check([group({ exhaustive: false, cells: [{ cellId: 'EAST', label: 'East', attributes: { Region: 'East', Age: '18-34' }, target: 10 }] })])).toEqual(['quotaGroups[0].cells[0].attributes:UNKNOWN_DIMENSION']);
    expect(check([group({ exhaustive: false, cells: [{ cellId: 'EAST', label: '=East', attributes: { Region: 'East' }, target: 10 }] })])).toEqual(['quotaGroups[0].cells[0].label:FORMULA_NOT_ALLOWED']);
    expect(check([group({ exhaustive: false, cells: [{ cellId: 'EAST', label: 'East', attributes: { Region: '=East' }, target: 10 }] })])).toEqual(['quotaGroups[0].cells[0].attributes:INVALID_TEXT']);
  });
  it('limits the number of groups', () => {
    const many = Array.from({ length: 13 }, (_, i) => group({ groupId: `g${i}`, exhaustive: false, cells: [cell(`C${i}`, 'East', 10)] }));
    expect(check(many)).toEqual(['quotaGroups:TOO_MANY']);
  });
});

describe('normaliseSnapshotInput', () => {
  const minimal = { projectId: 'QP-2601', snapshotAt: '2026-12-03T08:00:00Z', grossCompletes: 700, rejectedCompletes: 21 };
  const check = (overrides) => codes(normaliseSnapshotInput({ ...minimal, ...overrides }).errors);

  it('needs only the project, the time and the gross and rejected completes; everything else stays unknown, not zero', () => {
    const { snapshot, errors } = normaliseSnapshotInput(minimal);
    expect(errors).toEqual([]);
    expect(snapshot).toEqual({
      projectId: 'QP-2601', snapshotAt: '2026-12-03T08:00:00Z', counting: 'CUMULATIVE', starts: null, grossCompletes: 700, rejectedCompletes: 21,
      pendingReviewCompletes: null, terminates: null, overQuotas: null, qualifiedOverQuotas: null, dropouts: null, technicalFailures: null,
      medianLoiMinutes: null, reportedIncidencePct: null,
    });
  });
  it('reads text cells as a CSV supplies them: "" is unknown, "0" is zero', () => {
    const { snapshot, errors } = normaliseSnapshotInput({
      projectId: 'qp-2601', snapshotAt: '2026-12-03T08:00:00Z', starts: '', grossCompletes: '700', rejectedCompletes: '0', pendingReviewCompletes: '0',
      terminates: '', overQuotas: '0', qualifiedOverQuotas: '', dropouts: '', technicalFailures: '', medianLoiMinutes: '', reportedIncidencePct: '0',
    });
    expect(errors).toEqual([]);
    expect(snapshot).toMatchObject({
      projectId: 'QP-2601', starts: null, grossCompletes: 700, rejectedCompletes: 0, pendingReviewCompletes: 0, terminates: null, overQuotas: 0,
      qualifiedOverQuotas: null, dropouts: null, technicalFailures: null, medianLoiMinutes: null, reportedIncidencePct: 0,
    });
  });
  it('requires gross and rejected completes: a missing rejected count is not assumed to be zero', () => {
    expect(check({ rejectedCompletes: '' })).toEqual(['rejectedCompletes:REQUIRED']);
    expect(check({ grossCompletes: null })).toEqual(['grossCompletes:REQUIRED']);
    expect(codes(normaliseSnapshotInput({}).errors)).toEqual(['projectId:REQUIRED', 'snapshotAt:REQUIRED', 'grossCompletes:REQUIRED', 'rejectedCompletes:REQUIRED']);
  });
  it('checks types and ranges', () => {
    expect(check({ grossCompletes: -1 })).toEqual(['grossCompletes:OUT_OF_RANGE']);
    expect(check({ grossCompletes: 700.5 })).toEqual(['grossCompletes:INVALID_INTEGER']);
    expect(check({ starts: 'lots' })).toEqual(['starts:INVALID_NUMBER']);
    expect(check({ snapshotAt: '03/12/2026 08:00' })).toEqual(['snapshotAt:INVALID_TIMESTAMP']);
    expect(check({ medianLoiMinutes: 0 })).toEqual(['medianLoiMinutes:OUT_OF_RANGE']);
    expect(check({ reportedIncidencePct: 100.1 })).toEqual(['reportedIncidencePct:OUT_OF_RANGE']);
    expect(check({ projectId: 'project one' })).toEqual(['projectId:INVALID_FORMAT']);
  });
  it('checks that the counts are consistent with each other', () => {
    expect(check({ rejectedCompletes: 701 })).toEqual(['rejectedCompletes:EXCEEDS_GROSS']);
    expect(check({ pendingReviewCompletes: 680 })).toEqual(['pendingReviewCompletes:EXCEEDS_UNREVIEWED']);
    expect(check({ pendingReviewCompletes: 679 })).toEqual([]);
    expect(check({ overQuotas: 10, qualifiedOverQuotas: 11 })).toEqual(['qualifiedOverQuotas:EXCEEDS_OVER_QUOTAS']);
    expect(check({ qualifiedOverQuotas: 5 })).toEqual(['overQuotas:REQUIRED']);
    expect(check({ overQuotas: 10, qualifiedOverQuotas: 10 })).toEqual([]);
    expect(check({ starts: 699 })).toEqual(['starts:BELOW_OUTCOMES']);
    expect(check({ starts: 1000, terminates: 250, overQuotas: 20, dropouts: 30, technicalFailures: 1 })).toEqual(['starts:BELOW_OUTCOMES']);
    expect(check({ starts: 1001, terminates: 250, overQuotas: 20, dropouts: 30, technicalFailures: 1 })).toEqual([]);
  });
  it('ignores caller-supplied fields that are not observations', () => {
    const { snapshot } = normaliseSnapshotInput({ ...minimal, actor: 'mallory', recordedAt: '2020-01-01T00:00:00Z', status: 'SUPERSEDED', snapshotId: 'QP-2601-S01', source: { kind: 'SEED' } });
    for (const field of ['actor', 'recordedAt', 'status', 'snapshotId', 'source']) expect(snapshot).not.toHaveProperty(field);
  });
});

describe('normaliseVendorObservationInput', () => {
  const minimal = { projectId: 'QP-2604', vendorId: 'VN-102', observedAt: '2026-12-03T05:00:00Z', grossCompletes: 519 };
  it('is VENDOR grain without a quota cell and VENDOR_QUOTA grain with one', () => {
    const vendor = normaliseVendorObservationInput(minimal);
    expect(vendor.errors).toEqual([]);
    expect(vendor.observation).toMatchObject({ grain: 'VENDOR', quotaCellId: null, grossCompletes: 519, rejectedCompletes: null, starts: null, terminates: null, cpi: null, currency: null });
    const byQuota = normaliseVendorObservationInput({ ...minimal, quotaCellId: 'A55P', grossCompletes: 72 });
    expect(byQuota.errors).toEqual([]);
    expect(byQuota.observation).toMatchObject({ grain: 'VENDOR_QUOTA', quotaCellId: 'A55P', grossCompletes: 72 });
    expect(normaliseVendorObservationInput({ ...minimal, quotaCellId: '  ' }).observation.grain).toBe('VENDOR');
  });
  it('validates IDs, required fields and consistency', () => {
    const check = (overrides) => codes(normaliseVendorObservationInput({ ...minimal, ...overrides }).errors);
    expect(normaliseVendorObservationInput({ ...minimal, vendorId: 'vn-102' }).observation.vendorId).toBe('VN-102');
    expect(check({ vendorId: 'V-1' })).toEqual(['vendorId:INVALID_FORMAT']);
    expect(check({ vendorId: '' })).toEqual(['vendorId:REQUIRED']);
    expect(check({ grossCompletes: '' })).toEqual(['grossCompletes:REQUIRED']);
    expect(check({ rejectedCompletes: 520 })).toEqual(['rejectedCompletes:EXCEEDS_GROSS']);
    expect(check({ cpi: 2.4 })).toEqual(['currency:REQUIRED']);
    expect(check({ cpi: 2.4, currency: 'gbp' })).toEqual([]);
    expect(check({ quotaCellId: 'bad cell' })).toEqual(['quotaCellId:INVALID_FORMAT']);
  });
});

describe('normaliseAllocationInput', () => {
  const minimal = { vendorId: 'VN-901', vendorName: 'Example Panel One', projectId: 'QP-2701' };
  it('defaults to ACTIVE and keeps an unstated allocation size unknown', () => {
    expect(normaliseAllocationInput(minimal)).toEqual({
      allocation: { vendorId: 'VN-901', vendorName: 'Example Panel One', projectId: 'QP-2701', allocatedCompletes: null, cpi: null, currency: null, cpiBasis: null, status: 'ACTIVE' },
      errors: [],
    });
    expect(normaliseAllocationInput({ ...minimal, allocatedCompletes: '0', status: 'paused' }).allocation).toMatchObject({ allocatedCompletes: 0, status: 'PAUSED' });
  });
  it('validates its fields', () => {
    const check = (overrides) => codes(normaliseAllocationInput({ ...minimal, ...overrides }).errors);
    expect(check({ status: 'GONE' })).toEqual(['status:INVALID_OPTION']);
    expect(check({ cpi: '2.4' })).toEqual(['currency:REQUIRED']);
    expect(check({ allocatedCompletes: '-5' })).toEqual(['allocatedCompletes:OUT_OF_RANGE']);
    expect(check({ vendorName: '=Panel' })).toEqual(['vendorName:FORMULA_NOT_ALLOWED']);
    expect(check({ projectId: '' })).toEqual(['projectId:REQUIRED']);
  });
});

describe('normaliseCommitmentInput', () => {
  const minimal = { commitmentId: 'CM-2701-01', vendorId: 'VN-901', projectId: 'QP-2701', status: 'UNKNOWN', updatedAt: '2026-12-03T07:00:00Z' };
  it('keeps unknown capacity unknown', () => {
    expect(normaliseCommitmentInput(minimal)).toEqual({
      commitment: {
        commitmentId: 'CM-2701-01', vendorId: 'VN-901', projectId: 'QP-2701', quotaCellId: null, additionalValidCompletes: null, deliverBy: null,
        cpi: null, currency: null, cpiBasis: null, capacityBasis: null, status: 'UNKNOWN', sourceNote: null, updatedAt: '2026-12-03T07:00:00Z',
      },
      errors: [],
    });
  });
  it('requires a number of completes for a CONFIRMED commitment only', () => {
    const check = (overrides) => codes(normaliseCommitmentInput({ ...minimal, ...overrides }).errors);
    expect(check({ status: 'CONFIRMED' })).toEqual(['additionalValidCompletes:REQUIRED']);
    expect(check({ status: 'CONFIRMED', additionalValidCompletes: 120 })).toEqual([]);
    expect(check({ status: 'CONFIRMED', additionalValidCompletes: 0 })).toEqual([]);
    expect(check({ status: 'UNCONFIRMED' })).toEqual([]);
    expect(check({ status: 'DECLINED' })).toEqual([]);
  });
  it('validates its fields', () => {
    const check = (overrides) => codes(normaliseCommitmentInput({ ...minimal, ...overrides }).errors);
    expect(check({ status: '' })).toEqual(['status:REQUIRED']);
    expect(check({ status: 'PROMISED' })).toEqual(['status:INVALID_OPTION']);
    expect(check({ updatedAt: '' })).toEqual(['updatedAt:REQUIRED']);
    expect(check({ deliverBy: 'next week' })).toEqual(['deliverBy:INVALID_TIMESTAMP']);
    expect(check({ commitmentId: 'has space' })).toEqual(['commitmentId:INVALID_FORMAT']);
    expect(check({ cpi: 4.1 })).toEqual(['currency:REQUIRED']);
    expect(check({ sourceNote: '+44 20 7946 0000' })).toEqual(['sourceNote:FORMULA_NOT_ALLOWED']);
  });
});

describe('validateDataset (schema v2)', () => {
  const broken = (mutate) => {
    const dataset = buildSeed();
    mutate(dataset);
    return validateDataset(dataset).join(' | ');
  };
  const snapshot = (d, id) => d.snapshots.find((s) => s.snapshotId === id);

  it('accepts the synthetic seed', () => {
    expect(validateDataset(buildSeed())).toEqual([]);
  });
  it('refuses anything that is not a version 2 document, before looking further', () => {
    expect(validateDataset(null)).toEqual(['dataset is not an object']);
    expect(validateDataset('text')).toEqual(['dataset is not an object']);
    expect(validateDataset({ ...buildSeed(), schemaVersion: 1 })).toEqual(['schemaVersion must be 2 (found 1)']);
    expect(validateDataset({ ...buildSeed(), schemaVersion: '2' })).toEqual(['schemaVersion must be 2 (found "2")']);
    const noVersion = buildSeed();
    delete noVersion.schemaVersion;
    expect(validateDataset(noVersion)).toEqual(['schemaVersion must be 2 (found undefined)']);
  });
  it('requires every collection, a revision and a reference time', () => {
    for (const name of ['projects', 'snapshots', 'quotaObservations', 'vendors', 'allocations', 'vendorObservations', 'commitments', 'softLaunchReviews', 'imports', 'usedGrants', 'auditEvents']) {
      expect(broken((d) => { delete d[name]; })).toContain(`${name} must be an array`);
    }
    expect(broken((d) => { d.revision = -1; })).toContain('revision must be a non-negative integer');
    expect(broken((d) => { d.revision = 1.5; })).toContain('revision must be a non-negative integer');
    expect(broken((d) => { d.referenceTime = '2026-12-03'; })).toContain('referenceTime is not an ISO 8601 UTC timestamp');
    expect(broken((d) => { d.datasetId = ''; })).toContain('datasetId is required');
  });
  it('checks projects', () => {
    expect(broken((d) => { d.projects.push({ ...d.projects[0] }); })).toContain('QP-2601: duplicate projectId');
    expect(broken((d) => { d.projects[0].incidencePolicy = 'POLICY_C'; })).toContain('QP-2601: unknown incidencePolicy');
    expect(broken((d) => { d.projects[0].fieldworkStage = 'PAUSED'; })).toContain('QP-2601: unknown fieldworkStage');
    expect(broken((d) => { d.projects[0].expectedUpdateIntervalHours = 0; })).toContain('QP-2601: expectedUpdateIntervalHours must be positive');
    expect(broken((d) => { d.projects[0].overDeliveryTolerancePct = -1; })).toContain('QP-2601: overDeliveryTolerancePct must be zero or more');
    expect(broken((d) => { d.projects[0].deadlineAt = d.projects[0].startAt; })).toContain('QP-2601: deadlineAt must be after startAt');
    expect(broken((d) => { d.projects[0].clientCpi = -1; })).toContain('QP-2601: clientCpi must be a non-negative number or null');
    expect(broken((d) => { d.projects[4].ruleOverrides = { 'rejection.atRiskRatePct': 500 }; })).toContain('QP-2605: ruleOverrides.rejection.atRiskRatePct must be a number between');
    expect(broken((d) => { d.projects[0].quotaGroups[0].cells[0].target = 499; })).toContain('cell targets must sum to the target sample (999 given, 1000 expected)');
  });
  it('accepts unknown (null) financial fields', () => {
    const dataset = buildSeed();
    dataset.projects[0].clientCpi = null;
    dataset.projects[0].budget = null;
    expect(validateDataset(dataset)).toEqual([]);
  });
  it('checks project snapshots', () => {
    expect(broken((d) => { d.snapshots[0].projectId = 'QP-9999'; })).toContain('QP-2601-S01: unknown projectId');
    expect(broken((d) => { d.snapshots[1].snapshotId = 'QP-2601-S01'; })).toContain('QP-2601-S01: duplicate snapshotId');
    expect(broken((d) => { d.snapshots[0].status = 'DELETED'; })).toContain('QP-2601-S01: status must be ACTIVE or SUPERSEDED');
    expect(broken((d) => { d.snapshots[0].source = null; })).toContain('QP-2601-S01: source.kind is required');
    expect(broken((d) => { d.snapshots[0].grossCompletes = null; })).toContain('QP-2601-S01: grossCompletes must be a non-negative integer');
    expect(broken((d) => { d.snapshots[0].terminates = -4; })).toContain('QP-2601-S01: terminates must be a non-negative integer or null');
    expect(broken((d) => { d.snapshots[0].medianLoiMinutes = 0; })).toContain('QP-2601-S01: medianLoiMinutes must be positive or null');
    expect(broken((d) => { d.snapshots[0].reportedIncidencePct = 120; })).toContain('QP-2601-S01: reportedIncidencePct must be between 0 and 100, or null');
    expect(broken((d) => { d.snapshots[0].recordedAt = 'yesterday'; })).toContain('QP-2601-S01.recordedAt is not an ISO 8601 UTC timestamp');
  });
  it('refuses two current snapshots of one project at the same time, but allows a superseded one beside its correction', () => {
    expect(broken((d) => { snapshot(d, 'QP-2602-S02').snapshotAt = snapshot(d, 'QP-2602-S01').snapshotAt; })).toContain('same timestamp as');
    const dataset = buildSeed();
    const original = snapshot(dataset, 'QP-2602-S09');
    dataset.snapshots.push({ ...original, snapshotId: 'QP-2602-S10', grossCompletes: original.grossCompletes + 1, starts: original.starts + 1, corrects: original.snapshotId });
    original.status = 'SUPERSEDED';
    original.supersededBy = 'QP-2602-S10';
    expect(validateDataset(dataset)).toEqual([]);
  });
  it('refuses a falling cumulative count but accepts falling net valid completes and falling pending review', () => {
    expect(broken((d) => { snapshot(d, 'QP-2602-S05').terminates = 1; })).toContain('QP-2602-S05: cumulative terminates fell from');
    const seed = buildSeed();
    const series = seed.snapshots.filter((s) => s.projectId === 'QP-2605');
    expect(series.map((s) => s.grossCompletes - s.rejectedCompletes)).toEqual([78, 159, 238, 310, 375, 370, 422]);
    expect(series.map((s) => s.pendingReviewCompletes)).toEqual([null, null, null, null, 64, 18, 26]);
    expect(validateDataset(seed)).toEqual([]);
  });
  it('skips unknown values when checking a cumulative series: unknown is not zero', () => {
    const dataset = buildSeed();
    snapshot(dataset, 'QP-2602-S05').terminates = null;
    snapshot(dataset, 'QP-2602-S05').starts = null;
    expect(validateDataset(dataset)).toEqual([]);
  });
  it('checks quota observations, and reconciles only mutually exclusive and exhaustive groups', () => {
    const cell = (d, projectId, cellId, index = 0) => d.quotaObservations.filter((q) => q.projectId === projectId && q.cellId === cellId)[index];
    expect(broken((d) => { cell(d, 'QP-2601', 'F').validCompletes += 1; }))
      .toContain('QP-2601: quota group "Gender" at 2026-11-27T08:00:00Z sums to 94, but net valid completes are 93');
    expect(broken((d) => { cell(d, 'QP-2601', 'F_18_44').validCompletes += 1; })).toContain('quota group "Gender x Age"');
    expect(broken((d) => { cell(d, 'QP-2604', 'A55P').cellId = 'A99'; })).toContain('unknown quota cell A99');
    expect(broken((d) => { cell(d, 'QP-2604', 'A55P').validCompletes = -1; })).toContain('validCompletes must be a non-negative integer');
    expect(broken((d) => { d.quotaObservations.push({ ...cell(d, 'QP-2604', 'A55P'), observationId: 'QO-99999' }); })).toContain('duplicate observation for cell A55P');
    // The metro minimum is not exhaustive, so its single cell is never compared with the project total.
    const dataset = buildSeed();
    cell(dataset, 'QP-2604', 'METRO').validCompletes = 1;
    expect(validateDataset(dataset)).toEqual([]);
  });
  it('checks vendors and allocations', () => {
    expect(broken((d) => { d.vendors[0].vendorId = 'PANEL-1'; })).toContain('a vendor has an invalid vendorId');
    expect(broken((d) => { d.vendors.push({ ...d.vendors[0] }); })).toContain('VN-101: duplicate vendorId');
    expect(broken((d) => { d.allocations.push({ ...d.allocations[0] }); })).toContain('allocation QP-2601|VN-101: duplicate');
    expect(broken((d) => { d.allocations[0].status = 'GONE'; })).toContain('allocation QP-2601|VN-101: unknown status');
    expect(broken((d) => { d.allocations[0].allocatedCompletes = -1; })).toContain('allocatedCompletes must be a non-negative integer or null');
  });
  it('requires a vendor observation to belong to an allocated vendor, with a grain that matches its quota cell', () => {
    expect(broken((d) => { d.allocations = d.allocations.filter((a) => !(a.projectId === 'QP-2601' && a.vendorId === 'VN-101')); }))
      .toContain('vendor VN-101 is not allocated to QP-2601');
    expect(broken((d) => { d.vendorObservations[0].grain = 'VENDOR_QUOTA'; })).toContain('grain does not match quotaCellId');
    expect(broken((d) => { d.vendorObservations[0].quotaCellId = 'NOPE'; })).toContain('unknown quota cell NOPE');
    expect(broken((d) => { d.vendorObservations[0].rejectedCompletes = 99999; })).toContain('rejectedCompletes exceeds grossCompletes');
  });
  it('validates VENDOR and VENDOR_QUOTA observations as separate cumulative series', () => {
    const seed = buildSeed();
    // VN-102 on QP-2604: 519 gross at vendor grain and 72 gross in the 55+ cell at the same time. 72 < 519 is not a fall.
    const own = seed.vendorObservations.filter((o) => o.projectId === 'QP-2604' && o.vendorId === 'VN-102');
    expect(own.map((o) => [o.grain, o.grossCompletes])).toEqual([['VENDOR', 354], ['VENDOR', 438], ['VENDOR', 519], ['VENDOR_QUOTA', 72]]);
    expect(validateDataset(seed)).toEqual([]);
    // A fall inside the vendor-grain series is still caught.
    expect(broken((d) => { d.vendorObservations.find((o) => o.projectId === 'QP-2604' && o.vendorId === 'VN-102' && o.grossCompletes === 438).grossCompletes = 300; }))
      .toContain('cumulative grossCompletes fell from 354');
  });
  it('checks commitments, soft launch reviews, imports and used grants', () => {
    expect(broken((d) => { d.commitments[0].status = 'PROMISED'; })).toContain('commitment CM-2602-01: unknown status');
    expect(broken((d) => { d.commitments[0].vendorId = 'VN-999'; })).toContain('commitment CM-2602-01: unknown vendorId');
    expect(broken((d) => { d.commitments.push({ ...d.commitments[0] }); })).toContain('commitment CM-2602-01: duplicate commitmentId');
    expect(broken((d) => { d.commitments[0].additionalValidCompletes = -1; })).toContain('additionalValidCompletes must be a non-negative integer or null');
    const review = { reviewId: 'SLR-0001', projectId: 'QP-2607', decision: 'GO', reason: 'Looks fine.', decidedBy: 'operator-1' };
    expect(broken((d) => { d.softLaunchReviews.push(review); })).toBe('');
    expect(broken((d) => { d.softLaunchReviews.push({ ...review, decision: 'LAUNCH' }); })).toContain('soft launch review SLR-0001: unknown decision');
    expect(broken((d) => { d.softLaunchReviews.push({ ...review, reason: ' ' }); })).toContain('soft launch review SLR-0001: reason is required');
    expect(broken((d) => { d.softLaunchReviews.push({ ...review, decidedBy: null }); })).toContain('soft launch review SLR-0001: decidedBy is required');
    expect(broken((d) => { d.softLaunchReviews.push({ ...review, projectId: 'QP-9999' }); })).toContain('soft launch review SLR-0001: unknown projectId');
    expect(broken((d) => { d.imports.push({ importId: 'imp_1' }, { importId: 'imp_1' }); })).toContain('import imp_1: duplicate importId');
    expect(broken((d) => { d.usedGrants.push({ jti: '', exp: 1 }); })).toContain('usedGrants entries need jti and exp');
  });
});
