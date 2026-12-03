// Preview binding: what makes "confirm" save exactly what "preview" showed. Server-side only.
//
// A change is previewed first and confirmed second. The confirmation comes back from the
// browser, so its arguments are browser-controlled. Before this server signs a grant for
// them, it requires a preview token that it issued itself, and that proves:
//
//   - a successful (valid) preview was made
//   - by this operator, in this operator session,
//   - for this operation,
//   - of exactly these arguments (SHA-256 of the argument list),
//   - against the store as it was (its revision, runtime mode and store kind),
//   - recently (the token expires), and not yet used for a confirmation.
//
// The token is an HMAC made with the server's session secret. It is not a grant: it gives
// the backend nothing and authorises nothing by itself. The grant is signed only after the
// token has been verified, with a different key that never leaves this server either.
// The token carries no secret, no payload and no session identifier: only hashes and tags.

import crypto from "node:crypto";
import { PREVIEW_LIFETIME_SECONDS } from "./config";
import { AccessError } from "./errors";
import type { Operation } from "./grants";

const VERSION = "p1";
const MAX_TOKEN_CHARS = 1024;
/** A token whose issue time is this far in the future was not made by this server's clock. */
const CLOCK_SKEW_MS = 60_000;

/** The state of the fieldwork store that a preview was calculated against. */
export interface StoreState {
  revision: number | null;
  mode: string | null;
  storeKind: string | null;
}

export interface PreviewBinding {
  operation: Operation;
  /** The exact arguments that were previewed, in order. */
  args: string[];
  /** Identifier of the operator session (never placed in the token). */
  sessionId: string;
  operatorId: string;
  store: StoreState;
}

/** What a verified token says about the preview it was issued for. */
export interface VerifiedPreview {
  nonce: string;
  expiresAtMs: number;
  store: StoreState;
}

interface TokenPayload {
  op: string;
  /** SHA-256 of the previewed argument list. */
  sha256: string;
  /** Tag of the operator session: an HMAC of its identifier, not the identifier. */
  st: string;
  actor: string;
  rev: number | null;
  mode: string | null;
  store: string | null;
  iat: number;
  exp: number;
  nonce: string;
}

const hmac = (secret: Buffer, text: string): string => crypto.createHmac("sha256", secret).update(text, "utf8").digest("base64url");

function sameText(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

/** Hash that binds a preview to its exact arguments (the same construction a grant uses). */
export function argumentsHash(args: string[]): string {
  return crypto.createHash("sha256").update(JSON.stringify(args.map((arg) => String(arg))), "utf8").digest("hex");
}

const sessionTag = (secret: Buffer, sessionId: string): string => hmac(secret, `preview-session:${sessionId}`);
const signature = (secret: Buffer, head: string): string => hmac(secret, `preview-token:${head}`);

/** Issues the token for one successful preview. */
export function issuePreviewToken(secret: Buffer, binding: PreviewBinding, nowMs: number = Date.now()): string {
  const payload: TokenPayload = {
    op: binding.operation,
    sha256: argumentsHash(binding.args),
    st: sessionTag(secret, binding.sessionId),
    actor: binding.operatorId,
    rev: binding.store.revision,
    mode: binding.store.mode,
    store: binding.store.storeKind,
    iat: nowMs,
    exp: nowMs + PREVIEW_LIFETIME_SECONDS * 1000,
    nonce: crypto.randomBytes(18).toString("base64url"),
  };
  const head = `${VERSION}.${Buffer.from(JSON.stringify(payload), "utf8").toString("base64url")}`;
  return `${head}.${signature(secret, head)}`;
}

const refuse = (code: ConstructorParameters<typeof AccessError>[0], message: string) => new AccessError(code, message);

/**
 * Verifies that a confirmation carries the token of a preview of exactly this operation
 * and these arguments, made in this operator session. Throws AccessError otherwise; nothing
 * may be signed or sent to the backend unless this returns.
 */
export function verifyPreviewToken(
  secret: Buffer,
  token: unknown,
  expected: { operation: Operation; args: string[]; sessionId: string; operatorId: string },
  nowMs: number = Date.now(),
): VerifiedPreview {
  if (typeof token !== "string" || token.trim() === "") {
    throw refuse("PREVIEW_REQUIRED", "This change has not been previewed. Preview it, check the result, then confirm.");
  }
  const invalid = () => refuse("PREVIEW_INVALID", "The preview this confirmation refers to is not one this server issued. Preview the change again.");
  if (token.length > MAX_TOKEN_CHARS) throw invalid();
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== VERSION) throw invalid();
  const head = `${parts[0]}.${parts[1]}`;
  if (!sameText(signature(secret, head), parts[2])) throw invalid();

  let payload: TokenPayload;
  try {
    payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as TokenPayload;
  } catch {
    throw invalid();
  }
  const text = (value: unknown) => typeof value === "string" && value.length > 0;
  const nullableText = (value: unknown) => value === null || typeof value === "string";
  if (!text(payload.op) || !text(payload.sha256) || !text(payload.st) || !text(payload.actor) || !text(payload.nonce)
    || !Number.isFinite(payload.iat) || !Number.isFinite(payload.exp)
    || !(payload.rev === null || Number.isInteger(payload.rev)) || !nullableText(payload.mode) || !nullableText(payload.store)) {
    throw invalid();
  }
  // Never longer-lived than this server issues, and never from the future.
  if (payload.exp - payload.iat > PREVIEW_LIFETIME_SECONDS * 1000 || payload.iat > nowMs + CLOCK_SKEW_MS) throw invalid();
  if (nowMs >= payload.exp) {
    throw refuse("PREVIEW_EXPIRED", "This preview is too old to confirm. Preview the change again, then confirm it.");
  }
  if (!sameText(payload.st, sessionTag(secret, expected.sessionId)) || payload.actor !== expected.operatorId) {
    throw refuse("PREVIEW_OTHER_SESSION", "This preview was made in another operator session. Preview the change again in this session.");
  }
  if (payload.op !== expected.operation) {
    throw refuse("PREVIEW_MISMATCH", "This preview is for a different kind of change. Preview this change, then confirm it.");
  }
  if (!sameText(payload.sha256, argumentsHash(expected.args))) {
    throw refuse("PREVIEW_MISMATCH", "The data sent for confirmation is not the data that was previewed, so nothing was saved. Preview the change again.");
  }
  return { nonce: payload.nonce, expiresAtMs: payload.exp, store: { revision: payload.rev, mode: payload.mode, storeKind: payload.store } };
}

/**
 * Refuses a confirmation when the store is no longer the one the preview was calculated
 * against. Any saved change in between (the revision moved), or another workspace, means
 * the previewed result may no longer be what would be saved.
 */
export function assertPreviewFresh(verified: VerifiedPreview, current: StoreState): void {
  const same = verified.store.revision !== null && verified.store.revision === current.revision
    && verified.store.mode === current.mode && verified.store.storeKind === current.storeKind;
  if (!same) {
    throw refuse("PREVIEW_STALE", "The fieldwork data changed after this preview was made, so its figures may no longer hold. Nothing was saved. Preview the change again.");
  }
}

// --------------------------------------------------------------------------------------
// One confirmation per preview, and one change at a time, in this server process.
//
// This web server is the only holder of the grant signing key, so every change to a store
// passes through it. The used-token register stops a token from confirming twice while the
// server runs; after a restart the store revision does the same job, because every saved
// change moves it. The queue makes "check the revision, then save" one step: no other
// change from this server can land in between.

const usedPreviews = new Map<string, number>();

/** Refuses a preview that was already used for a confirmation. Checked first, so a replay is reported as a replay. */
export function assertPreviewUnused(verified: VerifiedPreview): void {
  if (usedPreviews.has(verified.nonce)) {
    throw refuse("PREVIEW_USED", "This preview has already been used to confirm a change. Preview again to make another change.");
  }
}

/** Marks a verified preview as used. Throws when it was already used for a confirmation. */
export function consumePreview(verified: VerifiedPreview, nowMs: number = Date.now()): void {
  for (const [nonce, expiresAtMs] of usedPreviews) if (expiresAtMs <= nowMs) usedPreviews.delete(nonce);
  assertPreviewUnused(verified);
  usedPreviews.set(verified.nonce, verified.expiresAtMs);
}

let changeQueue: Promise<unknown> = Promise.resolve();

/** Runs one change after every earlier one has finished, whether it succeeded or failed. */
export function inChangeOrder<T>(work: () => Promise<T>): Promise<T> {
  const run = changeQueue.then(work, work);
  changeQueue = run.then(() => undefined, () => undefined);
  return run;
}
