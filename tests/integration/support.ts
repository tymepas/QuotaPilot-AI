// Shared plumbing for the integration tests. Every helper here talks to the REAL test
// Gateway: through the generated Graft client (WebSocket) or through native MCP (HTTP).

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FieldworkOperations, FieldworkService, GraftConfig } from "@graft/npm-quotapilot-fieldwork";
import authModule from "../../services/fieldwork/src/auth.js";
import { McpSession, MCP_URL, type Envelope } from "../support/mcp-client";

export { MCP_URL };
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const GRAFT_HOST = process.env.QUOTAPILOT_GRAFT_HOST!.trim();
export const STATUS_URL = MCP_URL.replace(/\/mcp$/, "/status");
export const RUN = {
  runId: process.env.QUOTAPILOT_TEST_RUN_ID!,
  datasetId: process.env.QUOTAPILOT_TEST_DATASET_ID!,
  phase: process.env.QUOTAPILOT_TEST_PHASE!,
  storeDir: process.env.QUOTAPILOT_TEST_STORE_DIR!,
  securityDir: process.env.QUOTAPILOT_SECURITY_DIR!,
  now: process.env.QUOTAPILOT_TEST_NOW ?? "2026-12-03T09:00:00Z",
  demoFingerprint: process.env.QUOTAPILOT_DEMO_FINGERPRINT ?? "",
};

export const READ_METHODS = [
  "getServiceHealth", "getPortfolioOverview", "listProjects", "getProjectDetails", "getProjectSnapshots", "getProjectPerformance",
  "getProjectVendors", "getAuditTrail", "getRegistrationOptions", "listImportTemplates", "getImportTemplate",
];
export const PREVIEW_METHODS = ["previewProjectRegistration", "previewSnapshot", "previewCsvImport"];
/** Phase 2 analytics and recovery simulation: read-only methods of FieldworkService. */
export const ANALYSIS_METHODS = [
  "getPortfolioIntelligence", "getSurveyPerformance", "getQuotaIntelligence", "getVendorIntelligence", "getQualityIntelligence",
  "getDeliveryForecast", "getRecoveryOptions", "simulateRecoveryScenario",
];
export const WRITE_METHODS = ["registerProject", "recordSnapshot", "importCsv", "recordSoftLaunchReview", "updateFieldworkStage"];
/** Phase 3 internal recovery actions: one read-only preview, two reads and two mutations. */
export const ACTION_PREVIEW_METHODS = ["previewRecoveryAction"];
export const ACTION_READ_METHODS = ["listRecoveryActions", "getRecoveryAction"];
export const ACTION_WRITE_METHODS = ["recordRecoveryAction", "updateRecoveryActionStatus"];
/** Every method of FieldworkOperations. The five ingestion mutations keep their own list: each has example arguments below. */
export const ALL_WRITE_METHODS = [...WRITE_METHODS, ...ACTION_WRITE_METHODS];
/** The copilot's allowlist as the application defines it (web/lib/copilot/tools.ts). */
export { AI_TOOL_NAMES } from "../../web/lib/copilot/tools";
export const PROJECT_IDS = ["QP-2601", "QP-2602", "QP-2603", "QP-2604", "QP-2605", "QP-2606", "QP-2607", "QP-2608"];

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyData = Record<string, any>;
type Remote = Record<string, (...args: string[]) => Promise<string>>;

export const defaultGraftHost = GraftConfig.host;

/** Points the generated client at the test Gateway. Must run before the first generated call. */
export function useGateway(): void {
  GraftConfig.host = GRAFT_HOST;
  GraftConfig.stateless = true;
}

/** Calls a read or preview method through the generated Graft client. */
export async function graft<T = AnyData>(method: string, ...args: string[]): Promise<Envelope<T>> {
  return JSON.parse(await (FieldworkService as unknown as Remote)[method](...args)) as Envelope<T>;
}

/** Calls a mutation through the generated Graft client with whatever grant is given. */
export async function operate<T = AnyData>(method: string, args: string[], grant: string): Promise<Envelope<T>> {
  return JSON.parse(await (FieldworkOperations as unknown as Remote)[method](...args, grant)) as Envelope<T>;
}

export function dataOf<T>(envelope: Envelope<T>): T {
  if (!envelope.ok) throw new Error(`backend error ${envelope.error.code}: ${envelope.error.message}`);
  return envelope.data;
}

export async function mcpSession(): Promise<McpSession> {
  const session = new McpSession();
  await session.initialize();
  return session;
}

/** Argument names of each mutation as the Gateway publishes them over MCP. */
export const WRITE_PARAMS: Record<string, string[]> = {
  registerProject: ["payloadJson"],
  recordSnapshot: ["payloadJson"],
  importCsv: ["kind", "csvText"],
  recordSoftLaunchReview: ["payloadJson"],
  updateFieldworkStage: ["payloadJson"],
  recordRecoveryAction: ["proposalJson", "approvalJson"],
  updateRecoveryActionStatus: ["payloadJson"],
};

/** Calls a mutation as an MCP tool, the way an AI agent connected to the Gateway would. */
export function operateOverMcp<T = AnyData>(session: McpSession, method: string, args: string[], grant: string): Promise<Envelope<T>> {
  const named = Object.fromEntries(WRITE_PARAMS[method].map((name, index) => [name, args[index]]));
  return session.callEnvelope<T>(method, { ...named, grant });
}

/**
 * Mints a grant with the run's throw-away signing key, exactly as the web server does.
 * The key is read by this test process only and never printed.
 */
export function mintGrant(operation: string, args: string[], extra: Record<string, unknown> = {}): string {
  const privateKey = fs.readFileSync(path.join(RUN.securityDir, "grant-signing-key.pem"), "utf8");
  return authModule.createGrant({ privateKey, operation, args, actor: "test-operator", ...extra });
}

/** Valid example inputs for each mutation against the seeded test store. */
export const EXAMPLES = {
  registration: {
    projectId: "QP-2701", projectName: "Pet Food Usage Study", clientName: "Pawline", market: "Canada", marketCode: "CA",
    fieldworkStage: "FULL_LAUNCH", targetSample: 300, expectedIncidencePct: 30, expectedLoiMinutes: 10, currency: "CAD",
    startAt: "2026-11-30T12:00:00Z", fullLaunchAt: "2026-11-30T12:00:00Z", deadlineAt: "2026-12-12T22:00:00Z", timezone: "America/Toronto",
    quotaGroups: [{
      groupId: "region", name: "Region", kind: "MARGINAL", dimensions: ["Region"],
      cells: [
        { cellId: "EAST", label: "East", attributes: { Region: "East" }, target: 150 },
        { cellId: "WEST", label: "West", attributes: { Region: "West" }, target: 150 },
      ],
    }],
  },
  /** A new QP-2601 observation half an hour after its latest seeded snapshot (gross 655, rejected 20). Net valid 641. */
  snapshot: {
    projectId: "QP-2601", snapshotAt: "2026-12-03T08:30:00Z", starts: 2060, grossCompletes: 662, rejectedCompletes: 21, terminates: 1215,
    overQuotas: 27, dropouts: 145, medianLoiMinutes: 12.4,
  },
  csvKind: "project-snapshots",
  csv: "project_id,snapshot_at,gross_completes,rejected_completes\nQP-2602,2026-12-03T08:00:00Z,500,17\nQP-2604,2026-12-03T08:00:00Z,880,18\n",
  review: { projectId: "QP-2607", decision: "HOLD", reason: "Incidence is well below plan; waiting for more completes." },
};

/** One valid argument list per mutation, in WRITE_METHODS order. */
export function exampleArgs(method: string): string[] {
  switch (method) {
    case "registerProject": return [JSON.stringify(EXAMPLES.registration)];
    case "recordSnapshot": return [JSON.stringify(EXAMPLES.snapshot)];
    case "importCsv": return [EXAMPLES.csvKind, EXAMPLES.csv];
    case "recordSoftLaunchReview": return [JSON.stringify(EXAMPLES.review)];
    case "updateFieldworkStage": return [JSON.stringify({ projectId: "QP-2607", fieldworkStage: "FULL_LAUNCH", effectiveAt: "2026-12-03T08:00:00Z" })];
    // Well-formed arguments for the two recovery action mutations. The generic authorisation tests use them to
    // show that the call is refused before anything is read; tests/integration/actions/ covers real proposals.
    case "recordRecoveryAction": return [
      JSON.stringify({ projectId: "QP-2602", actionType: "ESCALATE_DELIVERY_RISK", description: "Escalate the delivery risk." }),
      JSON.stringify({ approvalId: "approval-id-for-refusal-tests", operatorId: "test-operator", expectedRevision: 0, storeGeneration: "gen_00000000-0000-0000-0000-000000000000", issuedAtMs: 1, expiresAtMs: 2, proposalSha256: "0".repeat(64) }),
    ];
    case "updateRecoveryActionStatus": return [JSON.stringify({ actionId: "RA-0001", status: "COMPLETED", expectedStatus: "OPEN" })];
    default: throw new Error(`unknown mutation ${method}`);
  }
}

/** Counters that change whenever anything is saved. */
export async function storeState(): Promise<{ revision: number; projectCount: number; snapshotCount: number; auditEventCount: number; importCount: number }> {
  const health = dataOf(await graft("getServiceHealth"));
  const { revision, projectCount, snapshotCount, auditEventCount, importCount } = health.dataset;
  return { revision, projectCount, snapshotCount, auditEventCount, importCount };
}

/** Text shaped like a secret or a grant must never appear in anything the service returns. */
export function expectNoSecrets(text: string): void {
  if (/eyJ[A-Za-z0-9_-]{8,}\./.test(text)) throw new Error("JWT-shaped text found");
  if (/\bv1\.[A-Za-z0-9_-]{40,}\.[A-Za-z0-9_-]{40,}/.test(text)) throw new Error("grant-shaped text found");
  if (/BEGIN [A-Z ]*PRIVATE KEY/.test(text)) throw new Error("private key found");
  if (/GC_PROJECT_KEY|OPENAI_API_KEY/.test(text)) throw new Error("secret variable name found");
}
