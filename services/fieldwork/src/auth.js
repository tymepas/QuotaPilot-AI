'use strict';
/**
 * Authorisation of mutations: signed, single-use operation grants.
 *
 * The Gateway has no per-caller authentication and publishes every public method to every
 * caller (generated Graft clients and MCP alike). So the decision is made HERE, inside the
 * backend, on every mutation, and it denies by default.
 *
 * A grant is minted by the trusted web server after it has identified the operator. It is
 * an Ed25519 signature over a small payload:
 *   op      the one operation it allows
 *   sha256  hash of the exact arguments of that call (the grant is useless for other data)
 *   actor   the operator identity established by the server (never taken from the caller)
 *   aud     the service it is for
 *   iat/exp issue and expiry time, at most MAX_LIFETIME_SECONDS apart
 *   jti     a random identifier; a grant is accepted once, and its use is persisted with
 *           the change it authorised
 *
 * The backend holds only the PUBLIC key (QUOTAPILOT_GRANT_PUBLIC_KEY), so nothing running in
 * or talking to the Gateway can mint a grant. The private key stays with the web server.
 * Grants are never logged and never echoed in an error.
 *
 * Expiry always uses the real system clock, independent of the demo or test reference clock.
 */
const crypto = require('node:crypto');
const { ServiceError } = require('./store');

const AUDIENCE = 'quotapilot-fieldwork';
const GRANT_VERSION = 'v1';
const MAX_LIFETIME_SECONDS = 120;
const CLOCK_SKEW_SECONDS = 30;
const MAX_GRANT_LENGTH = 2048;

const b64url = (buffer) => Buffer.from(buffer).toString('base64url');

/** Hash that binds a grant to the exact arguments of one call. */
function bindingHash(args) {
  return crypto.createHash('sha256').update(JSON.stringify(args.map((a) => String(a))), 'utf8').digest('hex');
}

/** True when the launcher enabled writes and supplied a verification key. */
function writesEnabled() {
  return (process.env.QUOTAPILOT_WRITES || '').trim().toLowerCase() === 'enabled'
    && (process.env.QUOTAPILOT_GRANT_PUBLIC_KEY || '').trim().length > 0;
}

function publicKey() {
  const raw = (process.env.QUOTAPILOT_GRANT_PUBLIC_KEY || '').trim();
  try {
    // Node's base64 decoder ignores anything it does not recognise, so the text is checked
    // first: a key followed by other characters is refused, not silently accepted.
    if (!raw.includes('BEGIN') && Buffer.from(raw, 'base64').toString('base64') !== raw) throw new Error('not base64');
    const key = raw.includes('BEGIN')
      ? crypto.createPublicKey(raw)
      : crypto.createPublicKey({ key: Buffer.from(raw, 'base64'), format: 'der', type: 'spki' });
    if (key.asymmetricKeyType !== 'ed25519') throw new Error('wrong key type');
    return key;
  } catch {
    throw new ServiceError('WRITES_DISABLED', 'Changes are disabled: the service has no valid grant verification key.');
  }
}

/**
 * Verifies a grant for one operation and its exact arguments. Throws ServiceError on any
 * failure; returns the operator identity and the grant identifier on success.
 *
 * @param {{ grant: unknown, operation: string, args: string[], usedGrants: Array<{ jti: string }>, systemNowMs?: number }} input
 * @returns {{ actor: string, jti: string, exp: number }}
 */
function verifyGrant(input) {
  if (!writesEnabled()) {
    throw new ServiceError('WRITES_DISABLED', 'Changes are disabled on this service instance. It is running read-only.');
  }
  const key = publicKey();
  const { grant, operation, args } = input;
  if (typeof grant !== 'string' || grant.trim() === '') {
    throw new ServiceError('GRANT_REQUIRED', 'This operation changes data and needs an operator authorisation grant. None was supplied.');
  }
  const invalid = () => new ServiceError('GRANT_INVALID', 'The authorisation grant is not valid for this operation.');
  if (grant.length > MAX_GRANT_LENGTH) throw invalid();
  const parts = grant.split('.');
  if (parts.length !== 3 || parts[0] !== GRANT_VERSION) throw invalid();

  let payload;
  let signatureOk = false;
  try {
    signatureOk = crypto.verify(null, Buffer.from(`${parts[0]}.${parts[1]}`, 'utf8'), key, Buffer.from(parts[2], 'base64url'));
    payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  } catch {
    throw invalid();
  }
  if (!signatureOk || !payload || typeof payload !== 'object') throw invalid();

  const { op, sha256, actor, aud, iat, exp, jti } = payload;
  if (aud !== AUDIENCE || typeof actor !== 'string' || actor.trim() === '' || actor.length > 80) throw invalid();
  if (typeof jti !== 'string' || !/^[A-Za-z0-9_-]{16,64}$/.test(jti)) throw invalid();
  if (!Number.isInteger(iat) || !Number.isInteger(exp) || exp <= iat || exp - iat > MAX_LIFETIME_SECONDS) throw invalid();

  const nowSeconds = Math.floor((input.systemNowMs ?? Date.now()) / 1000);
  if (iat > nowSeconds + CLOCK_SKEW_SECONDS) throw invalid();
  if (nowSeconds > exp) throw new ServiceError('GRANT_EXPIRED', 'The authorisation grant has expired. Submit the change again.');

  if (op !== operation) throw new ServiceError('GRANT_MISMATCH', 'The authorisation grant was issued for a different operation.');
  const expected = Buffer.from(bindingHash(args), 'utf8');
  const given = Buffer.from(typeof sha256 === 'string' ? sha256 : '', 'utf8');
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) {
    throw new ServiceError('GRANT_MISMATCH', 'The authorisation grant was issued for different data.');
  }
  if ((input.usedGrants || []).some((used) => used.jti === jti)) {
    throw new ServiceError('GRANT_REPLAYED', 'The authorisation grant has already been used.');
  }
  return { actor: actor.trim(), jti, exp };
}

/**
 * Mints a grant. Used by tests and tooling that hold a private key; the application's own
 * grants are minted by the web server (web/lib/server/grants.ts), which implements the
 * same format. The backend itself never calls this.
 * @param {{ privateKey: crypto.KeyObject|string, operation: string, args: string[], actor: string, nowMs?: number, lifetimeSeconds?: number, jti?: string, audience?: string }} input
 */
function createGrant(input) {
  const iat = Math.floor((input.nowMs ?? Date.now()) / 1000);
  const payload = {
    op: input.operation,
    sha256: bindingHash(input.args),
    actor: input.actor,
    aud: input.audience ?? AUDIENCE,
    iat,
    exp: iat + (input.lifetimeSeconds ?? 60),
    jti: input.jti ?? crypto.randomBytes(18).toString('base64url'),
  };
  const head = `${GRANT_VERSION}.${b64url(JSON.stringify(payload))}`;
  const key = typeof input.privateKey === 'string' ? crypto.createPrivateKey(input.privateKey) : input.privateKey;
  return `${head}.${b64url(crypto.sign(null, Buffer.from(head, 'utf8'), key))}`;
}

module.exports = { AUDIENCE, GRANT_VERSION, MAX_LIFETIME_SECONDS, bindingHash, writesEnabled, verifyGrant, createGrant };
