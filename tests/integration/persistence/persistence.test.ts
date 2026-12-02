// REAL Gateway, restarted. scripts/run-tests.mjs stops the Gateway after the "writes" phase
// and starts a new process on the same test store without resetting it. Everything that
// was saved must still be there, identical on both invocation paths, and a grant that was
// used before the restart must still be refused.

import fs from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import type { McpSession } from "../../support/mcp-client";
import { RUN, ROOT, dataOf, graft, mcpSession, mintGrant, operate, storeState, useGateway, type AnyData } from "../support";

let mcp: McpSession;
let saved: AnyData;

beforeAll(async () => {
  useGateway();
  mcp = await mcpSession();
  saved = JSON.parse(fs.readFileSync(path.join(RUN.storeDir, "state-after-writes.json"), "utf8"));
});

describe("after a Gateway restart", () => {
  it("a new Gateway process serves the same store", async () => {
    const health = dataOf(await graft("getServiceHealth"));
    const gatewayPid = JSON.parse(fs.readFileSync(path.join(ROOT, "logs", "gateway.test.pid.json"), "utf8")).pid;
    expect(RUN.phase).toBe("persistence");
    expect(health.runtime.pid).toBe(gatewayPid);
    expect(health.dataset).toEqual(saved.health);
    expect(health.dataset.datasetId).toBe(RUN.datasetId);
  });

  it("every saved change is still there, with the same calculated figures", async () => {
    expect(dataOf(await graft("getPortfolioOverview"))).toEqual(saved.portfolio);
    expect(dataOf(await graft("listProjects"))).toEqual(saved.projects);
    expect(dataOf(await graft("getProjectSnapshots", "QP-2601"))).toEqual(saved.history2601);
    expect(dataOf(await graft("getProjectDetails", "QP-2607"))).toEqual(saved.details2607);
    expect(dataOf(await mcp.callEnvelope("listProjects"))).toEqual(saved.projects);
    expect(saved.projects.projects.map((p: AnyData) => p.projectId)).toContain("QP-2701");
  });

  it("the audit trail is complete and its chain still validates", async () => {
    // The store checks the audit hash chain whenever it loads; a broken chain fails every read.
    expect(dataOf(await graft("getAuditTrail", "ALL"))).toEqual(saved.audit);
    expect(dataOf(await mcp.callEnvelope("getAuditTrail", { projectId: "ALL" }))).toEqual(saved.audit);
  });

  it("a grant used before the restart is still refused", async () => {
    const before = await storeState();
    const { operation, args, grant, expiresAtMs } = saved.usedGrant;
    const refused = await operate(operation, args, grant);
    // Replay protection is persisted with the change. Once the grant's short life is over it is refused as expired instead.
    const expected = Date.now() <= expiresAtMs - 2000 ? ["GRANT_REPLAYED"] : ["GRANT_REPLAYED", "GRANT_EXPIRED"];
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(expected).toContain(refused.error.code);
    expect(await storeState()).toEqual(before);
  });

  it("authorised changes keep working after the restart", async () => {
    const before = await storeState();
    const args = [JSON.stringify({ projectId: "QP-2601", snapshotAt: "2026-12-03T08:45:00Z", grossCompletes: 668, rejectedCompletes: 21 })];
    const result = dataOf(await operate("recordSnapshot", args, mintGrant("recordSnapshot", args)));
    expect(result).toMatchObject({ saved: true, recordedBy: "test-operator" });
    expect(result.revision).toBe(before.revision + 1);
    expect(dataOf(await graft("getProjectPerformance", "QP-2601")).observed.netValidCompletes).toBe(647);
  });
});
