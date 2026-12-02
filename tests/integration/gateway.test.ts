// REAL integration tests: every call in this file goes to the running native GraftCode
// Gateway (gg.exe) hosting services/fieldwork. Nothing is mocked.
//
//   1. Gateway service health
//   2. Native MCP: initialize, tools/list, tools/call, schemas, return handling
//   3. Generated Graft client (@graft/npm-quotapilot-fieldwork) over WebSocket
//   4. Consistency: Graft result == MCP result == the authoritative calculation engine
//
// The last test writes a sanitised evidence file to logs/evidence/.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FieldworkService, GraftConfig } from "@graft/npm-quotapilot-fieldwork";
import { beforeAll, describe, expect, it } from "vitest";
import performance from "../../services/fieldwork/src/performance.js";
import rulesModule from "../../services/fieldwork/src/rules.js";
import seedModule from "../../services/fieldwork/tools/build-seed.js";
import { McpSession, MCP_URL, type Envelope, type McpTool } from "../support/mcp-client";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const GRAFT_HOST = process.env.QUOTAPILOT_GRAFT_HOST?.trim() || "ws://127.0.0.1:80/ws";
const STATUS_URL = MCP_URL.replace(/\/mcp$/, "/status");

const METHODS = ["getServiceHealth", "getPortfolioOverview", "listProjects", "getProjectDetails", "getProjectSnapshots", "getProjectPerformance"];
const PROJECT_ARG_METHODS = ["getProjectDetails", "getProjectSnapshots", "getProjectPerformance"];
const PROJECT_IDS = ["QP-2601", "QP-2602", "QP-2603", "QP-2604", "QP-2605", "QP-2606", "QP-2607", "QP-2608"];

const { RULES } = rulesModule;
const seed = seedModule.buildSeed();
const NOW = Date.parse(seed.referenceTime);

type AnyData = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Health = { runtime: { pid: number; nodeVersion: string }; dataset: AnyData; methods: string[] };

const defaultGraftHost = GraftConfig.host;
const graft = async <T = AnyData>(method: string, ...args: string[]): Promise<Envelope<T>> => {
  const fn = (FieldworkService as unknown as Record<string, (...a: string[]) => Promise<string>>)[method];
  return JSON.parse(await fn(...args)) as Envelope<T>;
};
const dataOf = <T>(envelope: Envelope<T>): T => {
  if (!envelope.ok) throw new Error(`backend error ${envelope.error.code}: ${envelope.error.message}`);
  return envelope.data;
};

let mcp: McpSession;
let tools: McpTool[];
const evidence: Record<string, unknown> = {};

beforeAll(async () => {
  // Remote execution through the Gateway. Must be set before the first generated call.
  GraftConfig.host = GRAFT_HOST;
  GraftConfig.stateless = true;
  mcp = new McpSession();
  await mcp.initialize();
  tools = await mcp.listTools();
});

describe("Gateway", () => {
  it("answers its built-in status endpoint", async () => {
    const res = await fetch(STATUS_URL, { signal: AbortSignal.timeout(5000) });
    expect(res.status).toBe(200);
  });

  it("logged a successful start for the quotapilot-ai gateway without leaking the project key", () => {
    const log = fs.readFileSync(path.join(ROOT, "logs", "gateway.log"), "utf8");
    expect(log).toMatch(/Gateway \d+\.\d+\.\d+/);
    expect(log).toContain("Your module is ready to connect");
    expect(log).toMatch(/Gateway\s+\|\s+quotapilot-ai/);
    expect(log).toMatch(/Module\s+\|\s+quotapilot-fieldwork v\. 0\.1\.0/);
    expect(log).not.toMatch(/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\./); // no JWT-shaped text
    evidence.gatewayVersion = /Gateway (\d+\.\d+\.\d+)/.exec(log)?.[1];
    evidence.embeddedRuntime = /Node\.js [\d.]+ runtime/.exec(log)?.[0];
  });
});

describe("native MCP", () => {
  it("initialises a session", () => {
    expect(mcp.protocolVersion).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(mcp.serverInfo?.name).toBe("graftcode-gateway");
    expect(mcp.capabilities).toHaveProperty("tools");
    evidence.mcp = { url: MCP_URL, protocolVersion: mcp.protocolVersion, serverInfo: mcp.serverInfo, sessionIdReturned: mcp.sessionIdReturned };
  });

  it("discovers exactly the backend's methods through tools/list", () => {
    expect(tools.map((t) => t.name).sort()).toEqual([...METHODS].sort());
    evidence.toolsList = tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema }));
  });

  it("derives each tool's description and input schema from the method's JSDoc", () => {
    for (const tool of tools) {
      expect(tool.description, tool.name).toMatch(/\(read-only\)\.$/);
      expect(tool.inputSchema.type).toBe("object");
      const params = Object.keys(tool.inputSchema.properties ?? {});
      if (PROJECT_ARG_METHODS.includes(tool.name)) {
        expect(params).toEqual(["projectId"]);
        expect(tool.inputSchema.required).toEqual(["projectId"]);
        expect(tool.inputSchema.properties?.projectId.description).toBe("Project ID, for example QP-2601.");
      } else {
        expect(params).toEqual([]);
      }
    }
  });

  it("executes a tool with no arguments and returns the backend envelope", async () => {
    const res = await mcp.callTool("getServiceHealth");
    expect(res.status).toBe(200);
    expect(res.json?.error).toBeUndefined();
    expect(res.json?.result?.isError).not.toBe(true);
    const health = dataOf(await mcp.callEnvelope<Health>("getServiceHealth"));
    expect(health.methods.sort()).toEqual([...METHODS].sort());
    expect(health.dataset).toMatchObject({ synthetic: true, projectCount: 8, snapshotCount: 52 });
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
    expect(GraftConfig.host).toMatch(/^ws:\/\//);
    expect(GraftConfig.graftName).toBe("@graft/npm-quotapilot-fieldwork");
  });

  it("executes remotely inside the Gateway, not in this process", async () => {
    const health = dataOf(await graft<Health>("getServiceHealth"));
    expect(health.runtime.pid).not.toBe(process.pid);
    const gatewayPid = JSON.parse(fs.readFileSync(path.join(ROOT, "logs", "gateway.pid.json"), "utf8")).pid;
    expect(health.runtime.pid).toBe(gatewayPid);
    // The Gateway embeds its own Node.js runtime, which differs from the one running this test.
    expect(health.runtime.nodeVersion).toMatch(/^v22\./);
    evidence.graft = {
      package: GraftConfig.graftName, host: GRAFT_HOST, callerPid: process.pid, callerNode: process.version,
      remotePid: health.runtime.pid, remoteNode: health.runtime.nodeVersion, gatewayPid,
    };
  });

  it("invokes every generated method", async () => {
    for (const method of METHODS) {
      const envelope = PROJECT_ARG_METHODS.includes(method) ? await graft(method, "QP-2601") : await graft(method);
      expect(envelope.ok, method).toBe(true);
    }
  });

  it("returns the backend's own error envelope for unknown and invalid project IDs", async () => {
    expect(await graft("getProjectDetails", "QP-9999")).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
    expect(await graft("getProjectSnapshots", "not-an-id")).toMatchObject({ ok: false, error: { code: "INVALID_INPUT" } });
  });
});

describe("consistency across invocation paths", () => {
  it("portfolio overview: Graft == MCP == calculation engine", async () => {
    const viaGraft = dataOf(await graft("getPortfolioOverview"));
    const viaMcp = dataOf(await mcp.callEnvelope("getPortfolioOverview"));
    expect(viaGraft).toEqual(viaMcp);
    expect(viaGraft).toEqual(performance.buildPortfolioOverview(seed, NOW, RULES));
    expect(viaGraft.sample).toMatchObject({ totalTargetSample: 5300, netValidCompletes: 3025, outstandingSample: 2275, completionPct: 57.1 });
    expect(viaGraft.activeProjectCount).toBe(7);
  });

  it("project list: Graft == MCP == calculation engine", async () => {
    const viaGraft = dataOf(await graft("listProjects"));
    const viaMcp = dataOf(await mcp.callEnvelope<AnyData>("listProjects"));
    expect(viaGraft).toEqual(viaMcp);
    expect(viaGraft.projects).toEqual(performance.buildPrioritisedProjects(seed, NOW, RULES));
    expect(viaGraft.projects.map((p: AnyData) => p.projectId)).toEqual(
      ["QP-2602", "QP-2605", "QP-2603", "QP-2606", "QP-2607", "QP-2604", "QP-2601", "QP-2608"]);
  });

  it.each(PROJECT_IDS)("project %s: performance, details and snapshots agree on every path", async (projectId) => {
    const project = seed.projects.find((p: AnyData) => p.projectId === projectId);
    const snapshots = performance.snapshotsOf(seed, projectId);
    const expected = performance.buildProjectPerformance(project, snapshots, NOW, RULES);

    const perfGraft = dataOf(await graft("getProjectPerformance", projectId));
    const perfMcp = dataOf(await mcp.callEnvelope("getProjectPerformance", { projectId }));
    expect(perfGraft).toEqual(perfMcp);
    expect(perfGraft).toEqual(JSON.parse(JSON.stringify(expected)));

    const detailsGraft = dataOf(await graft("getProjectDetails", projectId));
    const detailsMcp = dataOf(await mcp.callEnvelope("getProjectDetails", { projectId }));
    expect(detailsGraft).toEqual(detailsMcp);
    expect(detailsGraft.performance).toEqual(perfGraft);
    expect(detailsGraft.project).toEqual(project);

    const historyGraft = dataOf(await graft("getProjectSnapshots", projectId));
    const historyMcp = dataOf(await mcp.callEnvelope("getProjectSnapshots", { projectId }));
    expect(historyGraft).toEqual(historyMcp);
    expect(historyGraft.snapshots).toEqual(JSON.parse(JSON.stringify(performance.buildSnapshotSeries(snapshots))));
  });

  it("both paths are served by the same Gateway process", async () => {
    const viaGraft = dataOf(await graft<Health>("getServiceHealth"));
    const viaMcp = dataOf(await mcp.callEnvelope<Health>("getServiceHealth"));
    expect(viaGraft.runtime).toEqual(viaMcp.runtime);
    expect(viaGraft.dataset).toEqual(viaMcp.dataset);
  });

  it("writes sanitised connectivity evidence", () => {
    const dir = path.join(ROOT, "logs", "evidence");
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, "integration-evidence.json");
    const text = JSON.stringify({ capturedAt: new Date().toISOString(), ...evidence }, null, 2);
    expect(text).not.toMatch(/eyJ[A-Za-z0-9_-]{8,}\./);
    fs.writeFileSync(file, `${text}\n`);
    expect(fs.existsSync(file)).toBe(true);
  });
});
