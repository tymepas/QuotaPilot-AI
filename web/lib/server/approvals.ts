// Approval of an internal recovery action. Server-side only.
//
// The copilot can PROPOSE an action. It cannot approve one: an approval exists only when a
// signed-in operator has been shown the exact proposal (as the backend validated and
// normalised it) and has explicitly confirmed it. This module issues the token that carries
// that review from the review step to the confirm step, and turns a verified token into the
// approval the backend checks.
//
// The token is an HMAC made with the server's session secret over:
//   the operation, the SHA-256 of the exact proposal text, a tag of the operator session, the
//   operator, the store generation, the store revision, mode and kind, issue and expiry
//   time, and a unique approval identifier.
// The proposal text itself comes back from the browser, so it is trusted only after its
// hash matches the token. The token is not a grant and carries no secret. Nothing here is
// ever given to a model.
//
// The backend is the authority. It re-checks generation, revision, expiry and reuse under
// its writer lock, atomically with the save (services/fieldwork/src/actions.js), so the
// checks hold across web server restarts and for any other caller. The register below only
// lets this process refuse an obvious repeat without a round trip.

import crypto from "node:crypto";
import { AccessError } from "./errors";

const VERSION = "a1";
const OPERATION = "recordRecoveryAction";
const MAX_TOKEN_CHARS = 1400;
const CLOCK_SKEW_MS = 60_000;
/** How long a reviewed proposal may be confirmed. The backend refuses anything longer than 15 minutes. */
export const APPROVAL_LIFETIME_SECONDS = 600;

export interface ApprovalBinding {
  /** The canonical proposal text the backend returned from its preview. */
  proposalJson: string;
  sessionId: string;
  operatorId: string;
  store: { revision: number; storeGeneration: string; mode: string | null; storeKind: string | null };
}

/** The approval as the backend receives it (signed over by the operator grant). */
export interface Approval {
  approvalId: string;
  operatorId: string;
  expectedRevision: number;
  storeGeneration: string;
  issuedAtMs: number;
  expiresAtMs: number;
  proposalSha256: string;
}

interface TokenPayload {
  op: string;
  sha256: string;
  st: string;
  actor: string;
  gen: string;
  rev: number;
  mode: string | null;
  store: string | null;
  iat: number;
  exp: number;
  aid: string;
}

const hmac = (secret: Buffer, text: string): string => crypto.createHmac("sha256", secret).update(text, "utf8").digest("base64url");
const sessionTag = (secret: Buffer, sessionId: string): string => hmac(secret, `approval-session:${sessionId}`);
const signature = (secret: Buffer, head: string): string => hmac(secret, `approval-token:${head}`);

function sameText(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

/** SHA-256 of the exact proposal text. The backend computes the same over its canonical form. */
export const proposalHash = (proposalJson: string): string => crypto.createHash("sha256").update(proposalJson, "utf8").digest("hex");

/** Issues the review token for one proposal the operator is about to be shown. */
export function issueApprovalToken(secret: Buffer, binding: ApprovalBinding, nowMs: number = Date.now()): { token: string; expiresAtMs: number; approvalId: string } {
  const payload: TokenPayload = {
    op: OPERATION,
    sha256: proposalHash(binding.proposalJson),
    st: sessionTag(secret, binding.sessionId),
    actor: binding.operatorId,
    gen: binding.store.storeGeneration,
    rev: binding.store.revision,
    mode: binding.store.mode,
    store: binding.store.storeKind,
    iat: nowMs,
    exp: nowMs + APPROVAL_LIFETIME_SECONDS * 1000,
    aid: crypto.randomBytes(18).toString("base64url"),
  };
  const head = `${VERSION}.${Buffer.from(JSON.stringify(payload), "utf8").toString("base64url")}`;
  return { token: `${head}.${signature(secret, head)}`, expiresAtMs: payload.exp, approvalId: payload.aid };
}

const refuse = (code: ConstructorParameters<typeof AccessError>[0], message: string) => new AccessError(code, message);

/**
 * Verifies that a confirmation carries the token of a review of exactly this proposal, made
 * in this operator session, and returns the approval to send to the backend. Throws
 * AccessError otherwise: nothing may be signed or sent unless this returns.
 */
export function verifyApprovalToken(
  secret: Buffer,
  token: unknown,
  expected: { proposalJson: string; sessionId: string; operatorId: string },
  nowMs: number = Date.now(),
): Approval {
  if (typeof token !== "string" || token.trim() === "") {
    throw refuse("APPROVAL_REQUIRED", "This action has not been reviewed. Review the proposal, then confirm it.");
  }
  const invalid = () => refuse("APPROVAL_INVALID", "The review this confirmation refers to is not one this server issued. Review the proposal again.");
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
  if (payload.op !== OPERATION || !text(payload.sha256) || !text(payload.st) || !text(payload.actor) || !text(payload.gen) || !text(payload.aid)
    || !Number.isInteger(payload.rev) || payload.rev < 0 || !Number.isInteger(payload.iat) || !Number.isInteger(payload.exp)
    || !nullableText(payload.mode) || !nullableText(payload.store)) {
    throw invalid();
  }
  if (payload.exp - payload.iat > APPROVAL_LIFETIME_SECONDS * 1000 || payload.iat > nowMs + CLOCK_SKEW_MS) throw invalid();
  if (nowMs >= payload.exp) {
    throw refuse("APPROVAL_EXPIRED", "This review is too old to confirm. Nothing was recorded. Review the proposal again, then confirm it.");
  }
  if (!sameText(payload.st, sessionTag(secret, expected.sessionId)) || payload.actor !== expected.operatorId) {
    throw refuse("APPROVAL_OTHER_SESSION", "This proposal was reviewed in another operator session. Review it again in this session.");
  }
  if (!sameText(payload.sha256, proposalHash(expected.proposalJson))) {
    throw refuse("APPROVAL_MISMATCH", "The proposal sent for confirmation is not the proposal that was reviewed, so nothing was recorded. Review the proposal again.");
  }
  return {
    approvalId: payload.aid,
    operatorId: payload.actor,
    expectedRevision: payload.rev,
    storeGeneration: payload.gen,
    issuedAtMs: payload.iat,
    expiresAtMs: payload.exp,
    proposalSha256: payload.sha256,
  };
}

// One confirmation per review, in this process. Kept on globalThis so that every bundle of
// this server (pages, actions) shares it. The persistent protection is the backend's.
const REGISTER = Symbol.for("quotapilot.usedApprovals");
type Holder = typeof globalThis & { [REGISTER]?: Map<string, number> };
const usedApprovals = (): Map<string, number> => ((globalThis as Holder)[REGISTER] ??= new Map<string, number>());

/** Marks a verified approval as used. Throws when it was already used for a confirmation in this process. */
export function consumeApproval(approval: Approval, nowMs: number = Date.now()): void {
  const used = usedApprovals();
  for (const [id, expiresAtMs] of used) if (expiresAtMs <= nowMs) used.delete(id);
  if (used.has(approval.approvalId)) {
    throw refuse("APPROVAL_USED", "This review has already been used to record an action. Run the investigation again to prepare another.");
  }
  used.set(approval.approvalId, approval.expiresAtMs);
}
