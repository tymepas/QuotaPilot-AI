// Local security material for one installation (or one test run).
//
//   grant-signing-key.pem   Ed25519 PRIVATE key. Read only by the web server, which signs
//                           short-lived, single-use operation grants with it.
//   grant-public-key.pem    The matching public key. Given to the backend (through the
//                           Gateway process environment) so it can verify grants. Not secret.
//   session-secret          Random secret the web server signs session cookies with.
//   operator.json           The operator's ID and a salted scrypt hash of the access code.
//   operator-access-code.txt  Only when the code was GENERATED (npm run operator:init, and
//                           the disposable credentials of the automated tests): the code in
//                           clear, written once for the operator to read and then delete.
//                           When the operator chooses the code at the hidden prompt
//                           (npm run operator:set-code) this file is never written, and a
//                           leftover one is removed.
//
// Nothing here is ever printed, logged or committed. The folder is git-ignored.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const FILES = Object.freeze({
  privateKey: "grant-signing-key.pem",
  publicKey: "grant-public-key.pem",
  sessionSecret: "session-secret",
  operator: "operator.json",
  accessCode: "operator-access-code.txt",
});

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 32 };

function hashAccessCode(code, salt) {
  return crypto.scryptSync(code, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
}

function writePrivate(file, content) {
  fs.writeFileSync(file, content, { mode: 0o600 });
}

export const ACCESS_CODE_MIN_LENGTH = 12;
export const ACCESS_CODE_MAX_LENGTH = 128;

/** The form in which an access code is hashed and compared: surrounding spaces and letter case do not count. */
export const normaliseAccessCode = (code) => String(code).trim().toUpperCase();

/**
 * Why a chosen access code is not acceptable, or null when it is. The message never repeats the code.
 * @param {unknown} code
 * @returns {string|null}
 */
export function accessCodeProblem(code) {
  if (typeof code !== "string") return "The access code must be text.";
  const value = normaliseAccessCode(code);
  if (value.length < ACCESS_CODE_MIN_LENGTH) return `The access code must be at least ${ACCESS_CODE_MIN_LENGTH} characters.`;
  if (value.length > ACCESS_CODE_MAX_LENGTH) return `The access code must be at most ${ACCESS_CODE_MAX_LENGTH} characters.`;
  if (new Set(value).size < 6) return "The access code must use at least six different characters.";
  return null;
}

/**
 * Creates whatever is missing. Existing material is kept unless rotation is requested.
 * @param {string} dir
 * @param {{ operatorId?: string, rotateKeys?: boolean, rotateCode?: boolean, accessCode?: string }} [options]
 *   accessCode  a code the operator chose (already checked with accessCodeProblem). It is stored
 *               only as a salted hash and is never written in clear; without it a code is generated.
 * @returns {{ created: string[], kept: string[] }} file names only, never contents
 */
export function ensureSecurityMaterial(dir, options = {}) {
  // Checked before anything is created, so a refused code leaves nothing behind.
  const chosen = typeof options.accessCode === "string";
  if (chosen && accessCodeProblem(options.accessCode) !== null) throw new Error("The chosen access code is not acceptable.");
  fs.mkdirSync(dir, { recursive: true });
  const created = [];
  const kept = [];
  const at = (name) => path.join(dir, name);

  const haveKeys = fs.existsSync(at(FILES.privateKey)) && fs.existsSync(at(FILES.publicKey));
  if (!haveKeys || options.rotateKeys) {
    const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
    writePrivate(at(FILES.privateKey), privateKey.export({ type: "pkcs8", format: "pem" }));
    fs.writeFileSync(at(FILES.publicKey), publicKey.export({ type: "spki", format: "pem" }));
    created.push(FILES.privateKey, FILES.publicKey);
  } else {
    kept.push(FILES.privateKey, FILES.publicKey);
  }

  if (!fs.existsSync(at(FILES.sessionSecret)) || options.rotateKeys) {
    writePrivate(at(FILES.sessionSecret), crypto.randomBytes(48).toString("base64url"));
    created.push(FILES.sessionSecret);
  } else {
    kept.push(FILES.sessionSecret);
  }

  if (!fs.existsSync(at(FILES.operator)) || options.rotateCode || chosen) {
    const previous = fs.existsSync(at(FILES.operator)) ? JSON.parse(fs.readFileSync(at(FILES.operator), "utf8")) : null;
    // 20 characters from an unambiguous alphabet, in groups of five.
    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    const raw = Array.from(crypto.randomBytes(20), (byte) => alphabet[byte % alphabet.length]).join("");
    const code = chosen ? normaliseAccessCode(options.accessCode) : raw.match(/.{5}/g).join("-");
    const salt = crypto.randomBytes(16);
    const operator = {
      operatorId: options.operatorId ?? previous?.operatorId ?? "operator-1",
      accessCode: { algorithm: "scrypt", ...SCRYPT, salt: salt.toString("base64"), hash: hashAccessCode(code, salt).toString("base64") },
      createdAt: new Date().toISOString(),
    };
    writePrivate(at(FILES.operator), `${JSON.stringify(operator, null, 2)}\n`);
    if (chosen) {
      // A chosen code exists only in the operator's head and as a hash. An older generated code is no longer valid.
      fs.rmSync(at(FILES.accessCode), { force: true });
      created.push(FILES.operator);
    } else {
      writePrivate(at(FILES.accessCode), `${code}\n`);
      created.push(FILES.operator, FILES.accessCode);
    }
  } else {
    kept.push(FILES.operator);
  }
  return { created, kept };
}

/** The grant verification key as base64 SPKI DER, or null when it has not been created. Not secret. */
export function readPublicKey(dir) {
  try {
    const key = crypto.createPublicKey(fs.readFileSync(path.join(dir, FILES.publicKey), "utf8"));
    if (key.asymmetricKeyType !== "ed25519") return null;
    return key.export({ type: "spki", format: "der" }).toString("base64");
  } catch {
    return null;
  }
}
