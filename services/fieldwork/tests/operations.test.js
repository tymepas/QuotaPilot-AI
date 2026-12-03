/**
 * The public contract, called exactly as the Gateway calls it: FieldworkService (reads and
 * previews) and FieldworkOperations (the five mutations), JSON text in and JSON text out.
 *
 * Every test runs against its own throw-away store in the OS temp folder (see helpers/harness.js).
 * Nothing here reads or writes services/fieldwork/data, except to prove the committed seed file
 * is left alone.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import serviceModule from '../index.js';
import storeModule from '../src/store.js';
import authModule from '../src/auth.js';
import seedModule from '../tools/build-seed.js';
import rulesModule from '../src/rules.js';
import { ALL_WRITE_METHODS, REFERENCE_TIME, WRITE_METHODS, createHarness, freshSeed, registration } from './helpers/harness.js';

const { FieldworkService, FieldworkOperations } = serviceModule;
const { RULES } = rulesModule;

const SEEDED_FILES = ['.quotapilot-test-store', 'fieldwork.json'];
const SAVED_FILES = ['.quotapilot-test-store', 'fieldwork.json', 'fieldwork.json.bak'];
const NO_COUNTS = { created: 0, updated: 0, unchanged: 0, corrected: 0 };

/** A new QP-2601 observation half an hour after its latest seeded snapshot (gross 655, rejected 20). Net valid 641. */
const SNAPSHOT = {
  projectId: 'QP-2601', snapshotAt: '2026-12-03T08:30:00Z', starts: 2060, grossCompletes: 662, rejectedCompletes: 21, terminates: 1215,
  overQuotas: 27, dropouts: 145, medianLoiMinutes: 12.4,
};
const REVIEW = { projectId: 'QP-2607', decision: 'HOLD', reason: 'Incidence is well below plan.' };
const STAGE = { projectId: 'QP-2607', fieldworkStage: 'FULL_LAUNCH', effectiveAt: '2026-12-03T08:00:00Z' };
const CSV_HEADER = 'project_id,snapshot_at,gross_completes,rejected_completes';
const CSV_TEXT = `${CSV_HEADER}\nQP-2602,2026-12-03T08:00:00Z,500,17\n`;

/** One valid call of each mutation against the seed, as its business arguments (the grant comes last). */
const VALID_ARGS = {
  registerProject: [JSON.stringify(registration())],
  recordSnapshot: [JSON.stringify(SNAPSHOT)],
  importCsv: ['project-snapshots', CSV_TEXT],
  recordSoftLaunchReview: [JSON.stringify(REVIEW)],
  updateFieldworkStage: [JSON.stringify(STAGE)],
};

/** One call of each mutation that is authorised but fails validation, with the problems it must report. */
const INVALID_CALLS = {
  registerProject: { args: [JSON.stringify(registration({ projectId: 'QP-2601' }))], problems: [[null, 'projectId', 'DUPLICATE_PROJECT']] },
  recordSnapshot: { args: [JSON.stringify({ ...SNAPSHOT, grossCompletes: 654, rejectedCompletes: 20 })], problems: [[null, 'grossCompletes', 'CUMULATIVE_DECREASE']] },
  importCsv: {
    args: ['project-snapshots', `${CSV_HEADER}\nQP-2602,2026-12-03T08:00:00Z,500,17\nQP-9999,2026-12-03T08:00:00Z,10,1\nQP-2603,2026-12-03T08:30:00Z,abc,1\n`],
    problems: [[3, 'project_id', 'UNKNOWN_PROJECT'], [4, 'gross_completes', 'INVALID_NUMBER']],
  },
  recordSoftLaunchReview: { args: [JSON.stringify({ ...REVIEW, projectId: 'QP-2601' })], problems: [[null, 'projectId', 'NOT_IN_SOFT_LAUNCH']] },
  updateFieldworkStage: { args: [JSON.stringify({ ...STAGE, projectId: 'QP-2601', fieldworkStage: 'SOFT_LAUNCH' })], problems: [[null, 'fieldworkStage', 'INVALID_TRANSITION']] },
};

const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
const omit = (object, keys) => Object.fromEntries(Object.entries(object).filter(([key]) => !keys.includes(key)));
const problemsOf = (problems) => problems.map((p) => [p.row, p.field, p.code]);
const staticMethods = (cls) => Object.getOwnPropertyNames(cls).filter((name) => typeof cls[name] === 'function').sort();
const flipFirstLetter = (text) => text.replace(/[a-z]/i, (c) => (c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase()));
const grantPayload = (grant) => JSON.parse(Buffer.from(grant.split('.')[1], 'base64url').toString('utf8'));

let h = null;
const start = (options) => {
  h = createHarness(options);
  return h;
};
afterEach(() => {
  if (h) h.cleanup();
  h = null;
});

/** A refusal: an error envelope with this code, no data, and nothing of the grant in it. */
function expectRefused(response, code, grant) {
  expect(response.ok).toBe(false);
  expect(response.error.code).toBe(code);
  expect(response).not.toHaveProperty('data');
  if (typeof grant === 'string' && grant.length >= 16) expect(JSON.stringify(response)).not.toContain(grant);
}

/** The store file is byte-identical and no lock, temp or backup file was left beside it. */
function expectUntouched(before, files = SEEDED_FILES) {
  expect(h.fingerprint()).toBe(before);
  expect(h.files()).toEqual(files);
}

describe('the public surface', () => {
  it('keeps every mutation on FieldworkOperations and none on FieldworkService', () => {
    expect(staticMethods(FieldworkOperations)).toEqual([...ALL_WRITE_METHODS].sort());
    for (const method of ALL_WRITE_METHODS) expect(FieldworkService).not.toHaveProperty(method);
    // Phase 3 added one preview and two reads of internal recovery actions: 22 became 25.
    expect(staticMethods(FieldworkService)).toHaveLength(25);
  });
  it('takes the grant as the last, required argument of every mutation', () => {
    for (const method of WRITE_METHODS) expect(FieldworkOperations[method]).toHaveLength(VALID_ARGS[method].length + 1);
    // Proposal, approval, grant; and payload, grant.
    expect(FieldworkOperations.recordRecoveryAction).toHaveLength(3);
    expect(FieldworkOperations.updateRecoveryActionStatus).toHaveLength(2);
  });
});

describe.each(WRITE_METHODS)('authorisation of %s', (method) => {
  const args = VALID_ARGS[method];

  it('saves the change when the grant was minted for exactly this call', () => {
    start();
    const earliest = Date.now();
    const response = h.write(method, ...args);
    const latest = Date.now();
    expect(response).toMatchObject({
      ok: true,
      data: { saved: true, valid: true, errorCount: 0, errors: [], changesNothing: false, recordedBy: 'operator-1', revision: 1 },
      meta: { mode: 'test', storeKind: 'TEST_STORE', revision: 1 },
    });
    const stored = h.stored();
    expect(stored.revision).toBe(1);
    expect(stored.auditEvents).toHaveLength(1);
    expect(stored.auditEvents[0]).toMatchObject({
      seq: 1, operation: method, actor: 'operator-1', eventId: response.data.eventId, requestId: response.data.requestId, occurredAt: response.data.recordedAt,
    });
    expect(Date.parse(response.data.recordedAt)).toBeGreaterThanOrEqual(earliest);
    expect(Date.parse(response.data.recordedAt)).toBeLessThanOrEqual(latest);
    expect(h.files()).toEqual(SAVED_FILES);
  });

  it('is refused while changes are not enabled, even with a correctly signed grant', () => {
    start({ writes: false });
    const before = h.fingerprint();
    const grant = h.grant(method, args);
    expectRefused(h.writeWith(method, args, grant), 'WRITES_DISABLED', grant);
    // The switch without a key, the key without the switch, a switch that does not say "enabled",
    // and a key that can verify nothing all leave the service read-only.
    process.env.QUOTAPILOT_WRITES = 'enabled';
    expectRefused(h.writeWith(method, args, grant), 'WRITES_DISABLED', grant);
    delete process.env.QUOTAPILOT_WRITES;
    process.env.QUOTAPILOT_GRANT_PUBLIC_KEY = h.publicKeyBase64;
    expectRefused(h.writeWith(method, args, grant), 'WRITES_DISABLED', grant);
    process.env.QUOTAPILOT_WRITES = 'true';
    expectRefused(h.writeWith(method, args, grant), 'WRITES_DISABLED', grant);
    process.env.QUOTAPILOT_WRITES = 'enabled';
    process.env.QUOTAPILOT_GRANT_PUBLIC_KEY = 'not-a-key';
    expectRefused(h.writeWith(method, args, grant), 'WRITES_DISABLED', grant);
    expectUntouched(before);
  });

  it('is refused without a grant', () => {
    start();
    const before = h.fingerprint();
    expectRefused(JSON.parse(FieldworkOperations[method](...args)), 'GRANT_REQUIRED');
    for (const missing of [undefined, null, '', '   ', 0, 42, true, {}, []]) {
      expectRefused(h.writeWith(method, args, missing), 'GRANT_REQUIRED');
    }
    expectUntouched(before);
  });

  it('is refused with a grant the web server did not sign as it stands', () => {
    start();
    const before = h.fingerprint();
    const genuine = h.grant(method, args);
    const [version, payload, signature] = genuine.split('.');
    const altered = Buffer.from(JSON.stringify({ ...grantPayload(genuine), actor: 'mallory' }), 'utf8').toString('base64url');
    const stranger = crypto.generateKeyPairSync('ed25519').privateKey;
    const forgeries = {
      'free text': 'let me in',
      'the right shape with nothing in it': 'v1.e30.AAAA',
      'signed with another key': authModule.createGrant({ privateKey: stranger, operation: method, args, actor: 'operator-1' }),
      'issued for another service': h.grant(method, args, { audience: 'some-other-service' }),
      'valid for longer than a grant may be': h.grant(method, args, { lifetimeSeconds: 121 }),
      'payload altered after signing': `${version}.${altered}.${signature}`,
      'signature altered': `${version}.${payload}.${signature[0] === 'A' ? 'B' : 'A'}${signature.slice(1)}`,
      'signature removed': `${version}.${payload}.`,
      'another format version': `v2.${payload}.${signature}`,
    };
    for (const [what, grant] of Object.entries(forgeries)) {
      const response = h.writeWith(method, args, grant);
      expect(response.error && response.error.code, what).toBe('GRANT_INVALID');
      expectRefused(response, 'GRANT_INVALID', grant);
    }
    expectUntouched(before);
  });

  it('is refused with a grant that has expired, whatever the reference clock says', () => {
    start();
    const before = h.fingerprint();
    const issuedAt = Date.now() - 5 * 60 * 1000;
    const grant = h.grant(method, args, { nowMs: issuedAt });
    expectRefused(h.writeWith(method, args, grant), 'GRANT_EXPIRED', grant);
    // Expiry follows the real clock: setting the test clock back to the issue time does not revive it.
    process.env.QUOTAPILOT_TEST_NOW = iso(issuedAt);
    expectRefused(h.writeWith(method, args, grant), 'GRANT_EXPIRED', grant);
    expectUntouched(before);
  });

  it('is refused with a grant issued for another operation', () => {
    start();
    const before = h.fingerprint();
    for (const other of [...WRITE_METHODS.filter((name) => name !== method), 'previewSnapshot', 'getServiceHealth']) {
      const grant = h.grant(other, args);
      const response = h.writeWith(method, args, grant);
      expectRefused(response, 'GRANT_MISMATCH', grant);
      expect(response.error.message).toBe('The authorisation grant was issued for a different operation.');
    }
    expectUntouched(before);
  });

  it('is refused when the data is not exactly what was authorised, even by one character', () => {
    start();
    const before = h.fingerprint();
    const replaceAt = (index, value) => args.map((arg, i) => (i === index ? value : arg));
    const variants = [
      ...args.flatMap((value, index) => [replaceAt(index, `${value} `), replaceAt(index, flipFirstLetter(value))]),
      [...args, 'one more argument'],
      args.slice(0, -1),
      [...args].reverse().concat('x'),
    ];
    for (const variant of variants) {
      expect(variant).not.toEqual(args);
      // Authorised for the variant, submitted with the original data...
      const forVariant = h.grant(method, variant);
      const first = h.writeWith(method, args, forVariant);
      expectRefused(first, 'GRANT_MISMATCH', forVariant);
      expect(first.error.message).toBe('The authorisation grant was issued for different data.');
      // ...and authorised for the original data, submitted with the variant (when it has the same number of arguments).
      if (variant.length === args.length) {
        const forOriginal = h.grant(method, args);
        expectRefused(h.writeWith(method, variant, forOriginal), 'GRANT_MISMATCH', forOriginal);
      }
    }
    expectUntouched(before);
  });

  it('accepts a grant once and refuses it the second time', () => {
    start();
    const grant = h.grant(method, args);
    expect(h.writeWith(method, args, grant)).toMatchObject({ ok: true, data: { saved: true, revision: 1 } });
    const afterFirst = h.fingerprint();
    const replay = h.writeWith(method, args, grant);
    expectRefused(replay, 'GRANT_REPLAYED', grant);
    expect(replay.meta.revision).toBe(1);
    expectUntouched(afterFirst, SAVED_FILES);
    expect(h.stored().auditEvents).toHaveLength(1);
    // The same data under a new grant is a new authorisation, not a replay.
    const again = h.write(method, ...args);
    expect(again.ok ? null : again.error.code).not.toBe('GRANT_REPLAYED');
  });

  it('keeps the grant and the verification key out of responses, the audit trail and the store', () => {
    start();
    const grant = h.grant(method, args);
    const [, payload, signature] = grant.split('.');
    const response = h.writeWith(method, args, grant);
    expect(response.ok).toBe(true);
    const storeText = fs.readFileSync(h.file, 'utf8');
    for (const secret of [grant, payload, signature, h.publicKeyBase64]) {
      expect(JSON.stringify(response)).not.toContain(secret);
      expect(storeText).not.toContain(secret);
    }
    // Only the grant's identifier and expiry are kept, to refuse a replay. They are not shown to callers.
    const { jti, exp } = grantPayload(grant);
    expect(h.stored().usedGrants).toEqual([{ jti, exp }]);
    for (const view of [response, h.read('getAuditTrail', 'ALL'), h.read('getServiceHealth')]) {
      expect(JSON.stringify(view)).not.toContain(jti);
    }
  });

  it('saves nothing and does not use up the grant when the data fails validation', () => {
    start();
    const before = h.fingerprint();
    const invalid = INVALID_CALLS[method];
    const grant = h.grant(method, invalid.args);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const response = h.writeWith(method, invalid.args, grant);
      expectRefused(response, 'VALIDATION_FAILED', grant);
      expect(response.error.message).toBe(`Nothing was saved: ${invalid.problems.length} problem${invalid.problems.length === 1 ? '' : 's'} found.`);
      expect(response.error.details.errorCount).toBe(invalid.problems.length);
      expect(problemsOf(response.error.details.errors)).toEqual(invalid.problems);
      expect(response.meta).toMatchObject({ mode: 'test', revision: 0 });
    }
    expectUntouched(before);
    expect(h.stored().usedGrants).toEqual([]);
    expect(h.read('getAuditTrail', 'ALL').data.total).toBe(0);
  });

  it('is refused in test mode when the store is not a marked test store', () => {
    start({ marker: false });
    const before = h.fingerprint();
    const response = h.write(method, ...args);
    expectRefused(response, 'STORE_NOT_PERMITTED');
    expect(response.error.message).toBe('Test mode refuses to write to a store that is not a marked test store.');
    expectUntouched(before, ['fieldwork.json']);
  });

  it('answers with the store problem, and writes nothing, when the store cannot be trusted', () => {
    start();
    h.overwrite('{ not json');
    let before = h.fingerprint();
    expectRefused(h.write(method, ...args), 'DATA_UNREADABLE');
    expectUntouched(before);

    const invalid = freshSeed();
    invalid.projects[0].targetSample = -5;
    h.overwrite(invalid);
    before = h.fingerprint();
    expectRefused(h.write(method, ...args), 'DATA_INVALID');
    expectUntouched(before);

    fs.rmSync(h.file);
    expectRefused(h.write(method, ...args), 'DATA_NOT_INITIALISED');
    expect(h.files()).toEqual(['.quotapilot-test-store']);
  });
});

describe('who made a change', () => {
  it('is taken from the verified grant, never from the payload', () => {
    start();
    const claims = { actor: 'mallory', recordedBy: 'mallory', registeredBy: 'mallory', decidedBy: 'mallory', role: 'admin', approved: true, recordedAt: '2020-01-01T00:00:00Z' };
    const calls = [
      ['registerProject', registration()],
      ['recordSnapshot', SNAPSHOT],
      ['recordSoftLaunchReview', REVIEW],
      ['updateFieldworkStage', STAGE],
    ];
    // A payload that claims who made the change is refused field by field, even with a valid grant.
    const before = h.fingerprint();
    for (const [method, payload] of calls) {
      const refused = h.write(method, JSON.stringify({ ...payload, ...claims }));
      expect(refused.error.code).toBe('VALIDATION_FAILED');
      expect(problemsOf(refused.error.details.errors)).toEqual(Object.keys(claims).map((field) => [null, field, 'UNKNOWN_FIELD']));
      expect(JSON.stringify(refused)).not.toContain('mallory');
    }
    expectUntouched(before);

    // The same changes without the claims are saved under the operator the grant names.
    for (const [method, payload] of calls) {
      expect(h.write(method, JSON.stringify(payload))).toMatchObject({ ok: true, data: { saved: true, recordedBy: 'operator-1' } });
    }
    const text = fs.readFileSync(h.file, 'utf8');
    expect(text).not.toContain('mallory');
    expect(text).not.toContain('2020-01-01');
    const stored = h.stored();
    expect(stored.auditEvents.map((e) => e.actor)).toEqual(['operator-1', 'operator-1', 'operator-1', 'operator-1']);
    expect(stored.projects.find((p) => p.projectId === 'QP-2701')).toMatchObject({ registeredBy: 'operator-1', source: { recordedBy: 'operator-1' } });
    expect(stored.snapshots.at(-1)).toMatchObject({ snapshotId: 'QP-2601-S08', source: { kind: 'MANUAL', recordedBy: 'operator-1' } });
    expect(stored.softLaunchReviews[0].decidedBy).toBe('operator-1');
    expect(stored.projects.find((p) => p.projectId === 'QP-2607').stageHistory.at(-1)).toMatchObject({ stage: 'FULL_LAUNCH', recordedBy: 'operator-1' });
  });

  it('is the operator the grant was issued to', () => {
    start();
    const args = VALID_ARGS.recordSnapshot;
    const response = h.writeWith('recordSnapshot', args, h.grant('recordSnapshot', args, { actor: 'supervisor-7' }));
    expect(response.data.recordedBy).toBe('supervisor-7');
    expect(h.read('getAuditTrail', 'QP-2601').data.events[0].actor).toBe('supervisor-7');
    expect(h.stored().snapshots.at(-1).source.recordedBy).toBe('supervisor-7');
  });

  it('is never "preview": a preview needs no grant, names nobody and works on a read-only instance', () => {
    start({ writes: false });
    const before = h.fingerprint();
    expect(h.read('previewSnapshot', JSON.stringify(SNAPSHOT))).toMatchObject({ ok: true, data: { preview: true, saved: false, valid: true } });
    expect(h.read('previewProjectRegistration', JSON.stringify(registration()))).toMatchObject({ ok: true, data: { preview: true, saved: false, valid: true } });
    expect(h.read('previewCsvImport', 'project-snapshots', CSV_TEXT)).toMatchObject({ ok: true, data: { preview: true, saved: false, valid: true } });
    expectUntouched(before);
  });
});

describe('input that is not a usable payload', () => {
  it('is refused as INVALID_INPUT by mutations and previews alike, and saves nothing', () => {
    start();
    const before = h.fingerprint();
    const unusable = { '': 'A JSON payload is required.', '   ': 'A JSON payload is required.', '{ nope': 'The payload is not valid JSON.', '[1]': 'The payload must be a JSON object.', null: 'The payload must be a JSON object.', '"text"': 'The payload must be a JSON object.', 7: 'The payload must be a JSON object.' };
    for (const [text, message] of Object.entries(unusable)) {
      for (const method of ['registerProject', 'recordSnapshot', 'recordSoftLaunchReview', 'updateFieldworkStage']) {
        expect(h.write(method, text)).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT', message } });
      }
      for (const method of ['previewProjectRegistration', 'previewSnapshot']) {
        expect(h.read(method, text)).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT', message } });
      }
    }
    expectUntouched(before);
  });

  it('refuses an unknown CSV import type', () => {
    start();
    const before = h.fingerprint();
    const message = 'Unknown import type. Use one of: project-snapshots, quota-observations, vendor-allocations, vendor-observations, vendor-commitments.';
    for (const kind of ['everything', '', 'PROJECT-SNAPSHOTS', 'snapshots']) {
      expect(h.write('importCsv', kind, CSV_TEXT)).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT', message } });
      expect(h.read('previewCsvImport', kind, CSV_TEXT)).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT', message } });
      expect(h.read('getImportTemplate', kind)).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT', message } });
    }
    expectUntouched(before);
  });

  it('refuses a payload larger than 256 KB', () => {
    start();
    const before = h.fingerprint();
    const huge = JSON.stringify({ ...SNAPSHOT, note: 'x'.repeat(256 * 1024) });
    expect(h.write('recordSnapshot', huge)).toMatchObject({ ok: false, error: { code: 'PAYLOAD_TOO_LARGE', message: 'The payload is larger than 256 KB.' } });
    expect(h.read('previewSnapshot', huge)).toMatchObject({ ok: false, error: { code: 'PAYLOAD_TOO_LARGE' } });
    expect(h.write('registerProject', huge).error.code).toBe('PAYLOAD_TOO_LARGE');
    // A CSV file over the limit is a validation problem of the file, reported like any other.
    const bigFile = `${CSV_HEADER}\n${'QP-2602,2026-12-03T08:00:00Z,500,17\n'.repeat(9000)}`;
    const response = h.write('importCsv', 'project-snapshots', bigFile);
    expect(response.error.code).toBe('VALIDATION_FAILED');
    expect(problemsOf(response.error.details.errors)).toEqual([[null, null, 'FILE_TOO_LARGE']]);
    expectUntouched(before);
  });
});

describe('the audit trail', () => {
  /** One accepted call of each mutation, in a fixed order. */
  const runAll = () => {
    const order = ['registerProject', 'recordSnapshot', 'importCsv', 'recordSoftLaunchReview', 'updateFieldworkStage'];
    return order.map((method) => ({ method, response: h.write(method, ...VALID_ARGS[method]) }));
  };

  it('is empty for the seeded workspace', () => {
    start();
    expect(h.read('getAuditTrail', 'ALL').data).toMatchObject({ scope: 'ALL', total: 0, events: [] });
    expect(h.read('getAuditTrail', 'QP-2601').data).toMatchObject({ scope: 'QP-2601', total: 0, events: [] });
  });

  it('records every accepted change once, in order, with who, what and when', () => {
    start();
    const earliest = Date.now();
    const calls = runAll();
    const latest = Date.now();
    expect(calls.map((c) => c.response.ok)).toEqual([true, true, true, true, true]);
    const stored = h.stored();
    expect(stored.revision).toBe(5);
    expect(stored.auditEvents.map((e) => [e.seq, e.operation, e.actor, e.mode, e.rulesVersion, e.projectIds])).toEqual([
      [1, 'registerProject', 'operator-1', 'test', RULES.version, ['QP-2701']],
      [2, 'recordSnapshot', 'operator-1', 'test', RULES.version, ['QP-2601']],
      [3, 'importCsv', 'operator-1', 'test', RULES.version, ['QP-2602']],
      [4, 'recordSoftLaunchReview', 'operator-1', 'test', RULES.version, ['QP-2607']],
      [5, 'updateFieldworkStage', 'operator-1', 'test', RULES.version, ['QP-2607']],
    ]);
    stored.auditEvents.forEach((event, index) => {
      const { data } = calls[index].response;
      expect(event.eventId).toMatch(/^evt_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
      expect(event.requestId).toMatch(/^req_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
      expect([event.eventId, event.requestId, event.occurredAt]).toEqual([data.eventId, data.requestId, data.recordedAt]);
      expect(data.revision).toBe(index + 1);
      expect(Date.parse(event.occurredAt)).toBeGreaterThanOrEqual(earliest);
      expect(Date.parse(event.occurredAt)).toBeLessThanOrEqual(latest);
      expect(event.summary.counts).toEqual(data.counts);
    });
    expect(new Set(stored.auditEvents.map((e) => e.eventId)).size).toBe(5);
    expect(new Set(stored.usedGrants.map((g) => g.jti)).size).toBe(5);
    // Only the CSV import carries an import ID, and it is the one the caller was given.
    expect(stored.auditEvents.map((e) => e.importId)).toEqual([null, null, calls[2].response.data.importId, null, null]);
    expect(calls[2].response.data.importId).toMatch(/^imp_[0-9a-f]{32}$/);
    // What changed is summarised with the IDs created and the before/after of what was updated.
    expect(stored.auditEvents[0].summary.created).toEqual({ projects: { count: 1, ids: ['QP-2701'] } });
    expect(stored.auditEvents[1].summary).toMatchObject({ created: { snapshots: { count: 1, ids: ['QP-2601-S08'] } }, snapshotAt: '2026-12-03T08:30:00Z' });
    expect(stored.auditEvents[2].summary.created).toEqual({ snapshots: { count: 1, ids: ['QP-2602-S10'] } });
    expect(stored.auditEvents[3].summary.created).toEqual({ softLaunchReviews: { count: 1, ids: ['SLR-0001'] } });
    expect(stored.auditEvents[4].summary.updated).toEqual([{
      collection: 'projects', id: 'QP-2607',
      before: { fieldworkStage: 'SOFT_LAUNCH', fullLaunchAt: null, closedAt: null },
      after: { fieldworkStage: 'FULL_LAUNCH', fullLaunchAt: '2026-12-03T08:00:00Z', closedAt: null },
    }]);
    expect(h.files()).toEqual(SAVED_FILES);
  });

  it('chains each event to the one before it', () => {
    start();
    runAll();
    const events = h.stored().auditEvents;
    expect(events[0].prevHash).toBe('0'.repeat(64));
    events.forEach((event, index) => {
      expect(event.hash).toMatch(/^[0-9a-f]{64}$/);
      if (index > 0) expect(event.prevHash).toBe(events[index - 1].hash);
    });
    expect(new Set(events.map((e) => e.hash)).size).toBe(5);
    expect(storeModule.auditChainProblems(events)).toEqual([]);
    expect(storeModule.validateStoreDocument(h.stored())).toEqual([]);
  });

  it('is listed newest first, for the workspace or for one project', () => {
    start();
    runAll();
    const all = h.read('getAuditTrail', 'ALL').data;
    expect(all).toMatchObject({ scope: 'ALL', total: 5 });
    expect(all.events.map((e) => [e.seq, e.operation])).toEqual([
      [5, 'updateFieldworkStage'], [4, 'recordSoftLaunchReview'], [3, 'importCsv'], [2, 'recordSnapshot'], [1, 'registerProject'],
    ]);
    for (const event of all.events) {
      expect(Object.keys(event).sort()).toEqual(['actor', 'counts', 'eventId', 'eventType', 'importId', 'mode', 'occurredAt', 'operation', 'projectIds', 'requestId', 'rulesVersion', 'seq', 'summary']);
      expect(event.actor).toBe('operator-1');
    }
    expect(all.note).toMatch(/not an externally anchored, tamper-proof audit system/);
    expect(h.read('getAuditTrail', ' all ').data.total).toBe(5);

    const byProject = (projectId) => h.read('getAuditTrail', projectId).data;
    expect(byProject('QP-2607')).toMatchObject({ scope: 'QP-2607', total: 2 });
    expect(byProject('QP-2607').events.map((e) => e.operation)).toEqual(['updateFieldworkStage', 'recordSoftLaunchReview']);
    expect(byProject('qp-2601').events.map((e) => e.operation)).toEqual(['recordSnapshot']);
    expect(byProject('QP-2602').events.map((e) => e.operation)).toEqual(['importCsv']);
    expect(byProject('QP-2701').events.map((e) => e.operation)).toEqual(['registerProject']);
    expect(byProject('QP-2603')).toMatchObject({ scope: 'QP-2603', total: 0, events: [] });
    expect(h.read('getAuditTrail', 'QP-9999')).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    for (const bad of ['', 'everything', 42, null, undefined]) {
      expect(h.read('getAuditTrail', bad)).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
    }
  });

  it('does not list refused or failed attempts', () => {
    start();
    h.write('recordSnapshot', ...VALID_ARGS.recordSnapshot);
    for (const method of WRITE_METHODS) {
      expect(h.write(method, ...INVALID_CALLS[method].args).error.code).toBe('VALIDATION_FAILED');
      expect(h.writeWith(method, VALID_ARGS[method], 'let me in').error.code).toBe('GRANT_INVALID');
      expect(JSON.parse(FieldworkOperations[method](...VALID_ARGS[method])).error.code).toBe('GRANT_REQUIRED');
    }
    expect(h.read('getAuditTrail', 'ALL').data.total).toBe(1);
    expect(h.stored()).toMatchObject({ revision: 1 });
    expect(h.stored().usedGrants).toHaveLength(1);
  });

  it('a history edited outside the application is neither served nor added to', () => {
    start();
    h.write('recordSnapshot', ...VALID_ARGS.recordSnapshot);
    h.write('recordSoftLaunchReview', ...VALID_ARGS.recordSoftLaunchReview);
    const edited = h.stored();
    edited.auditEvents[0].actor = 'someone-else';
    h.overwrite(edited);
    const before = h.fingerprint();
    expect(h.read('getAuditTrail', 'ALL')).toMatchObject({ ok: false, error: { code: 'DATA_INVALID' } });
    expect(h.read('listProjects')).toMatchObject({ ok: false, error: { code: 'DATA_INVALID' } });
    for (const method of WRITE_METHODS) expectRefused(h.write(method, ...VALID_ARGS[method]), 'DATA_INVALID');
    expectUntouched(before, SAVED_FILES);
  });
});

describe('preview and commit', () => {
  const PREVIEWS = [
    ['previewProjectRegistration', 'registerProject', VALID_ARGS.registerProject],
    ['previewSnapshot', 'recordSnapshot', VALID_ARGS.recordSnapshot],
    ['previewCsvImport', 'importCsv', VALID_ARGS.importCsv],
  ];
  const INVALID_PREVIEWS = [
    ['previewProjectRegistration', 'registerProject'],
    ['previewSnapshot', 'recordSnapshot'],
    ['previewCsvImport', 'importCsv'],
  ];

  it.each(PREVIEWS)('%s reports exactly what %s then saves', (previewMethod, writeMethod, args) => {
    start();
    const before = h.fingerprint();
    const preview = h.read(previewMethod, ...args);
    expect(preview).toMatchObject({ ok: true, data: { preview: true, saved: false, valid: true, errorCount: 0, changesNothing: false }, meta: { revision: 0 } });
    expect(preview.data).not.toHaveProperty('eventId');
    expect(preview.data).not.toHaveProperty('recordedBy');
    expect(preview.data.impact).toHaveLength(1);
    // Previewing again gives the same answer and still changes nothing.
    expect(h.read(previewMethod, ...args)).toEqual(preview);
    expectUntouched(before);

    const committed = h.write(writeMethod, ...args);
    expect(committed).toMatchObject({ ok: true, data: { saved: true }, meta: { revision: 1 } });
    expect(committed.data).not.toHaveProperty('preview');
    expect(omit(committed.data, ['saved', 'eventId', 'recordedAt', 'recordedBy', 'requestId', 'revision'])).toEqual(omit(preview.data, ['preview', 'saved']));
  });

  it.each(INVALID_PREVIEWS)('%s reports exactly the problems %s then refuses', (previewMethod, writeMethod) => {
    start();
    const before = h.fingerprint();
    const { args, problems } = INVALID_CALLS[writeMethod];
    const preview = h.read(previewMethod, ...args);
    expect(preview).toMatchObject({ ok: true, data: { preview: true, saved: false, valid: false, errorCount: problems.length, impact: [] } });
    expect(problemsOf(preview.data.errors)).toEqual(problems);
    const refused = h.write(writeMethod, ...args);
    expect(refused.error.code).toBe('VALIDATION_FAILED');
    expect(refused.error.details).toEqual({ errors: preview.data.errors, warnings: preview.data.warnings, errorCount: preview.data.errorCount });
    expectUntouched(before);
  });

  it('shows the figures a snapshot would produce, and the saved snapshot produces them', () => {
    start();
    const expected = {
      projectId: 'QP-2601',
      before: { netValidCompletes: 635, remainingSample: 365, completionPct: 63.5, rejectionRatePct: 3.1, requiredPerDay: 57.6, observedPerDay: 91.3, projectedShortfall: 0, freshnessStatus: 'FRESH', latestSnapshotAt: '2026-12-03T08:00:00Z', riskLevel: 'ON_TRACK' },
      after: { netValidCompletes: 641, remainingSample: 359, completionPct: 64.1, rejectionRatePct: 3.2, requiredPerDay: 56.7, observedPerDay: 92.5, projectedShortfall: 0, freshnessStatus: 'FRESH', latestSnapshotAt: '2026-12-03T08:30:00Z', riskLevel: 'ON_TRACK' },
    };
    const preview = h.read('previewSnapshot', JSON.stringify(SNAPSHOT)).data;
    expect(preview.counts).toEqual({ ...NO_COUNTS, created: 1 });
    expect(preview.created.snapshots).toEqual(['QP-2601-S08']);
    expect(preview.impact).toHaveLength(1);
    expect(preview.impact[0]).toMatchObject(expected);
    // Until it is saved, every other view still shows the stored figures.
    expect(h.read('getProjectPerformance', 'QP-2601').data.observed).toMatchObject({ netValidCompletes: 635, remainingSample: 365 });

    const committed = h.write('recordSnapshot', JSON.stringify(SNAPSHOT)).data;
    expect(committed.created.snapshots).toEqual(['QP-2601-S08']);
    expect(committed.impact[0]).toMatchObject(expected);
    const performance = h.read('getProjectPerformance', 'QP-2601').data;
    expect(performance.observed).toMatchObject({ grossCompletes: 662, rejectedCompletes: 21, netValidCompletes: 641, remainingSample: 359, completionPct: 64.1, rejectionRatePct: 3.2 });
    expect(performance.pace).toMatchObject({ requiredPerDay: 56.7, observedPerDay: 92.5 });
    const listed = h.read('listProjects').data.projects.find((p) => p.projectId === 'QP-2601');
    expect(listed).toMatchObject({ netValidCompletes: 641, remainingSample: 359, completionPct: 64.1, latestSnapshotAt: '2026-12-03T08:30:00Z', riskLevel: 'ON_TRACK' });
    expect(h.read('getPortfolioOverview').data.sample).toMatchObject({ totalTargetSample: 5300, netValidCompletes: 3031, outstandingSample: 2269 });
  });

  it('shows a fall in net valid completes when rejections are confirmed', () => {
    start();
    // Gross rises by 2 while confirmed rejections rise by 10: net valid falls from 635 to 627.
    const payload = JSON.stringify({ projectId: 'QP-2601', snapshotAt: '2026-12-03T08:30:00Z', grossCompletes: 657, rejectedCompletes: 30 });
    const preview = h.read('previewSnapshot', payload).data;
    expect(preview).toMatchObject({ valid: true, errorCount: 0 });
    expect(preview.impact[0].before.netValidCompletes).toBe(635);
    expect(preview.impact[0].after).toMatchObject({ netValidCompletes: 627, remainingSample: 373 });
    expect(h.write('recordSnapshot', payload).ok).toBe(true);
    const history = h.read('getProjectSnapshots', 'QP-2601').data;
    expect(history.snapshots.at(-1)).toMatchObject({ snapshotId: 'QP-2601-S08', netValidCompletes: 627, netChangeSincePrevious: -8, grossChangeSincePrevious: 2, rejectedChangeSincePrevious: 10 });
  });
});

describe('history through the service', () => {
  it('keeps the source observation time apart from the time it was recorded', () => {
    start();
    const earliest = Date.now();
    const response = h.write('recordSnapshot', JSON.stringify(SNAPSHOT));
    const latest = Date.now();
    const stored = h.stored().snapshots.at(-1);
    expect(stored.snapshotAt).toBe('2026-12-03T08:30:00Z');
    expect(stored.recordedAt).toBe(response.data.recordedAt);
    expect(stored.recordedAt).not.toBe(stored.snapshotAt);
    expect(Date.parse(stored.recordedAt)).toBeGreaterThanOrEqual(earliest);
    expect(Date.parse(stored.recordedAt)).toBeLessThanOrEqual(latest);
    const row = h.read('getProjectSnapshots', 'QP-2601').data.snapshots.at(-1);
    expect(row).toMatchObject({ snapshotId: 'QP-2601-S08', snapshotAt: '2026-12-03T08:30:00Z', recordedAt: response.data.recordedAt, sourceKind: 'MANUAL', importId: null, status: 'ACTIVE' });
  });

  it('keeps a corrected snapshot in the history and calculates from the correction only', () => {
    start();
    h.write('recordSnapshot', JSON.stringify(SNAPSHOT));
    const correction = h.write('recordSnapshot', JSON.stringify({ ...SNAPSHOT, grossCompletes: 663, correctsSnapshotId: 'QP-2601-S08' }));
    expect(correction).toMatchObject({ ok: true, data: { counts: { ...NO_COUNTS, corrected: 1 }, created: { snapshots: ['QP-2601-S09'] } } });
    expect(correction.data.impact[0].before.netValidCompletes).toBe(641);
    expect(correction.data.impact[0].after.netValidCompletes).toBe(642);
    const history = h.read('getProjectSnapshots', 'QP-2601').data;
    expect(history).toMatchObject({ total: 9, currentTotal: 8, countingConvention: 'CUMULATIVE' });
    expect(history.snapshots.slice(-2).map((s) => [s.snapshotId, s.status, s.grossCompletes, s.corrects, s.supersededBy])).toEqual([
      ['QP-2601-S08', 'SUPERSEDED', 662, null, 'QP-2601-S09'],
      ['QP-2601-S09', 'ACTIVE', 663, 'QP-2601-S08', null],
    ]);
    expect(h.read('getProjectPerformance', 'QP-2601').data.observed).toMatchObject({ grossCompletes: 663, netValidCompletes: 642 });
    expect(h.read('getAuditTrail', 'QP-2601').data.events[0].summary).toMatchObject({ correctsSnapshotId: 'QP-2601-S08', superseded: [{ collection: 'snapshots', id: 'QP-2601-S08' }] });
  });

  it('refuses a different observation for a time that already has one, unless it is sent as a correction', () => {
    start();
    const before = h.fingerprint();
    const response = h.write('recordSnapshot', JSON.stringify({ projectId: 'QP-2601', snapshotAt: '2026-12-03T08:00:00Z', grossCompletes: 656, rejectedCompletes: 20 }));
    expect(response.error.code).toBe('VALIDATION_FAILED');
    expect(problemsOf(response.error.details.errors)).toEqual([[null, 'snapshotAt', 'CONFLICT']]);
    expectUntouched(before);
  });

  it('re-sending something already stored adds no business record', () => {
    start();
    h.write('recordSnapshot', JSON.stringify(SNAPSHOT));
    h.write('registerProject', JSON.stringify(registration()));
    const bookkeeping = ['revision', 'auditEvents', 'usedGrants'];
    const first = omit(h.stored(), bookkeeping);
    expect(Object.keys(first)).toEqual(expect.arrayContaining(['projects', 'snapshots', 'quotaObservations', 'vendors', 'allocations', 'vendorObservations', 'commitments', 'softLaunchReviews', 'imports']));
    const again = h.write('recordSnapshot', JSON.stringify(SNAPSHOT));
    expect(again).toMatchObject({ ok: true, data: { changesNothing: true, counts: { ...NO_COUNTS, unchanged: 1 }, projectIds: ['QP-2601'] } });
    // The project is named, and its figures are the same before and after.
    expect(again.data.impact.map((entry) => entry.projectId)).toEqual(['QP-2601']);
    expect(again.data.impact[0].after).toEqual(again.data.impact[0].before);
    expect(h.stored().auditEvents.at(-1)).toMatchObject({ operation: 'recordSnapshot', projectIds: ['QP-2601'] });
    const reregistered = h.write('registerProject', JSON.stringify(registration()));
    expect(reregistered).toMatchObject({ ok: true, data: { changesNothing: true, counts: { ...NO_COUNTS, unchanged: 1 } } });
    expect(omit(h.stored(), bookkeeping)).toEqual(first);
  });
});

describe('CSV import through the service', () => {
  const THREE_ROWS = `${CSV_HEADER}\nQP-2602,2026-12-03T08:00:00Z,500,17\nQP-2602,2026-12-03T08:30:00Z,505,17\nQP-2601,2026-12-03T08:30:00Z,662,21\n`;

  it('saves a whole file as one batch, one audit event and one import record', () => {
    start();
    const response = h.write('importCsv', 'project-snapshots', THREE_ROWS);
    expect(response).toMatchObject({
      ok: true,
      data: {
        saved: true, kind: 'project-snapshots', rowCount: 3, alreadyImported: null, counts: { ...NO_COUNTS, created: 3 },
        projectIds: ['QP-2601', 'QP-2602'], created: { snapshots: ['QP-2602-S10', 'QP-2602-S11', 'QP-2601-S08'] }, revision: 1,
      },
    });
    expect(response.data.impact.map((i) => [i.projectId, i.before.netValidCompletes, i.after.netValidCompletes])).toEqual([['QP-2601', 635, 641], ['QP-2602', 475, 488]]);
    const stored = h.stored();
    expect(stored.snapshots).toHaveLength(55);
    expect(stored.auditEvents).toHaveLength(1);
    expect(stored.imports).toEqual([{
      importId: response.data.importId, kind: 'project-snapshots', rowCount: 3, counts: { ...NO_COUNTS, created: 3 }, projectIds: ['QP-2601', 'QP-2602'],
      importedAt: response.data.recordedAt, importedBy: 'operator-1', requestId: response.data.requestId,
    }]);
    // A count the file does not carry stays unknown; it is not stored as zero.
    expect(stored.snapshots.at(-1)).toMatchObject({
      snapshotId: 'QP-2601-S08', starts: null, terminates: null, dropouts: null, medianLoiMinutes: null, grossCompletes: 662, rejectedCompletes: 21,
      source: { kind: 'CSV', importId: response.data.importId, recordedBy: 'operator-1' },
    });
    expect(h.read('getServiceHealth').data.dataset).toMatchObject({ snapshotCount: 55, importCount: 1, auditEventCount: 1, revision: 1 });
  });

  it('saves nothing at all when any row is wrong, and names the row and column', () => {
    start();
    const before = h.fingerprint();
    const { args, problems } = INVALID_CALLS.importCsv;
    const response = h.write('importCsv', ...args);
    expect(response.error.code).toBe('VALIDATION_FAILED');
    expect(problemsOf(response.error.details.errors)).toEqual(problems);
    expect(response.error.details.errors[0].message).toBe('Project QP-9999 is not registered. Register it before recording observations.');
    expectUntouched(before);
    // The valid first row was not saved either.
    expect(h.read('getProjectSnapshots', 'QP-2602').data.total).toBe(9);
    expect(h.read('getServiceHealth').data.dataset).toMatchObject({ snapshotCount: 52, importCount: 0 });
  });

  it('recognises a file that was already imported and adds nothing', () => {
    start();
    const first = h.write('importCsv', 'project-snapshots', THREE_ROWS);
    const businessData = omit(h.stored(), ['revision', 'auditEvents', 'usedGrants']);
    const preview = h.read('previewCsvImport', 'project-snapshots', THREE_ROWS).data;
    const second = h.write('importCsv', 'project-snapshots', THREE_ROWS);
    const alreadyImported = { importedAt: first.data.recordedAt, importedBy: 'operator-1', counts: { ...NO_COUNTS, created: 3 } };
    const projects = first.data.projectIds;
    expect(projects).toEqual(['QP-2601', 'QP-2602']);
    expect(first.data.eventType).toBe('CHANGE');
    expect(preview).toMatchObject({ valid: true, importId: first.data.importId, changesNothing: true, eventType: 'REPLAY', counts: NO_COUNTS, alreadyImported, projectIds: projects });
    expect(second).toMatchObject({ ok: true, data: { importId: first.data.importId, changesNothing: true, eventType: 'REPLAY', counts: NO_COUNTS, alreadyImported, projectIds: projects } });
    // The projects of the original import are named, with figures that are the same before and after.
    for (const answer of [preview, second.data]) {
      expect(answer.impact.map((entry) => entry.projectId)).toEqual(projects);
      for (const entry of answer.impact) expect(entry.after).toEqual(entry.before);
    }
    // No business record and no second import record.
    expect(omit(h.stored(), ['revision', 'auditEvents', 'usedGrants'])).toEqual(businessData);
    expect(h.stored().imports).toHaveLength(1);
    expect(h.read('getProjectSnapshots', 'QP-2602').data.total).toBe(11);

    // One event per attempt: the import as a CHANGE, the repeat as a REPLAY of that import.
    const events = h.stored().auditEvents;
    expect(events.map((e) => [e.operation, e.eventType, e.importId])).toEqual([
      ['importCsv', 'CHANGE', first.data.importId],
      ['importCsv', 'REPLAY', first.data.importId],
    ]);
    expect(events[1]).toMatchObject({ projectIds: projects, summary: { replayOf: { importId: first.data.importId, importedBy: 'operator-1', importedAt: first.data.recordedAt } } });
    // The repeat therefore shows in each project's change history, labelled as a repeat.
    expect(h.read('getAuditTrail', 'QP-2602').data.events.map((e) => e.eventType)).toEqual(['REPLAY', 'CHANGE']);

    // A third attempt answers exactly as the second did, apart from its own event and request IDs.
    const third = h.write('importCsv', 'project-snapshots', THREE_ROWS);
    const stable = (data) => omit(data, ['eventId', 'requestId', 'recordedAt', 'revision']);
    expect(stable(third.data)).toEqual(stable(second.data));
    expect(h.stored().imports).toHaveLength(1);
  });

  it('gives the same file the same import ID under each template, and different files different IDs', () => {
    start();
    const id = (kind, text) => h.read('previewCsvImport', kind, text).data.importId;
    expect(id('project-snapshots', THREE_ROWS)).toBe(id('project-snapshots', THREE_ROWS));
    expect(id('project-snapshots', THREE_ROWS)).not.toBe(id('project-snapshots', CSV_TEXT));
    expect(id('project-snapshots', CSV_TEXT)).not.toBe(id('vendor-observations', CSV_TEXT));
  });

  it('serves a template for every grain whose example file has the right columns', () => {
    start();
    const before = h.fingerprint();
    const listed = h.read('listImportTemplates').data;
    expect(listed.templates.map((t) => t.kind)).toEqual(['project-snapshots', 'quota-observations', 'vendor-allocations', 'vendor-observations', 'vendor-commitments']);
    expect(listed.limits).toEqual({ maxBytes: 256 * 1024, maxRows: expect.any(Number) });
    for (const { kind, fileName, columns } of listed.templates) {
      const template = h.read('getImportTemplate', kind).data;
      expect(template).toMatchObject({ kind, fileName });
      expect(template.csv.split(/\r?\n/)[0]).toBe(columns.map((c) => c.name).join(','));
      // The example rows use placeholder project IDs, so the only problems are that those projects are not registered:
      // nothing is wrong with the header, the columns or the values.
      const preview = h.read('previewCsvImport', kind, template.csv).data;
      expect(preview.rowCount).toBeGreaterThan(0);
      expect(preview.errors.length).toBeGreaterThan(0);
      for (const problem of preview.errors) {
        expect([problem.field, problem.code]).toEqual(['project_id', 'UNKNOWN_PROJECT']);
        expect(problem.row).toBeGreaterThanOrEqual(2);
      }
    }
    expectUntouched(before);
  });
});

describe('clock modes', () => {
  it('demo mode is fixed at the dataset reference time and cannot be moved', () => {
    for (const mode of [null, 'demo']) {
      start({ mode });
      process.env.QUOTAPILOT_TEST_NOW = '2026-12-10T00:00:00Z';
      const health = h.read('getServiceHealth');
      expect(health.meta).toMatchObject({ mode: 'demo', storeKind: 'DEMO_WORKSPACE', clockMode: 'DEMO_REFERENCE_TIME', referenceTime: REFERENCE_TIME });
      expect(health.data).toMatchObject({ mode: 'demo', clock: { mode: 'DEMO_REFERENCE_TIME', referenceTime: REFERENCE_TIME, fixed: true } });
      expect(h.read('getPortfolioOverview').data).toMatchObject({ referenceTime: REFERENCE_TIME, freshness: { counts: { FRESH: 6, OVERDUE: 0, STALE: 1, NO_DATA: 0 } } });
      expect(h.read('getRegistrationOptions').data.clock).toEqual({ mode: 'DEMO_REFERENCE_TIME', referenceTime: REFERENCE_TIME });
      h.cleanup();
      h = null;
    }
  });

  it('test mode uses the dataset reference time unless a time is injected', () => {
    start();
    const health = h.read('getServiceHealth');
    expect(health.meta).toMatchObject({ mode: 'test', storeKind: 'TEST_STORE', clockMode: 'TEST_CLOCK', referenceTime: REFERENCE_TIME });
    expect(health.data.clock).toEqual({ mode: 'TEST_CLOCK', referenceTime: REFERENCE_TIME, fixed: true });
    expect(h.read('getProjectPerformance', 'QP-2601').data.schedule).toMatchObject({ remainingHours: 152, deadlinePassed: false });

    process.env.QUOTAPILOT_TEST_NOW = '2026-12-04T09:00:00Z';
    expect(h.read('getServiceHealth').data.clock).toEqual({ mode: 'TEST_CLOCK', referenceTime: '2026-12-04T09:00:00Z', fixed: true });
    expect(h.read('getProjectPerformance', 'QP-2601').data.schedule).toMatchObject({ remainingHours: 128, deadlinePassed: false });

    // A week on, nothing has reported recently and one deadline after another has passed: no project is on track.
    process.env.QUOTAPILOT_TEST_NOW = '2026-12-10T00:00:00Z';
    const overview = h.read('getPortfolioOverview');
    expect(overview.meta.referenceTime).toBe('2026-12-10T00:00:00Z');
    expect(overview.data.freshness.counts).toEqual({ FRESH: 0, OVERDUE: 0, STALE: 7, NO_DATA: 0 });
    expect(overview.data.riskDistribution.find((r) => r.level === 'ON_TRACK').count).toBe(0);
    expect(h.read('getProjectPerformance', 'QP-2601').data).toMatchObject({ schedule: { remainingHours: 0, deadlinePassed: true }, freshness: { status: 'STALE' } });
  });

  it('refuses to guess when the injected test time is not a UTC timestamp', () => {
    start();
    const before = h.fingerprint();
    for (const bad of ['tomorrow', '2026-12-10', '2026-12-10T00:00:00', '2026-12-10T00:00:00+01:00', '1796256000000']) {
      process.env.QUOTAPILOT_TEST_NOW = bad;
      const response = h.read('getServiceHealth');
      expect(response, bad).toMatchObject({ ok: false, error: { code: 'INVALID_TIMESTAMP', message: 'QUOTAPILOT_TEST_NOW must be an ISO 8601 UTC timestamp ending in Z.' } });
      expect(response.meta).toMatchObject({ clockMode: null, referenceTime: null });
      expect(h.read('listProjects').error.code).toBe('INVALID_TIMESTAMP');
      expect(h.read('previewSnapshot', JSON.stringify(SNAPSHOT)).error.code).toBe('INVALID_TIMESTAMP');
      expectRefused(h.write('recordSnapshot', JSON.stringify(SNAPSHOT)), 'INVALID_TIMESTAMP');
    }
    expectUntouched(before);
  });

  it('operational mode follows the system clock and ignores both the injected time and the dataset reference time', () => {
    start({ mode: 'operational', marker: false });
    process.env.QUOTAPILOT_TEST_NOW = '2031-01-01T00:00:00Z';
    const earliest = Date.now();
    const health = h.read('getServiceHealth');
    const latest = Date.now();
    expect(health.meta).toMatchObject({ mode: 'operational', storeKind: 'OPERATIONAL_STORE', clockMode: 'SYSTEM' });
    expect(health.data).toMatchObject({ mode: 'operational', clock: { mode: 'SYSTEM', fixed: false, referenceTime: health.meta.referenceTime } });
    expect(Date.parse(health.meta.referenceTime)).toBeGreaterThanOrEqual(earliest);
    expect(Date.parse(health.meta.referenceTime)).toBeLessThanOrEqual(latest);
    // The stored document still carries its own reference time; it is simply not the clock.
    expect(h.stored().referenceTime).toBe(REFERENCE_TIME);
    const overview = h.read('getPortfolioOverview');
    expect(Date.parse(overview.data.referenceTime)).toBeGreaterThanOrEqual(latest);
    expect(Date.parse(overview.data.referenceTime)).toBeLessThanOrEqual(Date.now());
  });

  it('refuses a runtime mode it does not know, for reads, previews and changes', () => {
    start();
    const before = h.fingerprint();
    for (const mode of ['staging', 'production', 'live']) {
      process.env.QUOTAPILOT_MODE = mode;
      const expected = { ok: false, error: { code: 'MODE_INVALID', message: 'QUOTAPILOT_MODE must be demo, test or operational.' } };
      expect(h.read('getServiceHealth')).toMatchObject(expected);
      expect(h.read('previewSnapshot', JSON.stringify(SNAPSHOT))).toMatchObject(expected);
      for (const method of WRITE_METHODS) expect(h.write(method, ...VALID_ARGS[method])).toMatchObject(expected);
    }
    expectUntouched(before);
  });

  it('judges "in the future" against the clock of the mode', () => {
    start();
    const later = JSON.stringify({ projectId: 'QP-2602', snapshotAt: '2026-12-05T10:00:00Z', grossCompletes: 600, rejectedCompletes: 17 });
    const refused = h.write('recordSnapshot', later);
    expect(refused.error.code).toBe('VALIDATION_FAILED');
    expect(refused.error.details.errors).toEqual([{
      row: null, field: 'snapshotAt', code: 'IN_THE_FUTURE',
      message: "snapshotAt is later than the service's current time (2026-12-03T09:00:00Z). It must be a time that has already been observed. This workspace runs on a fixed reference clock.",
    }]);
    expect(h.read('previewSnapshot', later).data).toMatchObject({ valid: false, errorCount: 1 });

    process.env.QUOTAPILOT_TEST_NOW = '2026-12-10T00:00:00Z';
    expect(h.read('previewSnapshot', later).data).toMatchObject({ valid: true, errorCount: 0 });
    const accepted = h.write('recordSnapshot', later);
    expect(accepted).toMatchObject({ ok: true, data: { saved: true, created: { snapshots: ['QP-2602-S10'] } }, meta: { clockMode: 'TEST_CLOCK', referenceTime: '2026-12-10T00:00:00Z' } });
  });

  it('records ingestion time and checks grants on the real clock, however far the reference clock is moved', () => {
    start();
    process.env.QUOTAPILOT_TEST_NOW = '2031-06-01T00:00:00Z';
    const earliest = Date.now();
    const response = h.write('recordSnapshot', JSON.stringify(SNAPSHOT));
    const latest = Date.now();
    expect(response).toMatchObject({ ok: true, data: { saved: true }, meta: { referenceTime: '2031-06-01T00:00:00Z' } });
    expect(Date.parse(response.data.recordedAt)).toBeGreaterThanOrEqual(earliest);
    expect(Date.parse(response.data.recordedAt)).toBeLessThanOrEqual(latest);
    expect(h.stored().snapshots.at(-1)).toMatchObject({ snapshotAt: '2026-12-03T08:30:00Z', recordedAt: response.data.recordedAt });
    expect(h.stored().auditEvents[0].occurredAt).toBe(response.data.recordedAt);
  });
});

describe('an operational workspace', () => {
  const liveRegistration = (now, overrides = {}) => ({
    projectId: 'QP-3001', projectName: 'Commuter Habits Tracker', clientName: 'Transit Insight', market: 'United Kingdom', marketCode: 'GB',
    fieldworkStage: 'FULL_LAUNCH', targetSample: 200, expectedIncidencePct: 40, expectedLoiMinutes: 8, currency: 'GBP',
    startAt: iso(now - 48 * 3600 * 1000), fullLaunchAt: iso(now - 48 * 3600 * 1000), deadlineAt: iso(now + 240 * 3600 * 1000), timezone: 'Europe/London',
    ...overrides,
  });

  it('starts empty, with unknown figures rather than zeros, and no demonstration projects', () => {
    start({ mode: 'operational', marker: false, seed: false });
    const health = h.read('getServiceHealth').data;
    expect(health.dataset).toMatchObject({
      datasetId: 'quotapilot-operational', source: 'EMPTY', storeKind: 'OPERATIONAL_STORE', seed: null, revision: 0, projectCount: 0, snapshotCount: 0,
      quotaObservationCount: 0, vendorCount: 0, vendorObservationCount: 0, importCount: 0, auditEventCount: 0,
    });
    expect(h.read('listProjects').data).toEqual({ projects: [], total: 0 });
    const overview = h.read('getPortfolioOverview').data;
    expect(overview).toMatchObject({ projectCount: 0, activeProjectCount: 0, completedProjectCount: 0, needsAttentionCount: 0, nextDeadlines: [] });
    expect(overview.sample).toMatchObject({ totalTargetSample: 0, netValidCompletes: 0, outstandingSample: 0, completionPct: null });
    expect(overview.sample.stale).toMatchObject({ projectCount: 0, shareOfTargetPct: null, shareOfNetValidPct: null, shareOfOutstandingPct: null });
    expect(overview.freshness).toMatchObject({ latestSnapshotAt: null, oldestActiveSnapshotAt: null });
    expect(overview.riskDistribution.every((r) => r.count === 0)).toBe(true);
    expect(h.read('getAuditTrail', 'ALL').data).toMatchObject({ total: 0, events: [] });
    expect(h.read('getProjectDetails', 'QP-2601').error.code).toBe('NOT_FOUND');
    // Reading an empty workspace creates nothing.
    expect(h.files()).toEqual([]);
  });

  it('is created by its first accepted change and judged against the system clock', () => {
    start({ mode: 'operational', marker: false, seed: false });
    const now = Date.now();
    const registered = h.write('registerProject', JSON.stringify(liveRegistration(now)));
    expect(registered).toMatchObject({ ok: true, data: { saved: true, revision: 1, created: { projects: ['QP-3001'] } }, meta: { mode: 'operational', storeKind: 'OPERATIONAL_STORE', clockMode: 'SYSTEM', revision: 1 } });
    expect(h.files()).toEqual(['fieldwork.json']);
    expect(h.read('getServiceHealth').data.dataset).toMatchObject({ source: 'RUNTIME_STORE', projectCount: 1, auditEventCount: 1, revision: 1 });
    expect(h.stored().auditEvents[0]).toMatchObject({ seq: 1, mode: 'operational', operation: 'registerProject', actor: 'operator-1' });

    const anHourAhead = h.write('recordSnapshot', JSON.stringify({ projectId: 'QP-3001', snapshotAt: iso(now + 3600 * 1000), grossCompletes: 10, rejectedCompletes: 0 }));
    expect(anHourAhead.error.code).toBe('VALIDATION_FAILED');
    expect(problemsOf(anHourAhead.error.details.errors)).toEqual([[null, 'snapshotAt', 'IN_THE_FUTURE']]);
    expect(anHourAhead.error.details.errors[0].message).not.toMatch(/fixed reference clock/);

    const anHourAgo = h.write('recordSnapshot', JSON.stringify({ projectId: 'QP-3001', snapshotAt: iso(now - 3600 * 1000), grossCompletes: 10, rejectedCompletes: 0 }));
    expect(anHourAgo).toMatchObject({ ok: true, data: { saved: true, revision: 2, created: { snapshots: ['QP-3001-S01'] } } });
    expect(anHourAgo.data.impact[0].after).toMatchObject({ netValidCompletes: 10, remainingSample: 190, completionPct: 5, freshnessStatus: 'FRESH', observedPerDay: null, riskLevel: 'INSUFFICIENT_DATA' });
  });

  it('refuses to register a survey whose fieldwork has not started on the system clock', () => {
    start({ mode: 'operational', marker: false, seed: false });
    const now = Date.now();
    const response = h.write('registerProject', JSON.stringify(liveRegistration(now, { fieldworkStage: 'SOFT_LAUNCH', startAt: iso(now + 24 * 3600 * 1000), fullLaunchAt: null })));
    expect(response.error.code).toBe('VALIDATION_FAILED');
    expect(problemsOf(response.error.details.errors)).toEqual([[null, 'startAt', 'NOT_IN_FIELDWORK']]);
    expect(h.files()).toEqual([]);
  });
});

describe('test-data isolation', () => {
  it('runs every test store in the OS temp folder, never in the service data folder', () => {
    start();
    const location = storeModule.resolveStore();
    expect(location).toMatchObject({ mode: 'test', kind: 'TEST_STORE', file: h.file, dir: h.dir });
    expect(path.dirname(h.dir)).toBe(os.tmpdir());
    expect(path.resolve(h.dir)).not.toBe(path.dirname(seedModule.SEED_FILE));
  });

  it('refuses test mode without an explicit store instead of falling back to any other data', () => {
    start();
    delete process.env.QUOTAPILOT_DATA_FILE;
    const expected = { ok: false, error: { code: 'STORE_NOT_CONFIGURED', message: 'Test mode needs an explicit, isolated data store (QUOTAPILOT_DATA_FILE).' } };
    expect(h.read('getServiceHealth')).toMatchObject(expected);
    expect(h.read('listProjects')).toMatchObject(expected);
    expect(h.read('previewSnapshot', JSON.stringify(SNAPSHOT))).toMatchObject(expected);
    for (const method of WRITE_METHODS) expect(h.write(method, ...VALID_ARGS[method])).toMatchObject(expected);
    expect(h.files()).toEqual(SEEDED_FILES);
  });

  it('does not invent demonstration data for a test store that was never created', () => {
    start({ seed: false });
    expect(h.read('getServiceHealth')).toMatchObject({ ok: false, error: { code: 'DATA_NOT_INITIALISED', message: 'The isolated test store has not been created.' } });
    expect(h.read('listProjects').error.code).toBe('DATA_NOT_INITIALISED');
    expect(h.files()).toEqual(['.quotapilot-test-store']);
  });

  it('leaves the committed seed file exactly as it was after changes to a test store', () => {
    start();
    const seedBytes = () => crypto.createHash('sha256').update(fs.readFileSync(seedModule.SEED_FILE)).digest('hex');
    const before = seedBytes();
    for (const method of WRITE_METHODS) expect(h.write(method, ...VALID_ARGS[method]).ok).toBe(true);
    expect(seedBytes()).toBe(before);
    expect(JSON.parse(fs.readFileSync(seedModule.SEED_FILE, 'utf8'))).toMatchObject({ revision: 0, auditEvents: [], usedGrants: [] });
  });

  it('keeps two stores apart: a change in one is not visible in the other', () => {
    const first = createHarness();
    try {
      expect(first.write('recordSnapshot', JSON.stringify(SNAPSHOT)).ok).toBe(true);
      const firstFile = first.file;
      start();
      expect(h.file).not.toBe(firstFile);
      expect(h.read('getProjectSnapshots', 'QP-2601').data.total).toBe(7);
      expect(h.read('getServiceHealth').data.dataset).toMatchObject({ revision: 0, auditEventCount: 0 });
      expect(JSON.parse(fs.readFileSync(firstFile, 'utf8')).snapshots).toHaveLength(53);
      h.cleanup();
      h = null;
    } finally {
      first.cleanup();
    }
  });
});

describe('registration starts monitoring, nothing else', () => {
  it('says so in the options a registration form is built from', () => {
    start();
    const options = h.read('getRegistrationOptions').data;
    expect(options.note).toBe('Registration starts monitoring a survey that is already in fieldwork. It does not create, script, host or launch a survey.');
    expect(options.stages).toEqual([
      { code: 'SOFT_LAUNCH', label: 'Soft launch', registrable: true },
      { code: 'FULL_LAUNCH', label: 'Full launch', registrable: true },
      { code: 'COMPLETED', label: 'Completed', registrable: false },
    ]);
    expect(options.defaults).toMatchObject({ incidencePolicy: 'POLICY_A', countingConvention: 'CUMULATIVE', timezone: 'UTC' });
    expect(options.incidencePolicies.filter((p) => p.default).map((p) => p.code)).toEqual(['POLICY_A']);
    expect(options.thresholds).toMatchObject({ version: RULES.version, provisional: true });
    expect(options.thresholds.note).toMatch(/not industry standards/);
    expect(options.existingProjectIds).toEqual(['QP-2601', 'QP-2602', 'QP-2603', 'QP-2604', 'QP-2605', 'QP-2606', 'QP-2607', 'QP-2608']);
    expect(options.knownVendors.map((v) => v.vendorId)).toEqual(['VN-101', 'VN-102', 'VN-103', 'VN-104']);
    expect(options.limits.payloadBytes).toBe(256 * 1024);
  });

  it('adds a monitored project with no observations and unknown figures, not zeros', () => {
    start();
    expect(h.read('getProjectDetails', 'QP-2701').error.code).toBe('NOT_FOUND');
    const response = h.write('registerProject', JSON.stringify(registration()));
    expect(response).toMatchObject({
      ok: true,
      data: {
        saved: true, counts: { ...NO_COUNTS, created: 1 }, projectIds: ['QP-2701'],
        created: { projects: ['QP-2701'], snapshots: [], quotaObservations: [], vendors: [], allocations: [], vendorObservations: [], commitments: [], softLaunchReviews: [] },
        warnings: [{ row: null, code: 'FINANCIALS_UNKNOWN', message: 'No CPI or budget was given. They stay unknown; monitoring does not need them.' }],
      },
    });
    expect(response.data.impact).toEqual([{
      projectId: 'QP-2701', before: null,
      after: {
        fieldworkStage: 'FULL_LAUNCH', targetSample: 300, netValidCompletes: null, remainingSample: null, completionPct: null, rejectionRatePct: null,
        pendingReviewCompletes: null, requiredPerDay: null, observedPerDay: null, projectedShortfall: null, freshnessStatus: 'NO_DATA', latestSnapshotAt: null,
        riskLevel: 'INSUFFICIENT_DATA', riskLabel: 'Insufficient data', primaryReason: 'No fieldwork snapshot is available, so delivery cannot be assessed.',
      },
    }]);
    expect(h.read('getServiceHealth').data.dataset).toMatchObject({ projectCount: 9, snapshotCount: 52, quotaObservationCount: 112, vendorObservationCount: 26 });

    const details = h.read('getProjectDetails', 'QP-2701').data;
    expect(details.project).toMatchObject({ projectId: 'QP-2701', fieldworkStage: 'FULL_LAUNCH', targetSample: 300, clientCpi: null, budget: null, registeredBy: 'operator-1' });
    expect(details.performance.risk).toMatchObject({ level: 'INSUFFICIENT_DATA' });
    expect(details.performance.risk.reasons.map((r) => r.code)).toEqual(['NO_SNAPSHOTS']);
    expect(h.read('getProjectSnapshots', 'QP-2701').data).toMatchObject({ total: 0, snapshots: [] });
    expect(h.read('getRegistrationOptions').data.existingProjectIds).toContain('QP-2701');

    // The new project is listed and counted, is never "on track", and its unknown delivery is not added in as zero.
    const listed = h.read('listProjects').data;
    expect(listed.total).toBe(9);
    expect(listed.projects.map((p) => [p.priorityRank, p.projectId, p.riskLevel, p.netValidCompletes, p.freshnessStatus])).toEqual([
      [1, 'QP-2602', 'CRITICAL', 475, 'FRESH'], [2, 'QP-2605', 'AT_RISK', 422, 'FRESH'], [3, 'QP-2603', 'AT_RISK', 210, 'FRESH'],
      [4, 'QP-2606', 'INSUFFICIENT_DATA', 386, 'STALE'], [5, 'QP-2701', 'INSUFFICIENT_DATA', null, 'NO_DATA'], [6, 'QP-2607', 'SOFT_LAUNCH_REVIEW', 50, 'FRESH'],
      [7, 'QP-2604', 'WATCH', 847, 'FRESH'], [8, 'QP-2601', 'ON_TRACK', 635, 'FRESH'], [9, 'QP-2608', 'COMPLETED', 512, 'NOT_APPLICABLE'],
    ]);
    const overview = h.read('getPortfolioOverview').data;
    expect(overview).toMatchObject({ projectCount: 9, activeProjectCount: 8, needsAttentionCount: 5, stageCounts: { SOFT_LAUNCH: 1, FULL_LAUNCH: 7, COMPLETED: 1 } });
    expect(overview.sample).toMatchObject({ totalTargetSample: 5600, netValidCompletes: 3025, outstandingSample: 2275, completionPct: 57.1, projectsWithUnknownDelivery: 1 });
    expect(overview.freshness.counts).toEqual({ FRESH: 6, OVERDUE: 0, STALE: 1, NO_DATA: 1 });
  });

  it('refuses a survey that is not in fieldwork, and an ID that is already monitored', () => {
    start();
    const before = h.fingerprint();
    const refusal = (overrides) => {
      const response = h.write('registerProject', JSON.stringify(registration(overrides)));
      expect(response.error.code).toBe('VALIDATION_FAILED');
      return problemsOf(response.error.details.errors);
    };
    expect(refusal({ fieldworkStage: 'COMPLETED' })).toEqual([[null, 'fieldworkStage', 'NOT_IN_FIELDWORK']]);
    expect(refusal({ startAt: '2026-12-04T12:00:00Z', fullLaunchAt: '2026-12-04T12:00:00Z' })).toEqual([[null, 'startAt', 'NOT_IN_FIELDWORK'], [null, 'fullLaunchAt', 'IN_THE_FUTURE']]);
    expect(refusal({ projectId: 'QP-2601' })).toEqual([[null, 'projectId', 'DUPLICATE_PROJECT']]);
    expectUntouched(before);
  });

  it('takes observations for the new project and reconciles its quota group against net valid completes', () => {
    start();
    h.write('registerProject', JSON.stringify(registration()));
    const observation = (west) => JSON.stringify({
      projectId: 'QP-2701', snapshotAt: '2026-12-03T08:00:00Z', grossCompletes: 115, rejectedCompletes: 5,
      quota: [{ cellId: 'EAST', validCompletes: 60 }, { cellId: 'WEST', validCompletes: west }],
    });
    const afterRegistration = h.fingerprint();
    const refused = h.write('recordSnapshot', observation(49));
    expect(refused.error.code).toBe('VALIDATION_FAILED');
    expect(refused.error.details.errors).toEqual([{
      row: null, field: 'quota', code: 'QUOTA_DOES_NOT_RECONCILE',
      message: 'Quota group "Region" of QP-2701 is mutually exclusive and exhaustive, so its cells must add up to net valid completes at 2026-12-03T08:00:00Z: cells total 109, net valid is 110.',
    }]);
    expectUntouched(afterRegistration, SAVED_FILES);

    const saved = h.write('recordSnapshot', observation(50));
    expect(saved).toMatchObject({ ok: true, data: { counts: { ...NO_COUNTS, created: 3 }, created: { snapshots: ['QP-2701-S01'], quotaObservations: ['QO-00113', 'QO-00114'] } } });
    expect(saved.data.impact[0].after).toMatchObject({ netValidCompletes: 110, remainingSample: 190, completionPct: 36.7, rejectionRatePct: 4.3, observedPerDay: null, riskLevel: 'INSUFFICIENT_DATA' });
    const quota = h.read('getProjectPerformance', 'QP-2701').data.quota;
    expect(quota).toMatchObject({ tracked: true, reported: true, groupCount: 1 });
    expect(quota.groups[0].cells.map((c) => [c.cellId, c.target, c.netValidCompletes, c.remainingSample, c.completionPct])).toEqual([['EAST', 150, 60, 90, 40], ['WEST', 150, 50, 100, 33.3]]);
    expect(quota.groups[0].reconciliation).toMatchObject({ applicable: true, targetsMatchProject: true, completesMatchProject: true, cellTargetTotal: 300, cellCompletesTotal: 110 });

    const unknown = h.write('recordSnapshot', JSON.stringify({ projectId: 'QP-2799', snapshotAt: '2026-12-03T08:00:00Z', grossCompletes: 1, rejectedCompletes: 0 }));
    expect(problemsOf(unknown.error.details.errors)).toEqual([[null, 'projectId', 'UNKNOWN_PROJECT']]);
  });
});

describe('soft launch review and fieldwork stage', () => {
  it('records a decision with its evidence and changes nothing about the survey', () => {
    start();
    const before = h.read('getProjectPerformance', 'QP-2607').data;
    expect(before.softLaunch).toMatchObject({ applicable: true, reviewCount: 0, latestReview: null });
    expect(before.softLaunch.findings.map((f) => [f.code, f.status])).toEqual([['INCIDENCE', 'ATTENTION'], ['LOI', 'ATTENTION'], ['QUALITY', 'WITHIN_EXPECTATION'], ['SAMPLE', 'INFORMATION']]);

    const response = h.write('recordSoftLaunchReview', JSON.stringify({ projectId: 'QP-2607', decision: 'GO', reason: 'Screener fix is live; proceed.' }));
    expect(response).toMatchObject({ ok: true, data: { saved: true, reviewId: 'SLR-0001', counts: { ...NO_COUNTS, created: 1 }, created: { softLaunchReviews: ['SLR-0001'] }, projectIds: ['QP-2607'] } });
    // A "Go" is a recorded decision. The project is still in soft launch and every figure is as it was.
    expect(response.data.impact).toHaveLength(1);
    expect(response.data.impact[0].after).toEqual(response.data.impact[0].before);
    expect(response.data.impact[0].after).toMatchObject({ fieldworkStage: 'SOFT_LAUNCH', riskLevel: 'SOFT_LAUNCH_REVIEW' });

    const after = h.read('getProjectPerformance', 'QP-2607').data;
    expect(after.softLaunch).toMatchObject({
      applicable: true, reviewCount: 1,
      note: "Findings are rule-based evidence for a person's decision. Recording a decision does not launch or change any survey.",
      latestReview: { reviewId: 'SLR-0001', decision: 'GO', reason: 'Screener fix is live; proceed.', decidedBy: 'operator-1', decidedAt: response.data.recordedAt, basedOnSnapshotId: 'QP-2607-S03' },
    });
    expect(after.softLaunch.findings).toEqual(before.softLaunch.findings);
    expect(after.risk).toEqual(before.risk);
    expect(h.read('getProjectDetails', 'QP-2607').data.project).toMatchObject({ fieldworkStage: 'SOFT_LAUNCH', fullLaunchAt: null });
    expect(h.stored().softLaunchReviews[0]).toMatchObject({
      reviewId: 'SLR-0001', projectId: 'QP-2607', decision: 'GO', basedOnSnapshotId: 'QP-2607-S03', rulesVersion: RULES.version,
      metrics: { expectedIncidencePct: 15, observedIncidencePct: 9.9, expectedLoiMinutes: 12, observedLoiMinutes: 19.5, grossCompletes: 52, rejectedCompletes: 2, netValidCompletes: 50, rejectionRatePct: 3.8, targetSample: 600 },
    });
  });

  it('keeps every decision and shows the latest', () => {
    start();
    h.write('recordSoftLaunchReview', JSON.stringify(REVIEW));
    const second = h.write('recordSoftLaunchReview', JSON.stringify({ projectId: 'QP-2607', decision: 'REVIEW_REQUIRED', reason: 'Wait for the next snapshot.' }));
    expect(second.data.reviewId).toBe('SLR-0002');
    expect(h.read('getProjectPerformance', 'QP-2607').data.softLaunch).toMatchObject({ reviewCount: 2, latestReview: { reviewId: 'SLR-0002', decision: 'REVIEW_REQUIRED' } });
    expect(h.stored().softLaunchReviews.map((r) => [r.reviewId, r.decision])).toEqual([['SLR-0001', 'HOLD'], ['SLR-0002', 'REVIEW_REQUIRED']]);
  });

  it('refuses a review for a project that is not in soft launch, or an unknown decision', () => {
    start();
    const before = h.fingerprint();
    const refusal = (payload) => {
      const response = h.write('recordSoftLaunchReview', JSON.stringify(payload));
      expect(response.error.code).toBe('VALIDATION_FAILED');
      return problemsOf(response.error.details.errors);
    };
    expect(refusal({ ...REVIEW, projectId: 'QP-2601' })).toEqual([[null, 'projectId', 'NOT_IN_SOFT_LAUNCH']]);
    expect(refusal({ ...REVIEW, projectId: 'QP-2608' })).toEqual([[null, 'projectId', 'NOT_IN_SOFT_LAUNCH']]);
    expect(refusal({ ...REVIEW, projectId: 'QP-9999' })).toEqual([[null, 'projectId', 'UNKNOWN_PROJECT']]);
    expect(refusal({ projectId: 'QP-2607', decision: 'LAUNCH' })).toEqual([[null, 'decision', 'INVALID_OPTION'], [null, 'reason', 'REQUIRED']]);
    expectUntouched(before);
  });

  it('records a move to full launch, after which full-launch pace is unknown until it is observed', () => {
    start();
    const response = h.write('updateFieldworkStage', JSON.stringify(STAGE));
    expect(response).toMatchObject({ ok: true, data: { saved: true, counts: { ...NO_COUNTS, updated: 1 }, projectIds: ['QP-2607'] } });
    expect(Object.values(response.data.created).flat()).toEqual([]);
    expect(response.data.impact[0].before).toMatchObject({ fieldworkStage: 'SOFT_LAUNCH', riskLevel: 'SOFT_LAUNCH_REVIEW', observedPerDay: 54 });
    expect(response.data.impact[0].after).toMatchObject({
      fieldworkStage: 'FULL_LAUNCH', netValidCompletes: 50, observedPerDay: null, projectedShortfall: null, riskLevel: 'INSUFFICIENT_DATA',
      primaryReason: 'Fewer than two snapshots since full launch: full-launch delivery pace cannot be observed yet.',
    });
    const details = h.read('getProjectDetails', 'QP-2607').data;
    expect(details.project).toMatchObject({ fieldworkStage: 'FULL_LAUNCH', fullLaunchAt: '2026-12-03T08:00:00Z', closedAt: null });
    expect(details.project.stageHistory).toEqual([
      { stage: 'SOFT_LAUNCH', effectiveAt: '2026-12-02T06:00:00Z', recordedAt: '2026-12-02T06:20:00Z', recordedBy: 'seed' },
      { stage: 'FULL_LAUNCH', effectiveAt: '2026-12-03T08:00:00Z', recordedAt: response.data.recordedAt, recordedBy: 'operator-1' },
    ]);
    expect(details.performance.softLaunch.applicable).toBe(false);
    expect(details.performance.risk.reasons.map((r) => r.code)).toEqual(['LOI_ABOVE_EXPECTED', 'PACE_UNAVAILABLE']);
    // No observation was created or altered by the stage change.
    expect(h.read('getServiceHealth').data.dataset).toMatchObject({ snapshotCount: 52, projectCount: 8 });
    expect(h.read('getPortfolioOverview').data.stageCounts).toEqual({ SOFT_LAUNCH: 0, FULL_LAUNCH: 7, COMPLETED: 1 });
    // A soft launch review no longer applies.
    expect(problemsOf(h.write('recordSoftLaunchReview', JSON.stringify(REVIEW)).error.details.errors)).toEqual([[null, 'projectId', 'NOT_IN_SOFT_LAUNCH']]);
  });

  it('records the close of fieldwork and takes the project out of the active totals', () => {
    start();
    h.write('updateFieldworkStage', JSON.stringify(STAGE));
    const closed = h.write('updateFieldworkStage', JSON.stringify({ projectId: 'QP-2607', fieldworkStage: 'COMPLETED', effectiveAt: '2026-12-03T08:30:00Z' }));
    expect(closed.data.impact[0].after).toMatchObject({
      fieldworkStage: 'COMPLETED', netValidCompletes: 50, remainingSample: 550, requiredPerDay: null, freshnessStatus: 'NOT_APPLICABLE', riskLevel: 'COMPLETED',
    });
    expect(h.read('getProjectDetails', 'QP-2607').data.project).toMatchObject({ fieldworkStage: 'COMPLETED', fullLaunchAt: '2026-12-03T08:00:00Z', closedAt: '2026-12-03T08:30:00Z' });
    const overview = h.read('getPortfolioOverview').data;
    expect(overview).toMatchObject({ activeProjectCount: 6, completedProjectCount: 2, stageCounts: { SOFT_LAUNCH: 0, FULL_LAUNCH: 6, COMPLETED: 2 } });
    expect(overview.sample).toMatchObject({ totalTargetSample: 4700, netValidCompletes: 2975, outstandingSample: 1725, completionPct: 63.3 });
  });

  it('only ever moves a stage forward', () => {
    start();
    const before = h.fingerprint();
    const refusal = (payload) => {
      const response = h.write('updateFieldworkStage', JSON.stringify(payload));
      expect(response.error.code).toBe('VALIDATION_FAILED');
      return problemsOf(response.error.details.errors);
    };
    expect(refusal({ ...STAGE, projectId: 'QP-2601', fieldworkStage: 'SOFT_LAUNCH' })).toEqual([[null, 'fieldworkStage', 'INVALID_TRANSITION']]);
    expect(refusal({ ...STAGE, projectId: 'QP-2601' })).toEqual([[null, 'fieldworkStage', 'INVALID_TRANSITION']]);
    expect(refusal({ ...STAGE, projectId: 'QP-2608' })).toEqual([[null, 'fieldworkStage', 'INVALID_TRANSITION']]);
    expect(refusal({ ...STAGE, fieldworkStage: 'SOFT_LAUNCH' })).toEqual([[null, 'fieldworkStage', 'INVALID_TRANSITION']]);
    expect(refusal({ ...STAGE, effectiveAt: '2026-12-04T08:00:00Z' })).toEqual([[null, 'effectiveAt', 'IN_THE_FUTURE']]);
    expect(refusal({ ...STAGE, projectId: 'QP-9999' })).toEqual([[null, 'projectId', 'UNKNOWN_PROJECT']]);
    expectUntouched(before);
  });
});

describe('service health', () => {
  it('reports whether changes are enabled and how they are authorised', () => {
    start();
    const enabled = h.read('getServiceHealth').data;
    expect(enabled).toMatchObject({ status: 'OK', service: 'quotapilot-fieldwork', mode: 'test', readOnly: false, rulesVersion: RULES.version });
    expect(enabled.writes).toEqual({
      enabled: true, authorisation: 'SIGNED_SINGLE_USE_OPERATOR_GRANT',
      note: 'Changes need a signed operator grant issued by the QuotaPilot web server. This service cannot issue one.',
    });
    h.cleanup();
    start({ writes: false });
    const readOnly = h.read('getServiceHealth').data;
    expect(readOnly.readOnly).toBe(true);
    expect(readOnly.writes).toEqual({ enabled: false, authorisation: 'SIGNED_SINGLE_USE_OPERATOR_GRANT', note: 'This instance is read-only: changes are disabled.' });
  });

  it('lists exactly the methods the two classes expose', () => {
    start();
    const { methods } = h.read('getServiceHealth').data;
    expect(methods.read).toHaveLength(13);
    expect(methods.read.slice(11)).toEqual(['listRecoveryActions', 'getRecoveryAction']);
    expect(methods.preview).toEqual(['previewProjectRegistration', 'previewSnapshot', 'previewCsvImport', 'previewRecoveryAction']);
    expect(methods.analysis).toEqual([
      'getPortfolioIntelligence', 'getSurveyPerformance', 'getQuotaIntelligence', 'getVendorIntelligence', 'getQualityIntelligence',
      'getDeliveryForecast', 'getRecoveryOptions', 'simulateRecoveryScenario',
    ]);
    expect([...methods.read, ...methods.preview, ...methods.analysis].sort()).toEqual(staticMethods(FieldworkService));
    expect([...methods.write].sort()).toEqual(staticMethods(FieldworkOperations));
    expect(methods.write).toEqual(ALL_WRITE_METHODS);
  });

  it('identifies the dataset by name, kind and counts, and follows every saved change', () => {
    start();
    expect(h.read('getServiceHealth').data.dataset).toEqual({
      datasetId: 'quotapilot-synthetic-phase1', schemaVersion: 2, synthetic: true, seed: 20261205, source: 'RUNTIME_STORE', storeKind: 'TEST_STORE', revision: 0,
      // A store that was never written has no persisted generation: it is identified by a derived one.
      storeGeneration: expect.stringMatching(/^legacy_[a-f0-9]{32}$/),
      projectCount: 8, snapshotCount: 52, quotaObservationCount: 112, vendorCount: 4, vendorObservationCount: 26, importCount: 0, auditEventCount: 0,
      recoveryActionCount: 0,
    });
    for (const method of WRITE_METHODS) h.write(method, ...VALID_ARGS[method]);
    const health = h.read('getServiceHealth');
    expect(health.data.dataset).toMatchObject({ revision: 5, projectCount: 9, snapshotCount: 54, importCount: 1, auditEventCount: 5 });
    expect(health.meta).toMatchObject({ service: 'quotapilot-fieldwork', synthetic: true, mode: 'test', storeKind: 'TEST_STORE', revision: 5 });
    expect(health.data.runtime).toEqual({ pid: process.pid, nodeVersion: process.version, platform: process.platform });
  });

  it('discloses no file system location, in any mode or in any error', () => {
    const leaks = () => [h.dir, path.basename(h.dir), os.tmpdir(), h.dir.replaceAll('\\', '/'), h.dir.replaceAll('\\', '\\\\'), 'fieldwork.json', '.quotapilot-test-store', h.publicKeyBase64];
    const expectNoLeak = (response) => {
      const text = JSON.stringify(response);
      for (const leak of leaks()) expect(text).not.toContain(leak);
    };
    for (const options of [{ mode: 'test' }, { mode: 'demo' }, { mode: null }, { mode: 'operational', marker: false }, { mode: 'operational', marker: false, seed: false }]) {
      start(options);
      const health = h.read('getServiceHealth');
      expect(health.ok).toBe(true);
      expectNoLeak(health);
      expectNoLeak(h.read('getRegistrationOptions'));
      expectNoLeak(h.write('recordSnapshot', JSON.stringify(SNAPSHOT)));
      expectNoLeak(h.read('getAuditTrail', 'ALL'));
      h.cleanup();
      h = null;
    }

    start();
    h.overwrite('{ not json');
    expectNoLeak(h.read('getServiceHealth'));
    expect(h.read('getServiceHealth').error.code).toBe('DATA_UNREADABLE');
    const invalid = freshSeed();
    invalid.projects[0].targetSample = -5;
    h.overwrite(invalid);
    expect(h.read('getServiceHealth').error.code).toBe('DATA_INVALID');
    expectNoLeak(h.read('getServiceHealth'));
    h.overwrite({ ...freshSeed(), schemaVersion: 1 });
    expect(h.read('getServiceHealth').error.code).toBe('DATA_SCHEMA_UNSUPPORTED');
    expectNoLeak(h.read('getServiceHealth'));
    fs.rmSync(h.file);
    expect(h.read('getServiceHealth').error.code).toBe('DATA_NOT_INITIALISED');
    expectNoLeak(h.read('getServiceHealth'));
    delete process.env.QUOTAPILOT_DATA_FILE;
    expect(h.read('getServiceHealth').error.code).toBe('STORE_NOT_CONFIGURED');
    expectNoLeak(h.read('getServiceHealth'));
    h.cleanup();

    start({ marker: false });
    const refused = h.write('recordSnapshot', JSON.stringify(SNAPSHOT));
    expect(refused.error.code).toBe('STORE_NOT_PERMITTED');
    expectNoLeak(refused);
  });
});

describe('reads and previews', () => {
  const CALLS = [
    ['getServiceHealth'], ['getPortfolioOverview'], ['listProjects'], ['getProjectDetails', 'QP-2601'], ['getProjectSnapshots', 'QP-2601'],
    ['getProjectPerformance', 'QP-2604'], ['getProjectVendors', 'QP-2604'], ['getAuditTrail', 'ALL'], ['getRegistrationOptions'],
    ['listImportTemplates'], ['getImportTemplate', 'vendor-observations'],
    ['previewProjectRegistration', JSON.stringify(registration())], ['previewSnapshot', JSON.stringify(SNAPSHOT)], ['previewCsvImport', 'project-snapshots', CSV_TEXT],
    // Phase 2 analytics and recovery simulation: read-only like every other FieldworkService method.
    ['getPortfolioIntelligence', '{"risk":"CRITICAL","sort":"deadlineAt"}'], ['getSurveyPerformance', 'QP-2603'], ['getQuotaIntelligence', 'QP-2604'],
    ['getVendorIntelligence', 'QP-2605'], ['getQualityIntelligence', 'QP-2605'], ['getDeliveryForecast', 'QP-2602'], ['getRecoveryOptions', 'QP-2602'],
    ['simulateRecoveryScenario', JSON.stringify({ projectId: 'QP-2602', availableBudget: 400, budgetCurrency: 'EUR', actions: [{ type: 'USE_COMMITMENT', commitmentId: 'CM-2602-01', completes: 150 }, { type: 'EXTEND_DEADLINE', hours: 72 }] })],
    // Phase 3 internal recovery actions: a preview and two reads. The seed holds no recorded action, so the
    // preview answers "not valid" and the single-action read answers NOT_FOUND; both must still change nothing.
    // Their positive paths are covered in actions.test.js.
    ['previewRecoveryAction', JSON.stringify({ projectId: 'QP-2602', actionType: 'ESCALATE_DELIVERY_RISK' })], ['listRecoveryActions', '{}'], ['getRecoveryAction', 'RA-0001'],
  ];
  /** Calls whose declared answer on the seeded store is a backend error, with that error's code. */
  const EXPECTED_ERRORS = { getRecoveryAction: 'NOT_FOUND' };

  it('cover every method of FieldworkService', () => {
    expect(CALLS.map(([method]) => method).sort()).toEqual(staticMethods(FieldworkService));
  });

  it('never change the store, before or after it has been written to', () => {
    start();
    const check = (files) => {
      const before = h.fingerprint();
      for (const [method, ...args] of CALLS) {
        const response = h.read(method, ...args);
        if (EXPECTED_ERRORS[method]) expect(response.error?.code, method).toBe(EXPECTED_ERRORS[method]);
        else expect(response.ok, method).toBe(true);
        expect(response.meta).toMatchObject({ service: 'quotapilot-fieldwork', synthetic: true, mode: 'test' });
      }
      // Invalid previews change nothing either.
      h.read('previewSnapshot', INVALID_CALLS.recordSnapshot.args[0]);
      h.read('previewCsvImport', ...INVALID_CALLS.importCsv.args);
      h.read('previewProjectRegistration', INVALID_CALLS.registerProject.args[0]);
      expectUntouched(before, files);
    };
    check(SEEDED_FILES);
    expect(h.write('recordSoftLaunchReview', JSON.stringify(REVIEW)).ok).toBe(true);
    check(SAVED_FILES);
  });

  it('give the same answer every time on a fixed clock', () => {
    start();
    for (const [method, ...args] of CALLS) {
      expect(FieldworkService[method](...args), method).toBe(FieldworkService[method](...args));
    }
  });

  it('answer from what was last saved, read back from the store', () => {
    start();
    h.write('recordSnapshot', JSON.stringify(SNAPSHOT));
    const loaded = storeModule.loadDataset();
    expect(loaded.source).toBe('RUNTIME_STORE');
    expect(loaded.dataset.revision).toBe(1);
    expect(loaded.dataset.snapshots.at(-1)).toMatchObject({ snapshotId: 'QP-2601-S08', grossCompletes: 662 });
    // The previous revision is kept beside the store as its backup.
    const backup = JSON.parse(fs.readFileSync(`${h.file}.bak`, 'utf8'));
    expect(backup.revision).toBe(0);
    expect(backup.snapshots).toHaveLength(52);
  });
});
