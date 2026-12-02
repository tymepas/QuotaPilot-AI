import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import calc from '../src/calculations.js';
import ingestModule from '../src/ingest.js';
import model from '../src/model.js';
import store from '../src/store.js';
import { REFERENCE_MS, createHarness, freshSeed, registration } from './helpers/harness.js';

// Findings closed at the end of Phase 1:
//   A. a missing technical-failure count must never be taken as zero;
//   B. unknown fields in a payload are refused, never silently dropped;
//   and several writer PROCESSES on one store must not lose or corrupt a change.
// (The audit event types of a repeated import are covered in ingest.test.js and operations.test.js.)
// Everything runs on throw-away stores in the OS temp folder.

const { applyRegistration, applySnapshot, applySoftLaunchReview, applyStageUpdate, applyCsvImport } = ingestModule;
const ctx = { referenceNowMs: REFERENCE_MS, clockMode: 'TEST_CLOCK' };
const meta = { recordedAt: '2026-12-05T10:00:00.000Z', actor: 'operator-1', requestId: 'req_unit' };
const unknownFields = (result) => result.errors.filter((e) => e.code === 'UNKNOWN_FIELD').map((e) => e.field);
const messageFor = (result, field) => result.errors.find((e) => e.code === 'UNKNOWN_FIELD' && e.field === field).message;

/** QP-2601 half an hour after its latest seeded snapshot, with every traffic outcome reported except technical failures. */
const snapshot = (overrides = {}) => ({
  projectId: 'QP-2601', snapshotAt: '2026-12-03T08:30:00Z', starts: 2060, grossCompletes: 662, rejectedCompletes: 21, terminates: 1215,
  overQuotas: 27, dropouts: 145, ...overrides,
});

let h = null;
afterEach(() => {
  if (h) h.cleanup();
  h = null;
});

describe('A. respondents still in progress', () => {
  const counts = { starts: 100, grossCompletes: 40, terminates: 30, overQuotas: 5, dropouts: 10 };

  it('is exact when every outcome count is reported, and a reported zero is a real zero', () => {
    expect(calc.inProgressPosition({ ...counts, technicalFailures: 0 })).toEqual({ inProgress: 15, upperBound: null, unreported: [] });
    expect(calc.inProgressPosition({ ...counts, technicalFailures: 3 })).toEqual({ inProgress: 12, upperBound: null, unreported: [] });
    expect(calc.inProgressPosition({ starts: 40, grossCompletes: 40, terminates: 0, overQuotas: 0, dropouts: 0, technicalFailures: 0 })).toEqual({ inProgress: 0, upperBound: null, unreported: [] });
  });

  it('is unknown when the technical-failure count is missing: only an upper bound is given, and the missing count is named', () => {
    for (const missing of [null, undefined]) {
      expect(calc.inProgressPosition({ ...counts, technicalFailures: missing })).toEqual({ inProgress: null, upperBound: 15, unreported: ['technicalFailures'] });
    }
    // Never the figure that taking the missing count as zero would give, presented as exact.
    expect(calc.inProgressPosition(counts).inProgress).toBeNull();
  });

  it('names every missing outcome count, and gives no bound at all without starts or completes', () => {
    expect(calc.inProgressPosition({ starts: 100, grossCompletes: 40, overQuotas: 5, dropouts: 10 })).toEqual({ inProgress: null, upperBound: 45, unreported: ['terminates', 'technicalFailures'] });
    expect(calc.inProgressPosition({ ...counts, technicalFailures: 0, starts: null })).toEqual({ inProgress: null, upperBound: null, unreported: ['starts'] });
    expect(calc.inProgressPosition({})).toEqual({ inProgress: null, upperBound: null, unreported: ['starts', 'grossCompletes', 'terminates', 'overQuotas', 'dropouts', 'technicalFailures'] });
  });

  it('through the service: a snapshot without the count is unknown, with an explicit zero it is exact', () => {
    h = createHarness();
    const latest = () => h.read('getProjectSnapshots', 'QP-2601').data.snapshots.at(-1);
    expect(h.write('recordSnapshot', JSON.stringify(snapshot())).ok).toBe(true);
    expect(latest()).toMatchObject({ technicalFailures: null, inProgress: null, inProgressUpperBound: 11, inProgressUnreported: ['technicalFailures'] });

    expect(h.write('recordSnapshot', JSON.stringify(snapshot({ snapshotAt: '2026-12-03T08:40:00Z', technicalFailures: 0 }))).ok).toBe(true);
    expect(latest()).toMatchObject({ technicalFailures: 0, inProgress: 11, inProgressUpperBound: null, inProgressUnreported: [] });

    expect(h.write('recordSnapshot', JSON.stringify(snapshot({ snapshotAt: '2026-12-03T08:50:00Z', technicalFailures: 4 }))).ok).toBe(true);
    expect(latest()).toMatchObject({ technicalFailures: 4, inProgress: 7, inProgressUpperBound: null });
  });
});

describe('B. unknown fields are refused, not dropped', () => {
  it('a misspelt registration field is named, with the field it most likely stands for', () => {
    const { targetSample: _omitted, ...rest } = registration();
    const result = applyRegistration(freshSeed(), { ...rest, targetSampel: 300, client_delivery_at: '2026-12-15T17:00:00Z', notes: 'x' }, ctx, meta);
    expect(result.ok).toBe(false);
    expect(unknownFields(result)).toEqual(['targetSampel', 'client_delivery_at', 'notes']);
    expect(messageFor(result, 'targetSampel')).toContain('Did you mean "targetSample"?');
    expect(messageFor(result, 'client_delivery_at')).toContain('Did you mean "clientDeliveryAt"?');
    expect(messageFor(result, 'notes')).toContain('Accepted fields: projectId, projectName');
    // The misspelt required field is still reported as missing, so both sides of the mistake are visible.
    expect(result.errors.map((e) => [e.field, e.code])).toContainEqual(['targetSample', 'REQUIRED']);
  });

  it('every documented registration field is still accepted, optional ones included', () => {
    const full = registration({
      audience: 'Dog and cat owners, 18+', incidencePolicy: 'POLICY_B', clientCpi: 6.5, budget: 2400, clientDeliveryAt: '2026-12-15T17:00:00Z',
      expectedUpdateIntervalHours: 12, overDeliveryTolerancePct: 3, ruleOverrides: { 'rejection.watchRatePct': 6 },
    });
    full.quotaGroups[0] = { ...full.quotaGroups[0], mutuallyExclusive: true, exhaustive: true };
    full.quotaGroups[0].cells = full.quotaGroups[0].cells.map((cell) => ({ ...cell, enforcement: 'SOFT' }));
    const result = applyRegistration(freshSeed(), full, ctx, meta);
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it('unknown fields inside quota groups and cells are located by their path', () => {
    const payload = registration();
    payload.quotaGroups[0] = { ...payload.quotaGroups[0], exclusive: true };
    payload.quotaGroups[0].cells[1] = { ...payload.quotaGroups[0].cells[1], targte: 150, quota: 150 };
    const result = applyRegistration(freshSeed(), payload, ctx, meta);
    expect(unknownFields(result)).toEqual(['quotaGroups[0].exclusive', 'quotaGroups[0].cells[1].targte', 'quotaGroups[0].cells[1].quota']);
  });

  it('a misspelt snapshot field does not silently become "not reported"', () => {
    const ds = freshSeed();
    const before = JSON.parse(JSON.stringify(ds));
    const result = applySnapshot(ds, snapshot({ pendingReview: 12, technical_failures: 2 }), ctx, meta);
    expect(result.ok).toBe(false);
    expect(unknownFields(result)).toEqual(['pendingReview', 'technical_failures']);
    expect(messageFor(result, 'pendingReview')).toContain('Did you mean "pendingReviewCompletes"?');
    expect(messageFor(result, 'technical_failures')).toContain('Did you mean "technicalFailures"?');
    expect(ds).toEqual(before);
  });

  it('every documented snapshot field is still accepted, including a correction and the quota and vendor lists', () => {
    const ds = freshSeed();
    const full = {
      projectId: 'QP-2604', snapshotAt: '2026-12-03T08:00:00Z', correctsSnapshotId: '', starts: null, grossCompletes: 880, rejectedCompletes: 18,
      pendingReviewCompletes: 0, terminates: null, overQuotas: null, qualifiedOverQuotas: null, dropouts: null, technicalFailures: 0,
      medianLoiMinutes: 11.5, reportedIncidencePct: 42, quota: [{ cellId: 'A55P', validCompletes: 110 }],
      vendors: [{ vendorId: 'VN-102', grossCompletes: 525, rejectedCompletes: 11 }],
    };
    const result = applySnapshot(ds, full, ctx, meta);
    expect(result.errors).toEqual([]);

    const correction = applySnapshot(ds, { projectId: 'QP-2604', snapshotAt: '2026-12-03T08:00:00Z', correctsSnapshotId: result.created.snapshots[0], grossCompletes: 881, rejectedCompletes: 18 }, ctx, meta);
    expect(correction.errors).toEqual([]);
    expect(correction.counts.corrected).toBe(1);
  });

  it('a correction with an unknown field is refused like any other snapshot', () => {
    const ds = freshSeed();
    const result = applySnapshot(ds, { projectId: 'QP-2601', snapshotAt: '2026-12-03T08:00:00Z', correctsSnapshotId: 'QP-2601-S07', grossCompletes: 656, rejectedCompletes: 20, corrects: 'QP-2601-S07', reason: 'typo' }, ctx, meta);
    expect(unknownFields(result)).toEqual(['corrects', 'reason']);
    expect(messageFor(result, 'corrects')).toContain('Did you mean "correctsSnapshotId"?');
  });

  it('unknown fields inside the quota and vendor lists of a snapshot are located by their path', () => {
    const result = applySnapshot(freshSeed(), {
      projectId: 'QP-2604', snapshotAt: '2026-12-03T08:00:00Z', grossCompletes: 880, rejectedCompletes: 18,
      quota: [{ cellId: 'A55P', validCompletes: 110, completes: 110 }],
      vendors: [{ vendorId: 'VN-102', grossCompletes: 525, gross: 525, projectId: 'QP-2601', observedAt: '2026-12-01T00:00:00Z' }],
    }, ctx, meta);
    expect(unknownFields(result)).toEqual(['quota[0].completes', 'vendors[0].projectId', 'vendors[0].observedAt', 'vendors[0].gross']);
  });

  it('a soft launch review and a stage change refuse unknown fields too', () => {
    const evidence = () => ({ basedOnSnapshotId: null, metrics: {}, findings: [] });
    const review = applySoftLaunchReview(freshSeed(), { projectId: 'QP-2607', decision: 'HOLD', reason: 'Waiting.', decidedBy: 'someone-else', approvedBy: 'x' }, ctx, meta, evidence);
    expect(unknownFields(review)).toEqual(['decidedBy', 'approvedBy']);
    const stage = applyStageUpdate(freshSeed(), { projectId: 'QP-2607', fieldworkStage: 'FULL_LAUNCH', effectiveAt: '2026-12-03T08:00:00Z', effective_at: '2026-12-03T08:00:00Z' }, ctx, meta);
    expect(unknownFields(stage)).toEqual(['effective_at']);
    expect(messageFor(stage, 'effective_at')).toContain('Did you mean "effectiveAt"?');
  });

  it('a CSV file with a column that is not in its template is refused before any row is read', () => {
    const file = 'project_id,snapshot_at,gross_completes,rejected_completes,pending\nQP-2602,2026-12-03T08:00:00Z,500,17,3\n';
    const result = applyCsvImport(freshSeed(), 'project-snapshots', file, ctx, meta);
    expect(result.ok).toBe(false);
    expect(result.errors.map((e) => [e.row, e.field, e.code])).toEqual([[1, 'pending', 'UNKNOWN_COLUMN']]);
  });

  it('echoes an unknown field name safely: shortened, with unusual characters replaced', () => {
    const hostile = `evil\u0007"<script>${'x'.repeat(200)}`;
    const reader = new model.FieldReader({ projectId: 'QP-2601', [hostile]: 1 });
    reader.text('projectId');
    reader.rejectUnknown('a test payload');
    expect(reader.errors).toHaveLength(1);
    expect(reader.errors[0].field).toMatch(/^evil\?\?\?script\?x+\.\.\.$/);
    expect(reader.errors[0].field.length).toBeLessThanOrEqual(63);
    expect(reader.errors[0].message).not.toContain('<script>');
  });

  it('lists at most ten unknown fields and says how many more there were', () => {
    const payload = Object.fromEntries(Array.from({ length: 14 }, (_, i) => [`extra${i}`, i]));
    const reader = new model.FieldReader(payload);
    reader.rejectUnknown('a test payload');
    expect(reader.errors).toHaveLength(11);
    expect(reader.errors.at(-1).message).toBe('4 more unknown fields were not listed.');
  });

  it('through the service: the preview says so, the change is refused, and nothing is saved', () => {
    h = createHarness();
    const before = h.fingerprint();
    const payload = JSON.stringify(snapshot({ pendingReview: 12 }));
    const preview = h.read('previewSnapshot', payload).data;
    expect(preview).toMatchObject({ valid: false, counts: { created: 0, updated: 0, unchanged: 0, corrected: 0 } });
    expect(preview.errors.map((e) => [e.field, e.code])).toEqual([['pendingReview', 'UNKNOWN_FIELD']]);
    const refused = h.write('recordSnapshot', payload);
    expect(refused.error.code).toBe('VALIDATION_FAILED');
    expect(refused.error.details.errors.map((e) => [e.field, e.code])).toEqual([['pendingReview', 'UNKNOWN_FIELD']]);
    expect(h.fingerprint()).toBe(before);
  });
});

describe('several writer processes on one store', () => {
  const WRITER = path.join(path.dirname(fileURLToPath(import.meta.url)), 'helpers', 'concurrent-writer.js');

  /** Runs one writer process and resolves with what it reported. */
  function runWriter(keyFile, writer, count) {
    return new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [WRITER, keyFile, String(writer), String(count)], { env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '';
      let err = '';
      child.stdout.on('data', (chunk) => { out += chunk; });
      child.stderr.on('data', (chunk) => { err += chunk; });
      child.on('error', reject);
      child.on('close', (code) => (code === 0 ? resolve(JSON.parse(out)) : reject(new Error(`writer ${writer} exited ${code}: ${err.slice(0, 400)}`))));
    });
  }

  it('saves every change exactly once, in one unbroken audit chain', async () => {
    h = createHarness();
    // The throw-away signing key of this harness, for the writer processes. It lives in the temp folder and is removed with it.
    const keyFile = path.join(h.dir, 'writer-signing-key.pem');
    fs.writeFileSync(keyFile, h.privateKey.export({ type: 'pkcs8', format: 'pem' }));
    const WRITERS = 4;
    const EACH = 6;

    const reports = await Promise.all(Array.from({ length: WRITERS }, (_, w) => runWriter(keyFile, w + 1, EACH)));
    const outcomes = reports.flat();
    expect(outcomes).toHaveLength(WRITERS * EACH);
    // A writer that cannot get the lock in time is told so and changes nothing; it is never half-applied.
    for (const outcome of outcomes) if (!outcome.ok) expect(outcome.code).toBe('STORE_BUSY');
    const saved = outcomes.filter((o) => o.ok);
    expect(saved.length).toBe(WRITERS * EACH);

    const stored = h.stored();
    expect(store.validateStoreDocument(stored)).toEqual([]);
    // No lost update: every saved change has its own revision and its own audit event.
    expect(stored.revision).toBe(saved.length);
    expect(stored.auditEvents).toHaveLength(saved.length);
    expect(saved.map((o) => o.revision).sort((a, b) => a - b)).toEqual(Array.from({ length: saved.length }, (_, i) => i + 1));
    expect(new Set(stored.auditEvents.map((e) => e.eventId))).toEqual(new Set(saved.map((o) => o.eventId)));
    expect(stored.auditEvents.map((e) => e.seq)).toEqual(Array.from({ length: saved.length }, (_, i) => i + 1));
    // Every project that a writer was told was saved is in the store, once, under that writer's name.
    for (const outcome of saved) {
      const matches = stored.projects.filter((p) => p.projectId === outcome.projectId);
      expect(matches).toHaveLength(1);
      expect(matches[0].registeredBy).toBe(`writer-${outcome.projectId[4]}`);
    }
    expect(stored.projects).toHaveLength(8 + saved.length);
    // Each grant was used once.
    expect(new Set(stored.usedGrants.map((g) => g.jti)).size).toBe(saved.length);
    // Nothing is left behind but the store and its previous revision.
    expect(h.files().filter((name) => name.endsWith('.lock') || name.endsWith('.tmp'))).toEqual([]);
    expect(h.read('getServiceHealth').data.dataset).toMatchObject({ revision: saved.length, auditEventCount: saved.length, projectCount: 8 + saved.length });
  }, 60_000);
});
