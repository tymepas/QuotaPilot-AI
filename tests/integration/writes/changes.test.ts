// REAL Gateway, changes ON. Runs only behind the verified network gate
// (scripts/run-tests.mjs phase "writes"), on the isolated test store.
//
// Authorised changes through the generated Graft client and through MCP: each one is
// saved atomically, recalculated by the backend, attributed to the operator named in the
// grant and written to the audit trail. The tests in this file run in order and build on
// each other. The last one records the resulting state for the persistence phase, which
// restarts the Gateway and checks that everything is still there.

import fs from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import type { McpSession } from "../../support/mcp-client";
import {
  EXAMPLES, RUN, dataOf, expectNoSecrets, graft, mcpSession, mintGrant, operate, operateOverMcp, storeState, useGateway, type AnyData,
} from "../support";

let mcp: McpSession;
let snapshotId = "";
// Projects registered at the same moment by the concurrency test.
const CONCURRENT = ["QP-2711", "QP-2712", "QP-2713", "QP-2714", "QP-2715", "QP-2716"];
const recentlyRecorded = (iso: string) => Math.abs(Date.parse(iso) - Date.now()) < 5 * 60_000;

beforeAll(async () => {
  useGateway();
  mcp = await mcpSession();
});

describe("authorised changes", () => {
  it("registers a project for monitoring, exactly once per grant", async () => {
    const before = await storeState();
    const args = [JSON.stringify(EXAMPLES.registration)];
    const grant = mintGrant("registerProject", args);

    const saved = dataOf(await operate("registerProject", args, grant));
    expect(saved).toMatchObject({ saved: true, valid: true, errorCount: 0, projectIds: ["QP-2701"], recordedBy: "test-operator", changesNothing: false });
    expect(saved.eventId).toMatch(/\S/);
    expect(saved.revision).toBe(before.revision + 1);
    expect(recentlyRecorded(saved.recordedAt)).toBe(true);
    expect(saved.impact[0]).toMatchObject({ projectId: "QP-2701", before: null, after: { targetSample: 300, netValidCompletes: null, riskLevel: "INSUFFICIENT_DATA" } });
    expectNoSecrets(JSON.stringify(saved));

    const after = await storeState();
    expect(after.projectCount).toBe(before.projectCount + 1);
    expect(after.auditEventCount).toBe(before.auditEventCount + 1);

    // The same grant again: refused as a replay, and nothing more is saved.
    expect(await operate("registerProject", args, grant)).toMatchObject({ ok: false, error: { code: "GRANT_REPLAYED" } });
    expect(await operateOverMcp(mcp, "registerProject", args, grant)).toMatchObject({ ok: false, error: { code: "GRANT_REPLAYED" } });
    expect(await storeState()).toEqual(after);

    // The identical registration under a fresh grant is recognised: nothing changes, and the attempt is audited.
    const again = dataOf(await operate("registerProject", args, mintGrant("registerProject", args)));
    expect(again).toMatchObject({ saved: true, changesNothing: true, recordedBy: "test-operator" });
    expect((await storeState()).projectCount).toBe(after.projectCount);

    // The same project ID with different details is refused by the data rules, and saves nothing.
    const different = [JSON.stringify({ ...EXAMPLES.registration, targetSample: 999 })];
    const unchanged = await storeState();
    expect(await operate("registerProject", different, mintGrant("registerProject", different))).toMatchObject({ ok: false, error: { code: "VALIDATION_FAILED" } });
    expect(await storeState()).toEqual(unchanged);
  });

  it("shows the registered project on every read path, with unknown delivery left unknown", async () => {
    const list = dataOf(await graft("listProjects"));
    const row = list.projects.find((p: AnyData) => p.projectId === "QP-2701");
    expect(row).toMatchObject({ projectName: "Pet Food Usage Study", targetSample: 300, netValidCompletes: null, completionPct: null, riskLevel: "INSUFFICIENT_DATA" });
    expect(list.total).toBe(9);

    const details = dataOf(await mcp.callEnvelope<AnyData>("getProjectDetails", { projectId: "QP-2701" }));
    expect(details.project).toMatchObject({ projectId: "QP-2701", clientName: "Pawline", fieldworkStage: "FULL_LAUNCH", timezone: "America/Toronto", deadlineAt: "2026-12-12T22:00:00Z" });
    expect(details.project.quotaGroups[0].cells.map((c: AnyData) => c.cellId)).toEqual(["EAST", "WEST"]);
    expect(dataOf(await graft("getProjectSnapshots", "QP-2701")).snapshots).toEqual([]);
    // A project without data is counted, but it is never "on track".
    expect(dataOf(await graft("getPortfolioOverview")).activeProjectCount).toBe(8);
  });

  it("records a snapshot through MCP when the call carries the operator's grant, and recalculates", async () => {
    const before = await storeState();
    const args = [JSON.stringify(EXAMPLES.snapshot)];
    const saved = dataOf(await operateOverMcp(mcp, "recordSnapshot", args, mintGrant("recordSnapshot", args)));
    expect(saved).toMatchObject({ saved: true, projectIds: ["QP-2601"], recordedBy: "test-operator" });
    expect(saved.impact[0].before.netValidCompletes).toBe(635);
    expect(saved.impact[0].after.netValidCompletes).toBe(641);
    expect((await storeState()).snapshotCount).toBe(before.snapshotCount + 1);

    const perf = dataOf(await graft("getProjectPerformance", "QP-2601"));
    expect(perf.observed).toMatchObject({ grossCompletes: 662, rejectedCompletes: 21, netValidCompletes: 641, asOf: "2026-12-03T08:30:00Z" });

    const history = dataOf(await graft("getProjectSnapshots", "QP-2601"));
    const latest = history.snapshots.at(-1);
    snapshotId = latest.snapshotId;
    // Observation time is the source's; ingestion time is the server's real clock.
    expect(latest).toMatchObject({ snapshotAt: "2026-12-03T08:30:00Z", status: "ACTIVE", netValidCompletes: 641, netChangeSincePrevious: 6 });
    expect(recentlyRecorded(latest.recordedAt)).toBe(true);
    expect(latest.recordedAt).not.toBe(latest.snapshotAt);
  });

  it("is idempotent: the same snapshot again changes nothing", async () => {
    const before = await storeState();
    const args = [JSON.stringify(EXAMPLES.snapshot)];
    const again = dataOf(await operate("recordSnapshot", args, mintGrant("recordSnapshot", args)));
    expect(again).toMatchObject({ saved: true, changesNothing: true, eventType: "REPLAY", projectIds: ["QP-2601"] });
    expect(again.impact[0].after).toEqual(again.impact[0].before);
    expect(again.counts.created).toBe(0);
    expect(again.counts.unchanged).toBe(1);
    const after = await storeState();
    expect(after.snapshotCount).toBe(before.snapshotCount);
    expect(dataOf(await graft("getProjectPerformance", "QP-2601")).observed.netValidCompletes).toBe(641);
  });

  it("records a correction without losing the corrected observation", async () => {
    const args = [JSON.stringify({ ...EXAMPLES.snapshot, grossCompletes: 663, correctsSnapshotId: snapshotId })];
    const saved = dataOf(await operate("recordSnapshot", args, mintGrant("recordSnapshot", args)));
    expect(saved.counts.corrected).toBe(1);
    const history = dataOf(await graft("getProjectSnapshots", "QP-2601"));
    const replaced = history.snapshots.find((s: AnyData) => s.snapshotId === snapshotId);
    const current = history.snapshots.find((s: AnyData) => s.corrects === snapshotId);
    expect(replaced.status).toBe("SUPERSEDED");
    expect(replaced.supersededBy).toBe(current.snapshotId);
    expect(current).toMatchObject({ status: "ACTIVE", grossCompletes: 663, netValidCompletes: 642 });
    expect(history.currentTotal).toBe(history.total - 1);
    expect(dataOf(await graft("getProjectPerformance", "QP-2601")).observed.netValidCompletes).toBe(642);
  });

  it("imports a CSV file as one batch, and importing the same file again changes nothing", async () => {
    const before = await storeState();
    const args = [EXAMPLES.csvKind, EXAMPLES.csv];
    const saved = dataOf(await operate("importCsv", args, mintGrant("importCsv", args)));
    expect(saved).toMatchObject({ saved: true, kind: "project-snapshots", rowCount: 2, recordedBy: "test-operator", eventType: "CHANGE", projectIds: ["QP-2602", "QP-2604"] });
    expect(saved.counts.created).toBe(2);
    const after = await storeState();
    expect(after.snapshotCount).toBe(before.snapshotCount + 2);
    expect(after.importCount).toBe(before.importCount + 1);
    expect(dataOf(await graft("getProjectPerformance", "QP-2602")).observed).toMatchObject({ grossCompletes: 500, rejectedCompletes: 17, netValidCompletes: 483 });
    expect(dataOf(await graft("getProjectPerformance", "QP-2604")).observed).toMatchObject({ grossCompletes: 880, netValidCompletes: 862 });

    const preview = dataOf(await graft("previewCsvImport", ...args));
    expect(preview.alreadyImported).toMatchObject({ importedBy: "test-operator" });
    expect(preview.changesNothing).toBe(true);

    const again = dataOf(await operate("importCsv", args, mintGrant("importCsv", args)));
    expect(again).toMatchObject({ changesNothing: true, eventType: "REPLAY", importId: saved.importId, projectIds: ["QP-2602", "QP-2604"] });
    expect(again.counts).toEqual({ created: 0, updated: 0, unchanged: 0, corrected: 0 });
    const final = await storeState();
    expect(final.snapshotCount).toBe(after.snapshotCount);
    expect(final.importCount).toBe(after.importCount);

    // The repeat is in the trail as a replay of that import, not as a second import. Through MCP too.
    const viaMcp = dataOf(await operateOverMcp(mcp, "importCsv", args, mintGrant("importCsv", args)));
    expect(viaMcp).toMatchObject({ changesNothing: true, eventType: "REPLAY", importId: saved.importId });
    expect((await storeState()).importCount).toBe(after.importCount);
    const trail = dataOf(await graft("getAuditTrail", "QP-2602"));
    const imports = trail.events.filter((e: AnyData) => e.operation === "importCsv");
    expect(imports.map((e: AnyData) => [e.eventType, e.importId])).toEqual([["REPLAY", saved.importId], ["REPLAY", saved.importId], ["CHANGE", saved.importId]]);
    expect(imports[0].summary.replayOf).toMatchObject({ importId: saved.importId, importedBy: "test-operator" });
  });

  it("a CSV file with one bad row saves none of its rows", async () => {
    const before = await storeState();
    const file = "project_id,snapshot_at,gross_completes,rejected_completes\nQP-2603,2026-12-03T08:55:00Z,9000,10\nQP-9999,2026-12-03T08:00:00Z,10,1\n";
    const args = [EXAMPLES.csvKind, file];
    expect(await operate("importCsv", args, mintGrant("importCsv", args))).toMatchObject({ ok: false, error: { code: "VALIDATION_FAILED" } });
    expect(await storeState()).toEqual(before);
  });

  it("records a person's soft launch decision with its evidence, and a stage change", async () => {
    const reviewArgs = [JSON.stringify(EXAMPLES.review)];
    const review = dataOf(await operate("recordSoftLaunchReview", reviewArgs, mintGrant("recordSoftLaunchReview", reviewArgs)));
    expect(review).toMatchObject({ saved: true, projectIds: ["QP-2607"], recordedBy: "test-operator" });
    const perf = dataOf(await graft("getProjectPerformance", "QP-2607"));
    expect(perf.softLaunch.latestReview).toMatchObject({ decision: "HOLD", reason: EXAMPLES.review.reason, decidedBy: "test-operator" });
    expect(recentlyRecorded(perf.softLaunch.latestReview.decidedAt)).toBe(true);

    const stageArgs = [JSON.stringify({ projectId: "QP-2607", fieldworkStage: "FULL_LAUNCH", effectiveAt: "2026-12-03T08:00:00Z" })];
    const stage = dataOf(await operate("updateFieldworkStage", stageArgs, mintGrant("updateFieldworkStage", stageArgs)));
    expect(stage.counts.updated).toBe(1);
    const project = dataOf(await graft("getProjectDetails", "QP-2607")).project;
    expect(project).toMatchObject({ fieldworkStage: "FULL_LAUNCH", fullLaunchAt: "2026-12-03T08:00:00Z" });
    expect(project.stageHistory.map((s: AnyData) => s.stage)).toEqual(["SOFT_LAUNCH", "FULL_LAUNCH"]);
    expect(project.stageHistory.at(-1).recordedBy).toBe("test-operator");

    // Only forward: the same stage again is refused by the data rules, not by authorisation.
    expect(await operate("updateFieldworkStage", stageArgs, mintGrant("updateFieldworkStage", stageArgs))).toMatchObject({ ok: false, error: { code: "VALIDATION_FAILED" } });
  });

  it("refuses a payload with a field it does not know, through both paths, and saves nothing", async () => {
    const before = await storeState();
    const args = [JSON.stringify({ projectId: "QP-2603", snapshotAt: "2026-12-03T08:20:00Z", grossCompletes: 9999, rejectedCompletes: 1, pendingReview: 4, recordedBy: "someone-else" })];
    for (const refused of [await operate("recordSnapshot", args, mintGrant("recordSnapshot", args)), await operateOverMcp(mcp, "recordSnapshot", args, mintGrant("recordSnapshot", args))]) {
      expect(refused).toMatchObject({ ok: false, error: { code: "VALIDATION_FAILED" } });
      const problems = (refused as AnyData).error.details.errors.filter((e: AnyData) => e.code === "UNKNOWN_FIELD");
      expect(problems.map((e: AnyData) => e.field)).toEqual(["pendingReview", "recordedBy"]);
      expect(problems[0].message).toContain('Did you mean "pendingReviewCompletes"?');
    }
    expect(await storeState()).toEqual(before);
  });

  it("saves concurrent changes one at a time: none lost, none applied twice, one unbroken trail", async () => {
    const before = await storeState();
    // Six registrations at once, alternating between the generated client and MCP.
    const calls = CONCURRENT.map((projectId, index) => {
      const args = [JSON.stringify({ ...EXAMPLES.registration, projectId, projectName: `Concurrent registration ${index + 1}` })];
      const grant = mintGrant("registerProject", args);
      return index % 2 === 0 ? operate("registerProject", args, grant) : operateOverMcp(mcp, "registerProject", args, grant);
    });
    const results = (await Promise.all(calls)).map((envelope) => dataOf(envelope) as AnyData);
    for (const result of results) expect(result).toMatchObject({ saved: true, eventType: "CHANGE", recordedBy: "test-operator" });

    // Each change got its own consecutive revision and its own audit event.
    expect(results.map((r) => r.revision).sort((a, b) => a - b)).toEqual(CONCURRENT.map((_, index) => before.revision + index + 1));
    expect(new Set(results.map((r) => r.eventId)).size).toBe(CONCURRENT.length);
    const after = await storeState();
    expect(after).toMatchObject({ revision: before.revision + CONCURRENT.length, auditEventCount: before.auditEventCount + CONCURRENT.length, projectCount: before.projectCount + CONCURRENT.length });
    // The store checks its audit hash chain and its revision on every read, so these reads prove the trail is intact.
    const listed = dataOf(await graft("listProjects")).projects.map((p: AnyData) => p.projectId);
    for (const projectId of CONCURRENT) expect(listed.filter((id: string) => id === projectId)).toHaveLength(1);
    const trail = dataOf(await graft("getAuditTrail", "ALL"));
    expect(trail.events.slice(0, CONCURRENT.length).map((e: AnyData) => e.seq)).toEqual(CONCURRENT.map((_, index) => after.auditEventCount - index));
  });

  it("wrote one attributed audit event per saved change, with no grant or secret in it", async () => {
    const trail = dataOf(await graft("getAuditTrail", "ALL"));
    expect(trail.scope).toBe("ALL");
    expect(trail.total).toBe(trail.events.length);
    expect(trail.total).toBe((await storeState()).auditEventCount);
    for (const event of trail.events) {
      expect(event.actor).toBe("test-operator");
      expect(event.mode).toBe("test");
      expect(recentlyRecorded(event.occurredAt)).toBe(true);
    }
    const operations = trail.events.map((e: AnyData) => e.operation);
    for (const operation of ["registerProject", "recordSnapshot", "importCsv", "recordSoftLaunchReview", "updateFieldworkStage"]) expect(operations).toContain(operation);
    // Newest first, in strict sequence.
    const seqs = trail.events.map((e: AnyData) => e.seq);
    expect(seqs).toEqual([...seqs].sort((a, b) => b - a));
    expectNoSecrets(JSON.stringify(trail));

    const scoped = dataOf(await mcp.callEnvelope<AnyData>("getAuditTrail", { projectId: "QP-2701" }));
    // The registration and its recognised repeat.
    expect(scoped.events.map((e: AnyData) => [e.operation, e.eventType])).toEqual([["registerProject", "REPLAY"], ["registerProject", "CHANGE"]]);
  });

  it("analysis and recovery simulation consume no grant and append no event, on a store with saved changes", async () => {
    // A grant minted BEFORE the simulations, used AFTER them: if anything had consumed it, it would be refused as a replay.
    const args = [JSON.stringify({ projectId: "QP-2604", snapshotAt: "2026-12-03T08:50:00Z", grossCompletes: 885, rejectedCompletes: 18 })];
    const grant = mintGrant("recordSnapshot", args);
    const before = await storeState();
    const storeFile = path.join(RUN.storeDir, "fieldwork.json");
    const usedBefore = JSON.parse(fs.readFileSync(storeFile, "utf8")).usedGrants.length;

    const revision = before.revision;
    for (const projectId of ["QP-2701", "QP-2602", "QP-2604", "QP-2605"]) {
      for (const method of ["getSurveyPerformance", "getQuotaIntelligence", "getVendorIntelligence", "getQualityIntelligence", "getDeliveryForecast", "getRecoveryOptions"]) {
        expect((await graft(method, projectId)).ok, `${method} ${projectId}`).toBe(true);
      }
      const scenario = JSON.stringify({ projectId, expectedRevision: revision, actions: [{ type: "EXTEND_DEADLINE", hours: 72 }] });
      expect(dataOf(await graft("simulateRecoveryScenario", scenario))).toMatchObject({ simulationOnly: true, appliedChanges: [], context: { revision } });
      expect(dataOf(await mcp.callEnvelope<AnyData>("simulateRecoveryScenario", { scenarioJson: scenario }))).toMatchObject({ simulationOnly: true, appliedChanges: [] });
    }
    expect(dataOf(await mcp.callEnvelope<AnyData>("getPortfolioIntelligence", { filtersJson: "{}" })).projects).toHaveLength(9 + CONCURRENT.length);
    // A scenario that breaks constraints is still only a simulation.
    const violating = JSON.stringify({ projectId: "QP-2602", availableBudget: 1, budgetCurrency: "EUR", actions: [{ type: "USE_COMMITMENT", commitmentId: "CM-2602-01", completes: 500 }] });
    expect(dataOf(await graft("simulateRecoveryScenario", violating)).outcome.status).toBe("CONSTRAINT_VIOLATION");

    expect(await storeState()).toEqual(before);
    expect(JSON.parse(fs.readFileSync(storeFile, "utf8")).usedGrants).toHaveLength(usedBefore);
    expect(dataOf(await graft("getAuditTrail", "ALL")).total).toBe(before.auditEventCount);

    // The grant minted before the simulations was not consumed by them.
    expect(dataOf(await operate("recordSnapshot", args, grant))).toMatchObject({ saved: true, eventType: "CHANGE", revision: before.revision + 1 });
  });

  it("records the resulting state for the persistence phase", async () => {
    // A last change whose grant is replayed after the Gateway restart.
    const args = [JSON.stringify({ projectId: "QP-2601", snapshotAt: "2026-12-03T08:40:00Z", grossCompletes: 665, rejectedCompletes: 21 })];
    const grant = mintGrant("recordSnapshot", args, { lifetimeSeconds: 120 });
    expect(dataOf(await operate("recordSnapshot", args, grant))).toMatchObject({ saved: true, eventType: "CHANGE" });

    const state = {
      health: dataOf(await graft("getServiceHealth")).dataset,
      portfolio: dataOf(await graft("getPortfolioOverview")),
      projects: dataOf(await graft("listProjects")),
      audit: dataOf(await graft("getAuditTrail", "ALL")),
      history2601: dataOf(await graft("getProjectSnapshots", "QP-2601")),
      details2607: dataOf(await graft("getProjectDetails", "QP-2607")),
      // The used grant of this run's throw-away key, kept in the run's temporary folder only.
      usedGrant: { operation: "recordSnapshot", args, grant, expiresAtMs: Date.now() + 120_000 },
    };
    fs.writeFileSync(path.join(RUN.storeDir, "state-after-writes.json"), JSON.stringify(state));
    expect(state.projects.total).toBe(9 + CONCURRENT.length);
    expect(state.health.revision).toBe(state.health.auditEventCount);
  });
});
