// The AI copilot against the REAL Gateway: native MCP discovery and invocation through the
// OpenAI Agents SDK's own MCP client, the allowlisted subset, and mock investigations built
// on evidence that really came back over MCP. Read-only phase: changes are off, and nothing
// here could change data even if they were on.
//
// No model is called: AI_MODE is mock. The SDK runner, tool filter, invocation guard and
// output validation are the production ones.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runInvestigation } from "../../web/lib/copilot/engine";
import { InvestigationSession } from "../../web/lib/copilot/guard";
import { GatewayMcpError, connectGatewayMcp, type GatewayMcp } from "../../web/lib/copilot/mcp";
import { investigationLimits } from "../../web/lib/copilot/config";
import {
  ACTION_PREVIEW_METHODS, ACTION_READ_METHODS, AI_TOOL_NAMES, ALL_WRITE_METHODS, ANALYSIS_METHODS, PREVIEW_METHODS, READ_METHODS, RUN, dataOf, expectNoSecrets, graft,
  mcpSession, storeState, useGateway, type AnyData,
} from "./support";
import { recordEvidence } from "./evidence";

const LIMITS = investigationLimits({});
const MOCK = { mode: "mock" as const, model: null };
const investigate = (scope: "portfolio" | "project", projectId: string | null, question: string) =>
  runInvestigation({ scope, projectId, question }, { connect: connectGatewayMcp, config: MOCK, limits: LIMITS });

let gateway: GatewayMcp;
beforeAll(async () => {
  useGateway();
  gateway = await connectGatewayMcp();
});
afterAll(async () => { await gateway.close(); });

describe("native MCP through the Agents SDK", () => {
  it("discovers every tool the Gateway publishes, and classifies all of them", async () => {
    const published = (await (await mcpSession()).listTools()).map((t) => t.name).sort();
    expect(gateway.discovered.map((t) => t.name).sort()).toEqual(published);
    expect(gateway.discovered).toHaveLength(32);
    expect(gateway.inventory.read.sort()).toEqual([...READ_METHODS, ...ANALYSIS_METHODS, ...ACTION_READ_METHODS].sort());
    expect(gateway.inventory.preview.sort()).toEqual([...PREVIEW_METHODS, ...ACTION_PREVIEW_METHODS].sort());
    expect(gateway.inventory.mutation.sort()).toEqual([...ALL_WRITE_METHODS].sort());
    expect(gateway.inventory).toMatchObject({ discovered: 32, unknown: [], missing: [] });
    // Descriptions are the Gateway's own (the first JSDoc sentence of each backend method).
    expect(gateway.discovered.find((t) => t.name === "simulateRecoveryScenario")?.description).toMatch(/^Simulates one recovery scenario .* \(read-only\)\.$/);
    recordEvidence("copilotInventory", {
      discovered: gateway.inventory.discovered, read: gateway.inventory.read, preview: gateway.inventory.preview, mutation: gateway.inventory.mutation,
      aiExposed: gateway.offered.map((t) => t.name),
    });
  });

  it("offers a model exactly the ten allowlisted read-only tools", () => {
    expect(gateway.offered.map((t) => t.name).sort()).toEqual([...AI_TOOL_NAMES].sort());
    expect(gateway.offered).toHaveLength(10);
    for (const tool of gateway.offered) {
      expect(ALL_WRITE_METHODS, tool.name).not.toContain(tool.name);
      expect([...PREVIEW_METHODS, ...ACTION_PREVIEW_METHODS], tool.name).not.toContain(tool.name);
      expect(tool.description, tool.name).toMatch(/\(read-only\)\.$/);
    }
    // 22 of the 32 published tools are withheld: every mutation, every preview and eleven reads.
    expect(gateway.discovered.length - gateway.offered.length).toBe(22);
  });

  it("a native tool call returns exactly what the generated Graft client returns", async () => {
    for (const [tool, arg] of [["getDeliveryForecast", "QP-2602"], ["getQuotaIntelligence", "QP-2604"], ["getRecoveryOptions", "QP-2605"]] as const) {
      const text = await gateway.callTool(tool, { projectId: arg }, new AbortController().signal);
      let viaMcp = JSON.parse(text);
      if (typeof viaMcp === "string") viaMcp = JSON.parse(viaMcp);
      const viaGraft = await graft(tool, arg);
      expect(viaMcp.ok, tool).toBe(true);
      expect(viaMcp.data, tool).toEqual(dataOf(viaGraft));
      expect(viaMcp.meta.storeGeneration, tool).toBe(viaGraft.meta.storeGeneration);
    }
  });

  it("does not connect to anything but the local Gateway", async () => {
    const saved = process.env.QUOTAPILOT_MCP_URL;
    try {
      process.env.QUOTAPILOT_MCP_URL = "https://mcp.example.com/mcp";
      await expect(connectGatewayMcp()).rejects.toThrow(/local Gateway/);
      // A closed local port is reported as unavailable, without leaking the address.
      process.env.QUOTAPILOT_MCP_URL = "http://127.0.0.1:9/mcp";
      const error = await connectGatewayMcp().catch((err) => err);
      expect(error).toBeInstanceOf(GatewayMcpError);
      expect(error.code).toBe("GATEWAY_UNAVAILABLE");
      expect(error.message).not.toMatch(/127\.0\.0\.1|ECONNREFUSED/);
      const failed = await investigate("project", "QP-2602", "Why is this project at risk?");
      expect(failed).toMatchObject({ status: "FAILED", failure: { code: "GATEWAY_UNAVAILABLE" }, findings: [], evidence: [], tools: [], proposals: [] });
    } finally {
      process.env.QUOTAPILOT_MCP_URL = saved;
    }
  });
});

describe("the invocation guard on the real transport", () => {
  it("refuses mutation, preview, unlisted and unknown tools before anything reaches the Gateway", async () => {
    const before = await storeState();
    const session = new InvestigationSession("project", "QP-2602", gateway, LIMITS, new AbortController().signal);
    const payload = JSON.stringify({ projectId: "QP-2602", snapshotAt: "2026-12-03T08:30:00Z", grossCompletes: 800, rejectedCompletes: 0 });
    for (const [tool, args] of [
      ["recordSnapshot", { payloadJson: payload, grant: "v1.invented.grant" }], ["recordRecoveryAction", { proposalJson: "{}", approvalJson: "{}", grant: "v1.invented.grant" }],
      ["updateRecoveryActionStatus", { payloadJson: "{}", grant: "v1.invented.grant" }], ["previewRecoveryAction", { proposalJson: "{}" }], ["previewSnapshot", { payloadJson: payload }],
      ["getAuditTrail", { projectId: "ALL" }], ["getServiceHealth", {}], ["listRecoveryActions", { filtersJson: "{}" }], ["noSuchTool", {}],
    ] as const) {
      const reply = JSON.parse(await session.invoke(tool, args));
      expect(reply, tool).toMatchObject({ ok: false, error: { code: "TOOL_DENIED" }, evidence: [] });
    }
    expect(session.invocations.map((i) => i.status)).toEqual(Array(9).fill("DENIED"));
    expect(session.invocations.map((i) => i.errorCode)).toEqual([
      "MUTATION_TOOL", "MUTATION_TOOL", "MUTATION_TOOL", "PREVIEW_TOOL", "PREVIEW_TOOL", "READ_TOOL_NOT_ALLOWLISTED", "READ_TOOL_NOT_ALLOWLISTED", "READ_TOOL_NOT_ALLOWLISTED", "UNKNOWN_TOOL",
    ]);
    // An allowed call on the same session works, and is the only one with evidence.
    expect(JSON.parse(await session.invoke("getDeliveryForecast", { projectId: "QP-2602" })).ok).toBe(true);
    expect(session.evidence.every((e) => e.invocationId === "E10" && e.tool === "getDeliveryForecast")).toBe(true);
    expect(JSON.stringify(session.invocations)).not.toContain("v1.invented.grant");
    expect(await storeState()).toEqual(before);
  });
});

describe("mock investigations on real MCP evidence", () => {
  it("project: findings and recovery options carry the backend's figures for this store", async () => {
    const before = await storeState();
    const r = await investigate("project", "QP-2602", "Can this project recover without extending the deadline?");
    expect(r).toMatchObject({ status: "COMPLETED", mode: "mock", modelId: null, validation: { status: "VALIDATED", problems: [] } });
    expect(r.usage).toMatchObject({ inputTokens: null, outputTokens: null, totalTokens: null });

    // Every call is a real, successful, allowlisted native MCP call about this project.
    expect(r.tools.length).toBeGreaterThanOrEqual(7);
    for (const call of r.tools) {
      expect(AI_TOOL_NAMES, call.tool).toContain(call.tool);
      expect(call, call.tool).toMatchObject({ status: "OK", cached: false, projectId: "QP-2602" });
      expect(call.responseBytes).toBeGreaterThan(100);
      expect(call.evidenceRefs.length).toBeGreaterThan(0);
    }
    const health = await graft("getServiceHealth");
    expect(r.store).toMatchObject({ revision: health.meta.revision, storeGeneration: health.meta.storeGeneration, referenceTime: RUN.now, mode: "test", storeKind: "TEST_STORE", consistent: true });
    expect(r.store.storeGeneration).toMatch(/^gen_/);

    // The figures are the deterministic backend's, read through the generated client for comparison.
    const forecast = dataOf(await graft<AnyData>("getDeliveryForecast", "QP-2602"));
    const value = (tool: string, metric: string) => r.evidence.find((e) => e.tool === tool && e.metric === metric)?.value;
    expect(value("getDeliveryForecast", "observed.netValidCompletes")).toBe(forecast.observed.netValidCompletes);
    expect(value("getDeliveryForecast", "baseline.projectedShortfall")).toBe(forecast.baseline.projectedShortfall);
    expect(value("getDeliveryForecast", "pace.observedPerDay")).toBe(forecast.pace.observedPerDay);
    const options = dataOf(await graft<AnyData>("getRecoveryOptions", "QP-2602"));
    const simulated = options.candidates.filter((c: AnyData) => c.scenario);
    expect(r.recoveryOptions.map((o) => o.candidateId)).toEqual(simulated.map((c: AnyData) => c.candidateId));
    for (const candidate of simulated) {
      const option = r.recoveryOptions.find((o) => o.candidateId === candidate.candidateId)!;
      const direct = dataOf(await graft<AnyData>("simulateRecoveryScenario", JSON.stringify(candidate.scenario)));
      expect(option.status, candidate.candidateId).toBe(direct.outcome.status);
      expect(option.conditions, candidate.candidateId).toEqual(direct.outcome.conditions);
      expect(option.uncertainties, candidate.candidateId).toEqual(direct.uncertainties);
      expect(option.approvals, candidate.candidateId).toEqual(direct.approvals);
      expect(option.figures.remainingShortfallConfirmed, candidate.candidateId).toBe(direct.aggregate.remainingShortfallConfirmed);
      expect(option.figures.confirmedAdditional, candidate.candidateId).toBe(direct.aggregate.confirmedAdditional);
      expect(option.cost.totalCost, candidate.candidateId).toBe(direct.cost.totalCost);
      if (option.recommendation === "RECOMMEND") expect(direct.outcome.status).toBe("FEASIBLE");
    }
    // Every reference in the result exists in the evidence the calls produced.
    const refs = new Set(r.evidence.map((e) => e.ref));
    for (const finding of r.findings) for (const ref of finding.evidenceRefs) expect(refs.has(ref), ref).toBe(true);
    for (const finding of r.findings) for (const fact of finding.facts) expect(r.evidence.find((e) => e.ref === fact.evidenceRef)?.value).toBe(fact.value);
    expect(r.drafts.length).toBeGreaterThan(0);
    expectNoSecrets(JSON.stringify(r));
    // Investigating and simulating changed nothing and wrote no audit event.
    expect(await storeState()).toEqual(before);
    recordEvidence("copilotInvestigation", {
      investigationId: r.investigationId, mode: r.mode, status: r.status, validation: r.validation.status, store: r.store,
      tools: r.tools.map((t) => ({ invocationId: t.invocationId, tool: t.tool, status: t.status, durationMs: t.durationMs, revision: t.revision, evidence: t.evidenceRefs.length })),
      recoveryOptions: r.recoveryOptions.map((o) => ({ candidateId: o.candidateId, status: o.status, recommendation: o.recommendation, conditions: o.conditions.map((c) => c.code) })),
      proposals: r.proposals.map((p) => p.actionType), durationMs: r.durationMs,
    });
  });

  it("portfolio: the attention queue is the backend's, in its order", async () => {
    const r = await investigate("portfolio", null, "Which projects require my immediate attention?");
    expect(r).toMatchObject({ status: "COMPLETED", scope: "portfolio", validation: { status: "VALIDATED" } });
    const intel = dataOf(await graft<AnyData>("getPortfolioIntelligence", "{}"));
    const quoted = r.findings.filter((f) => f.evidenceRefs.some((ref) => ref.includes(".S")));
    expect(quoted.slice(0, 3).map((f) => f.statement)).toEqual(intel.attention.items.slice(0, 3).map((i: AnyData) => i.message));
    expect(r.evidence.find((e) => e.metric === "kpis.critical")?.value).toBe(intel.kpis.critical);
    expect(r.tools[0]).toMatchObject({ tool: "getPortfolioIntelligence", status: "OK", projectId: null });
    expect(r.proposals).toEqual([]);
    expect(r.recoveryOptions).toEqual([]);
  });

  it("stale observations: the copilot abstains and simulates nothing", async () => {
    const r = await investigate("project", "QP-2606", "What recovery options are supported by the current evidence?");
    expect(r).toMatchObject({ status: "COMPLETED", assessment: "INSUFFICIENT_DATA", abstained: true, recoveryOptions: [] });
    expect(r.tools.map((t) => t.tool)).not.toContain("simulateRecoveryScenario");
    expect(r.freshness).toEqual([expect.objectContaining({ projectId: "QP-2606", status: "STALE" })]);
    expect(r.proposals.map((p) => p.actionType)).toEqual(["REQUEST_UPDATED_OBSERVATIONS"]);
  });

  it("every project of the fixture yields a validated result", async () => {
    for (const projectId of ["QP-2601", "QP-2603", "QP-2604", "QP-2605", "QP-2607"]) {
      const r = await investigate("project", projectId, "Why is this project at risk?");
      expect(r.status, projectId).toBe("COMPLETED");
      expect(r.validation, projectId).toEqual({ status: "VALIDATED", problems: [] });
      expect(r.tools.every((t) => t.status === "OK"), projectId).toBe(true);
      for (const option of r.recoveryOptions) {
        if (option.uncertainties.length > 0) expect(["CONSIDER", "NEEDS_EVIDENCE", "NOT_RECOMMENDED"], `${projectId} ${option.title}`).toContain(option.recommendation);
      }
    }
  });
});
