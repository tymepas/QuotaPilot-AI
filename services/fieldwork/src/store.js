'use strict';
/**
 * Local JSON persistence for the fieldwork store.
 *
 * One JSON document per store, schema-versioned and validated on every read and before
 * every write. A mutation is committed as ONE atomic file replacement that carries the data
 * change, its audit event and the consumed authorisation grant together, so those three
 * can never disagree after a crash.
 *
 * Runtime mode (QUOTAPILOT_MODE) is explicit and decides both the store and the clock:
 *   demo         the synthetic demo workspace (data/fieldwork.json, falling back to the
 *                committed demo seed, data/demo-seed.json, until the first write); fixed
 *                reference clock: the dataset's own referenceTime
 *   test         an isolated store that MUST be named with QUOTAPILOT_DATA_FILE and must
 *                carry a test-store marker; deterministic injected clock
 *   operational  data/operational/fieldwork.json; real system clock
 * Unset means demo, and every response says which mode answered.
 *
 * Store generation: every store document carries a random `storeGeneration`, the identity of
 * this workspace instance. It is assigned when a store is created (reset tools) and on the first
 * saved change of a store that has none, and it is replaced by the supported restore procedure
 * (tools/rotate-generation.js). An approval is bound to the generation AND the revision, so a
 * store that was reset or restored does not make an outstanding approval valid again merely
 * because its revision matches. A document that has no generation yet (the committed seed, or a
 * store written before generations existed) is identified by a value derived from the file it
 * was read from; that value is never persisted.
 *
 * Concurrency: writers take an exclusive lock file. A lock older than LOCK_STALE_MS is
 * treated as abandoned. Readers never lock: they see either the old or the new document.
 */
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { validateDataset, SCHEMA_VERSION } = require('./model');

const DATA_DIR = path.join(__dirname, '..', 'data');
/** The deterministic test fixture seed (reference time 3 December 2026, 09:00 UTC). */
const SEED_FILE = path.join(DATA_DIR, 'seed.json');
/** The demo workspace seed: the same synthetic story as of the demo reference time (tools/build-seed.js). */
const DEMO_SEED_FILE = path.join(DATA_DIR, 'demo-seed.json');
const TEST_MARKER = '.quotapilot-test-store';
const MODES = Object.freeze(['demo', 'test', 'operational']);
const LOCK_STALE_MS = 15_000;
const LOCK_WAIT_MS = 8_000;
const GENESIS_HASH = '0'.repeat(64);

class ServiceError extends Error {
  /**
   * @param {string} code
   * @param {string} message
   * @param {object} [details] safe, structured detail for the caller (never secrets or file paths)
   */
  constructor(code, message, details) {
    super(message);
    this.name = 'ServiceError';
    this.code = code;
    this.details = details;
  }
}

/** Runtime mode. Anything unrecognised is refused rather than guessed. */
function runtimeMode() {
  const raw = (process.env.QUOTAPILOT_MODE || '').trim().toLowerCase();
  if (raw === '') return 'demo';
  if (!MODES.includes(raw)) throw new ServiceError('MODE_INVALID', 'QUOTAPILOT_MODE must be demo, test or operational.');
  return raw;
}

/** Where the store of the current mode lives. */
function resolveStore() {
  const mode = runtimeMode();
  const override = (process.env.QUOTAPILOT_DATA_FILE || '').trim();
  if (mode === 'test') {
    if (!override) throw new ServiceError('STORE_NOT_CONFIGURED', 'Test mode needs an explicit, isolated data store (QUOTAPILOT_DATA_FILE).');
    const file = path.resolve(override);
    return { mode, kind: 'TEST_STORE', file, dir: path.dirname(file), seedFallback: false };
  }
  if (mode === 'operational') {
    const file = override ? path.resolve(override) : path.join(DATA_DIR, 'operational', 'fieldwork.json');
    return { mode, kind: 'OPERATIONAL_STORE', file, dir: path.dirname(file), seedFallback: false };
  }
  const file = override ? path.resolve(override) : path.join(DATA_DIR, 'fieldwork.json');
  return { mode, kind: 'DEMO_WORKSPACE', file, dir: path.dirname(file), seedFallback: true };
}

/** Path of the runtime store (kept for the Phase 0 tools and tests). */
function storeFile() {
  return resolveStore().file;
}

/** A store may be wiped only if it is a marked test store. The demo and operational stores never qualify. */
function isPermittedTestStore(store) {
  return store.kind === 'TEST_STORE' && fs.existsSync(path.join(store.dir, TEST_MARKER));
}

/** An empty, valid store document (operational mode starts from this). */
function emptyDataset(datasetId) {
  return {
    schemaVersion: SCHEMA_VERSION,
    datasetId,
    synthetic: true,
    notice: 'Synthetic data only. No real respondent, client or commercial records may be stored.',
    seed: null,
    referenceTime: '2026-12-03T09:00:00Z',
    revision: 0,
    metricDefinitions: {},
    projects: [],
    snapshots: [],
    quotaObservations: [],
    vendors: [],
    allocations: [],
    vendorObservations: [],
    commitments: [],
    softLaunchReviews: [],
    imports: [],
    usedGrants: [],
    auditEvents: [],
  };
}

/** Deterministic JSON: object keys sorted, so a hash does not depend on key order. */
function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
}

const sha256 = (text) => crypto.createHash('sha256').update(text, 'utf8').digest('hex');

function auditHash(event) {
  const { hash: _hash, ...rest } = event;
  return sha256(canonicalJson(rest));
}

/**
 * Checks the audit trail: contiguous sequence numbers and an unbroken hash chain.
 * This detects edits, deletions and reordering made outside the application. It is a local
 * integrity check, not an externally anchored tamper-proof log.
 * @returns {string[]} problems
 */
function auditChainProblems(events) {
  const problems = [];
  let previous = GENESIS_HASH;
  events.forEach((event, index) => {
    if (event.seq !== index + 1) problems.push(`audit event ${index + 1}: sequence number is ${event.seq}`);
    if (event.prevHash !== previous) problems.push(`audit event ${index + 1}: does not follow the previous event`);
    if (auditHash(event) !== event.hash) problems.push(`audit event ${index + 1}: content does not match its hash`);
    previous = event.hash;
  });
  return problems;
}

function validateStoreDocument(dataset) {
  const problems = validateDataset(dataset);
  if (problems.length === 0) problems.push(...auditChainProblems(dataset.auditEvents));
  // Every saved change adds exactly one audit event and one revision, starting from zero.
  // A store whose newest events were removed therefore no longer matches its revision.
  if (problems.length === 0 && dataset.revision !== dataset.auditEvents.length) {
    problems.push(`revision is ${dataset.revision} but the audit trail holds ${dataset.auditEvents.length} event(s)`);
  }
  return problems;
}

/** A new, random identity for a store instance. */
function newGeneration() {
  return `gen_${crypto.randomUUID()}`;
}

/**
 * The identity of the store instance a document belongs to. A persisted generation is
 * authoritative. A document without one is identified by the file it was read from (its
 * creation time and size), so replacing that file by copying another over it changes the
 * identity; an empty operational store that was never written has a fixed placeholder.
 * @param {any} dataset
 * @param {string|null} file the file the document was read from, or null when none exists
 */
function generationOf(dataset, file) {
  if (dataset && typeof dataset.storeGeneration === 'string' && dataset.storeGeneration.trim() !== '') return dataset.storeGeneration;
  let identity = 'no-file';
  if (file) {
    try {
      const stat = fs.statSync(file);
      identity = `${Math.round(stat.birthtimeMs)}:${stat.size}`;
    } catch {
      identity = 'unreadable';
    }
  }
  return `legacy_${sha256(`${dataset && dataset.datasetId}|${identity}`).slice(0, 32)}`;
}

function readDocument(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (err) {
    const missing = err && /** @type {any} */ (err).code === 'ENOENT';
    throw new ServiceError(missing ? 'DATA_NOT_INITIALISED' : 'DATA_UNREADABLE',
      missing ? 'The fieldwork data store does not exist yet.' : 'The fieldwork data store could not be read.');
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new ServiceError('DATA_UNREADABLE', 'The fieldwork data store is not valid JSON. If a .bak file exists beside it, that is the last revision saved before the damaged one; see docs/DATA_MODEL.md, "Recovery".');
  }
}

/**
 * Reads and validates the store of the current mode.
 * @returns {{ dataset: any, source: 'RUNTIME_STORE'|'SEED'|'EMPTY', store: ReturnType<typeof resolveStore> }}
 */
function loadDataset() {
  const store = resolveStore();
  let dataset;
  let source;
  let readFrom = null;
  if (fs.existsSync(store.file)) {
    dataset = readDocument(store.file);
    source = 'RUNTIME_STORE';
    readFrom = store.file;
  } else if (store.seedFallback) {
    dataset = readDocument(DEMO_SEED_FILE);
    source = 'SEED';
    readFrom = DEMO_SEED_FILE;
  } else if (store.mode === 'operational') {
    dataset = emptyDataset('quotapilot-operational');
    source = 'EMPTY';
  } else {
    throw new ServiceError('DATA_NOT_INITIALISED', 'The isolated test store has not been created.');
  }
  // Schema versions are never guessed at or upgraded silently.
  if (!dataset || typeof dataset !== 'object' || dataset.schemaVersion !== SCHEMA_VERSION) {
    const found = dataset && typeof dataset === 'object' ? JSON.stringify(dataset.schemaVersion ?? null) : 'none';
    throw new ServiceError('DATA_SCHEMA_UNSUPPORTED',
      `The fieldwork data store uses schema version ${found}; this service needs version ${SCHEMA_VERSION}. `
      + 'For the synthetic demo workspace, run "npm run demo:reset -- --confirm" (the existing file is backed up first). See docs/DATA_MODEL.md, "Schema versions".');
  }
  const problems = validateStoreDocument(dataset);
  if (problems.length > 0) {
    throw new ServiceError('DATA_INVALID', `The fieldwork dataset failed validation: ${problems.slice(0, 3).join('; ')}`);
  }
  return { dataset, source, store, generation: generationOf(dataset, readFrom) };
}

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** Takes the exclusive writer lock, waiting briefly for another writer to finish. */
function acquireLock(lockFile) {
  const deadline = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    try {
      const fd = fs.openSync(lockFile, 'wx');
      fs.writeSync(fd, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }));
      fs.closeSync(fd);
      return;
    } catch (err) {
      const code = err && /** @type {any} */ (err).code;
      // On Windows, creating the lock while another writer is deleting it fails for a moment
      // with EPERM, EACCES or EBUSY ("delete pending"). That is contention, not an unwritable
      // store: wait and retry. Only if it persists until the deadline is the store unwritable.
      if (code === 'EPERM' || code === 'EACCES' || code === 'EBUSY') {
        if (Date.now() > deadline) throw new ServiceError('STORE_UNAVAILABLE', 'The fieldwork data store is not writable.');
        sleepSync(25);
        continue;
      }
      if (code !== 'EEXIST') {
        throw new ServiceError('STORE_UNAVAILABLE', 'The fieldwork data store is not writable.');
      }
      try {
        if (Date.now() - fs.statSync(lockFile).mtimeMs > LOCK_STALE_MS) { fs.rmSync(lockFile, { force: true }); continue; }
      } catch { continue; }
      if (Date.now() > deadline) throw new ServiceError('STORE_BUSY', 'Another change is being saved. Nothing was changed; try again.');
      sleepSync(25);
    }
  }
}

function renameWithRetry(from, to) {
  for (let attempt = 0; ; attempt++) {
    try {
      fs.renameSync(from, to);
      return;
    } catch (err) {
      const code = err && /** @type {any} */ (err).code;
      if (attempt >= 8 || !['EPERM', 'EBUSY', 'EACCES'].includes(code)) throw err;
      sleepSync(20 * (attempt + 1));
    }
  }
}

/** Writes the document to a temporary file, flushes it, then swaps it into place. */
function writeAtomically(file, dataset, faults) {
  const temp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    const fd = fs.openSync(temp, 'w');
    try {
      fs.writeSync(fd, `${JSON.stringify(dataset, null, 2)}\n`);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    if (faults && faults.beforeReplace) faults.beforeReplace();
    if (fs.existsSync(file)) fs.copyFileSync(file, `${file}.bak`);
    renameWithRetry(temp, file);
  } catch (err) {
    fs.rmSync(temp, { force: true });
    if (err instanceof ServiceError) throw err;
    throw new ServiceError('STORE_WRITE_FAILED', 'The change could not be saved. Nothing was changed.');
  }
}

/**
 * Commits one mutation.
 *
 * `mutate(dataset, context)` receives a private copy of the current document and returns
 * `{ result, audit }`. It may add or change business records, but it must not touch the
 * audit trail: the trail is restored from the original before the new event is appended.
 * If `mutate` throws, or the result fails validation, nothing is written.
 *
 * @param {(dataset: any, context: { nowIso: string, store: object }) => { result: any, audit: object, grant?: { jti: string, exp: number } }} mutate
 * @param {{ systemNowMs?: number, faults?: { beforeReplace?: () => void } }} [options]
 */
function commit(mutate, options = {}) {
  const store = resolveStore();
  if (store.mode === 'test' && !isPermittedTestStore(store)) {
    throw new ServiceError('STORE_NOT_PERMITTED', 'Test mode refuses to write to a store that is not a marked test store.');
  }
  fs.mkdirSync(store.dir, { recursive: true });
  const lockFile = `${store.file}.lock`;
  acquireLock(lockFile);
  try {
    const { dataset: current, generation } = loadDataset();
    const working = JSON.parse(JSON.stringify(current));
    const systemNowMs = options.systemNowMs ?? Date.now();
    const nowIso = new Date(systemNowMs).toISOString();
    // The callback runs under the writer lock, on the document as it is stored at this moment.
    // Whatever it checks against working.revision, generation or systemNowMs is therefore checked
    // atomically with the save: no other writer can change the store in between.
    const outcome = mutate(working, { nowIso, systemNowMs, generation, store });

    // Ordinary mutations cannot rewrite history: the existing trail is taken from the stored document.
    working.auditEvents = current.auditEvents.map((event) => ({ ...event }));
    const previous = working.auditEvents.length > 0 ? working.auditEvents[working.auditEvents.length - 1].hash : GENESIS_HASH;
    const event = {
      seq: working.auditEvents.length + 1,
      eventId: `evt_${crypto.randomUUID()}`,
      occurredAt: nowIso,
      mode: store.mode,
      ...outcome.audit,
      prevHash: previous,
    };
    event.hash = auditHash(event);
    working.auditEvents.push(event);

    const nowSeconds = Math.floor(systemNowMs / 1000);
    working.usedGrants = current.usedGrants.filter((g) => g.exp >= nowSeconds - 300);
    if (outcome.grant) working.usedGrants.push({ jti: outcome.grant.jti, exp: outcome.grant.exp });
    working.revision = current.revision + 1;
    // The store instance keeps its identity across changes. A store that has none yet gets one
    // with its first saved change; the derived identity of an unwritten store is never persisted.
    working.storeGeneration = typeof current.storeGeneration === 'string' && current.storeGeneration.trim() !== '' ? current.storeGeneration : newGeneration();

    const problems = validateStoreDocument(working);
    if (problems.length > 0) {
      throw new ServiceError('CHANGE_REJECTED', `The change would leave the data inconsistent, so nothing was saved: ${problems.slice(0, 3).join('; ')}`);
    }
    writeAtomically(store.file, working, options.faults);
    return { result: outcome.result, event, revision: working.revision, generation: working.storeGeneration };
  } finally {
    fs.rmSync(lockFile, { force: true });
  }
}

/**
 * Replaces a store with a fresh document. Fails closed: only a marked test store may be
 * reset this way. The demo workspace and the operational store are never reset by code
 * paths that tests or the application use.
 */
function resetTestStore(dataset) {
  const store = resolveStore();
  if (!isPermittedTestStore(store)) {
    throw new ServiceError('RESET_NOT_PERMITTED', 'Reset refused: the target is not a marked, isolated test store.');
  }
  const problems = validateStoreDocument(dataset);
  if (problems.length > 0) throw new ServiceError('DATA_INVALID', `Reset refused: ${problems.slice(0, 3).join('; ')}`);
  writeAtomically(store.file, dataset);
}

/**
 * Gives the store of the current mode a new generation, under the writer lock, without
 * changing its data, revision or audit trail. This is the last step of the supported restore
 * procedure: every approval that was outstanding for the old generation is refused afterwards.
 * @returns {{ previous: string, generation: string, revision: number }}
 */
function rotateGeneration() {
  const store = resolveStore();
  if (store.mode === 'test' && !isPermittedTestStore(store)) {
    throw new ServiceError('STORE_NOT_PERMITTED', 'Test mode refuses to write to a store that is not a marked test store.');
  }
  if (!fs.existsSync(store.file)) throw new ServiceError('DATA_NOT_INITIALISED', 'There is no saved store file to give a new generation.');
  const lockFile = `${store.file}.lock`;
  acquireLock(lockFile);
  try {
    const { dataset: current, generation: previous } = loadDataset();
    const working = JSON.parse(JSON.stringify(current));
    working.storeGeneration = newGeneration();
    const problems = validateStoreDocument(working);
    if (problems.length > 0) throw new ServiceError('DATA_INVALID', `The store was not changed: ${problems.slice(0, 3).join('; ')}`);
    writeAtomically(store.file, working);
    return { previous, generation: working.storeGeneration, revision: working.revision };
  } finally {
    fs.rmSync(lockFile, { force: true });
  }
}

module.exports = {
  ServiceError, DATA_DIR, SEED_FILE, DEMO_SEED_FILE, TEST_MARKER, MODES, GENESIS_HASH,
  runtimeMode, resolveStore, storeFile, isPermittedTestStore, emptyDataset, canonicalJson, sha256, auditHash,
  auditChainProblems, validateStoreDocument, loadDataset, commit, resetTestStore, writeAtomically,
  newGeneration, generationOf, rotateGeneration,
};
