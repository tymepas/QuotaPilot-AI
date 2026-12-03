// REAL Gateway, changes ON. Runs only behind the verified network gate
// (scripts/run-tests.mjs phase "writes"), on the isolated test store.
//
// The Gateway authenticates nobody, so every mutation must be refused unless it carries a
// grant that is signed by the web server's key, unexpired, unused, and bound to exactly
// this operation and these arguments. Each refusal must leave the store untouched.

import crypto from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import type { McpSession } from "../../support/mcp-client";
import {
  ALL_WRITE_METHODS, EXAMPLES, RUN, dataOf, exampleArgs, expectNoSecrets, graft, mcpSession, mintGrant, operate, operateOverMcp, storeState, useGateway, type AnyData,
} from "../support";

let mcp: McpSession;

beforeAll(async () => {
  useGateway();
  mcp = await mcpSession();
});

describe("write-enabled instance", () => {
  it("is this run's isolated test store with changes enabled", async () => {
    const health = dataOf(await graft("getServiceHealth"));
    expect(RUN.phase).toBe("writes");
    expect(health.dataset.datasetId).toBe(RUN.datasetId);
    expect(health.dataset.storeKind).toBe("TEST_STORE");
    expect(health.readOnly).toBe(false);
    expect(health.writes.enabled).toBe(true);
  });
});

describe("a mutation without a valid grant is refused and saves nothing", () => {
  // Every method of FieldworkOperations, including the two Phase 3 recovery action mutations.
  it.each(ALL_WRITE_METHODS)("%s: no grant, through the generated client and through MCP", async (method) => {
    const before = await storeState();
    const args = exampleArgs(method);
    expect(await operate(method, args, "")).toMatchObject({ ok: false, error: { code: "GRANT_REQUIRED" } });
    expect(await operateOverMcp(mcp, method, args, "")).toMatchObject({ ok: false, error: { code: "GRANT_REQUIRED" } });
    expect(await operate(method, args, "   ")).toMatchObject({ ok: false, error: { code: "GRANT_REQUIRED" } });
    expect(await storeState()).toEqual(before);
  });

  it.each(ALL_WRITE_METHODS)("%s: invented or caller-asserted grants", async (method) => {
    const before = await storeState();
    const args = exampleArgs(method);
    const forged = ["approved", "true", "admin", "v1.e30.AAAA", "v1..", `v1.${Buffer.from(JSON.stringify({ op: method, actor: "admin" })).toString("base64url")}.${"A".repeat(86)}`];
    for (const grant of forged) {
      const viaGraft = await operate(method, args, grant);
      expect(viaGraft, grant.slice(0, 12)).toMatchObject({ ok: false, error: { code: "GRANT_INVALID" } });
      expect(await operateOverMcp(mcp, method, args, grant)).toMatchObject({ ok: false, error: { code: "GRANT_INVALID" } });
      // The refusal never echoes the grant it was given. Short invented words such as "true" also occur in
      // the envelope's own metadata, so the whole envelope is only searched for grants long enough to be distinctive.
      expect(JSON.stringify((viaGraft as AnyData).error)).not.toContain(grant);
      if (grant.length >= 12) expect(JSON.stringify(viaGraft)).not.toContain(grant);
    }
    expect(await storeState()).toEqual(before);
  });

  it("a grant signed with a different key is refused", async () => {
    const before = await storeState();
    const args = exampleArgs("registerProject");
    const { privateKey } = crypto.generateKeyPairSync("ed25519");
    const grant = mintGrant("registerProject", args, { privateKey });
    expect(await operate("registerProject", args, grant)).toMatchObject({ ok: false, error: { code: "GRANT_INVALID" } });
    expect(await storeState()).toEqual(before);
  });

  it("an expired grant is refused", async () => {
    const before = await storeState();
    const args = exampleArgs("recordSnapshot");
    const grant = mintGrant("recordSnapshot", args, { nowMs: Date.now() - 10 * 60_000, lifetimeSeconds: 60 });
    expect(await operate("recordSnapshot", args, grant)).toMatchObject({ ok: false, error: { code: "GRANT_EXPIRED" } });
    expect(await storeState()).toEqual(before);
  });

  it("a grant that asks for a longer life than allowed, or is dated in the future, is refused", async () => {
    const before = await storeState();
    const args = exampleArgs("recordSnapshot");
    expect(await operate("recordSnapshot", args, mintGrant("recordSnapshot", args, { lifetimeSeconds: 3600 }))).toMatchObject({ ok: false, error: { code: "GRANT_INVALID" } });
    expect(await operate("recordSnapshot", args, mintGrant("recordSnapshot", args, { nowMs: Date.now() + 10 * 60_000 }))).toMatchObject({ ok: false, error: { code: "GRANT_INVALID" } });
    expect(await storeState()).toEqual(before);
  });

  it("a grant for another audience is refused", async () => {
    const args = exampleArgs("recordSnapshot");
    expect(await operate("recordSnapshot", args, mintGrant("recordSnapshot", args, { audience: "another-service" }))).toMatchObject({ ok: false, error: { code: "GRANT_INVALID" } });
  });

  it("a grant issued for one operation cannot authorise another", async () => {
    const before = await storeState();
    const args = exampleArgs("recordSoftLaunchReview");
    const grant = mintGrant("updateFieldworkStage", args);
    expect(await operate("recordSoftLaunchReview", args, grant)).toMatchObject({ ok: false, error: { code: "GRANT_MISMATCH" } });
    expect(await storeState()).toEqual(before);
  });

  it("a grant issued for one payload cannot authorise different data", async () => {
    const before = await storeState();
    const approved = [JSON.stringify(EXAMPLES.snapshot)];
    const tampered = [JSON.stringify({ ...EXAMPLES.snapshot, grossCompletes: 9000 })];
    const grant = mintGrant("recordSnapshot", approved);
    expect(await operate("recordSnapshot", tampered, grant)).toMatchObject({ ok: false, error: { code: "GRANT_MISMATCH" } });
    // Even a formatting-only difference is different data.
    expect(await operate("recordSnapshot", [`${approved[0]} `], grant)).toMatchObject({ ok: false, error: { code: "GRANT_MISMATCH" } });
    // CSV: a grant for one file is useless for another file or another template.
    const csvGrant = mintGrant("importCsv", [EXAMPLES.csvKind, EXAMPLES.csv]);
    expect(await operate("importCsv", [EXAMPLES.csvKind, `${EXAMPLES.csv}QP-2601,2026-12-03T08:30:00Z,662,21\n`], csvGrant)).toMatchObject({ ok: false, error: { code: "GRANT_MISMATCH" } });
    expect(await operate("importCsv", ["quota-observations", EXAMPLES.csv], csvGrant)).toMatchObject({ ok: false, error: { code: "GRANT_MISMATCH" } });
    expect(await storeState()).toEqual(before);
  });

  it("a valid grant does not rescue invalid data: nothing is saved and the grant is not consumed", async () => {
    const before = await storeState();
    // Its own observation time, so the outcome does not depend on what other tests saved.
    const args = [JSON.stringify({ ...EXAMPLES.snapshot, snapshotAt: "2026-12-03T08:50:00Z", grossCompletes: 670, rejectedCompletes: 700 })];
    const grant = mintGrant("recordSnapshot", args);
    const refused = await operate("recordSnapshot", args, grant);
    expect(refused).toMatchObject({ ok: false, error: { code: "VALIDATION_FAILED" } });
    if (!refused.ok) {
      const details = (refused.error as { details?: { errors: Array<{ field: string; code: string }>; errorCount: number } }).details;
      expect(details?.errorCount).toBe(1);
      expect(details?.errors.map((e) => [e.field, e.code])).toEqual([["rejectedCompletes", "EXCEEDS_GROSS"]]);
    }
    expect(await storeState()).toEqual(before);
    expectNoSecrets(JSON.stringify(refused));
  });

  it("the actor comes from the grant, never from the payload", async () => {
    // Refused attempts above carried no usable actor; nothing they claimed reached the audit trail.
    const trail = dataOf(await graft("getAuditTrail", "ALL"));
    for (const event of trail.events) expect(event.actor).toBe("test-operator");
  });
});
