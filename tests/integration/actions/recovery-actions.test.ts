// REAL Gateway, changes ENABLED: recording an operator-approved internal recovery action
// through the generated Graft client, and every way the hardened approval boundary refuses.
//
// The proposal comes from a mock investigation that ran on real native MCP evidence, is
// previewed by the backend, approved with the web server's own token code and the run's
// throw-away keys, and recorded with a grant signed for exactly that proposal and approval.
// Runs first in the writes phase, on the freshly reset test store.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import type { McpSession } from "../../support/mcp-client";
import { investigationLimits } from "../../../web/lib/copilot/config";
import { runInvestigation } from "../../../web/lib/copilot/engine";
import { connectGatewayMcp } from "../../../web/lib/copilot/mcp";
import { buildProposalInput } from "../../../web/lib/copilot/proposals";
import type { InvestigationResponse } from "../../../web/lib/copilot/types";
import { actionDetailSchema, actionListSchema, actionPreviewSchema, actionSavedSchema } from "../../../web/lib/schemas";
import { issueApprovalToken, verifyApprovalToken, type Approval } from "../../../web/lib/server/approvals";
import { recordEvidence } from "../evidence";
import { RUN, dataOf, expectNoSecrets, graft, mcpSession, mintGrant, operate, operateOverMcp, storeState, useGateway, type AnyData } from "../support";

const SESSION = "integration-session";
const OPERATOR = "test-operator";
let secret: Buffer;
let mcp: McpSession;

beforeAll(async () => {
  useGateway();
  mcp = await mcpSession();
  // The run's throw-away session secret, read by this test process only and never printed.
  secret = Buffer.from(fs.readFileSync(path.join(RUN.securityDir, "session-secret"), "utf8").trim(), "utf8");
});

const investigate = (projectId: string, question: string) =>
  runInvestigation({ scope: "project", projectId, question }, { connect: connectGatewayMcp, config: { mode: "mock", model: null }, limits: investigationLimits({}) });

interface Prepared { investigation: InvestigationResponse; preview: AnyData; proposalJson: string; meta: AnyData }

/** Investigation (real MCP) -> proposal -> backend preview through the generated client. */
async function prepare(projectId = "QP-2602", actionType = "REQUEST_DEADLINE_EXTENSION", question = "Can this project recover without extending the deadline?"): Promise<Prepared> {
  const investigation = await investigate(projectId, question);
  expect(investigation.status, JSON.stringify(investigation.failure)).toBe("COMPLETED");
  const proposal = investigation.proposals.find((p) => p.actionType === actionType);
  expect(proposal, `${projectId} proposes ${actionType}; proposed: ${investigation.proposals.map((p) => p.actionType).join(", ")}`).toBeDefined();
  const built = buildProposalInput(investigation, proposal!.id);
  if (!built.ok) throw new Error(`proposal not built: ${built.code}`);
  const envelope = await graft<AnyData>("previewRecoveryAction", JSON.stringify(built.input));
  const preview = actionPreviewSchema.parse(dataOf(envelope));
  expect(preview.valid, JSON.stringify(preview.errors)).toBe(true);
  return { investigation, preview, proposalJson: preview.proposalJson!, meta: envelope.meta };
}

/** The approval the web server issues after the operator's review: its own token code, verified back. */
function approve(p: Prepared, nowMs = Date.now()): Approval {
  const binding = { proposalJson: p.proposalJson, sessionId: SESSION, operatorId: OPERATOR, store: { revision: p.preview.store.revision, storeGeneration: p.preview.store.storeGeneration, mode: p.meta.mode, storeKind: p.meta.storeKind } };
  const issued = issueApprovalToken(secret, binding, nowMs);
  return verifyApprovalToken(secret, issued.token, { proposalJson: p.proposalJson, sessionId: SESSION, operatorId: OPERATOR }, nowMs);
}

const record = (proposalJson: string, approval: Approval | AnyData, grantExtra: AnyData = {}) => {
  const args = [proposalJson, JSON.stringify(approval)];
  return operate<AnyData>("recordRecoveryAction", args, mintGrant("recordRecoveryAction", args, grantExtra));
};
const codeOf = (envelope: { ok: boolean; error?: { code: string } }) => (envelope.ok ? "SAVED" : envelope.error!.code);
const actions = async () => actionListSchema.parse(dataOf(await graft("listRecoveryActions", "{}")));

describe("an operator-approved recovery action", () => {
  it("is recorded through the generated Graft client, atomically with its audit event, and changes no fieldwork figure", async () => {
    const before = await storeState();
    const projectBefore = dataOf(await graft<AnyData>("getProjectDetails", "QP-2602"));
    const recoveryBefore = dataOf(await graft<AnyData>("getRecoveryOptions", "QP-2602"));
    const p = await prepare();
    // Previewing saved nothing.
    expect(await storeState()).toEqual(before);
    const approval = approve(p);
    const envelope = await record(p.proposalJson, approval);
    const saved = actionSavedSchema.parse(dataOf(envelope));
    expect(saved).toMatchObject({ saved: true, recordedBy: OPERATOR, revision: before.revision + 1 });
    expect(saved.action).toMatchObject({
      actionId: "RA-0001", projectId: "QP-2602", actionType: "REQUEST_DEADLINE_EXTENSION", status: "OPEN", internalOnly: true, parameters: { extensionHours: 72 },
      sourceRevision: before.revision, storeGeneration: p.preview.store.storeGeneration,
      approval: { approvalId: approval.approvalId, approvedBy: OPERATOR, expectedRevision: before.revision, proposalSha256: approval.proposalSha256 },
      investigation: { investigationId: p.investigation.investigationId, mode: "MOCK" },
    });
    expect(saved.action.scenarioResult).toMatchObject({ status: "FEASIBLE_IF_APPROVED", conditions: ["BUDGET_CONFIRMATION", "CLIENT_APPROVAL"] });
    expect(saved.action.requiredExternalApprovals.map((d) => `${d.kind}:${d.status}`)).toEqual(expect.arrayContaining(["CLIENT:PENDING", "COMMERCIAL:PENDING"]));
    // The impact the backend calculated: nothing about the project changed.
    expect(saved.impact).toHaveLength(1);
    expect(saved.impact[0].after).toEqual(saved.impact[0].before);

    // One revision, one audit event, one action: the same save.
    const after = await storeState();
    expect(after).toEqual({ ...before, revision: before.revision + 1, auditEventCount: before.auditEventCount + 1 });
    const health = dataOf(await graft<AnyData>("getServiceHealth"));
    expect(health.dataset).toMatchObject({ revision: health.dataset.auditEventCount, recoveryActionCount: 1, storeGeneration: p.preview.store.storeGeneration });
    const trail = dataOf(await graft<AnyData>("getAuditTrail", "QP-2602"));
    expect(trail.events[0]).toMatchObject({ eventId: saved.eventId, operation: "recordRecoveryAction", eventType: "CHANGE", actor: OPERATOR, projectIds: ["QP-2602"] });
    expect(trail.events[0].summary).toMatchObject({ actionId: "RA-0001", approvalId: approval.approvalId, internalOnly: true, fieldworkDataChanged: false });

    // The deadline, the commitments and the recovery picture are what they were: the request is not the client's answer.
    expect(dataOf(await graft<AnyData>("getProjectDetails", "QP-2602")).project).toEqual(projectBefore.project);
    const recoveryAfter = dataOf(await graft<AnyData>("getRecoveryOptions", "QP-2602"));
    expect(recoveryAfter.commitments).toEqual(recoveryBefore.commitments);
    expect(recoveryAfter.candidates.map((c: AnyData) => c.result.outcome.status)).toEqual(recoveryBefore.candidates.map((c: AnyData) => c.result.outcome.status));

    // Reads agree on both invocation paths.
    const list = await actions();
    expect(list).toMatchObject({ total: 1, totalRecorded: 1, countsByStatus: { OPEN: 1, IN_PROGRESS: 0, COMPLETED: 0, CANCELLED: 0 } });
    expect(list.actions[0]).toMatchObject({ actionId: "RA-0001", projectName: "EV Purchase Intent Study", approvedBy: OPERATOR, scenarioStatus: "FEASIBLE_IF_APPROVED" });
    expect(dataOf(await mcp.callEnvelope("listRecoveryActions", { filtersJson: "{}" }))).toEqual(dataOf(await graft("listRecoveryActions", "{}")));
    const detail = actionDetailSchema.parse(dataOf(await graft("getRecoveryAction", "RA-0001")));
    expect(detail.auditEvents.map((e) => e.eventId)).toEqual([saved.eventId]);
    expect(dataOf(await mcp.callEnvelope("getRecoveryAction", { actionId: "RA-0001" }))).toEqual(dataOf(await graft("getRecoveryAction", "RA-0001")));
    expectNoSecrets(JSON.stringify([envelope, list, detail]));

    recordEvidence("recordedAction", {
      actionId: saved.action.actionId, actionType: saved.action.actionType, revisionBefore: before.revision, revisionAfter: saved.revision, eventId: saved.eventId,
      auditEventCount: after.auditEventCount, storeGeneration: saved.action.storeGeneration, scenarioStatus: saved.action.scenarioResult?.status,
      externalDecisionsPending: saved.action.requiredExternalApprovals.map((d) => `${d.kind}:${d.code}`), projectUnchanged: true,
    });
    // Kept in the run's temporary folder for the persistence phase: an approval is an identifier set, not a credential.
    fs.writeFileSync(path.join(RUN.storeDir, "actions-after-writes.json"), JSON.stringify({ proposalJson: p.proposalJson, approval, actionId: "RA-0001", eventId: saved.eventId, storeGeneration: saved.action.storeGeneration }));
  });

  it("is refused without a valid operator grant, through the generated client and through MCP", async () => {
    const before = await storeState();
    const p = await prepare("QP-2602", "REQUEST_BUDGET_APPROVAL");
    const args = [p.proposalJson, JSON.stringify(approve(p))];
    expect(codeOf(await operate("recordRecoveryAction", args, ""))).toBe("GRANT_REQUIRED");
    expect(codeOf(await operateOverMcp(mcp, "recordRecoveryAction", args, ""))).toBe("GRANT_REQUIRED");
    for (const grant of ["approved-by-operator", "v1.e30.AAAA", mintGrant("recordSnapshot", args), mintGrant("recordRecoveryAction", [p.proposalJson]), mintGrant("recordRecoveryAction", [args[0], `${args[1]} `])]) {
      expect(["GRANT_INVALID", "GRANT_MISMATCH"]).toContain(codeOf(await operate("recordRecoveryAction", args, grant)));
      expect(["GRANT_INVALID", "GRANT_MISMATCH"]).toContain(codeOf(await operateOverMcp(mcp, "recordRecoveryAction", args, grant)));
    }
    // A status change needs a grant as well.
    const payload = [JSON.stringify({ actionId: "RA-0001", status: "COMPLETED", expectedStatus: "OPEN" })];
    expect(codeOf(await operate("updateRecoveryActionStatus", payload, ""))).toBe("GRANT_REQUIRED");
    expect(codeOf(await operateOverMcp(mcp, "updateRecoveryActionStatus", payload, "v1.e30.AAAA"))).toBe("GRANT_INVALID");
    expect(await storeState()).toEqual(before);
    expect((await actions()).total).toBe(1);
  });

  it("A. a stale approval is refused by the backend itself, with a perfectly valid grant", async () => {
    const p = await prepare("QP-2602", "REQUEST_BUDGET_APPROVAL");
    const approval = approve(p);
    // Another change lands between the operator's review and the confirmation.
    // A project the ingestion tests of this phase leave alone, so their fixed expectations still hold.
    const other = [JSON.stringify({ projectId: "QP-2603", snapshotAt: "2026-12-02T14:00:00Z", grossCompletes: 216, rejectedCompletes: 5 })];
    expect(dataOf(await operate<AnyData>("recordSnapshot", other, mintGrant("recordSnapshot", other))).saved).toBe(true);
    const before = await storeState();
    const refused = await record(p.proposalJson, approval);
    expect(refused).toMatchObject({ ok: false, error: { code: "STALE_APPROVAL", details: { expectedRevision: approval.expectedRevision, currentRevision: before.revision } } });
    expect(await storeState()).toEqual(before);
    expect((await actions()).total).toBe(1);
  });

  it("B. an approval that has expired by the time it executes is refused", async () => {
    const p = await prepare("QP-2602", "REQUEST_BUDGET_APPROVAL");
    const before = await storeState();
    // Issued eleven minutes ago by this server's own code: valid then, expired now.
    const expired = approve(p, Date.now() - 600_000 - 5_000);
    expect(expired.expiresAtMs).toBeLessThan(Date.now());
    expect(codeOf(await record(p.proposalJson, expired))).toBe("APPROVAL_EXPIRED");
    // Extending the lifetime is not accepted either: the backend caps it.
    expect(codeOf(await record(p.proposalJson, { ...approve(p), expiresAtMs: Date.now() + 3_600_000 }))).toBe("APPROVAL_INVALID");
    expect(await storeState()).toEqual(before);
  });

  it("D. an approval for another store generation is refused although the revision matches", async () => {
    const p = await prepare("QP-2602", "REQUEST_BUDGET_APPROVAL");
    const before = await storeState();
    const other = { ...approve(p), storeGeneration: `gen_${crypto.randomUUID()}` };
    expect(other.expectedRevision).toBe(before.revision);
    expect(codeOf(await record(p.proposalJson, other))).toBe("STORE_GENERATION_MISMATCH");
    expect(await storeState()).toEqual(before);
  });

  it("E. an approval is bound to its exact proposal and operator", async () => {
    const p = await prepare("QP-2602", "REQUEST_BUDGET_APPROVAL");
    const before = await storeState();
    const approval = approve(p);
    const changed = JSON.parse(p.proposalJson);
    changed.description = "Approve the spend now.";
    expect(codeOf(await record(JSON.stringify(changed), approval))).toBe("APPROVAL_MISMATCH");
    changed.description = JSON.parse(p.proposalJson).description;
    changed.parameters.amount = 1;
    expect(codeOf(await record(JSON.stringify(changed), approval))).toBe("APPROVAL_MISMATCH");
    expect(codeOf(await record(p.proposalJson, { ...approval, operatorId: "someone-else" }))).toBe("APPROVAL_INVALID");
    expect(codeOf(await record(p.proposalJson, approval, { actor: "another-operator" }))).toBe("APPROVAL_INVALID");
    expect(await storeState()).toEqual(before);
  });

  it("C. two confirmations of one approval at once record exactly one action", async () => {
    const p = await prepare("QP-2602", "REQUEST_BUDGET_APPROVAL");
    const approval = approve(p);
    const before = await storeState();
    // Two requests with two different, valid grants, sent together through both invocation paths.
    const args = [p.proposalJson, JSON.stringify(approval)];
    const results = await Promise.all([
      operate<AnyData>("recordRecoveryAction", args, mintGrant("recordRecoveryAction", args)),
      operateOverMcp<AnyData>(mcp, "recordRecoveryAction", args, mintGrant("recordRecoveryAction", args)),
      operate<AnyData>("recordRecoveryAction", args, mintGrant("recordRecoveryAction", args)),
    ]);
    const codes = results.map(codeOf).sort();
    expect(codes.filter((c) => c === "SAVED")).toHaveLength(1);
    for (const code of codes.filter((c) => c !== "SAVED")) expect(["APPROVAL_REPLAYED", "STALE_APPROVAL"]).toContain(code);
    const after = await storeState();
    expect(after).toEqual({ ...before, revision: before.revision + 1, auditEventCount: before.auditEventCount + 1 });
    expect((await actions()).total).toBe(2);
    // And afterwards it is a replay, named as one, whatever grant it comes with.
    const replay = await record(p.proposalJson, approval);
    expect(replay).toMatchObject({ ok: false, error: { code: "APPROVAL_REPLAYED", details: { actionId: "RA-0002" } } });
    expect(await storeState()).toEqual(after);
    recordEvidence("concurrentApproval", { requests: 3, saved: 1, refused: codes.filter((c) => c !== "SAVED"), replayAfterwards: "APPROVAL_REPLAYED" });
  });

  it("two different approvals for the same revision cannot both be recorded", async () => {
    const first = await prepare("QP-2602", "REQUEST_VENDOR_CAPACITY_CONFIRMATION");
    const second = await prepare("QP-2606", "REQUEST_UPDATED_OBSERVATIONS", "What recovery options are supported by the current evidence?");
    const before = await storeState();
    const results = await Promise.all([record(first.proposalJson, approve(first)), record(second.proposalJson, approve(second))]);
    const codes = results.map(codeOf).sort();
    // Both were approved against the same revision; the save of one makes the other stale, under the writer lock.
    expect(codes).toEqual(["SAVED", "STALE_APPROVAL"]);
    expect((await storeState()).revision).toBe(before.revision + 1);
  });

  it("the internal status moves with an attributed history and audit event, and changes nothing else", async () => {
    const before = await storeState();
    const projectBefore = dataOf(await graft<AnyData>("getProjectDetails", "QP-2602")).project;
    const update = (payload: AnyData) => { const args = [JSON.stringify(payload)]; return operate<AnyData>("updateRecoveryActionStatus", args, mintGrant("updateRecoveryActionStatus", args)); };
    expect(codeOf(await update({ actionId: "RA-0001", status: "CANCELLED", expectedStatus: "OPEN" }))).toBe("VALIDATION_FAILED");
    expect(codeOf(await update({ actionId: "RA-0001", status: "IN_PROGRESS", expectedStatus: "IN_PROGRESS" }))).toBe("VALIDATION_FAILED");
    expect(await storeState()).toEqual(before);
    const started = actionSavedSchema.parse(dataOf(await update({ actionId: "RA-0001", status: "IN_PROGRESS", expectedStatus: "OPEN", note: "Request drafted for the account lead." })));
    expect(started.action.history.map((h) => `${h.event}:${h.toStatus}:${h.by}`)).toEqual(["RECORDED:OPEN:test-operator", "STATUS_CHANGED:IN_PROGRESS:test-operator"]);
    expect(started.revision).toBe(before.revision + 1);
    const detail = actionDetailSchema.parse(dataOf(await graft("getRecoveryAction", "RA-0001")));
    expect(detail.auditEvents.map((e) => e.operation)).toEqual(["recordRecoveryAction", "updateRecoveryActionStatus"]);
    expect(detail.action.requiredExternalApprovals.every((d) => d.status === "PENDING")).toBe(true);
    expect(dataOf(await graft<AnyData>("getProjectDetails", "QP-2602")).project).toEqual(projectBefore);
    expect(dataOf(await graft(("listRecoveryActions"), JSON.stringify({ status: "IN_PROGRESS" })))).toMatchObject({ total: 1 });
  });

  it("an investigation on data that has moved on cannot be turned into an action", async () => {
    const investigation = await investigate("QP-2602", "Can this project recover without extending the deadline?");
    const proposal = investigation.proposals[0];
    const built = buildProposalInput(investigation, proposal.id);
    if (!built.ok) throw new Error(built.code);
    const other = [JSON.stringify({ projectId: "QP-2603", snapshotAt: "2026-12-02T15:00:00Z", grossCompletes: 217, rejectedCompletes: 5 })];
    expect(dataOf(await operate<AnyData>("recordSnapshot", other, mintGrant("recordSnapshot", other))).saved).toBe(true);
    const preview = actionPreviewSchema.parse(dataOf(await graft("previewRecoveryAction", JSON.stringify(built.input))));
    expect(preview).toMatchObject({ valid: false, proposalJson: null });
    expect(preview.errors[0].code).toBe("PROPOSAL_STALE");
  });
});
