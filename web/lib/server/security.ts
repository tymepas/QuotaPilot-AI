// The web server's local security material, read from the security folder
// (.quotapilot/ by default, created by "npm run operator:init").
//
//   operator.json          operator ID and a salted scrypt hash of the access code
//   session-secret         secret for signing session cookies and CSRF tokens
//   grant-signing-key.pem  Ed25519 private key for signing operation grants
//
// Nothing read here is ever logged, returned to a browser or sent to the Gateway.
// The backend receives only the matching PUBLIC key, from the Gateway launcher.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { securityDir } from "./config";

export interface OperatorRecord {
  operatorId: string;
  accessCode: { algorithm: "scrypt"; N: number; r: number; p: number; keylen: number; salt: string; hash: string };
}

function read(name: string): string | null {
  try {
    return fs.readFileSync(/* turbopackIgnore: true */ path.join(securityDir(), name), "utf8");
  } catch {
    return null;
  }
}

/** The operator allowed to make changes, or null when "npm run operator:init" has not been run. */
export function loadOperator(): OperatorRecord | null {
  const text = read("operator.json");
  if (!text) return null;
  try {
    const record = JSON.parse(text) as Partial<OperatorRecord>;
    const code = record.accessCode;
    if (typeof record.operatorId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{1,39}$/.test(record.operatorId)) return null;
    if (!code || code.algorithm !== "scrypt" || typeof code.salt !== "string" || typeof code.hash !== "string") return null;
    if (![code.N, code.r, code.p, code.keylen].every((value) => Number.isInteger(value) && value > 0)) return null;
    return { operatorId: record.operatorId, accessCode: code };
  } catch {
    return null;
  }
}

/** Secret for session cookies and CSRF tokens, or null when it has not been created. */
export function sessionSecret(): Buffer | null {
  const text = read("session-secret")?.trim();
  return text && text.length >= 32 ? Buffer.from(text, "utf8") : null;
}

/** Private key for operation grants, or null when it has not been created. */
export function grantSigningKey(): crypto.KeyObject | null {
  const pem = read("grant-signing-key.pem");
  if (!pem) return null;
  try {
    const key = crypto.createPrivateKey(pem);
    return key.asymmetricKeyType === "ed25519" ? key : null;
  } catch {
    return null;
  }
}

/** True when everything needed to identify the operator and authorise a change exists. */
export function securityConfigured(): boolean {
  return loadOperator() !== null && sessionSecret() !== null && grantSigningKey() !== null;
}

/** Checks an access code against the stored salted hash, in constant time. */
export function accessCodeMatches(operator: OperatorRecord, submitted: string): boolean {
  const { N, r, p, keylen, salt, hash } = operator.accessCode;
  const code = submitted.trim().toUpperCase();
  if (code.length === 0 || code.length > 128) return false;
  try {
    const expected = Buffer.from(hash, "base64");
    const actual = crypto.scryptSync(code, Buffer.from(salt, "base64"), keylen, { N, r, p });
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}
