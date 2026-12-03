/**
 * Shared test harness: an isolated, throw-away data store in the OS temp folder.
 *
 * Nothing here ever points at services/fieldwork/data. Every harness creates its own temp
 * folder, sets the runtime environment for it, and restores the environment and removes the
 * folder in cleanup(). Not a test file (no ".test." in its name).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import serviceModule from '../../index.js';
import seedModule from '../../tools/build-seed.js';
import storeModule from '../../src/store.js';
import authModule from '../../src/auth.js';

const { FieldworkService, FieldworkOperations } = serviceModule;
const { buildSeed } = seedModule;

export const ENV_KEYS = ['QUOTAPILOT_MODE', 'QUOTAPILOT_DATA_FILE', 'QUOTAPILOT_TEST_NOW', 'QUOTAPILOT_WRITES', 'QUOTAPILOT_GRANT_PUBLIC_KEY'];
export const REFERENCE_TIME = '2026-12-03T09:00:00Z';
export const REFERENCE_MS = Date.parse(REFERENCE_TIME);
/** The five ingestion mutations. Each takes fieldwork data and a grant. */
export const WRITE_METHODS = ['registerProject', 'recordSnapshot', 'importCsv', 'recordSoftLaunchReview', 'updateFieldworkStage'];
/** The Phase 3 mutations of internal recovery actions. They need an operator approval as well (tests/actions.test.js). */
export const ACTION_WRITE_METHODS = ['recordRecoveryAction', 'updateRecoveryActionStatus'];
/** Every method of FieldworkOperations. */
export const ALL_WRITE_METHODS = [...WRITE_METHODS, ...ACTION_WRITE_METHODS];

/**
 * A fresh copy of the synthetic seed that is safe to modify.
 * buildSeed() hands out the quota groups and rule overrides of its module-level scenario
 * definitions by reference, so a test that edits its result directly would change every
 * later seed built in the same process. Tests therefore always work on a deep copy.
 */
export function freshSeed() {
  return JSON.parse(JSON.stringify(buildSeed()));
}

/** Code of the error a function throws, or null when it does not throw. */
export function codeOf(fn) {
  try {
    fn();
    return null;
  } catch (err) {
    return err && err.code ? err.code : `UNCODED:${err && err.message}`;
  }
}

/** The error a function throws (fails the caller's assertion with null when it does not throw). */
export function errorOf(fn) {
  try {
    fn();
    return null;
  } catch (err) {
    return err;
  }
}

/** A valid registration of a project that is in full launch at the reference time. */
export function registration(overrides = {}) {
  return {
    projectId: 'QP-2701', projectName: 'Pet Food Usage Study', clientName: 'Pawline', market: 'Canada', marketCode: 'CA',
    fieldworkStage: 'FULL_LAUNCH', targetSample: 300, expectedIncidencePct: 30, expectedLoiMinutes: 10, currency: 'CAD',
    startAt: '2026-11-30T12:00:00Z', fullLaunchAt: '2026-11-30T12:00:00Z', deadlineAt: '2026-12-12T22:00:00Z', timezone: 'America/Toronto',
    quotaGroups: [{
      groupId: 'region', name: 'Region', kind: 'MARGINAL', dimensions: ['Region'],
      cells: [
        { cellId: 'EAST', label: 'East', attributes: { Region: 'East' }, target: 150 },
        { cellId: 'WEST', label: 'West', attributes: { Region: 'West' }, target: 150 },
      ],
    }],
    ...overrides,
  };
}

/**
 * Creates an isolated store and points the runtime at it.
 *
 * @param {{ mode?: 'demo'|'test'|'operational'|null, writes?: boolean, marker?: boolean, seed?: boolean|object }} [options]
 *   mode    runtime mode (null leaves QUOTAPILOT_MODE unset, which means demo)
 *   writes  enable writes with a freshly generated Ed25519 key pair
 *   marker  put the test-store marker file in the folder
 *   seed    true = write the synthetic seed, false = leave the store file absent, object = write that document
 */
export function createHarness(options = {}) {
  const { mode = 'test', writes = true, marker = true, seed = true } = options;
  const saved = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quotapilot-unit-'));
  const file = path.join(dir, 'fieldwork.json');
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const publicKeyBase64 = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');

  if (marker) fs.writeFileSync(path.join(dir, storeModule.TEST_MARKER), 'test');
  for (const key of ENV_KEYS) delete process.env[key];
  if (mode !== null) process.env.QUOTAPILOT_MODE = mode;
  process.env.QUOTAPILOT_DATA_FILE = file;
  if (writes) {
    process.env.QUOTAPILOT_WRITES = 'enabled';
    process.env.QUOTAPILOT_GRANT_PUBLIC_KEY = publicKeyBase64;
  }
  if (seed) fs.writeFileSync(file, `${JSON.stringify(seed === true ? freshSeed() : seed, null, 2)}\n`);

  const harness = {
    dir,
    file,
    publicKey,
    privateKey,
    publicKeyBase64,
    actor: 'operator-1',
    /** Mints a grant for one operation and its exact business arguments. */
    grant(operation, args, extra = {}) {
      return authModule.createGrant({ privateKey, operation, args, actor: harness.actor, ...extra });
    },
    /** Calls a read or preview method and parses the envelope. */
    read(method, ...args) {
      return JSON.parse(FieldworkService[method](...args));
    },
    /** Calls a write method with a freshly minted, valid grant and parses the envelope. */
    write(method, ...args) {
      return JSON.parse(FieldworkOperations[method](...args, harness.grant(method, args)));
    },
    /** Calls a write method with the grant given (any value) and parses the envelope. */
    writeWith(method, args, grant) {
      return JSON.parse(FieldworkOperations[method](...args, grant));
    },
    /** SHA-256 of the store file's bytes, or null when the file does not exist. */
    fingerprint() {
      return fs.existsSync(file) ? crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') : null;
    },
    /** The stored document, parsed. */
    stored() {
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    },
    /** Overwrites the store file with a document (bypassing the application, as an outside edit would). */
    overwrite(document) {
      fs.writeFileSync(file, typeof document === 'string' ? document : `${JSON.stringify(document, null, 2)}\n`);
    },
    /** Names of the files in the store folder, sorted. */
    files() {
      return fs.readdirSync(dir).sort();
    },
    cleanup() {
      for (const key of ENV_KEYS) {
        if (saved[key] === undefined) delete process.env[key];
        else process.env[key] = saved[key];
      }
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
  return harness;
}
