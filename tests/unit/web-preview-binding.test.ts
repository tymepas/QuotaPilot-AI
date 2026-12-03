// Preview binding: the rule that a confirmation saves exactly what was previewed.
//
// NOT an integration test: no Gateway, no browser. These tests exercise the web server's
// token rules (web/lib/server/previews.ts) directly, with throw-away secrets and an explicit
// clock, so every refusal can be reached: no preview, a foreign token, an expired one, another
// session, another operation, a changed payload, a changed store and a second use.
// The same rules are exercised through the real browser and Gateway in tests/e2e/changes.spec.ts.

import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import { PREVIEW_LIFETIME_SECONDS } from "../../web/lib/server/config";
import { AccessError } from "../../web/lib/server/errors";
import {
  argumentsHash, assertPreviewFresh, assertPreviewUnused, consumePreview, inChangeOrder, issuePreviewToken, verifyPreviewToken, type PreviewBinding,
} from "../../web/lib/server/previews";

const SECRET = crypto.randomBytes(48);
const NOW = Date.parse("2026-12-03T09:00:00Z");
const PAYLOAD = JSON.stringify({ projectId: "QP-2601", snapshotAt: "2026-12-03T08:30:00Z", grossCompletes: "662", rejectedCompletes: "21" });

const binding = (overrides: Partial<PreviewBinding> = {}): PreviewBinding => ({
  operation: "recordSnapshot",
  args: [PAYLOAD],
  sessionId: "session-A",
  operatorId: "ops-lead",
  store: { revision: 7, mode: "demo", storeKind: "DEMO_WORKSPACE" },
  ...overrides,
});
const expected = (overrides: Partial<Pick<PreviewBinding, "operation" | "args" | "sessionId" | "operatorId">> = {}) => ({
  operation: "recordSnapshot" as const, args: [PAYLOAD], sessionId: "session-A", operatorId: "ops-lead", ...overrides,
});

/** The AccessError code a call is refused with, or "ACCEPTED". */
function codeOf(run: () => unknown): string {
  try {
    run();
    return "ACCEPTED";
  } catch (err) {
    if (err instanceof AccessError) return err.code;
    throw err;
  }
}

/** Re-signs a token whose payload was changed, as only a holder of the secret could. */
function resign(secret: Buffer, payload: Record<string, unknown>): string {
  const head = `p1.${Buffer.from(JSON.stringify(payload), "utf8").toString("base64url")}`;
  return `${head}.${crypto.createHmac("sha256", secret).update(`preview-token:${head}`, "utf8").digest("base64url")}`;
}
const payloadOf = (token: string) => JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8")) as Record<string, unknown>;

describe("a preview token", () => {
  it("is accepted for exactly the previewed operation, arguments, session and operator", () => {
    const token = issuePreviewToken(SECRET, binding(), NOW);
    const verified = verifyPreviewToken(SECRET, token, expected(), NOW + 30_000);
    expect(verified.store).toEqual({ revision: 7, mode: "demo", storeKind: "DEMO_WORKSPACE" });
    expect(verified.expiresAtMs).toBe(NOW + PREVIEW_LIFETIME_SECONDS * 1000);
    expect(verified.nonce.length).toBeGreaterThanOrEqual(20);
  });

  it("is short-lived", () => {
    expect(PREVIEW_LIFETIME_SECONDS).toBeGreaterThanOrEqual(60);
    expect(PREVIEW_LIFETIME_SECONDS).toBeLessThanOrEqual(15 * 60);
  });

  it("carries no payload, no session identifier and no secret", () => {
    const token = issuePreviewToken(SECRET, binding({ sessionId: "session-identifier-that-must-stay-server-side" }), NOW);
    const decoded = Buffer.from(token.split(".")[1], "base64url").toString("utf8");
    for (const text of [token, decoded]) {
      expect(text).not.toContain("session-identifier-that-must-stay-server-side");
      expect(text).not.toContain("grossCompletes");
      expect(text).not.toContain("QP-2601");
      expect(text).not.toContain(SECRET.toString("base64url"));
      expect(text).not.toContain(SECRET.toString("hex"));
    }
    expect(Object.keys(payloadOf(token)).sort()).toEqual(["actor", "exp", "iat", "mode", "nonce", "op", "rev", "sha256", "st", "store"]);
    expect(payloadOf(token).sha256).toBe(argumentsHash([PAYLOAD]));
  });

  it("is different every time, even for the same preview", () => {
    expect(issuePreviewToken(SECRET, binding(), NOW)).not.toBe(issuePreviewToken(SECRET, binding(), NOW));
  });
});

describe("a confirmation without a valid preview is refused", () => {
  const token = issuePreviewToken(SECRET, binding(), NOW);

  it.each([undefined, null, "", "   ", 0, {}, []])("no preview token (%j)", (missing) => {
    expect(codeOf(() => verifyPreviewToken(SECRET, missing, expected(), NOW))).toBe("PREVIEW_REQUIRED");
  });

  it.each(["approved", "true", "p1", "p1.", "p1..", "p1.e30.AAAA", "v1.abc.def", "p2.abc.def", `${"x".repeat(2000)}`])("a token this server did not issue (%s)", (invented) => {
    expect(codeOf(() => verifyPreviewToken(SECRET, invented, expected(), NOW))).toBe("PREVIEW_INVALID");
  });

  it("a token made with another secret", () => {
    const foreign = issuePreviewToken(crypto.randomBytes(48), binding(), NOW);
    expect(codeOf(() => verifyPreviewToken(SECRET, foreign, expected(), NOW))).toBe("PREVIEW_INVALID");
  });

  it("a token whose content was edited after it was issued", () => {
    const [version, body, sig] = token.split(".");
    const edits: Array<Record<string, unknown>> = [
      { rev: 8 }, { sha256: argumentsHash(["something else"]) }, { op: "registerProject" }, { actor: "someone-else" }, { exp: NOW + 86_400_000 }, { mode: "operational" },
    ];
    for (const edit of edits) {
      const edited = Buffer.from(JSON.stringify({ ...payloadOf(token), ...edit }), "utf8").toString("base64url");
      expect(codeOf(() => verifyPreviewToken(SECRET, `${version}.${edited}.${sig}`, expected(), NOW)), JSON.stringify(edit)).toBe("PREVIEW_INVALID");
    }
    // One changed character in the signature, or in the body.
    const flip = (text: string) => `${text.slice(0, -1)}${text.endsWith("A") ? "B" : "A"}`;
    expect(codeOf(() => verifyPreviewToken(SECRET, `${version}.${body}.${flip(sig)}`, expected(), NOW))).toBe("PREVIEW_INVALID");
    expect(codeOf(() => verifyPreviewToken(SECRET, `${version}.${flip(body)}.${sig}`, expected(), NOW))).toBe("PREVIEW_INVALID");
    expect(codeOf(() => verifyPreviewToken(SECRET, `${token}.extra`, expected(), NOW))).toBe("PREVIEW_INVALID");
  });

  it("a correctly signed token that claims a longer life than this server gives, or a time in the future", () => {
    const base = payloadOf(token);
    expect(codeOf(() => verifyPreviewToken(SECRET, resign(SECRET, { ...base, exp: NOW + 86_400_000 }), expected(), NOW))).toBe("PREVIEW_INVALID");
    expect(codeOf(() => verifyPreviewToken(SECRET, resign(SECRET, { ...base, iat: NOW + 3_600_000, exp: NOW + 3_600_000 + 1000 }), expected(), NOW))).toBe("PREVIEW_INVALID");
    expect(codeOf(() => verifyPreviewToken(SECRET, resign(SECRET, { ...base, nonce: "" }), expected(), NOW))).toBe("PREVIEW_INVALID");
    expect(codeOf(() => verifyPreviewToken(SECRET, resign(SECRET, { ...base, rev: "7" }), expected(), NOW))).toBe("PREVIEW_INVALID");
  });

  it("an expired token", () => {
    const life = PREVIEW_LIFETIME_SECONDS * 1000;
    expect(codeOf(() => verifyPreviewToken(SECRET, token, expected(), NOW + life - 1))).toBe("ACCEPTED");
    expect(codeOf(() => verifyPreviewToken(SECRET, token, expected(), NOW + life))).toBe("PREVIEW_EXPIRED");
    expect(codeOf(() => verifyPreviewToken(SECRET, token, expected(), NOW + life + 3_600_000))).toBe("PREVIEW_EXPIRED");
  });

  it("a token from another operator session, or for another operator", () => {
    expect(codeOf(() => verifyPreviewToken(SECRET, token, expected({ sessionId: "session-B" }), NOW))).toBe("PREVIEW_OTHER_SESSION");
    expect(codeOf(() => verifyPreviewToken(SECRET, token, expected({ operatorId: "someone-else" }), NOW))).toBe("PREVIEW_OTHER_SESSION");
  });

  it("a token for another operation", () => {
    for (const operation of ["registerProject", "importCsv", "recordSoftLaunchReview", "updateFieldworkStage"] as const) {
      expect(codeOf(() => verifyPreviewToken(SECRET, token, expected({ operation }), NOW)), operation).toBe("PREVIEW_MISMATCH");
    }
  });

  it("a payload that differs from the previewed one in any way", () => {
    const changed = [
      PAYLOAD.replace('"662"', '"9662"'), // another figure
      PAYLOAD.replace("QP-2601", "QP-2602"), // another project
      `${PAYLOAD} `, // one extra character
      PAYLOAD.replace("}", ',"correctsSnapshotId":"QP-2601-S07"}'), // turned into a correction
      JSON.stringify({ ...JSON.parse(PAYLOAD), recordedBy: "someone-else" }),
    ];
    for (const payload of changed) {
      expect(payload).not.toBe(PAYLOAD);
      expect(codeOf(() => verifyPreviewToken(SECRET, token, expected({ args: [payload] }), NOW)), payload.slice(0, 60)).toBe("PREVIEW_MISMATCH");
    }
    // More, fewer or reordered arguments.
    expect(codeOf(() => verifyPreviewToken(SECRET, token, expected({ args: [PAYLOAD, "extra"] }), NOW))).toBe("PREVIEW_MISMATCH");
    expect(codeOf(() => verifyPreviewToken(SECRET, token, expected({ args: [] }), NOW))).toBe("PREVIEW_MISMATCH");
  });

  it("a CSV import whose template or file content differs from the previewed one", () => {
    const csv = "project_id,snapshot_at,gross_completes,rejected_completes\nQP-2602,2026-12-03T08:00:00Z,500,17\n";
    const importToken = issuePreviewToken(SECRET, binding({ operation: "importCsv", args: ["project-snapshots", csv] }), NOW);
    const check = (args: string[]) => codeOf(() => verifyPreviewToken(SECRET, importToken, expected({ operation: "importCsv", args }), NOW));
    expect(check(["project-snapshots", csv])).toBe("ACCEPTED");
    expect(check(["project-snapshots", csv.replace("500", "900")])).toBe("PREVIEW_MISMATCH");
    expect(check(["project-snapshots", `${csv}QP-2604,2026-12-03T08:00:00Z,880,18\n`])).toBe("PREVIEW_MISMATCH");
    expect(check(["vendor-observations", csv])).toBe("PREVIEW_MISMATCH");
    expect(check([csv, "project-snapshots"])).toBe("PREVIEW_MISMATCH");
  });
});

describe("the store must still be the one that was previewed", () => {
  const verified = () => verifyPreviewToken(SECRET, issuePreviewToken(SECRET, binding(), NOW), expected(), NOW);

  it("accepts an unchanged store", () => {
    expect(codeOf(() => assertPreviewFresh(verified(), { revision: 7, mode: "demo", storeKind: "DEMO_WORKSPACE" }))).toBe("ACCEPTED");
  });

  it("requires a fresh preview after any saved change, in another workspace, or when the state is unknown", () => {
    const stale = [
      { revision: 8, mode: "demo", storeKind: "DEMO_WORKSPACE" }, // something was saved in between
      { revision: 6, mode: "demo", storeKind: "DEMO_WORKSPACE" }, // the store was restored to an earlier state
      { revision: 7, mode: "operational", storeKind: "OPERATIONAL_STORE" },
      { revision: 7, mode: "demo", storeKind: "TEST_STORE" },
      { revision: null, mode: "demo", storeKind: "DEMO_WORKSPACE" },
    ];
    for (const current of stale) expect(codeOf(() => assertPreviewFresh(verified(), current)), JSON.stringify(current)).toBe("PREVIEW_STALE");
  });

  it("never treats a preview made without a known revision as fresh", () => {
    const unknown = verifyPreviewToken(SECRET, issuePreviewToken(SECRET, binding({ store: { revision: null, mode: null, storeKind: null } }), NOW), expected(), NOW);
    expect(codeOf(() => assertPreviewFresh(unknown, { revision: null, mode: null, storeKind: null }))).toBe("PREVIEW_STALE");
  });
});

describe("one confirmation per preview", () => {
  it("refuses the second use of the same preview", () => {
    const token = issuePreviewToken(SECRET, binding(), NOW);
    const first = verifyPreviewToken(SECRET, token, expected(), NOW);
    expect(codeOf(() => consumePreview(first, NOW))).toBe("ACCEPTED");
    // The token itself still verifies; it is the register of used previews that stops the replay.
    const again = verifyPreviewToken(SECRET, token, expected(), NOW + 1000);
    expect(codeOf(() => consumePreview(again, NOW + 1000))).toBe("PREVIEW_USED");
    expect(codeOf(() => consumePreview(again, NOW + 2000))).toBe("PREVIEW_USED");
  });

  it("names a replay as a replay, before the store is even looked at", () => {
    const token = issuePreviewToken(SECRET, binding(), NOW);
    const verified = verifyPreviewToken(SECRET, token, expected(), NOW);
    // Unused: the check passes any number of times and uses nothing up.
    expect(codeOf(() => assertPreviewUnused(verified))).toBe("ACCEPTED");
    expect(codeOf(() => assertPreviewUnused(verified))).toBe("ACCEPTED");
    consumePreview(verified, NOW);
    expect(codeOf(() => assertPreviewUnused(verifyPreviewToken(SECRET, token, expected(), NOW)))).toBe("PREVIEW_USED");
    // After a server restart the register is empty; the saved change has moved the store's revision, which refuses the replay instead.
    expect(codeOf(() => assertPreviewFresh(verified, { revision: 8, mode: "demo", storeKind: "DEMO_WORKSPACE" }))).toBe("PREVIEW_STALE");
  });

  it("does not confuse two previews of the same change", () => {
    const one = verifyPreviewToken(SECRET, issuePreviewToken(SECRET, binding(), NOW), expected(), NOW);
    const two = verifyPreviewToken(SECRET, issuePreviewToken(SECRET, binding(), NOW), expected(), NOW);
    expect(codeOf(() => consumePreview(one, NOW))).toBe("ACCEPTED");
    expect(codeOf(() => consumePreview(two, NOW))).toBe("ACCEPTED");
  });
});

describe("changes run one at a time", () => {
  it("starts a change only after the one before it has finished, in the order they arrived", async () => {
    const events: string[] = [];
    const change = (name: string, ms: number) => inChangeOrder(async () => {
      events.push(`start ${name}`);
      await new Promise((resolve) => setTimeout(resolve, ms));
      events.push(`end ${name}`);
      return name;
    });
    const results = await Promise.all([change("first", 40), change("second", 5), change("third", 1)]);
    expect(results).toEqual(["first", "second", "third"]);
    expect(events).toEqual(["start first", "end first", "start second", "end second", "start third", "end third"]);
  });

  it("keeps going after a change that failed, and reports that failure to its own caller only", async () => {
    const failed = inChangeOrder(async () => { throw new AccessError("PREVIEW_STALE", "stale"); });
    const next = inChangeOrder(async () => "saved");
    await expect(failed).rejects.toMatchObject({ code: "PREVIEW_STALE" });
    await expect(next).resolves.toBe("saved");
  });
});
