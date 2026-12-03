// REAL integration tests: every call in this file goes to the running native GraftCode
// Gateway (gg.exe) hosting services/fieldwork, on the isolated test instance. Nothing is mocked.
//
//   1. Gateway service health
//   2. Native MCP: initialize, tools/list, tools/call, schemas, return handling
//   3. Generated Graft client (@graft/npm-quotapilot-fieldwork) over WebSocket, both classes
//   4. Consistency: Graft result == MCP result == the authoritative calculation engine
//
// The last test writes a sanitised evidence file to logs/evidence/.

import fs from "node:fs";
import path from "node:path";
import { FieldworkOperations, FieldworkService, GraftConfig } from "@graft/npm-quotapilot-fieldwork";
import { beforeAll, describe, expect, it } from "vitest";
import performance from "../../services/fieldwork/src/performance.js";
import rulesModule from "../../services/fieldwork/src/rules.js";
import seedModule from "../../services/fieldwork/tools/build-seed.js";
import type { McpSession, McpTool } from "../support/mcp-client";
import {
  ACTION_PREVIEW_METHODS, ACTION_READ_METHODS, ALL_WRITE_METHODS, ANALYSIS_METHODS, GRAFT_HOST, MCP_URL, PREVIEW_METHODS, PROJECT_IDS, READ_METHODS, ROOT, RUN, STATUS_URL,
  WRITE_PARAMS,
  dataOf, defaultGraftHost, expectNoSecrets, graft, mcpSession, useGateway, type AnyData,
} from "./support";

const ALL_METHODS = [...READ_METHODS, ...PREVIEW_METHODS, ...ANALYSIS_METHODS, ...ACTION_PREVIEW_METHODS, ...ACTION_READ_METHODS, ...ALL_WRITE_METHODS];
const PROJECT_ARG_METHODS = ["getProjectDetails", "getProjectSnapshots", "getProjectPerformance", "getProjectVendors"];

const { RULES } = rulesModule;
// The test store is the synthetic seed under a run-specific dataset ID.
const seed = JSON.parse(JSON.stringify(seedModule.buildSeed()));
const NOW = Date.parse(RUN.now);
const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value));

let mcp: McpSession;
let tools: McpTool[];
const evidence: Record<string, unknown> = {};

beforeAll(async () => {
  useGateway();
  mcp = await mcpSession();
  tools = await mcp.listTools();
});

describe("Gateway", () => {
  it("answers its built-in status endpoint", async () => {
    const res = await fetch(STATUS_URL, { signal: AbortSignal.timeout(5000) });
    expect(res.status).toBe(200);
  });

  it("logged a successful start of the test instance without leaking the project key", () => {
    const log = fs.readFileSync(path.join(ROOT, "logs", "gateway.test.log"), "utf8");
    expect(log).toMatch(/Gateway \d+\.\d+\.\d+/);
    expect(log).toContain("Your module is ready to connect");
    expect(log).toMatch(/Gateway\s+\|\s+quotapilot-ai-test/);
    // The Gateway publishes the backend package at its own version, and the generated client that the
    // web app installed must be that same version: a contract change without `npm run graft:sync` fails here.
    const versionOf = (...parts: string[]) => JSON.parse(fs.readFileSync(path.join(ROOT, ...parts, "package.json"), "utf8")).version as string;
    const backendVersion = versionOf("services", "fieldwork");
    expect(backendVersion).toMatch(/^\d+\.\d+\.\d+$/);
    expect(log).toMatch(new RegExp(`Module\\s+\\|\\s+quotapilot-fieldwork v\\. ${backendVersion.replaceAll(".", "\\.")}\\s`));
    expect(log).toContain(`@graft/npm-quotapilot-fieldwork@${backendVersion}`);
    expect(versionOf("node_modules", "@graft", "npm-quotapilot-fieldwork")).toBe(backendVersion);
    evidence.backendVersion = backendVersion;
    expectNoSecrets(log);
    evidence.gatewayVersion = /Gateway (\d+\.\d+\.\d+)/.exec(log)?.[1];
    evidence.embeddedRuntime = /Node\.js [\d.]+ runtime/.exec(log)?.[0];
  });
});

describe("native MCP", () => {
  it("initialises a session", () => {
    expect(mcp.protocolVersion).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(mcp.serverInfo?.name).toBe("graftcode-gateway");
    expect(mcp.capabilities).toHaveProperty("tools");
    evidence.mcp = { protocolVersion: mcp.protocolVersion, serverInfo: mcp.serverInfo, sessionIdReturned: mcp.sessionIdReturned };
  });

  it("discovers exactly the public methods of both backend classes through tools/list", () => {
    expect(tools.map((t) => t.name).sort()).toEqual([...ALL_METHODS].sort());
    // Phase 3 added five: one preview, two reads and two mutations of internal recovery actions (27 became 32).
    expect(tools).toHaveLength(32);
    evidence.toolsList = tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema }));
  });

  it("derives each tool's description and input schema from the method's JSDoc", () => {
    for (const tool of tools) {
      expect(tool.inputSchema.type).toBe("object");
      const params = Object.keys(tool.inputSchema.properties ?? {});
      if (READ_METHODS.includes(tool.name)) expect(tool.description, tool.name).toMatch(/\(read-only\)\.$/);
      if (PREVIEW_METHODS.includes(tool.name)) expect(tool.description, tool.name).toMatch(/\(read-only preview\)\.$/);
      if (ANALYSIS_METHODS.includes(tool.name)) expect(tool.description, tool.name).toMatch(/\(read-only\)\.$/);
      if (ACTION_READ_METHODS.includes(tool.name)) expect(tool.description, tool.name).toMatch(/\(read-only\)\.$/);
      if (ACTION_PREVIEW_METHODS.includes(tool.name)) expect(tool.description, tool.name).toMatch(/\(read-only preview\)\.$/);
      if (PROJECT_ARG_METHODS.includes(tool.name)) {
        expect(params).toEqual(["projectId"]);
        expect(tool.inputSchema.required).toEqual(["projectId"]);
        expect(tool.inputSchema.properties?.projectId.description).toBe("Project ID, for example QP-2601.");
      }
    }
    const byName = Object.fromEntries(tools.map((t) => [t.name, Object.keys(t.inputSchema.properties ?? {})]));
    expect(byName.getServiceHealth).toEqual([]);
    expect(byName.getAuditTrail).toEqual(["projectId"]);
    expect(byName.getImportTemplate).toEqual(["kind"]);
    expect(byName.previewCsvImport).toEqual(["kind", "csvText"]);
    expect(byName.previewRecoveryAction).toEqual(["proposalJson"]);
    expect(byName.listRecoveryActions).toEqual(["filtersJson"]);
    expect(byName.getRecoveryAction).toEqual(["actionId"]);
  });

  it("tells an agent that every mutation needs an operator grant it cannot create", () => {
    for (const name of ALL_WRITE_METHODS) {
      const tool = tools.find((t) => t.name === name)!;
      expect(tool.description, name).toMatch(/requires a signed operator grant/);
      expect(tool.description, name).toMatch(/refused without one/);
      expect(Object.keys(tool.inputSchema.properties ?? {}), name).toEqual([...WRITE_PARAMS[name], "grant"]);
      expect(tool.inputSchema.required, name).toEqual([...WRITE_PARAMS[name], "grant"]);
      expect(tool.inputSchema.properties?.grant.description, name).toMatch(/An AI agent cannot create one\.$/);
    }
  });

  it("executes a tool with no arguments and returns the backend envelope", async () => {
    const res = await mcp.callTool("getServiceHealth");
    expect(res.status).toBe(200);
    expect(res.json?.error).toBeUndefined();
    expect(res.json?.result?.isError).not.toBe(true);
    const health = dataOf(await mcp.callEnvelope<AnyData>("getServiceHealth"));
    expect(health.methods).toEqual({
      read: [...READ_METHODS, ...ACTION_READ_METHODS], preview: [...PREVIEW_METHODS, ...ACTION_PREVIEW_METHODS], analysis: ANALYSIS_METHODS, write: ALL_WRITE_METHODS,
    });
    expect(health.dataset).toMatchObject({ synthetic: true, projectCount: seed.projects.length, snapshotCount: seed.snapshots.length });
    evidence.mcpCallSample = { request: { name: "getServiceHealth", arguments: {} }, rawResultPreview: res.raw.slice(0, 400) };
  });

  it("executes a tool with an argument", async () => {
    const perf = dataOf(await mcp.callEnvelope<AnyData>("getProjectPerformance", { projectId: "QP-2602" }));
    expect(perf.observed.netValidCompletes).toBe(475);
    expect(perf.projection.projectedShortfall).toBe(231);
    expect(perf.risk.level).toBe("CRITICAL");
  });

  it("returns the backend's own error envelope for an unknown project", async () => {
    const envelope = await mcp.callEnvelope("getProjectDetails", { projectId: "QP-9999" });
    expect(envelope).toMatchObject({ ok: false, error: { code: "NOT_FOUND", message: "No project with ID QP-9999." } });
  });

  it("rejects a tool that does not exist", async () => {
    const res = await mcp.callTool("deleteEverything");
    const failed = Boolean(res.json?.error) || res.json?.result?.isError === true || res.status >= 400;
    expect(failed).toBe(true);
  });
});

describe("generated Graft client", () => {
  it("ships with an in-memory default host, which this project overrides with the Gateway", () => {
    expect(defaultGraftHost).toBe("inmemory");
    expect(GraftConfig.host).toBe(GRAFT_HOST);
    expect(GraftConfig.graftName).toBe("@graft/npm-quotapilot-fieldwork");
  });

  it("generates both classes with exactly the backend's public methods", () => {
    const methodsOf = (target: object) => Object.getOwnPropertyNames(target).filter((name) => typeof (target as Record<string, unknown>)[name] === "function" && !["length", "name", "prototype"].includes(name)).sort();
    expect(methodsOf(FieldworkService)).toEqual([...READ_METHODS, ...PREVIEW_METHODS, ...ANALYSIS_METHODS, ...ACTION_PREVIEW_METHODS, ...ACTION_READ_METHODS].sort());
    expect(methodsOf(FieldworkOperations)).toEqual([...ALL_WRITE_METHODS].sort());
  });

  it("executes remotely inside the Gateway, not in this process", async () => {
    const health = dataOf(await graft("getServiceHealth"));
    expect(health.runtime.pid).not.toBe(process.pid);
    const gatewayPid = JSON.parse(fs.readFileSync(path.join(ROOT, "logs", "gateway.test.pid.json"), "utf8")).pid;
    expect(health.runtime.pid).toBe(gatewayPid);
    // The Gateway embeds its own Node.js runtime, which differs from the one running this test.
    expect(health.runtime.nodeVersion).toMatch(/^v22\./);
    evidence.graft = {
      package: GraftConfig.graftName, callerPid: process.pid, callerNode: process.version,
      remotePid: health.runtime.pid, remoteNode: health.runtime.nodeVersion, gatewayPid,
    };
  });

  it("invokes every generated read method", async () => {
    for (const method of READ_METHODS) {
      const args = PROJECT_ARG_METHODS.includes(method) ? ["QP-2601"] : method === "getAuditTrail" ? ["ALL"] : method === "getImportTemplate" ? ["project-snapshots"] : [];
      const envelope = await graft(method, ...args);
      expect(envelope.ok, method).toBe(true);
    }
  });

  it("returns the backend's own error envelope for unknown and invalid input", async () => {
    expect(await graft("getProjectDetails", "QP-9999")).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
    expect(await graft("getProjectSnapshots", "not-an-id")).toMatchObject({ ok: false, error: { code: "INVALID_INPUT" } });
    expect(await graft("getImportTemplate", "everything")).toMatchObject({ ok: false, error: { code: "INVALID_INPUT" } });
    expect(await graft("getAuditTrail", "QP-9999")).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
  });
});

describe("consistency across invocation paths", () => {
  it("portfolio overview: Graft == MCP == calculation engine", async () => {
    const viaGraft = dataOf(await graft("getPortfolioOverview"));
    const viaMcp = dataOf(await mcp.callEnvelope("getPortfolioOverview"));
    expect(viaGraft).toEqual(viaMcp);
    expect(viaGraft).toEqual(plain(performance.buildPortfolioOverview(seed, NOW, RULES)));
    expect(viaGraft.sample).toMatchObject({ totalTargetSample: 5300, netValidCompletes: 3025, outstandingSample: 2275, completionPct: 57.1 });
    expect(viaGraft.activeProjectCount).toBe(7);
  });

  it("project list: Graft == MCP == calculation engine", async () => {
    const viaGraft = dataOf(await graft("listProjects"));
    const viaMcp = dataOf(await mcp.callEnvelope<AnyData>("listProjects"));
    expect(viaGraft).toEqual(viaMcp);
    expect(viaGraft.projects).toEqual(plain(performance.buildPrioritisedProjects(seed, NOW, RULES)));
    expect(viaGraft.projects.map((p: AnyData) => p.projectId)).toEqual(
      ["QP-2602", "QP-2605", "QP-2603", "QP-2606", "QP-2607", "QP-2604", "QP-2601", "QP-2608"]);
  });

  it.each(PROJECT_IDS)("project %s: performance, details, snapshots and vendors agree on every path", async (projectId) => {
    const project = seed.projects.find((p: AnyData) => p.projectId === projectId);
    const expected = plain(performance.performanceOf(seed, project, NOW, RULES));

    const perfGraft = dataOf(await graft("getProjectPerformance", projectId));
    const perfMcp = dataOf(await mcp.callEnvelope("getProjectPerformance", { projectId }));
    expect(perfGraft).toEqual(perfMcp);
    expect(perfGraft).toEqual(expected);

    const detailsGraft = dataOf(await graft("getProjectDetails", projectId));
    const detailsMcp = dataOf(await mcp.callEnvelope("getProjectDetails", { projectId }));
    expect(detailsGraft).toEqual(detailsMcp);
    expect(detailsGraft.performance).toEqual(perfGraft);
    expect(detailsGraft.project).toEqual(project);

    const historyGraft = dataOf(await graft("getProjectSnapshots", projectId));
    const historyMcp = dataOf(await mcp.callEnvelope("getProjectSnapshots", { projectId }));
    expect(historyGraft).toEqual(historyMcp);
    expect(historyGraft.snapshots).toEqual(plain(performance.buildSnapshotSeries(
      seed.snapshots.filter((s: AnyData) => s.projectId === projectId),
      seed.quotaObservations.filter((q: AnyData) => q.projectId === projectId),
    )));

    const vendorsGraft = dataOf(await graft("getProjectVendors", projectId));
    const vendorsMcp = dataOf(await mcp.callEnvelope("getProjectVendors", { projectId }));
    expect(vendorsGraft).toEqual(vendorsMcp);
    expect(vendorsGraft).toEqual(plain(performance.buildProjectVendors(seed, project)));
  });

  it("both paths are served by the same Gateway process and the same store", async () => {
    const viaGraft = dataOf(await graft("getServiceHealth"));
    const viaMcp = dataOf(await mcp.callEnvelope<AnyData>("getServiceHealth"));
    expect(viaGraft.runtime).toEqual(viaMcp.runtime);
    expect(viaGraft.dataset).toEqual(viaMcp.dataset);
  });

  it("writes sanitised connectivity evidence", () => {
    const dir = path.join(ROOT, "logs", "evidence");
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, "integration-evidence.json");
    const text = JSON.stringify({ capturedAt: new Date().toISOString(), instance: "test", mcpUrl: MCP_URL, graftHost: GRAFT_HOST, ...evidence }, null, 2);
    expectNoSecrets(text);
    expect(text).not.toContain(RUN.storeDir);
    fs.writeFileSync(file, `${text}\n`);
    expect(fs.existsSync(file)).toBe(true);
  });
});
