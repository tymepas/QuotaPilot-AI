import crypto from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import authModule from '../src/auth.js';
import { createHarness, errorOf } from './helpers/harness.js';

const { AUDIENCE, GRANT_VERSION, MAX_LIFETIME_SECONDS, bindingHash, writesEnabled, verifyGrant, createGrant } = authModule;

const NOW_MS = Date.parse('2026-12-03T09:00:00Z');
const NOW_S = NOW_MS / 1000;
const OPERATION = 'recordSnapshot';
const ARGS = ['{"projectId":"QP-2601","snapshotAt":"2026-12-03T08:30:00Z","grossCompletes":700,"rejectedCompletes":21}'];
const b64url = (value) => Buffer.from(value).toString('base64url');

let h;
beforeEach(() => { h = createHarness({ seed: false }); });
afterEach(() => { h.cleanup(); });

/** A grant minted at NOW with the harness key, unless told otherwise. */
const mint = (overrides = {}) => createGrant({ privateKey: h.privateKey, operation: OPERATION, args: ARGS, actor: 'operator-1', nowMs: NOW_MS, ...overrides });
/** Signs an arbitrary payload, so malformed-but-correctly-signed grants can be tested. */
const signPayload = (payload, { key = h.privateKey, version = 'v1', raw = false } = {}) => {
  const head = `${version}.${b64url(raw ? payload : JSON.stringify(payload))}`;
  return `${head}.${b64url(crypto.sign(null, Buffer.from(head, 'utf8'), key))}`;
};
const goodPayload = (overrides = {}) => ({
  op: OPERATION, sha256: bindingHash(ARGS), actor: 'operator-1', aud: AUDIENCE, iat: NOW_S, exp: NOW_S + 60, jti: 'jti-0123456789abcdef', ...overrides,
});
const verify = (grant, overrides = {}) => verifyGrant({ grant, operation: OPERATION, args: ARGS, usedGrants: [], systemNowMs: NOW_MS, ...overrides });
const failure = (grant, overrides) => errorOf(() => verify(grant, overrides));
const codeFor = (grant, overrides) => {
  const err = failure(grant, overrides);
  return err ? err.code : null;
};

describe('constants', () => {
  it('names the audience, the grant version and the longest lifetime', () => {
    expect(AUDIENCE).toBe('quotapilot-fieldwork');
    expect(GRANT_VERSION).toBe('v1');
    expect(MAX_LIFETIME_SECONDS).toBe(120);
  });
});

describe('bindingHash', () => {
  it('is the SHA-256 of the exact arguments, in order', () => {
    expect(bindingHash(['x'])).toBe(crypto.createHash('sha256').update('["x"]', 'utf8').digest('hex'));
    expect(bindingHash(ARGS)).toMatch(/^[0-9a-f]{64}$/);
    expect(bindingHash(ARGS)).toBe(bindingHash([...ARGS]));
  });
  it('changes with any character, the order and the number of arguments', () => {
    const base = bindingHash(['project-snapshots', 'a,b\n1,2\n']);
    expect(bindingHash(['project-snapshots', 'a,b\n1,3\n'])).not.toBe(base);
    expect(bindingHash(['project-snapshots', 'a,b\n1,2\n '])).not.toBe(base);
    expect(bindingHash(['a,b\n1,2\n', 'project-snapshots'])).not.toBe(base);
    expect(bindingHash(['project-snapshots', 'a,b\n1,2\n', ''])).not.toBe(base);
    expect(bindingHash(['project-snapshotsa,b\n1,2\n'])).not.toBe(base);
    expect(bindingHash(['a', 'b'])).not.toBe(bindingHash(['a,b']));
    expect(bindingHash(['a', 'b'])).not.toBe(bindingHash(['a","b']));
    expect(bindingHash([])).not.toBe(bindingHash(['']));
  });
});

describe('writesEnabled', () => {
  it('needs both the explicit switch and a verification key', () => {
    expect(writesEnabled()).toBe(true);
    delete process.env.QUOTAPILOT_WRITES;
    expect(writesEnabled()).toBe(false);
    process.env.QUOTAPILOT_WRITES = 'enabled';
    delete process.env.QUOTAPILOT_GRANT_PUBLIC_KEY;
    expect(writesEnabled()).toBe(false);
    process.env.QUOTAPILOT_GRANT_PUBLIC_KEY = '   ';
    expect(writesEnabled()).toBe(false);
  });
  it.each(['true', '1', 'yes', 'on', 'enable', 'disabled', ''])('does not treat %j as enabled', (value) => {
    process.env.QUOTAPILOT_WRITES = value;
    expect(writesEnabled()).toBe(false);
  });
  it('accepts the switch in any case, with surrounding spaces', () => {
    process.env.QUOTAPILOT_WRITES = '  ENABLED ';
    expect(writesEnabled()).toBe(true);
  });
});

describe('createGrant', () => {
  it('produces v1.<payload>.<signature> with the documented payload', () => {
    const grant = mint({ jti: 'jti-0123456789abcdef' });
    const parts = grant.split('.');
    expect(parts).toHaveLength(3);
    expect(parts[0]).toBe('v1');
    expect(grant).toMatch(/^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    expect(JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'))).toEqual(goodPayload());
    expect(Buffer.from(parts[2], 'base64url')).toHaveLength(64);
    expect(crypto.verify(null, Buffer.from(`${parts[0]}.${parts[1]}`), h.publicKey, Buffer.from(parts[2], 'base64url'))).toBe(true);
  });
  it('gives every grant its own random identifier and a 60 second life by default', () => {
    const payloads = [mint(), mint(), mint()].map((g) => JSON.parse(Buffer.from(g.split('.')[1], 'base64url').toString('utf8')));
    expect(new Set(payloads.map((p) => p.jti)).size).toBe(3);
    for (const p of payloads) {
      expect(p.jti).toMatch(/^[A-Za-z0-9_-]{24}$/);
      expect(p.exp - p.iat).toBe(60);
    }
  });
  it('accepts the private key as PEM text', () => {
    const pem = h.privateKey.export({ type: 'pkcs8', format: 'pem' });
    expect(verify(createGrant({ privateKey: pem, operation: OPERATION, args: ARGS, actor: 'operator-1', nowMs: NOW_MS }))).toMatchObject({ actor: 'operator-1' });
  });
});

describe('verifyGrant: accepted', () => {
  it('returns the operator, the grant identifier and its expiry', () => {
    expect(verify(mint({ jti: 'jti-0123456789abcdef' }))).toEqual({ actor: 'operator-1', jti: 'jti-0123456789abcdef', exp: NOW_S + 60 });
  });
  it('takes the operator identity from the signed grant, trimmed', () => {
    expect(verify(mint({ actor: '  Priya N.  ' })).actor).toBe('Priya N.');
    expect(verify(mint({ actor: 'x'.repeat(80) })).actor).toBe('x'.repeat(80));
  });
  it('accepts the verification key as PEM text as well as base64 DER', () => {
    const grant = mint();
    process.env.QUOTAPILOT_GRANT_PUBLIC_KEY = h.publicKey.export({ type: 'spki', format: 'pem' });
    expect(verify(grant).actor).toBe('operator-1');
    process.env.QUOTAPILOT_GRANT_PUBLIC_KEY = `  ${h.publicKeyBase64}\n`;
    expect(verify(grant).actor).toBe('operator-1');
  });
  it('accepts the longest permitted lifetime and small clock differences', () => {
    expect(verify(mint({ lifetimeSeconds: 120 })).exp).toBe(NOW_S + 120);
    expect(verify(mint({ lifetimeSeconds: 1 })).exp).toBe(NOW_S + 1);
    // Issued up to 30 s "in the future" by a server whose clock runs ahead.
    expect(verify(mint({ nowMs: NOW_MS + 30_000 })).actor).toBe('operator-1');
    // Valid up to and including its expiry second.
    expect(verify(mint(), { systemNowMs: (NOW_S + 60) * 1000 + 999 }).actor).toBe('operator-1');
  });
  it('treats a missing used-grant list as empty', () => {
    expect(verify(mint(), { usedGrants: undefined }).actor).toBe('operator-1');
  });
  it('uses the real system clock when no time is given', () => {
    const fresh = createGrant({ privateKey: h.privateKey, operation: OPERATION, args: ARGS, actor: 'operator-1' });
    expect(verifyGrant({ grant: fresh, operation: OPERATION, args: ARGS, usedGrants: [] }).actor).toBe('operator-1');
    // The same grant minted at the fixed test time is long expired or not yet valid on the real clock.
    expect(['GRANT_EXPIRED', 'GRANT_INVALID']).toContain(errorOf(() => verifyGrant({ grant: mint({ nowMs: Date.now() - 3_600_000 }), operation: OPERATION, args: ARGS, usedGrants: [] })).code);
  });
});

describe('verifyGrant: WRITES_DISABLED', () => {
  it('refuses everything while writes are not enabled, valid grant or not', () => {
    const grant = mint();
    delete process.env.QUOTAPILOT_WRITES;
    for (const candidate of [grant, undefined, '', 'garbage']) {
      const err = failure(candidate);
      expect(err.code).toBe('WRITES_DISABLED');
      expect(err.message).toBe('Changes are disabled on this service instance. It is running read-only.');
    }
  });
  it('refuses everything when no verification key was supplied', () => {
    const grant = mint();
    delete process.env.QUOTAPILOT_GRANT_PUBLIC_KEY;
    expect(codeFor(grant)).toBe('WRITES_DISABLED');
    expect(codeFor(undefined)).toBe('WRITES_DISABLED');
  });
  it.each([
    ['garbage', () => 'not-a-key'],
    ['truncated key', () => h.publicKeyBase64.slice(0, 20)],
    ['a key of another type (EC P-256)', () => crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey.export({ type: 'spki', format: 'der' }).toString('base64')],
    ['an X25519 key', () => crypto.generateKeyPairSync('x25519').publicKey.export({ type: 'spki', format: 'der' }).toString('base64')],
    ['a broken PEM', () => '-----BEGIN PUBLIC KEY-----\nAAAA\n-----END PUBLIC KEY-----'],
    ['a private key in place of the public key', () => h.privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64')],
  ])('fails closed when the verification key is %s', (_label, key) => {
    const grant = mint();
    process.env.QUOTAPILOT_GRANT_PUBLIC_KEY = key();
    const err = failure(grant);
    expect(err.code).toBe('WRITES_DISABLED');
    expect(err.message).toBe('Changes are disabled: the service has no valid grant verification key.');
    expect(codeFor(undefined)).toBe('WRITES_DISABLED');
  });
});

describe('verifyGrant: GRANT_REQUIRED', () => {
  it.each([['undefined', undefined], ['null', null], ['empty text', ''], ['blank text', '   '], ['a number', 42], ['true', true], ['an object', { grant: 'x' }], ['a list', ['v1', 'a', 'b']]])(
    'refuses %s', (_label, grant) => {
      const err = failure(grant);
      expect(err.code).toBe('GRANT_REQUIRED');
      expect(err.message).toBe('This operation changes data and needs an operator authorisation grant. None was supplied.');
    });
});

describe('verifyGrant: GRANT_INVALID', () => {
  const INVALID_MESSAGE = 'The authorisation grant is not valid for this operation.';

  it.each(['garbage', 'a.b.c', 'v1.x.y', 'v1..', '..', 'v1.e30.AAAA', 'null', 'Bearer abc', 'v1.payload', 'v1.a.b.c'])('refuses the malformed grant %j', (grant) => {
    const err = failure(grant);
    expect(err.code).toBe('GRANT_INVALID');
    expect(err.message).toBe(INVALID_MESSAGE);
  });
  it('refuses a grant signed with a different key', () => {
    const other = crypto.generateKeyPairSync('ed25519').privateKey;
    expect(codeFor(mint({ privateKey: other }))).toBe('GRANT_INVALID');
    expect(codeFor(signPayload(goodPayload(), { key: other }))).toBe('GRANT_INVALID');
  });
  it('refuses a grant for another audience', () => {
    expect(codeFor(mint({ audience: 'another-service' }))).toBe('GRANT_INVALID');
    expect(codeFor(mint({ audience: 'QUOTAPILOT-FIELDWORK' }))).toBe('GRANT_INVALID');
    expect(codeFor(signPayload(goodPayload({ aud: undefined })))).toBe('GRANT_INVALID');
  });
  it('refuses a lifetime longer than 120 seconds, or not positive', () => {
    expect(codeFor(mint({ lifetimeSeconds: 121 }))).toBe('GRANT_INVALID');
    expect(codeFor(mint({ lifetimeSeconds: 86_400 }))).toBe('GRANT_INVALID');
    expect(codeFor(mint({ lifetimeSeconds: 0 }))).toBe('GRANT_INVALID');
    expect(codeFor(mint({ lifetimeSeconds: -30 }))).toBe('GRANT_INVALID');
  });
  it('refuses a payload that was changed after signing', () => {
    const [version, payload, signature] = mint().split('.');
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    for (const change of [{ actor: 'someone-else' }, { op: 'registerProject' }, { exp: decoded.exp + 30 }, { sha256: bindingHash(['other']) }, { jti: 'jti-another-0123456789' }]) {
      const forged = `${version}.${b64url(JSON.stringify({ ...decoded, ...change }))}.${signature}`;
      expect(codeFor(forged)).toBe('GRANT_INVALID');
    }
  });
  it('refuses a signature that was changed, and a signature from another grant', () => {
    const [version, payload, signature] = mint().split('.');
    const flipped = Buffer.from(signature, 'base64url');
    flipped[0] ^= 0x01;
    expect(codeFor(`${version}.${payload}.${b64url(flipped)}`)).toBe('GRANT_INVALID');
    expect(codeFor(`${version}.${payload}.${mint().split('.')[2]}`)).toBe('GRANT_INVALID');
    expect(codeFor(`${version}.${payload}.`)).toBe('GRANT_INVALID');
  });
  it('refuses another grant version even when it is correctly signed', () => {
    expect(codeFor(signPayload(goodPayload(), { version: 'v2' }))).toBe('GRANT_INVALID');
    expect(codeFor(signPayload(goodPayload(), { version: 'V1' }))).toBe('GRANT_INVALID');
    expect(verify(signPayload(goodPayload())).actor).toBe('operator-1');
  });
  it('refuses a grant longer than 2048 characters', () => {
    const grant = mint();
    expect(grant.length).toBeLessThan(2048);
    expect(codeFor(`${grant}${'='.repeat(2049 - grant.length)}`)).toBe('GRANT_INVALID');
    expect(codeFor(`v1.${'A'.repeat(4000)}.AAAA`)).toBe('GRANT_INVALID');
  });
  it.each([
    ['an empty actor', { actor: '' }],
    ['a blank actor', { actor: '   ' }],
    ['an actor longer than 80 characters', { actor: 'x'.repeat(81) }],
    ['an actor that is not text', { actor: 42 }],
    ['no actor', { actor: undefined }],
    ['an identifier that is too short', { jti: 'short-0123456789'.slice(0, 15) }],
    ['an identifier that is too long', { jti: 'j'.repeat(65) }],
    ['an identifier with other characters', { jti: 'has space 0123456789' }],
    ['no identifier', { jti: undefined }],
    ['an identifier that is not text', { jti: 1234567890123456 }],
    ['a fractional issue time', { iat: NOW_S + 0.5 }],
    ['an issue time given as text', { iat: String(NOW_S) }],
    ['no expiry', { exp: undefined }],
    ['an expiry given as text', { exp: String(NOW_S + 60) }],
    ['an expiry equal to the issue time', { exp: NOW_S }],
    ['an expiry before the issue time', { exp: NOW_S - 1 }],
    ['no issue time', { iat: undefined }],
  ])('refuses a correctly signed grant with %s', (_label, change) => {
    expect(codeFor(signPayload(goodPayload(change)))).toBe('GRANT_INVALID');
  });
  it.each([['null', 'null'], ['text', '"grant"'], ['a number', '7'], ['a list', '[1,2,3]'], ['not JSON', 'op=recordSnapshot'], ['an empty object', '{}']])(
    'refuses a correctly signed payload that is %s', (_label, raw) => {
      expect(codeFor(signPayload(raw, { raw: true }))).toBe('GRANT_INVALID');
    });
  it('refuses a grant issued more than 30 seconds in the future', () => {
    expect(codeFor(mint({ nowMs: NOW_MS + 31_000 }))).toBe('GRANT_INVALID');
    expect(codeFor(mint({ nowMs: NOW_MS + 3_600_000 }))).toBe('GRANT_INVALID');
  });
});

describe('verifyGrant: GRANT_EXPIRED', () => {
  it('refuses a grant one second after its expiry', () => {
    const grant = mint();
    const err = failure(grant, { systemNowMs: (NOW_S + 61) * 1000 });
    expect(err.code).toBe('GRANT_EXPIRED');
    expect(err.message).toBe('The authorisation grant has expired. Submit the change again.');
    expect(codeFor(grant, { systemNowMs: NOW_MS + 86_400_000 })).toBe('GRANT_EXPIRED');
  });
  it('refuses a grant minted long ago', () => {
    expect(codeFor(mint({ nowMs: NOW_MS - 61_000 }))).toBe('GRANT_EXPIRED');
    expect(codeFor(mint({ nowMs: NOW_MS - 121_000, lifetimeSeconds: 120 }))).toBe('GRANT_EXPIRED');
  });
});

describe('verifyGrant: GRANT_MISMATCH', () => {
  it('refuses a grant issued for a different operation', () => {
    const grant = mint();
    for (const operation of ['registerProject', 'importCsv', 'recordSoftLaunchReview', 'updateFieldworkStage', 'recordsnapshot', 'recordSnapshot ']) {
      const err = failure(grant, { operation });
      expect(err.code).toBe('GRANT_MISMATCH');
      expect(err.message).toBe('The authorisation grant was issued for a different operation.');
    }
  });
  it('refuses a grant when a single character of the arguments differs', () => {
    const grant = mint();
    const changed = [ARGS[0].replace('"grossCompletes":700', '"grossCompletes":701')];
    expect(changed[0]).toHaveLength(ARGS[0].length);
    const err = failure(grant, { args: changed });
    expect(err.code).toBe('GRANT_MISMATCH');
    expect(err.message).toBe('The authorisation grant was issued for different data.');
    expect(codeFor(grant, { args: [`${ARGS[0]} `] })).toBe('GRANT_MISMATCH');
    expect(codeFor(grant, { args: [ARGS[0].toLowerCase()] })).toBe('GRANT_MISMATCH');
  });
  it('refuses a grant when arguments are added, removed or reordered', () => {
    const args = ['project-snapshots', 'project_id,snapshot_at\nQP-2601,2026-12-03T08:30:00Z\n'];
    const grant = mint({ operation: 'importCsv', args });
    expect(verify(grant, { operation: 'importCsv', args }).actor).toBe('operator-1');
    expect(codeFor(grant, { operation: 'importCsv', args: [args[1], args[0]] })).toBe('GRANT_MISMATCH');
    expect(codeFor(grant, { operation: 'importCsv', args: [args[0]] })).toBe('GRANT_MISMATCH');
    expect(codeFor(grant, { operation: 'importCsv', args: [...args, 'extra'] })).toBe('GRANT_MISMATCH');
    expect(codeFor(grant, { operation: 'importCsv', args: ['quota-observations', args[1]] })).toBe('GRANT_MISMATCH');
    expect(codeFor(grant, { operation: 'importCsv', args: [] })).toBe('GRANT_MISMATCH');
  });
  it('refuses a correctly signed grant that carries no usable argument hash', () => {
    expect(codeFor(signPayload(goodPayload({ sha256: undefined })))).toBe('GRANT_MISMATCH');
    expect(codeFor(signPayload(goodPayload({ sha256: 12345 })))).toBe('GRANT_MISMATCH');
    expect(codeFor(signPayload(goodPayload({ sha256: bindingHash(ARGS).toUpperCase() })))).toBe('GRANT_MISMATCH');
    expect(codeFor(signPayload(goodPayload({ sha256: bindingHash(ARGS).slice(0, 63) })))).toBe('GRANT_MISMATCH');
  });
});

describe('verifyGrant: GRANT_REPLAYED', () => {
  it('refuses a grant whose identifier was already used', () => {
    const grant = mint({ jti: 'jti-0123456789abcdef' });
    expect(verify(grant, { usedGrants: [{ jti: 'jti-another-0123456789', exp: NOW_S + 60 }] }).jti).toBe('jti-0123456789abcdef');
    const err = failure(grant, { usedGrants: [{ jti: 'jti-another-0123456789', exp: NOW_S + 60 }, { jti: 'jti-0123456789abcdef', exp: NOW_S + 60 }] });
    expect(err.code).toBe('GRANT_REPLAYED');
    expect(err.message).toBe('The authorisation grant has already been used.');
  });
});

describe('verifyGrant: nothing secret in a refusal', () => {
  it('never repeats the grant, its payload, the key or the operator in an error', () => {
    const grant = mint({ actor: 'secret-operator-name', jti: 'jti-secret-0123456789' });
    const [, payload, signature] = grant.split('.');
    const refusals = [
      failure(grant, { operation: 'registerProject' }),
      failure(grant, { args: ['other'] }),
      failure(grant, { systemNowMs: NOW_MS + 600_000 }),
      failure(grant, { usedGrants: [{ jti: 'jti-secret-0123456789' }] }),
      failure(`${grant}x`),
      failure(mint({ audience: 'another-service', actor: 'secret-operator-name' })),
    ];
    delete process.env.QUOTAPILOT_WRITES;
    refusals.push(failure(grant));
    process.env.QUOTAPILOT_WRITES = 'enabled';
    process.env.QUOTAPILOT_GRANT_PUBLIC_KEY = h.publicKeyBase64.slice(8);
    refusals.push(failure(grant));

    expect(refusals.map((e) => e && e.code)).toEqual([
      'GRANT_MISMATCH', 'GRANT_MISMATCH', 'GRANT_EXPIRED', 'GRANT_REPLAYED', 'GRANT_INVALID', 'GRANT_INVALID', 'WRITES_DISABLED', 'WRITES_DISABLED',
    ]);
    for (const err of refusals) {
      const text = `${err.message} ${JSON.stringify(err.details ?? null)}`;
      for (const secret of [grant, payload, signature, h.publicKeyBase64, 'secret-operator-name', 'jti-secret-0123456789', bindingHash(ARGS)]) {
        expect(text).not.toContain(secret);
      }
      expect(err.details).toBeUndefined();
    }
  });
});
