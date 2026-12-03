// Operator session and request checks. Server-side only.
//
// The operator is identified HERE, at the trusted web server, never by anything a browser
// or another caller claims: a session cookie signed with the server's secret proves that
// the access code was presented. The cookie is HttpOnly and SameSite=Strict.
//
// Every state-changing request is additionally checked for
//   - a same-origin request to an allowed (loopback) host name, and
//   - a CSRF token bound to the session.

import crypto from "node:crypto";
import { cookies, headers } from "next/headers";
import { SESSION_COOKIE, SESSION_HOURS, allowedHosts } from "./config";
import { AccessError } from "./errors";
import { accessCodeMatches, loadOperator, sessionSecret } from "./security";

export interface Session {
  /** Random session identifier. */
  sid: string;
  /** Operator ID from the server's operator record. This is the actor written to the audit trail. */
  operatorId: string;
  expiresAt: number;
}

const b64url = (value: Buffer | string) => Buffer.from(value).toString("base64url");

function sign(secret: Buffer, text: string): string {
  return crypto.createHmac("sha256", secret).update(text, "utf8").digest("base64url");
}

function sameText(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

// Access code attempts are limited across the whole server, not per browser: there is one operator.
const MAX_FAILURES = 5;
const WINDOW_MS = 5 * 60_000;
const LOCK_MS = 60_000;
const attempts = { failures: [] as number[], lockedUntil: 0 };

export type SignInResult =
  | { ok: true; operatorId: string }
  | { ok: false; reason: "NOT_CONFIGURED" | "LOCKED" | "WRONG_CODE" };

/** Checks the access code and, when it matches, sets the session cookie. */
export async function signIn(accessCode: string): Promise<SignInResult> {
  const operator = loadOperator();
  const secret = sessionSecret();
  if (!operator || !secret) return { ok: false, reason: "NOT_CONFIGURED" };

  const now = Date.now();
  if (now < attempts.lockedUntil) return { ok: false, reason: "LOCKED" };
  if (!accessCodeMatches(operator, accessCode)) {
    attempts.failures = [...attempts.failures.filter((at) => now - at < WINDOW_MS), now];
    if (attempts.failures.length >= MAX_FAILURES) {
      attempts.lockedUntil = now + LOCK_MS;
      attempts.failures = [];
    }
    return { ok: false, reason: "WRONG_CODE" };
  }
  attempts.failures = [];

  const expiresAt = now + SESSION_HOURS * 3_600_000;
  const body = b64url(JSON.stringify({ sid: crypto.randomBytes(18).toString("base64url"), op: operator.operatorId, exp: expiresAt }));
  const requestHeaders = await headers();
  (await cookies()).set(SESSION_COOKIE, `${body}.${sign(secret, body)}`, {
    httpOnly: true,
    sameSite: "strict",
    path: "/",
    // The dashboard is served over plain HTTP on loopback; mark the cookie Secure whenever it is not.
    secure: requestHeaders.get("x-forwarded-proto") === "https",
    expires: new Date(expiresAt),
  });
  return { ok: true, operatorId: operator.operatorId };
}

export async function signOut(): Promise<void> {
  (await cookies()).delete(SESSION_COOKIE);
}

/** The current operator session, or null. A session is valid only for the operator record that issued it. */
export async function getSession(): Promise<Session | null> {
  const secret = sessionSecret();
  const operator = loadOperator();
  if (!secret || !operator) return null;
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token || token.length > 1024) return null;
  const [body, signature, ...rest] = token.split(".");
  if (!body || !signature || rest.length > 0 || !sameText(sign(secret, body), signature)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as { sid?: unknown; op?: unknown; exp?: unknown };
    if (typeof payload.sid !== "string" || typeof payload.op !== "string" || typeof payload.exp !== "number") return null;
    if (payload.exp <= Date.now() || payload.op !== operator.operatorId) return null;
    return { sid: payload.sid, operatorId: payload.op, expiresAt: payload.exp };
  } catch {
    return null;
  }
}

/** CSRF token for forms rendered for this session. */
export function csrfTokenFor(session: Session): string {
  const secret = sessionSecret();
  if (!secret) throw new AccessError("NOT_CONFIGURED", "Operator access is not set up on this server.");
  return sign(secret, `csrf:${session.sid}`);
}

/** Refuses a request that does not come from this dashboard's own pages on an allowed host. */
export async function assertSameOrigin(): Promise<void> {
  const requestHeaders = await headers();
  const refused = () => new AccessError("REQUEST_REJECTED", "The request did not come from this dashboard, so it was refused.");
  const host = (requestHeaders.get("x-forwarded-host") ?? requestHeaders.get("host") ?? "").toLowerCase();
  const hostName = host.replace(/:\d+$/, "");
  if (!host || !allowedHosts().includes(hostName)) throw refused();

  const origin = requestHeaders.get("origin");
  if (origin) {
    let originHost = "";
    try {
      originHost = new URL(origin).host.toLowerCase();
    } catch {
      throw refused();
    }
    if (originHost !== host) throw refused();
    return;
  }
  // No Origin header: accept only when the browser itself states the request is same-origin.
  if (requestHeaders.get("sec-fetch-site") !== "same-origin") throw refused();
}

/**
 * Gate for every state-changing request: same-origin, a valid session and a matching CSRF
 * token. Returns the session; the operator ID in it is the only actor the app ever uses.
 */
export async function authoriseRequest(csrfToken: unknown): Promise<Session> {
  await assertSameOrigin();
  const session = await getSession();
  if (!session) throw new AccessError("SIGN_IN_REQUIRED", "Your operator session has ended. Sign in again, then repeat the change.");
  if (typeof csrfToken !== "string" || !sameText(csrfTokenFor(session), csrfToken)) {
    throw new AccessError("REQUEST_REJECTED", "The form's security token was missing or wrong, so the request was refused. Reload the page and try again.");
  }
  return session;
}
