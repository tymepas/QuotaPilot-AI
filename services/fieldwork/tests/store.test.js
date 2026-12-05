import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import storeModule from '../src/store.js';
import resetModule from '../tools/reset-data.js';
import seedModule from '../tools/build-seed.js';
import { codeOf, createHarness, errorOf, freshSeed } from './helpers/harness.js';

const store = storeModule;
const { main: resetMain } = resetModule;
const T0 = Date.parse('2026-12-04T10:00:00.123Z');

/** A well-formed audit record, as an ingestion function would hand to commit(). */
const auditRecord = (overrides = {}) => ({
  operation: 'testChange', actor: 'tester-1', requestId: 'req_test', importId: null, projectIds: ['QP-2601'], rulesVersion: 'test-rules',
  summary: { counts: { created: 0, updated: 1, unchanged: 0, corrected: 0 } }, ...overrides,
});
/** A harmless business change: renames the first project. */
const rename = (name = 'Renamed', extra = {}) => (dataset) => {
  dataset.projects[0].projectName = name;
  return { result: name, audit: auditRecord(), ...extra };
};
const seedText = () => `${JSON.stringify(freshSeed(), null, 2)}\n`;
/** The demo workspace seed: the fixture story as of the demo reference time (tools/build-seed.js). */
const demoSeedText = (referenceTime) => `${JSON.stringify(seedModule.buildDemoSeed(referenceTime), null, 2)}\n`;
/**
 * A reset writes the seed as a NEW store instance (Phase 3): exactly the seed, plus a fresh
 * random store generation, so approvals given for the replaced store are refused afterwards.
 */
function expectSeedAsNewStoreInstance(file, expectedText = seedText()) {
  const { storeGeneration, ...rest } = JSON.parse(fs.readFileSync(file, 'utf8'));
  expect(storeGeneration).toMatch(/^gen_[0-9a-f-]{36}$/);
  expect(`${JSON.stringify(rest, null, 2)}\n`).toBe(expectedText);
  return storeGeneration;
}

let h = null;
const savedRunId = process.env.QUOTAPILOT_TEST_RUN_ID;
afterEach(() => {
  vi.restoreAllMocks();
  if (savedRunId === undefined) delete process.env.QUOTAPILOT_TEST_RUN_ID;
  else process.env.QUOTAPILOT_TEST_RUN_ID = savedRunId;
  if (h) h.cleanup();
  h = null;
});

describe('runtime mode', () => {
  it('is demo when QUOTAPILOT_MODE is not set or blank', () => {
    h = createHarness({ mode: null });
    expect(store.runtimeMode()).toBe('demo');
    process.env.QUOTAPILOT_MODE = '   ';
    expect(store.runtimeMode()).toBe('demo');
  });
  it.each([['demo', 'demo'], ['test', 'test'], ['operational', 'operational'], ['  TEST ', 'test'], ['Operational', 'operational']])(
    'reads %j as %s', (raw, expected) => {
      h = createHarness({ mode: null });
      process.env.QUOTAPILOT_MODE = raw;
      expect(store.runtimeMode()).toBe(expected);
    });
  it.each(['production', 'live', 'prod', 'system', 'demo,test', '1'])('refuses the unknown mode %j instead of guessing', (raw) => {
    h = createHarness({ mode: null });
    const before = h.fingerprint();
    process.env.QUOTAPILOT_MODE = raw;
    const err = errorOf(() => store.runtimeMode());
    expect(err.code).toBe('MODE_INVALID');
    expect(err.message).toBe('QUOTAPILOT_MODE must be demo, test or operational.');
    expect(codeOf(() => store.resolveStore())).toBe('MODE_INVALID');
    expect(codeOf(() => store.loadDataset())).toBe('MODE_INVALID');
    expect(codeOf(() => store.commit(rename()))).toBe('MODE_INVALID');
    expect(codeOf(() => store.resetTestStore(freshSeed()))).toBe('MODE_INVALID');
    expect(h.fingerprint()).toBe(before);
    expect(h.files()).toEqual([store.TEST_MARKER, 'fieldwork.json']);
  });
  it('lists exactly three modes', () => {
    expect(store.MODES).toEqual(['demo', 'test', 'operational']);
    expect(Object.isFrozen(store.MODES)).toBe(true);
  });
});

describe('resolveStore', () => {
  it('test mode uses the named file and never falls back to the seed', () => {
    h = createHarness();
    expect(store.resolveStore()).toEqual({ mode: 'test', kind: 'TEST_STORE', file: h.file, dir: h.dir, seedFallback: false });
    expect(store.storeFile()).toBe(h.file);
  });
  it('test mode without an explicit data file is refused', () => {
    h = createHarness();
    delete process.env.QUOTAPILOT_DATA_FILE;
    const err = errorOf(() => store.resolveStore());
    expect(err.code).toBe('STORE_NOT_CONFIGURED');
    expect(err.message).toBe('Test mode needs an explicit, isolated data store (QUOTAPILOT_DATA_FILE).');
    process.env.QUOTAPILOT_DATA_FILE = '   ';
    expect(codeOf(() => store.resolveStore())).toBe('STORE_NOT_CONFIGURED');
    expect(codeOf(() => store.loadDataset())).toBe('STORE_NOT_CONFIGURED');
    expect(codeOf(() => store.commit(rename()))).toBe('STORE_NOT_CONFIGURED');
    expect(codeOf(() => store.resetTestStore(freshSeed()))).toBe('STORE_NOT_CONFIGURED');
  });
  it('demo mode is the demo workspace with a seed fallback', () => {
    h = createHarness({ mode: 'demo' });
    expect(store.resolveStore()).toEqual({ mode: 'demo', kind: 'DEMO_WORKSPACE', file: h.file, dir: h.dir, seedFallback: true });
    delete process.env.QUOTAPILOT_DATA_FILE;
    // Path arithmetic only: nothing is read or written here.
    expect(store.resolveStore().file).toBe(path.join(store.DATA_DIR, 'fieldwork.json'));
  });
  it('operational mode is a separate store with no seed fallback', () => {
    h = createHarness({ mode: 'operational' });
    expect(store.resolveStore()).toEqual({ mode: 'operational', kind: 'OPERATIONAL_STORE', file: h.file, dir: h.dir, seedFallback: false });
    delete process.env.QUOTAPILOT_DATA_FILE;
    const location = store.resolveStore();
    expect(location.file).toBe(path.join(store.DATA_DIR, 'operational', 'fieldwork.json'));
    expect(location.file).not.toBe(path.join(store.DATA_DIR, 'fieldwork.json'));
  });
  it('only a test store whose folder carries the marker may be wiped', () => {
    h = createHarness();
    expect(store.TEST_MARKER).toBe('.quotapilot-test-store');
    expect(store.isPermittedTestStore(store.resolveStore())).toBe(true);
    fs.rmSync(path.join(h.dir, store.TEST_MARKER));
    expect(store.isPermittedTestStore(store.resolveStore())).toBe(false);
    fs.writeFileSync(path.join(h.dir, store.TEST_MARKER), 'test');
    for (const mode of ['demo', 'operational']) {
      process.env.QUOTAPILOT_MODE = mode;
      expect(store.isPermittedTestStore(store.resolveStore())).toBe(false);
    }
  });
});

describe('loadDataset', () => {
  it('reads and validates the test store', () => {
    h = createHarness();
    const { dataset, source, store: location } = store.loadDataset();
    expect(source).toBe('RUNTIME_STORE');
    expect(location).toMatchObject({ mode: 'test', kind: 'TEST_STORE' });
    expect(dataset).toEqual(freshSeed());
  });
  it('demo mode serves the committed demo seed until the workspace file exists, and creates nothing by reading', () => {
    h = createHarness({ mode: 'demo', seed: false });
    const { dataset, source } = store.loadDataset();
    expect(source).toBe('SEED');
    // The demo workspace tells the fixture story as of the demo reference time, not the fixture's.
    expect(dataset).toEqual(JSON.parse(fs.readFileSync(store.DEMO_SEED_FILE, 'utf8')));
    expect(dataset.referenceTime).toBe('2026-12-05T05:00:00Z');
    expect(dataset.datasetId).toBe('quotapilot-synthetic-phase1');
    expect(h.files()).toEqual([store.TEST_MARKER]);
  });
  it('demo mode prefers the workspace file once it exists', () => {
    const changed = freshSeed();
    changed.datasetId = 'quotapilot-demo-changed';
    h = createHarness({ mode: null, seed: changed });
    const { dataset, source, store: location } = store.loadDataset();
    expect(location.mode).toBe('demo');
    expect(source).toBe('RUNTIME_STORE');
    expect(dataset.datasetId).toBe('quotapilot-demo-changed');
  });
  it('test mode never falls back to the seed: a missing store is an error', () => {
    h = createHarness({ seed: false });
    const err = errorOf(() => store.loadDataset());
    expect(err.code).toBe('DATA_NOT_INITIALISED');
    expect(err.message).toBe('The isolated test store has not been created.');
    expect(h.files()).toEqual([store.TEST_MARKER]);
  });
  it('operational mode starts from an empty store, never from the synthetic demo data', () => {
    h = createHarness({ mode: 'operational', seed: false });
    const { dataset, source } = store.loadDataset();
    expect(source).toBe('EMPTY');
    expect(dataset).toEqual(store.emptyDataset('quotapilot-operational'));
    expect(dataset.projects).toEqual([]);
    expect(h.files()).toEqual([store.TEST_MARKER]);
  });
  it.each([
    ['schema version 1 (the Phase 0 store)', { schemaVersion: 1 }, 'schema version 1;'],
    ['a later schema version', { schemaVersion: 3 }, 'schema version 3;'],
    ['a schema version given as text', { schemaVersion: '2' }, 'schema version "2";'],
    ['no schema version', { schemaVersion: undefined }, 'schema version null;'],
  ])('refuses %s without upgrading or guessing', (_label, patch, fragment) => {
    h = createHarness();
    h.overwrite({ ...freshSeed(), ...patch });
    const before = h.fingerprint();
    const err = errorOf(() => store.loadDataset());
    expect(err.code).toBe('DATA_SCHEMA_UNSUPPORTED');
    expect(err.message).toContain(fragment);
    expect(err.message).toContain('this service needs version 2');
    expect(h.fingerprint()).toBe(before);
  });
  it.each([['null', 'null'], ['a list', '[]'], ['text', '"hello"'], ['a number', '7']])('refuses a store document that is %s', (_label, text) => {
    h = createHarness();
    h.overwrite(text);
    expect(codeOf(() => store.loadDataset())).toBe('DATA_SCHEMA_UNSUPPORTED');
  });
  it.each([['broken JSON', '{ "schemaVersion": 2, '], ['an empty file', ''], ['a truncated write', seedText().slice(0, 4000)]])(
    'reports %s as unreadable and points at the backup copy', (_label, text) => {
      h = createHarness();
      h.overwrite(text);
      const err = errorOf(() => store.loadDataset());
      expect(err.code).toBe('DATA_UNREADABLE');
      expect(err.message).toContain('.bak');
    });
  it('reports a store that cannot be read at all as unreadable', () => {
    h = createHarness({ seed: false });
    fs.mkdirSync(h.file); // a folder where the file should be
    expect(codeOf(() => store.loadDataset())).toBe('DATA_UNREADABLE');
  });
  it('refuses a store that fails validation, naming at most three problems', () => {
    h = createHarness();
    const broken = freshSeed();
    broken.projects[0].targetSample = -5;
    h.overwrite(broken);
    const err = errorOf(() => store.loadDataset());
    expect(err.code).toBe('DATA_INVALID');
    expect(err.message).toMatch(/^The fieldwork dataset failed validation: /);
    expect(err.message).toContain('QP-2601');

    const many = freshSeed();
    for (const project of many.projects) project.targetSample = 0;
    h.overwrite(many);
    expect(errorOf(() => store.loadDataset()).message.split('; ')).toHaveLength(3);
  });
  it('refuses non-synthetic data', () => {
    h = createHarness();
    h.overwrite({ ...freshSeed(), synthetic: false });
    expect(codeOf(() => store.loadDataset())).toBe('DATA_INVALID');
  });
  it('never puts a file system location in an error message', () => {
    h = createHarness();
    const documents = ['{ broken', { ...freshSeed(), schemaVersion: 1 }, { ...freshSeed(), synthetic: false }];
    for (const document of documents) {
      h.overwrite(document);
      const err = errorOf(() => store.loadDataset());
      expect(err.message).not.toContain(h.dir);
      expect(err.message).not.toContain(path.basename(h.dir));
      expect(err.message).not.toContain('fieldwork.json');
    }
  });
});

describe('emptyDataset and hashing helpers', () => {
  it('an empty store document is valid and synthetic', () => {
    const empty = store.emptyDataset('quotapilot-operational');
    expect(store.validateStoreDocument(empty)).toEqual([]);
    expect(empty).toMatchObject({ schemaVersion: 2, datasetId: 'quotapilot-operational', synthetic: true, seed: null, revision: 0, projects: [], auditEvents: [], usedGrants: [] });
  });
  it('canonical JSON does not depend on key order, but does depend on list order', () => {
    expect(store.canonicalJson({ b: 1, a: { d: [1, { z: 1, y: 2 }], c: null } })).toBe('{"a":{"c":null,"d":[1,{"y":2,"z":1}]},"b":1}');
    expect(store.canonicalJson({ a: 1, b: 2 })).toBe(store.canonicalJson({ b: 2, a: 1 }));
    expect(store.canonicalJson([1, 2])).not.toBe(store.canonicalJson([2, 1]));
    expect(store.canonicalJson('x')).toBe('"x"');
    expect(store.canonicalJson(null)).toBe('null');
  });
  it('sha256 is the standard hash', () => {
    expect(store.sha256('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(store.sha256('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
  it('an audit hash covers every field except the hash itself', () => {
    const event = { seq: 1, actor: 'a', prevHash: store.GENESIS_HASH };
    const hash = store.auditHash(event);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(store.auditHash({ ...event, hash: 'anything' })).toBe(hash);
    expect(store.auditHash({ prevHash: store.GENESIS_HASH, actor: 'a', seq: 1 })).toBe(hash);
    expect(store.auditHash({ ...event, actor: 'b' })).not.toBe(hash);
    expect(store.auditHash({ ...event, extra: null })).not.toBe(hash);
    expect(store.GENESIS_HASH).toBe('0'.repeat(64));
  });
});

describe('commit', () => {
  it('saves the change, one audit event and the next revision together', () => {
    h = createHarness();
    const previousBytes = fs.readFileSync(h.file);
    let context = null;
    const outcome = store.commit((dataset, ctx) => {
      context = ctx;
      return rename('Renamed once')(dataset);
    }, { systemNowMs: T0 });

    expect(context.nowIso).toBe('2026-12-04T10:00:00.123Z');
    expect(context.store).toMatchObject({ mode: 'test', kind: 'TEST_STORE' });
    expect(outcome.result).toBe('Renamed once');
    expect(outcome.revision).toBe(1);
    expect(outcome.event).toEqual({
      seq: 1, eventId: expect.stringMatching(/^evt_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/), occurredAt: '2026-12-04T10:00:00.123Z', mode: 'test',
      ...auditRecord(), prevHash: store.GENESIS_HASH, hash: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    expect(outcome.event.hash).toBe(store.auditHash(outcome.event));

    const saved = h.stored();
    expect(saved.revision).toBe(1);
    expect(saved.projects[0].projectName).toBe('Renamed once');
    expect(saved.auditEvents).toEqual([outcome.event]);
    expect(saved.usedGrants).toEqual([]);
    // The first saved change gives the store its generation (Phase 3); the commit reports the same one.
    expect(saved.storeGeneration).toMatch(/^gen_[0-9a-f-]{36}$/);
    expect(outcome.generation).toBe(saved.storeGeneration);
    // Everything else is exactly the seed.
    const { storeGeneration: _generation, ...rest } = saved;
    expect({ ...rest, revision: 0, auditEvents: [], projects: saved.projects.slice(1) }).toEqual({ ...freshSeed(), projects: freshSeed().projects.slice(1) });
    // The previous document is kept beside the store, and no lock or temporary file is left behind.
    expect(fs.readFileSync(`${h.file}.bak`).equals(previousBytes)).toBe(true);
    expect(h.files()).toEqual([store.TEST_MARKER, 'fieldwork.json', 'fieldwork.json.bak']);
    expect(store.loadDataset().dataset).toEqual(saved);
  });

  it('chains each event to the one before it and keeps the previous document as the backup', () => {
    h = createHarness();
    const first = store.commit(rename('One'), { systemNowMs: T0 });
    const afterFirst = fs.readFileSync(h.file);
    const second = store.commit(rename('Two'), { systemNowMs: T0 + 1000 });
    const third = store.commit(rename('Three'), { systemNowMs: T0 + 2000 });
    expect([first.revision, second.revision, third.revision]).toEqual([1, 2, 3]);
    expect([first.event.seq, second.event.seq, third.event.seq]).toEqual([1, 2, 3]);
    expect(second.event.prevHash).toBe(first.event.hash);
    expect(third.event.prevHash).toBe(second.event.hash);
    expect(new Set([first.event.eventId, second.event.eventId, third.event.eventId]).size).toBe(3);
    const saved = h.stored();
    expect(saved.auditEvents).toEqual([first.event, second.event, third.event]);
    expect(store.auditChainProblems(saved.auditEvents)).toEqual([]);
    expect(saved.projects[0].projectName).toBe('Three');
    expect(fs.readFileSync(`${h.file}.bak`).equals(afterFirst)).toBe(false);
    expect(JSON.parse(fs.readFileSync(`${h.file}.bak`, 'utf8')).projects[0].projectName).toBe('Two');
  });

  it('stamps events with the real system time when no time is injected', () => {
    h = createHarness();
    const before = Date.now();
    const { event } = store.commit(rename());
    const after = Date.now();
    expect(Date.parse(event.occurredAt)).toBeGreaterThanOrEqual(before);
    expect(Date.parse(event.occurredAt)).toBeLessThanOrEqual(after);
  });

  it('works on a private copy: the mutation sees the stored document, not shared state', () => {
    h = createHarness();
    let seen = null;
    store.commit((dataset) => { seen = JSON.parse(JSON.stringify(dataset)); return rename()(dataset); });
    expect(seen).toEqual(freshSeed());
  });

  it('holds an exclusive lock and a temporary file while writing, and replaces the store in one step', () => {
    h = createHarness();
    const before = h.fingerprint();
    const during = {};
    store.commit((dataset) => {
      during.lock = JSON.parse(fs.readFileSync(`${h.file}.lock`, 'utf8'));
      return rename()(dataset);
    }, {
      faults: {
        beforeReplace: () => {
          during.files = h.files();
          during.fingerprint = h.fingerprint();
        },
      },
    });
    expect(during.lock.pid).toBe(process.pid);
    expect(Number.isNaN(Date.parse(during.lock.at))).toBe(false);
    // Just before the swap: the new document sits in a temporary file and the store is still the old one.
    expect(during.files).toHaveLength(4);
    expect(during.files).toContain('fieldwork.json.lock');
    expect(during.files.filter((name) => /^fieldwork\.json\.\d+\.[0-9a-f]{8}\.tmp$/.test(name))).toHaveLength(1);
    expect(during.fingerprint).toBe(before);
    expect(h.fingerprint()).not.toBe(before);
    expect(h.files()).toEqual([store.TEST_MARKER, 'fieldwork.json', 'fieldwork.json.bak']);
  });

  it('a failure before the replacement leaves the store byte-identical and no temporary file', () => {
    h = createHarness();
    store.commit(rename('Saved earlier'), { systemNowMs: T0 });
    const before = h.fingerprint();
    const backupBefore = fs.readFileSync(`${h.file}.bak`);
    const filesBefore = h.files();

    const err = errorOf(() => store.commit(rename('Never saved'), { faults: { beforeReplace: () => { throw new Error('disk full'); } } }));
    expect(err.code).toBe('STORE_WRITE_FAILED');
    expect(err.message).toBe('The change could not be saved. Nothing was changed.');
    expect(err.message).not.toContain('disk full');
    expect(h.fingerprint()).toBe(before);
    expect(fs.readFileSync(`${h.file}.bak`).equals(backupBefore)).toBe(true);
    expect(h.files()).toEqual(filesBefore);
    expect(h.stored().projects[0].projectName).toBe('Saved earlier');
    expect(h.stored().revision).toBe(1);

    // The lock was released: the next change goes through and continues the same history.
    const next = store.commit(rename('Saved later'), { systemNowMs: T0 + 5000 });
    expect(next.revision).toBe(2);
    expect(next.event.seq).toBe(2);
  });

  it('a mutation that throws saves nothing and releases the lock', () => {
    h = createHarness();
    const before = h.fingerprint();
    const boom = new Error('validation said no');
    expect(errorOf(() => store.commit((dataset) => { dataset.projects.length = 0; throw boom; }))).toBe(boom);
    expect(h.fingerprint()).toBe(before);
    expect(h.files()).toEqual([store.TEST_MARKER, 'fieldwork.json']);
    expect(store.commit(rename()).revision).toBe(1);
  });

  it('rejects a change that would leave the data inconsistent', () => {
    h = createHarness();
    const before = h.fingerprint();
    const err = errorOf(() => store.commit((dataset) => {
      dataset.snapshots[0].rejectedCompletes = dataset.snapshots[0].grossCompletes + 1;
      return { result: null, audit: auditRecord() };
    }));
    expect(err.code).toBe('CHANGE_REJECTED');
    expect(err.message).toMatch(/^The change would leave the data inconsistent, so nothing was saved: /);
    expect(h.fingerprint()).toBe(before);
    expect(h.files()).toEqual([store.TEST_MARKER, 'fieldwork.json']);

    expect(codeOf(() => store.commit((dataset) => { dataset.synthetic = false; return { result: null, audit: auditRecord() }; }))).toBe('CHANGE_REJECTED');
    expect(codeOf(() => store.commit((dataset) => { delete dataset.imports; return { result: null, audit: auditRecord() }; }))).toBe('CHANGE_REJECTED');
    expect(h.fingerprint()).toBe(before);
  });

  it('a mutation cannot rewrite, remove or forge audit events', () => {
    h = createHarness();
    const first = store.commit(rename('One'), { systemNowMs: T0 });
    const second = store.commit((dataset) => {
      dataset.auditEvents[0].actor = 'someone-else';
      dataset.auditEvents[0].summary = { counts: { created: 99 } };
      dataset.auditEvents.push({ seq: 2, eventId: 'evt_forged', operation: 'forged', actor: 'nobody', prevHash: 'x', hash: 'y' });
      return rename('Two')(dataset);
    }, { systemNowMs: T0 + 1000 });
    const third = store.commit((dataset) => {
      dataset.auditEvents = [];
      return rename('Three')(dataset);
    }, { systemNowMs: T0 + 2000 });

    const saved = h.stored();
    expect(saved.auditEvents).toEqual([first.event, second.event, third.event]);
    expect(saved.auditEvents.map((e) => e.operation)).toEqual(['testChange', 'testChange', 'testChange']);
    expect(saved.auditEvents[0].actor).toBe('tester-1');
    expect(store.auditChainProblems(saved.auditEvents)).toEqual([]);
  });

  it('a mutation cannot choose the revision, the event sequence, its time or its place in the chain', () => {
    h = createHarness();
    const outcome = store.commit((dataset) => {
      dataset.revision = 99;
      return { result: null, audit: auditRecord() };
    }, { systemNowMs: T0 });
    expect(outcome.revision).toBe(1);
    expect(h.stored().revision).toBe(1);
    expect(outcome.event).toMatchObject({ seq: 1, occurredAt: '2026-12-04T10:00:00.123Z', mode: 'test', prevHash: store.GENESIS_HASH });
  });

  it('persists a consumed grant with the change, and forgets it only well after it has expired', () => {
    h = createHarness();
    const seconds = Math.floor(T0 / 1000);
    store.commit(rename('One', { grant: { jti: 'grant-aaaaaaaaaaaaaaaa', exp: seconds + 60 } }), { systemNowMs: T0 });
    expect(h.stored().usedGrants).toEqual([{ jti: 'grant-aaaaaaaaaaaaaaaa', exp: seconds + 60 }]);

    // 200 s later the first grant has expired but is still remembered (kept for 300 s after expiry).
    store.commit((dataset) => {
      dataset.usedGrants = []; // a mutation cannot make the store forget a used grant
      return rename('Two', { grant: { jti: 'grant-bbbbbbbbbbbbbbbb', exp: seconds + 260 } })(dataset);
    }, { systemNowMs: T0 + 200_000 });
    expect(h.stored().usedGrants.map((g) => g.jti)).toEqual(['grant-aaaaaaaaaaaaaaaa', 'grant-bbbbbbbbbbbbbbbb']);

    // Exactly 300 s after expiry it is still kept; one second later it is dropped.
    store.commit(rename('Three'), { systemNowMs: (seconds + 360) * 1000 });
    expect(h.stored().usedGrants.map((g) => g.jti)).toEqual(['grant-aaaaaaaaaaaaaaaa', 'grant-bbbbbbbbbbbbbbbb']);
    store.commit(rename('Four'), { systemNowMs: (seconds + 361) * 1000 });
    expect(h.stored().usedGrants.map((g) => g.jti)).toEqual(['grant-bbbbbbbbbbbbbbbb']);
    store.commit(rename('Five'), { systemNowMs: (seconds + 2000) * 1000 });
    expect(h.stored().usedGrants).toEqual([]);
  });

  it('test mode refuses to write to a store without the test marker', () => {
    h = createHarness({ marker: false });
    const before = h.fingerprint();
    const mutate = vi.fn(rename());
    const err = errorOf(() => store.commit(mutate));
    expect(err.code).toBe('STORE_NOT_PERMITTED');
    expect(err.message).toBe('Test mode refuses to write to a store that is not a marked test store.');
    expect(mutate).not.toHaveBeenCalled();
    expect(h.fingerprint()).toBe(before);
    expect(h.files()).toEqual(['fieldwork.json']);
  });

  it('records the runtime mode on the event (demo workspace)', () => {
    h = createHarness({ mode: 'demo', seed: false });
    // First write of a demo workspace starts from the committed seed.
    const outcome = store.commit(rename('Demo change'));
    expect(outcome.event.mode).toBe('demo');
    const saved = h.stored();
    expect(saved.revision).toBe(1);
    expect(saved.projects).toHaveLength(8);
    expect(saved.projects[0].projectName).toBe('Demo change');
    // There was no previous file, so there is nothing to back up.
    expect(h.files()).toEqual([store.TEST_MARKER, 'fieldwork.json']);
  });

  it('creates the operational store, and its folder, on the first write', () => {
    h = createHarness({ mode: 'operational', seed: false });
    process.env.QUOTAPILOT_DATA_FILE = path.join(h.dir, 'nested', 'operational', 'fieldwork.json');
    const outcome = store.commit((dataset) => {
      expect(dataset).toEqual(store.emptyDataset('quotapilot-operational'));
      return { result: 'first', audit: auditRecord({ projectIds: [] }) };
    });
    expect(outcome.event.mode).toBe('operational');
    const saved = JSON.parse(fs.readFileSync(process.env.QUOTAPILOT_DATA_FILE, 'utf8'));
    expect(saved).toMatchObject({ datasetId: 'quotapilot-operational', revision: 1, projects: [] });
    expect(saved.auditEvents).toHaveLength(1);
    expect(store.loadDataset().source).toBe('RUNTIME_STORE');
  });

  it('takes over a lock that was abandoned long ago', () => {
    h = createHarness();
    const lock = `${h.file}.lock`;
    fs.writeFileSync(lock, JSON.stringify({ pid: 1, at: '2026-01-01T00:00:00.000Z' }));
    const longAgo = new Date(Date.now() - 60_000);
    fs.utimesSync(lock, longAgo, longAgo);
    const outcome = store.commit(rename('After a crash'));
    expect(outcome.revision).toBe(1);
    expect(h.stored().projects[0].projectName).toBe('After a crash');
    expect(fs.existsSync(lock)).toBe(false);
  });

  it('gives up with STORE_BUSY while another writer holds the lock, changing nothing', () => {
    h = createHarness();
    const lock = `${h.file}.lock`;
    const held = JSON.stringify({ pid: 1, at: new Date().toISOString() });
    fs.writeFileSync(lock, held);
    const before = h.fingerprint();
    const mutate = vi.fn(rename());
    const err = errorOf(() => store.commit(mutate));
    expect(err.code).toBe('STORE_BUSY');
    expect(err.message).toBe('Another change is being saved. Nothing was changed; try again.');
    expect(mutate).not.toHaveBeenCalled();
    expect(h.fingerprint()).toBe(before);
    // The other writer's lock is left alone.
    expect(fs.readFileSync(lock, 'utf8')).toBe(held);
    expect(h.files()).toEqual([store.TEST_MARKER, 'fieldwork.json', 'fieldwork.json.lock']);
  }, 30_000);
});

describe('audit trail integrity', () => {
  const threeEvents = () => {
    // A test may build more than one trail: the previous store is removed before the next is created.
    if (h) h.cleanup();
    h = createHarness();
    store.commit(rename('One'), { systemNowMs: T0 });
    store.commit(rename('Two'), { systemNowMs: T0 + 1000 });
    store.commit(rename('Three'), { systemNowMs: T0 + 2000 });
    return h.stored();
  };
  const loadFails = (document) => {
    h.overwrite(document);
    const err = errorOf(() => store.loadDataset());
    expect(err && err.code).toBe('DATA_INVALID');
    return err.message;
  };

  it('accepts an untouched trail, and an empty one', () => {
    const saved = threeEvents();
    expect(store.auditChainProblems([])).toEqual([]);
    expect(store.auditChainProblems(saved.auditEvents)).toEqual([]);
    expect(store.validateStoreDocument(saved)).toEqual([]);
    expect(store.loadDataset().dataset.auditEvents).toHaveLength(3);
  });
  it('detects an edited event', () => {
    const saved = threeEvents();
    saved.auditEvents[1].actor = 'mallory';
    expect(store.auditChainProblems(saved.auditEvents)).toEqual(['audit event 2: content does not match its hash']);
    expect(loadFails(saved)).toContain('audit event 2: content does not match its hash');
  });
  it('detects an edited change summary and an edited time', () => {
    const summary = threeEvents();
    summary.auditEvents[0].summary.counts.updated = 0;
    expect(loadFails(summary)).toContain('audit event 1: content does not match its hash');
    const time = threeEvents();
    time.auditEvents[2].occurredAt = '2020-01-01T00:00:00.000Z';
    expect(loadFails(time)).toContain('audit event 3: content does not match its hash');
  });
  it('detects an edited event whose own hash was recalculated', () => {
    const saved = threeEvents();
    saved.auditEvents[1].actor = 'mallory';
    saved.auditEvents[1].hash = store.auditHash(saved.auditEvents[1]);
    expect(store.auditChainProblems(saved.auditEvents)).toEqual(['audit event 3: does not follow the previous event']);
    expect(loadFails(saved)).toContain('audit event 3: does not follow the previous event');
  });
  it('detects a deleted event', () => {
    const middle = threeEvents();
    middle.auditEvents.splice(1, 1);
    expect(store.auditChainProblems(middle.auditEvents)).toEqual([
      'audit event 2: sequence number is 3', 'audit event 2: does not follow the previous event',
    ]);
    loadFails(middle);
    const first = threeEvents();
    first.auditEvents.shift();
    expect(loadFails(first)).toContain('audit event 1: sequence number is 2');
  });
  it('detects reordered events', () => {
    const saved = threeEvents();
    [saved.auditEvents[0], saved.auditEvents[1]] = [saved.auditEvents[1], saved.auditEvents[0]];
    expect(store.auditChainProblems(saved.auditEvents)).toEqual([
      'audit event 1: sequence number is 2', 'audit event 1: does not follow the previous event',
      'audit event 2: sequence number is 1', 'audit event 2: does not follow the previous event',
      'audit event 3: does not follow the previous event',
    ]);
    loadFails(saved);
  });
  it('detects an inserted event', () => {
    const saved = threeEvents();
    const forged = { ...saved.auditEvents[2], seq: 4, eventId: 'evt_forged', prevHash: saved.auditEvents[2].hash };
    forged.hash = 'f'.repeat(64);
    saved.auditEvents.push(forged);
    expect(loadFails(saved)).toContain('audit event 4: content does not match its hash');
  });
  it('a tampered store is neither served nor written to', () => {
    const saved = threeEvents();
    saved.auditEvents[0].actor = 'mallory';
    h.overwrite(saved);
    const before = h.fingerprint();
    expect(h.read('listProjects')).toMatchObject({ ok: false, error: { code: 'DATA_INVALID' } });
    expect(h.read('getAuditTrail', 'ALL')).toMatchObject({ ok: false, error: { code: 'DATA_INVALID' } });
    expect(codeOf(() => store.commit(rename('Four')))).toBe('DATA_INVALID');
    expect(h.fingerprint()).toBe(before);
    expect(fs.existsSync(`${h.file}.lock`)).toBe(false);
  });
});

describe('resetTestStore', () => {
  it('replaces a marked test store with the document given', () => {
    h = createHarness();
    store.commit(rename('Changed'));
    expect(h.stored().revision).toBe(1);
    store.resetTestStore(freshSeed());
    expect(fs.readFileSync(h.file, 'utf8')).toBe(seedText());
    expect(store.loadDataset().dataset).toMatchObject({ revision: 0, auditEvents: [] });
  });
  it('creates the store when it does not exist yet', () => {
    h = createHarness({ seed: false });
    store.resetTestStore(freshSeed());
    expect(fs.readFileSync(h.file, 'utf8')).toBe(seedText());
  });
  it('refuses a test store that carries no marker', () => {
    h = createHarness({ marker: false });
    const changed = freshSeed();
    changed.datasetId = 'must-survive';
    h.overwrite(changed);
    const before = h.fingerprint();
    const err = errorOf(() => store.resetTestStore(freshSeed()));
    expect(err.code).toBe('RESET_NOT_PERMITTED');
    expect(err.message).toBe('Reset refused: the target is not a marked, isolated test store.');
    expect(h.fingerprint()).toBe(before);
    expect(h.files()).toEqual(['fieldwork.json']);
  });
  it.each(['demo', 'operational'])('refuses the %s store even when its folder carries the marker', (mode) => {
    h = createHarness({ mode });
    const before = h.fingerprint();
    expect(codeOf(() => store.resetTestStore(freshSeed()))).toBe('RESET_NOT_PERMITTED');
    expect(h.fingerprint()).toBe(before);
  });
  it('refuses the demo workspace when no mode is set at all', () => {
    h = createHarness({ mode: null });
    const before = h.fingerprint();
    expect(codeOf(() => store.resetTestStore(freshSeed()))).toBe('RESET_NOT_PERMITTED');
    expect(h.fingerprint()).toBe(before);
  });
  it('refuses an invalid document and keeps the store', () => {
    h = createHarness();
    const before = h.fingerprint();
    const invalid = freshSeed();
    invalid.synthetic = false;
    const err = errorOf(() => store.resetTestStore(invalid));
    expect(err.code).toBe('DATA_INVALID');
    expect(err.message).toMatch(/^Reset refused: /);
    expect(codeOf(() => store.resetTestStore({ ...freshSeed(), schemaVersion: 1 }))).toBe('DATA_INVALID');
    expect(h.fingerprint()).toBe(before);
  });
});

describe('tools/reset-data.js', () => {
  const quiet = () => ({
    log: vi.spyOn(console, 'log').mockImplementation(() => {}),
    error: vi.spyOn(console, 'error').mockImplementation(() => {}),
  });
  const printed = (spy) => spy.mock.calls.map((args) => args.join(' ')).join('\n');

  it('main([]) refuses the demo workspace', () => {
    const changed = freshSeed();
    changed.datasetId = 'demo-with-operator-changes';
    h = createHarness({ mode: 'demo', seed: changed });
    const out = quiet();
    const before = h.fingerprint();
    expect(resetMain([])).toBe(1);
    expect(h.fingerprint()).toBe(before);
    expect(h.files()).toEqual([store.TEST_MARKER, 'fieldwork.json']);
    expect(printed(out.error)).toContain('Reset refused: this is not a marked test store.');
    expect(out.log).not.toHaveBeenCalled();
  });
  it('main([]) refuses the demo workspace when no mode is set, and with stray arguments', () => {
    h = createHarness({ mode: null });
    quiet();
    const before = h.fingerprint();
    expect(resetMain([])).toBe(1);
    expect(resetMain(['--confirm'])).toBe(1);
    expect(resetMain(['--force', '--yes'])).toBe(1);
    expect(h.fingerprint()).toBe(before);
  });
  it('--demo without --confirm only reports what it would do', () => {
    h = createHarness({ mode: 'demo' });
    const out = quiet();
    const before = h.fingerprint();
    expect(resetMain(['--demo'])).toBe(2);
    expect(h.fingerprint()).toBe(before);
    expect(h.files()).toEqual([store.TEST_MARKER, 'fieldwork.json']);
    expect(printed(out.log)).toContain('Re-run with --confirm');
  });
  it('--demo without --confirm has nothing to do when the workspace has no saved changes', () => {
    h = createHarness({ mode: 'demo', seed: false });
    quiet();
    expect(resetMain(['--demo'])).toBe(0);
    expect(h.files()).toEqual([store.TEST_MARKER]);
  });
  it('--demo --confirm restores a demo workspace (a temporary one here) and backs the old file up first', () => {
    const changed = freshSeed();
    changed.datasetId = 'demo-with-operator-changes';
    h = createHarness({ mode: 'demo', seed: changed });
    // Guard: this must be the temporary folder, never services/fieldwork/data.
    expect(store.resolveStore().dir).toBe(h.dir);
    expect(h.dir.startsWith(store.DATA_DIR)).toBe(false);
    const out = quiet();
    const previous = fs.readFileSync(h.file);
    expect(resetMain(['--demo', '--confirm'])).toBe(0);
    // A demo workspace is restored to the demo seed (the demo reference time), not the test fixture.
    expectSeedAsNewStoreInstance(h.file, demoSeedText());
    expect(JSON.parse(fs.readFileSync(h.file, 'utf8')).referenceTime).toBe('2026-12-05T05:00:00Z');
    const backups = h.files().filter((name) => /^fieldwork\.backup-.+\.json$/.test(name));
    expect(backups).toHaveLength(1);
    expect(fs.readFileSync(path.join(h.dir, backups[0])).equals(previous)).toBe(true);
    expect(printed(out.log)).toContain('8 projects, 52 snapshots');
    expect(printed(out.log)).not.toContain(h.dir);
  });
  it('--demo --confirm --reference-time restores the demo story as of a chosen reference time', () => {
    h = createHarness({ mode: 'demo', seed: freshSeed() });
    expect(store.resolveStore().dir).toBe(h.dir);
    const out = quiet();
    expect(resetMain(['--demo', '--confirm', '--reference-time=2026-12-05T07:00:00Z'])).toBe(0);
    expectSeedAsNewStoreInstance(h.file, demoSeedText('2026-12-05T07:00:00Z'));
    expect(printed(out.log)).toContain('demo reference time 2026-12-05T07:00:00Z');
  });
  it('refuses an invalid --reference-time and never applies one to a test store', () => {
    h = createHarness({ mode: 'demo', seed: freshSeed() });
    const out = quiet();
    const before = h.fingerprint();
    expect(resetMain(['--demo', '--confirm', '--reference-time=5 Dec 2026'])).toBe(1);
    expect(h.fingerprint()).toBe(before);
    h.cleanup();
    h = createHarness();
    const testBefore = h.fingerprint();
    expect(resetMain(['--reference-time=2026-12-05T05:00:00Z'])).toBe(1);
    expect(h.fingerprint()).toBe(testBefore);
    expect(printed(out.error)).toContain('Test stores always use the fixture seed');
  });
  it('never resets the operational store, whatever flags are given', () => {
    const operational = store.emptyDataset('quotapilot-operational');
    h = createHarness({ mode: 'operational', seed: operational });
    const out = quiet();
    const before = h.fingerprint();
    expect(resetMain([])).toBe(1);
    expect(resetMain(['--demo', '--confirm'])).toBe(1);
    expect(h.fingerprint()).toBe(before);
    expect(h.files()).toEqual([store.TEST_MARKER, 'fieldwork.json']);
    expect(printed(out.error)).toContain('the operational store is never reset by this tool');
  });
  it('resets a marked test store to the seed', () => {
    h = createHarness();
    quiet();
    store.commit(rename('Changed'));
    const changedGeneration = h.stored().storeGeneration;
    expect(resetMain([])).toBe(0);
    const first = expectSeedAsNewStoreInstance(h.file);
    expect(first).not.toBe(changedGeneration);
    // Every reset is a new instance, even of identical data.
    expect(resetMain([])).toBe(0);
    expect(expectSeedAsNewStoreInstance(h.file)).not.toBe(first);
  });
  it('labels a test store with the run ID when one is given, and refuses a malformed one', () => {
    h = createHarness();
    quiet();
    process.env.QUOTAPILOT_TEST_RUN_ID = 'run-42';
    expect(resetMain([])).toBe(0);
    expect(h.stored().datasetId).toBe('quotapilot-test-run-42');
    expect(h.read('getServiceHealth').data.dataset.datasetId).toBe('quotapilot-test-run-42');
    const before = h.fingerprint();
    process.env.QUOTAPILOT_TEST_RUN_ID = 'bad id; rm -rf';
    expect(resetMain([])).toBe(1);
    expect(h.fingerprint()).toBe(before);
  });
  it('refuses a test store without the marker', () => {
    h = createHarness({ marker: false });
    const out = quiet();
    const before = h.fingerprint();
    expect(resetMain([])).toBe(1);
    expect(resetMain(['--demo', '--confirm'])).toBe(1);
    expect(h.fingerprint()).toBe(before);
    expect(printed(out.error)).toContain('Reset refused: the target is not a marked, isolated test store.');
  });
  it('refuses test mode without a named store, and an unknown mode', () => {
    h = createHarness();
    const out = quiet();
    const before = h.fingerprint();
    delete process.env.QUOTAPILOT_DATA_FILE;
    expect(resetMain([])).toBe(1);
    expect(printed(out.error)).toContain('Reset refused: Test mode needs an explicit, isolated data store');
    process.env.QUOTAPILOT_DATA_FILE = h.file;
    process.env.QUOTAPILOT_MODE = 'production';
    expect(resetMain(['--demo', '--confirm'])).toBe(1);
    expect(h.fingerprint()).toBe(before);
  });
});
