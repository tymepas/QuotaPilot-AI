import { afterEach, describe, expect, it } from 'vitest';
import ingestModule from '../src/ingest.js';
import store from '../src/store.js';
import seedModule from '../tools/build-seed.js';
import { REFERENCE_MS, createHarness, freshSeed } from './helpers/harness.js';

// Each test here pins a defect that the Phase 1 unit tests exposed and that was then fixed
// in the backend. They run on throw-away stores in the OS temp folder, like every unit test.

const { applyCsvImport, applyStageUpdate } = ingestModule;
const { buildSeed } = seedModule;
const ctx = { referenceNowMs: REFERENCE_MS, clockMode: 'TEST_CLOCK' };
const meta = { recordedAt: '2026-12-05T10:00:00.000Z', actor: 'operator-1', requestId: 'req_unit' };
const NO_COUNTS = { created: 0, updated: 0, unchanged: 0, corrected: 0 };
const copy = (value) => JSON.parse(JSON.stringify(value));
const located = (result) => result.errors.map((e) => [e.row, e.field, e.code]);
const SNAPSHOT = { projectId: 'QP-2601', snapshotAt: '2026-12-03T08:30:00Z', grossCompletes: 662, rejectedCompletes: 21 };

let h = null;
afterEach(() => {
  if (h) h.cleanup();
  h = null;
});

describe('audit trail and revision', () => {
  it('refuses a store whose newest audit event was removed', () => {
    h = createHarness();
    h.write('recordSnapshot', JSON.stringify(SNAPSHOT));
    h.write('recordSnapshot', JSON.stringify({ ...SNAPSHOT, snapshotAt: '2026-12-03T08:40:00Z', grossCompletes: 664 }));
    const saved = h.stored();
    expect(saved.revision).toBe(2);
    expect(store.validateStoreDocument(saved)).toEqual([]);

    // The remaining chain is intact, so only the revision count shows that an event is gone.
    const truncated = copy(saved);
    truncated.auditEvents.pop();
    expect(store.auditChainProblems(truncated.auditEvents)).toEqual([]);
    expect(store.validateStoreDocument(truncated)).toEqual(['revision is 2 but the audit trail holds 1 event(s)']);

    h.overwrite(truncated);
    const health = h.read('getServiceHealth');
    expect(health.ok).toBe(false);
    expect(h.read('getPortfolioOverview').ok).toBe(false);
    // A damaged store accepts no change either.
    const before = h.fingerprint();
    expect(h.write('recordSnapshot', JSON.stringify({ ...SNAPSHOT, snapshotAt: '2026-12-03T08:50:00Z', grossCompletes: 666 })).ok).toBe(false);
    expect(h.fingerprint()).toBe(before);
  });

  it('names the project in the audit event of a change that changed nothing', () => {
    h = createHarness();
    h.write('recordSnapshot', JSON.stringify(SNAPSHOT));
    const again = h.write('recordSnapshot', JSON.stringify(SNAPSHOT));
    expect(again.data).toMatchObject({ changesNothing: true, projectIds: ['QP-2601'] });
    const trail = h.read('getAuditTrail', 'QP-2601', 10).data;
    expect(trail.events.map((event) => event.operation)).toEqual(['recordSnapshot', 'recordSnapshot']);
  });
});

describe('vendor commitments', () => {
  const HEADER = 'commitment_id,vendor_id,project_id,quota_cell_id,additional_valid_completes,deliver_by,cpi,currency,status,source_note,updated_at';

  it('refuses stated capacity from a vendor that is not allocated to the project', () => {
    const ds = freshSeed();
    const before = copy(ds);
    // VN-103 is a known vendor, but QP-2601 is supplied by VN-101 and VN-102 only.
    const file = `${HEADER}\nCM-2601-09,VN-103,QP-2601,,50,2026-12-08T12:00:00Z,2.8,GBP,CONFIRMED,Confirmed by email.,2026-12-03T08:00:00Z\n`;
    const result = applyCsvImport(ds, 'vendor-commitments', file, ctx, meta);
    expect(located(result)).toEqual([[2, 'vendor_id', 'VENDOR_NOT_ALLOCATED']]);
    expect(result.counts).toEqual(NO_COUNTS);
    expect(ds).toEqual(before);
  });

  it('still accepts stated capacity from an allocated vendor', () => {
    const ds = freshSeed();
    const file = `${HEADER}\nCM-2601-09,VN-102,QP-2601,,50,2026-12-08T12:00:00Z,2.8,GBP,CONFIRMED,Confirmed by email.,2026-12-03T08:00:00Z\n`;
    const result = applyCsvImport(ds, 'vendor-commitments', file, ctx, meta);
    expect(result).toMatchObject({ ok: true, counts: { ...NO_COUNTS, created: 1 }, projectIds: ['QP-2601'] });
  });
});

describe('a refused change counts nothing', () => {
  it('reports no created rows for a file with one good row and one bad row', () => {
    const file = 'project_id,snapshot_at,gross_completes,rejected_completes\nQP-2602,2026-12-03T08:00:00Z,500,17\nQP-9999,2026-12-03T08:00:00Z,10,1\n';
    // applyCsvImport works on the caller's working copy, which the store discards on refusal.
    const result = applyCsvImport(freshSeed(), 'project-snapshots', file, ctx, meta);
    expect(result.ok).toBe(false);
    expect(located(result)).toEqual([[3, 'project_id', 'UNKNOWN_PROJECT']]);
    expect(result.counts).toEqual(NO_COUNTS);
    expect(result.changesNothing).toBe(false);

    // Through the service: the preview counts nothing, and the refused import saves nothing.
    h = createHarness();
    const before = h.fingerprint();
    const preview = h.read('previewCsvImport', 'project-snapshots', file).data;
    expect(preview).toMatchObject({ valid: false, counts: NO_COUNTS });
    const refused = h.write('importCsv', 'project-snapshots', file);
    expect(refused.error.code).toBe('VALIDATION_FAILED');
    expect(h.fingerprint()).toBe(before);
  });
});

describe('fieldwork stage times', () => {
  const update = (overrides = {}) => ({ projectId: 'QP-2607', fieldworkStage: 'FULL_LAUNCH', effectiveAt: '2026-12-03T08:00:00Z', ...overrides });

  it('refuses a stage that would start before the current stage did', () => {
    const ds = freshSeed();
    expect(applyStageUpdate(ds, update(), ctx, meta).ok).toBe(true);
    const before = copy(ds);
    // Full launch was at 08:00, so fieldwork cannot have completed at 07:00.
    const result = applyStageUpdate(ds, update({ fieldworkStage: 'COMPLETED', effectiveAt: '2026-12-03T07:00:00Z' }), ctx, meta);
    expect(result.errors.map((e) => [e.field, e.code])).toContainEqual(['effectiveAt', 'OUT_OF_ORDER']);
    expect(ds).toEqual(before);
  });

  it('refuses a completion dated before figures that were observed afterwards', () => {
    const ds = freshSeed();
    const before = copy(ds);
    // QP-2601 has snapshots up to 3 December 08:00.
    const result = applyStageUpdate(ds, update({ projectId: 'QP-2601', fieldworkStage: 'COMPLETED', effectiveAt: '2026-11-28T08:00:00Z' }), ctx, meta);
    expect(result.errors.map((e) => [e.field, e.code])).toEqual([['effectiveAt', 'BEFORE_LATEST_OBSERVATION']]);
    expect(result.errors[0].message).toContain('2026-12-03T08:00:00Z');
    expect(ds).toEqual(before);
    // At or after the latest observation it is accepted.
    expect(applyStageUpdate(ds, update({ projectId: 'QP-2601', fieldworkStage: 'COMPLETED', effectiveAt: '2026-12-03T08:00:00Z' }), ctx, meta).ok).toBe(true);
  });

  it('accepts a full launch recorded after the deadline, with a warning', () => {
    const ds = freshSeed();
    const project = ds.projects.find((p) => p.projectId === 'QP-2607');
    project.deadlineAt = '2026-12-02T18:00:00Z';
    const result = applyStageUpdate(ds, update(), ctx, meta);
    expect(result.ok).toBe(true);
    expect(result.warnings.map((w) => w.code)).toEqual(['AFTER_DEADLINE']);
  });
});

describe('seed builder', () => {
  it('hands out independent objects on every call', () => {
    const first = buildSeed();
    const untouched = copy(first);
    const group = first.projects.find((p) => p.quotaGroups.length > 0).quotaGroups[0];
    group.cells[0].target += 1000;
    first.projects[0].projectName = 'changed';
    expect(buildSeed()).toEqual(untouched);
  });
});

describe('grant verification key', () => {
  it('disables changes when the configured key is followed by other characters', () => {
    h = createHarness();
    const args = [JSON.stringify(SNAPSHOT)];
    process.env.QUOTAPILOT_GRANT_PUBLIC_KEY = `${h.publicKeyBase64}!!not-part-of-the-key`;
    const before = h.fingerprint();
    const refused = h.writeWith('recordSnapshot', args, h.grant('recordSnapshot', args));
    expect(refused.error.code).toBe('WRITES_DISABLED');
    expect(h.fingerprint()).toBe(before);
    // The exact key still works.
    process.env.QUOTAPILOT_GRANT_PUBLIC_KEY = h.publicKeyBase64;
    expect(h.writeWith('recordSnapshot', args, h.grant('recordSnapshot', args)).ok).toBe(true);
  });
});
