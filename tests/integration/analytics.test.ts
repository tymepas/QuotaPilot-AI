// REAL integration tests for the Phase 2 analytical surface. Every call goes to the running
// native GraftCode Gateway on the isolated test instance, through the generated Graft client
// and through native MCP. Nothing is mocked.
//
//   1. MCP discovery: the eight analytical tools, their read-only descriptions and parameters
//   2. Consistency: Graft result == MCP result == the in-process analytical engine, every project
//   3. Strict input refused identically on both paths
//   4. Read-only: simulations and analyses change nothing in the store

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import analytics from "../../services/fieldwork/src/analytics.js";
import recovery from "../../services/fieldwork/src/recovery.js";
import seedModule from "../../services/fieldwork/tools/build-seed.js";
import type { McpSession, McpTool } from "../support/mcp-client";
import { ANALYSIS_METHODS, PROJECT_IDS, RUN, dataOf, expectNoSecrets, graft, mcpSession, storeState, useGateway, type AnyData } from "./support";

const seed = JSON.parse(JSON.stringify(seedModule.buildSeed()));
const NOW = Date.parse(RUN.now);
const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const projectOf = (id: string) => seed.projects.find((p: AnyData) => p.projectId === id);

let mcp: McpSession;
let tools: McpTool[];

/** The run's own test store file (never the demo workspace): fieldwork.json in the run's temporary folder. */
function storeFile(): string {
  const file = path.join(RUN.storeDir, "fieldwork.json");
  expect(fs.existsSync(file)).toBe(true);
  return file;
}
const fingerprint = () => crypto.createHash("sha256").update(fs.readFileSync(storeFile())).digest("hex");

beforeAll(async () => {
  useGateway();
  mcp = await mcpSession();
  tools = await mcp.listTools();
});

describe("native MCP discovery of the analytical tools", () => {
  it("publishes the eight analytical methods as read-only tools with their parameters", () => {
    const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
    for (const name of ANALYSIS_METHODS) {
      expect(byName[name], name).toBeDefined();
      expect(byName[name].description, name).toMatch(/\(read-only\)\.$/);
    }
    const params = (name: string) => Object.keys(byName[name].inputSchema.properties ?? {});
    expect(params("getPortfolioIntelligence")).toEqual(["filtersJson"]);
    expect(params("simulateRecoveryScenario")).toEqual(["scenarioJson"]);
    for (const name of ["getSurveyPerformance", "getQuotaIntelligence", "getVendorIntelligence", "getQualityIntelligence", "getDeliveryForecast", "getRecoveryOptions"]) {
      expect(params(name), name).toEqual(["projectId"]);
      expect(byName[name].inputSchema.required, name).toEqual(["projectId"]);
    }
    expect(byName.simulateRecoveryScenario.description).toMatch(/simulation only, it changes no data, deadline, quota, CPI or allocation/);
    expect(byName.getVendorIntelligence.description).toMatch(/no composite vendor score is formed/);
    // A tool that changes data says it needs a grant; no analytical tool takes one.
    for (const name of ANALYSIS_METHODS) expect(params(name)).not.toContain("grant");
  });
});

describe("Graft == MCP == analytical engine", () => {
  it.each(PROJECT_IDS)("project %s: every analytical view agrees on both paths and with the engine", async (projectId) => {
    const project = projectOf(projectId);
    const expected: Record<string, unknown> = {
      getSurveyPerformance: plain(analytics.buildSurveyPerformance(seed, project, NOW)),
      getQuotaIntelligence: plain(analytics.buildQuotaIntelligence(seed, project, NOW)),
      getVendorIntelligence: plain(analytics.buildVendorIntelligence(seed, project, NOW)),
      getQualityIntelligence: plain(analytics.buildQualityIntelligence(seed, project, NOW)),
      getDeliveryForecast: plain(analytics.buildDeliveryForecast(seed, project, NOW)),
      getRecoveryOptions: plain(recovery.buildRecoveryOptions(seed, project, NOW)),
    };
    for (const [method, value] of Object.entries(expected)) {
      const viaGraft = dataOf(await graft(method, projectId));
      const viaMcp = dataOf(await mcp.callEnvelope(method, { projectId }));
      expect(viaGraft, `${method} Graft vs MCP`).toEqual(viaMcp);
      expect(viaGraft, `${method} vs engine`).toEqual(value);
      expectNoSecrets(JSON.stringify(viaGraft));
    }
  });

  it("portfolio intelligence, unfiltered and filtered, agrees on both paths and with the engine", async () => {
    for (const filters of [{}, { market: "United States", sort: "deadlineAt", direction: "DESC" }, { risk: "CRITICAL" }, { search: "snack" }]) {
      const json = JSON.stringify(filters);
      const viaGraft = dataOf(await graft("getPortfolioIntelligence", json));
      const viaMcp = dataOf(await mcp.callEnvelope("getPortfolioIntelligence", { filtersJson: json }));
      expect(viaGraft).toEqual(viaMcp);
      expect(viaGraft).toEqual(plain(analytics.buildPortfolioIntelligence(seed, NOW, analytics.parsePortfolioFilters(filters).filters)));
    }
    const all = dataOf(await graft("getPortfolioIntelligence", "{}"));
    expect(all.kpis).toMatchObject({ activeProjects: 7, targetSample: 5300, netValidCompletes: { value: 3025 }, outstandingSample: { value: 2275 }, critical: 1 });
    expect(all.attention.items[0]).toMatchObject({ projectId: "QP-2602", severity: "CRITICAL", source: "RULE_BASED" });
  });

  it("portfolio vendor overview agrees on both paths", async () => {
    const viaGraft = dataOf(await graft("getVendorIntelligence", "ALL"));
    const viaMcp = dataOf(await mcp.callEnvelope("getVendorIntelligence", { projectId: "ALL" }));
    expect(viaGraft).toEqual(viaMcp);
    expect(viaGraft).toEqual(plain(analytics.buildPortfolioVendors(seed, NOW)));
  });

  it("a recovery simulation returns the same deterministic result on both paths and in the engine", async () => {
    const scenario = {
      projectId: "QP-2602", expectedRevision: 0, availableBudget: 600, budgetCurrency: "EUR",
      actions: [{ type: "USE_COMMITMENT", commitmentId: "CM-2602-01" }, { type: "USE_COMMITMENT", commitmentId: "CM-2602-02" }, { type: "EXTEND_DEADLINE", hours: 24 }],
    };
    const json = JSON.stringify(scenario);
    const viaGraft = dataOf(await graft("simulateRecoveryScenario", json));
    const viaMcp = dataOf(await mcp.callEnvelope("simulateRecoveryScenario", { scenarioJson: json }));
    expect(viaGraft).toEqual(viaMcp);
    const parsed = recovery.parseScenario(scenario, seed);
    expect(parsed.errors).toEqual([]);
    expect(viaGraft).toEqual(plain(recovery.simulate(seed, parsed.scenario, NOW)));
    expect(viaGraft).toMatchObject({
      simulationOnly: true, appliedChanges: [], notice: "Simulation only. No operational changes have been applied.",
      aggregate: { baselineShortfall: 191, confirmedAdditional: 120, conditionalAdditional: 200 },
      cost: { status: "KNOWN", currency: "EUR", totalCost: 878.4 },
      budget: { status: "OVER_BUDGET", overBy: 278.4 },
      outcome: { status: "CONSTRAINT_VIOLATION" },
    });
    expect(viaGraft.approvals.map((a: AnyData) => a.code)).toEqual(["INCREMENTAL_COST", "DEADLINE_EXTENSION", "CONFIRM_CAPACITY"]);
  });

  it("every generated candidate scenario simulates to the result the options reported", async () => {
    for (const projectId of ["QP-2602", "QP-2604"]) {
      const options = dataOf(await graft("getRecoveryOptions", projectId));
      for (const candidate of options.candidates.filter((c: AnyData) => c.scenario)) {
        const result = dataOf(await mcp.callEnvelope<AnyData>("simulateRecoveryScenario", { scenarioJson: JSON.stringify(candidate.scenario) }));
        expect(result.outcome, `${projectId} ${candidate.candidateId}`).toEqual(candidate.result.outcome);
        expect(result.aggregate).toEqual(candidate.result.aggregate);
        expect(result.cost).toEqual(candidate.result.cost);
      }
    }
  });
});

describe("strict input on both paths", () => {
  it("refuses an invalid scenario with every problem named, through Graft and MCP alike", async () => {
    const json = JSON.stringify({ projectId: "QP-2602", note: "x", actions: [{ type: "USE_COMMITMENT", commitmentId: "CM-2604-01" }, { type: "REQUEST_ADDITIONAL", vendorId: "VN-101", completes: -4 }] });
    const viaGraft = await graft("simulateRecoveryScenario", json);
    const viaMcp = await mcp.callEnvelope("simulateRecoveryScenario", { scenarioJson: json });
    expect(viaGraft).toMatchObject({ ok: false, error: { code: "INVALID_SCENARIO" } });
    expect(viaMcp.ok).toBe(false);
    if (!viaGraft.ok && !viaMcp.ok) {
      expect(viaMcp.error).toEqual(viaGraft.error);
      expect(((viaGraft.error as AnyData).details as AnyData).errors.map((e: AnyData) => [e.field, e.code])).toEqual([
        ["note", "UNKNOWN_FIELD"], ["actions[0].commitmentId", "OTHER_PROJECT"], ["actions[1].completes", "OUT_OF_RANGE"],
      ]);
    }
  });

  it("refuses a scenario prepared on another store revision, and unknown filters", async () => {
    expect(await graft("simulateRecoveryScenario", JSON.stringify({ projectId: "QP-2602", expectedRevision: 99, actions: [] })))
      .toMatchObject({ ok: false, error: { code: "STALE_REVISION", details: { expectedRevision: 99, currentRevision: 0 } } });
    expect(await mcp.callEnvelope("getPortfolioIntelligence", { filtersJson: JSON.stringify({ colour: "red" }) })).toMatchObject({ ok: false, error: { code: "INVALID_FILTERS" } });
    expect(await graft("getQuotaIntelligence", "QP-9999")).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
    expect(await mcp.callEnvelope("getDeliveryForecast", { projectId: "not-an-id" })).toMatchObject({ ok: false, error: { code: "INVALID_INPUT" } });
    expect(await graft("simulateRecoveryScenario", "{not json")).toMatchObject({ ok: false, error: { code: "INVALID_INPUT" } });
  });
});

describe("analysis and simulation are read-only", () => {
  it("leave the test store byte-identical: no revision, record, audit event or used grant", async () => {
    const before = await storeState();
    const hash = fingerprint();
    const usedGrants = JSON.parse(fs.readFileSync(storeFile(), "utf8")).usedGrants.length;
    for (const projectId of PROJECT_IDS) {
      for (const method of ["getSurveyPerformance", "getQuotaIntelligence", "getVendorIntelligence", "getQualityIntelligence", "getDeliveryForecast", "getRecoveryOptions"]) {
        expect((await graft(method, projectId)).ok, `${method} ${projectId}`).toBe(true);
      }
      await mcp.callEnvelope("simulateRecoveryScenario", { scenarioJson: JSON.stringify({ projectId, actions: [{ type: "EXTEND_DEADLINE", hours: 48 }] }) });
    }
    await graft("simulateRecoveryScenario", JSON.stringify({ projectId: "QP-2604", actions: [{ type: "RELAX_QUOTA", cellId: "A55P", newTarget: 150 }, { type: "USE_COMMITMENT", commitmentId: "CM-2604-01", completes: 999 }] }));
    expect(await storeState()).toEqual(before);
    expect(fingerprint()).toBe(hash);
    expect(JSON.parse(fs.readFileSync(storeFile(), "utf8")).usedGrants).toHaveLength(usedGrants);
  });
});
