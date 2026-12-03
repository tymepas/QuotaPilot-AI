// REAL Gateway, changes OFF. This is how every instance runs until the Gateway's network
// isolation is verified, so it is the surface an unauthenticated caller on the machine sees.
//
//   - test isolation: which store answered, in which mode, on which clock
//   - previews validate and recalculate, and save nothing
//   - every mutation is refused, through the generated client and through MCP, with or
//     without a grant, and leaves the store untouched

import { beforeAll, describe, expect, it } from "vitest";
import { demoWorkspaceFingerprint } from "../../scripts/lib/test-env.mjs";
import type { McpSession } from "../support/mcp-client";
import {
  ALL_WRITE_METHODS, EXAMPLES, RUN, dataOf, exampleArgs, expectNoSecrets, graft, mcpSession, mintGrant, operate, operateOverMcp, storeState, useGateway,
  type AnyData,
} from "./support";

let mcp: McpSession;

beforeAll(async () => {
  useGateway();
  mcp = await mcpSession();
});

describe("test isolation", () => {
  it("the answering store is this run's own marked test store, not the demo workspace", async () => {
    const health = dataOf(await graft("getServiceHealth"));
    expect(health.dataset.datasetId).toBe(RUN.datasetId);
    expect(health.dataset.datasetId).toContain(RUN.runId);
    expect(health.dataset.storeKind).toBe("TEST_STORE");
    expect(health.mode).toBe("test");
  });

  it("runs on the injected deterministic test clock, never the system clock or the demo clock", async () => {
    const envelope = await graft("getServiceHealth");
    const health = dataOf(envelope);
    expect(health.clock).toEqual({ mode: "TEST_CLOCK", referenceTime: RUN.now, fixed: true });
    expect(envelope.meta).toMatchObject({ mode: "test", storeKind: "TEST_STORE", clockMode: "TEST_CLOCK", referenceTime: RUN.now });
  });

  it("identifies the dataset and mode without disclosing any file system detail", async () => {
    const text = JSON.stringify(await graft("getServiceHealth"));
    expect(text).not.toContain(RUN.storeDir);
    expect(text.toLowerCase()).not.toContain(RUN.storeDir.toLowerCase().replaceAll("\\", "\\\\"));
    expect(text).not.toMatch(/fieldwork\.json|[A-Za-z]:\\\\|\/tmp\/|AppData/);
    expectNoSecrets(text);
  });

  it("reports that this instance is read-only", async () => {
    const health = dataOf(await graft("getServiceHealth"));
    expect(health.readOnly).toBe(true);
    expect(health.writes).toMatchObject({ enabled: false, authorisation: "SIGNED_SINGLE_USE_OPERATOR_GRANT" });
  });

  it("the demo workspace is byte-identical to its state before the run started", () => {
    expect(RUN.demoFingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(demoWorkspaceFingerprint().sha256).toBe(RUN.demoFingerprint);
  });
});

describe("previews (read-only)", () => {
  it("a valid registration previews as saveable, with the backend's calculated starting position", async () => {
    const before = await storeState();
    const payload = JSON.stringify(EXAMPLES.registration);
    const viaGraft = dataOf(await graft("previewProjectRegistration", payload));
    const viaMcp = dataOf(await mcp.callEnvelope<AnyData>("previewProjectRegistration", { payloadJson: payload }));
    expect(viaGraft).toEqual(viaMcp);
    expect(viaGraft).toMatchObject({ preview: true, saved: false, valid: true, errorCount: 0, errors: [], projectIds: ["QP-2701"] });
    expect(viaGraft.impact).toHaveLength(1);
    expect(viaGraft.impact[0].before).toBeNull();
    // No snapshot yet: delivery is unknown, never zero, and the project is not "on track".
    expect(viaGraft.impact[0].after).toMatchObject({ targetSample: 300, netValidCompletes: null, completionPct: null, freshnessStatus: "NO_DATA", riskLevel: "INSUFFICIENT_DATA" });
    expect(await storeState()).toEqual(before);
    expect(dataOf(await graft("listProjects")).projects.map((p: AnyData) => p.projectId)).not.toContain("QP-2701");
  });

  it("an invalid registration lists field-level problems and saves nothing", async () => {
    const payload = JSON.stringify({ ...EXAMPLES.registration, targetSample: 0, timezone: "Mars/Olympus_Mons", deadlineAt: "2026-11-01T00:00:00Z" });
    const preview = dataOf(await graft("previewProjectRegistration", payload));
    expect(preview.valid).toBe(false);
    expect(preview.errorCount).toBe(preview.errors.length);
    const fields = preview.errors.map((e: AnyData) => e.field);
    expect(fields).toEqual(expect.arrayContaining(["targetSample", "timezone", "deadlineAt"]));
    for (const problem of preview.errors) {
      expect(problem).toEqual({ row: null, field: expect.any(String), code: expect.stringMatching(/^[A-Z_]+$/), message: expect.any(String) });
    }
    expect(preview.impact).toEqual([]);

    // A project that is already monitored cannot be registered again.
    const duplicate = dataOf(await graft("previewProjectRegistration", JSON.stringify({ ...EXAMPLES.registration, projectId: "QP-2601" })));
    expect(duplicate.valid).toBe(false);
    expect(duplicate.errors.map((e: AnyData) => e.field)).toEqual(["projectId"]);
  });

  it("a time zone is accepted by name in the Gateway's own runtime, for every zone the seed uses", async () => {
    for (const timezone of ["America/Toronto", "Asia/Kolkata", "Europe/London", "Australia/Sydney", "UTC"]) {
      const preview = dataOf(await graft("previewProjectRegistration", JSON.stringify({ ...EXAMPLES.registration, timezone })));
      expect(preview.valid, timezone).toBe(true);
    }
  });

  it("a snapshot preview shows the recalculated position without changing the project", async () => {
    const before = await storeState();
    const preview = dataOf(await graft("previewSnapshot", JSON.stringify(EXAMPLES.snapshot)));
    expect(preview).toMatchObject({ preview: true, saved: false, valid: true, projectIds: ["QP-2601"] });
    const [impact] = preview.impact;
    expect(impact.projectId).toBe("QP-2601");
    expect(impact.before.netValidCompletes).toBe(635);
    expect(impact.after.netValidCompletes).toBe(641); // 662 gross - 21 confirmed rejections
    expect(impact.after.latestSnapshotAt).toBe("2026-12-03T08:30:00Z");
    expect(dataOf(await graft("getProjectPerformance", "QP-2601")).observed.netValidCompletes).toBe(635);
    expect(await storeState()).toEqual(before);
  });

  it("a snapshot with impossible counts is refused field by field", async () => {
    const impossible = dataOf(await graft("previewSnapshot", JSON.stringify({ ...EXAMPLES.snapshot, rejectedCompletes: 700 })));
    expect(impossible.valid).toBe(false);
    expect(impossible.errors.map((e: AnyData) => [e.field, e.code])).toEqual([["rejectedCompletes", "EXCEEDS_GROSS"]]);
    // The test clock reads 09:00 on 3 December: an observation dated the next day has not happened yet.
    const future = dataOf(await graft("previewSnapshot", JSON.stringify({ ...EXAMPLES.snapshot, snapshotAt: "2026-12-04T12:00:00Z" })));
    expect(future.errors.map((e: AnyData) => [e.field, e.code])).toEqual([["snapshotAt", "IN_THE_FUTURE"]]);
  });

  it("a CSV preview reports row-level problems, and a clean file reports what it would save", async () => {
    const before = await storeState();
    const good = dataOf(await graft("previewCsvImport", EXAMPLES.csvKind, EXAMPLES.csv));
    expect(good).toMatchObject({ preview: true, saved: false, valid: true, kind: "project-snapshots", rowCount: 2, alreadyImported: null });
    expect(good.importId).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(good.counts.created).toBe(2);
    expect([...good.projectIds].sort()).toEqual(["QP-2602", "QP-2604"]);

    const bad = dataOf(await graft("previewCsvImport", EXAMPLES.csvKind, "project_id,snapshot_at,gross_completes,rejected_completes\nQP-2602,2026-12-03T08:00:00Z,500,17\nQP-9999,yesterday,-4,\n"));
    expect(bad.valid).toBe(false);
    expect(bad.errors.length).toBeGreaterThan(0);
    expect(bad.errors.every((e: AnyData) => e.row === 3)).toBe(true); // the header is row 1
    expect(bad.impact).toEqual([]);

    const viaMcp = dataOf(await mcp.callEnvelope<AnyData>("previewCsvImport", { kind: EXAMPLES.csvKind, csvText: EXAMPLES.csv }));
    expect(viaMcp).toEqual(good);
    expect(await storeState()).toEqual(before);
  });

  it("a preview refuses an unknown template and unreadable input with the backend's own error", async () => {
    expect(await graft("previewCsvImport", "universal-sheet", EXAMPLES.csv)).toMatchObject({ ok: false, error: { code: "INVALID_INPUT" } });
    expect(await graft("previewSnapshot", "{not json")).toMatchObject({ ok: false, error: { code: "INVALID_INPUT" } });
  });
});

describe("mutations are refused on a read-only instance", () => {
  // Every method of FieldworkOperations, including the two Phase 3 recovery action mutations.
  it.each(ALL_WRITE_METHODS)("%s: refused through the generated client and through MCP, with and without a grant", async (method) => {
    const before = await storeState();
    const args = exampleArgs(method);
    const refused = { ok: false, error: { code: "WRITES_DISABLED" } };

    // No grant, an invented grant, caller-supplied "approval", and even a genuinely signed grant.
    const attempts = ["", "approved", "v1.e30.AAAA", mintGrant(method, args)];
    for (const grant of attempts) {
      const viaGraft = await operate(method, args, grant);
      expect(viaGraft, `${method} via Graft`).toMatchObject(refused);
      const viaMcp = await operateOverMcp(mcp, method, args, grant);
      expect(viaMcp, `${method} via MCP`).toMatchObject(refused);
      // The refusal never echoes the grant or any secret.
      for (const envelope of [viaGraft, viaMcp]) {
        const text = JSON.stringify(envelope);
        expectNoSecrets(text);
        if (grant.length > 8) expect(text).not.toContain(grant);
      }
    }
    expect(await storeState()).toEqual(before);
  });

  it("a payload that claims its own actor, role or approval changes nothing", async () => {
    const before = await storeState();
    const payload = JSON.stringify({ ...EXAMPLES.registration, actor: "admin", role: "administrator", approved: true, authorised: true, grant: "approved" });
    expect(await operate("registerProject", [payload], "")).toMatchObject({ ok: false, error: { code: "WRITES_DISABLED" } });
    expect(await storeState()).toEqual(before);
    expect(dataOf(await graft("getAuditTrail", "ALL")).total).toBe(before.auditEventCount);
  });
});
