// Operation grants: the web server's proof to the backend that an identified operator
// authorised exactly one change. Server-side only.
//
// The Gateway has no authentication and publishes every backend method to every caller,
// so the backend itself refuses a change unless it carries a grant that
//   - is signed with this server's Ed25519 private key (the backend holds only the public key),
//   - names the one operation and the SHA-256 of its exact arguments,
//   - names the operator this server identified,
//   - expires within seconds and is accepted once.
//
// The format mirrors services/fieldwork/src/auth.js. A grant is never logged, never sent
// to a browser and never stored.

import crypto from "node:crypto";
import { GRANT_LIFETIME_SECONDS } from "./config";
import { AccessError } from "./errors";
import { grantSigningKey } from "./security";

const AUDIENCE = "quotapilot-fieldwork";
const VERSION = "v1";

export type Operation =
  | "registerProject" | "recordSnapshot" | "importCsv" | "recordSoftLaunchReview" | "updateFieldworkStage"
  // Phase 3: internal recovery actions. The grant covers the proposal AND the approval.
  | "recordRecoveryAction" | "updateRecoveryActionStatus";

/** Hash that binds a grant to the exact arguments of one call. */
function bindingHash(args: string[]): string {
  return crypto.createHash("sha256").update(JSON.stringify(args.map((arg) => String(arg))), "utf8").digest("hex");
}

/**
 * Signs a single-use grant for one operation and its exact arguments.
 * @param operatorId the operator from the verified session; never a value supplied by the caller
 */
export function signGrant(operation: Operation, args: string[], operatorId: string): string {
  const key = grantSigningKey();
  if (!key) throw new AccessError("NOT_CONFIGURED", "This server has no grant signing key, so it cannot authorise changes. Run \"npm run operator:set-code\".");
  const issuedAt = Math.floor(Date.now() / 1000);
  const payload = {
    op: operation,
    sha256: bindingHash(args),
    actor: operatorId,
    aud: AUDIENCE,
    iat: issuedAt,
    exp: issuedAt + GRANT_LIFETIME_SECONDS,
    jti: crypto.randomBytes(18).toString("base64url"),
  };
  const head = `${VERSION}.${Buffer.from(JSON.stringify(payload), "utf8").toString("base64url")}`;
  return `${head}.${crypto.sign(null, Buffer.from(head, "utf8"), key).toString("base64url")}`;
}
