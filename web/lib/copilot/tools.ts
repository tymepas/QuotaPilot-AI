// The AI tool boundary: which native GraftCode MCP tools the model may use, and with which arguments.
//
// The Gateway publishes every public backend method as an MCP tool, to every caller. A
// trusted service (this web server) may discover all of them; the MODEL receives only the
// tools named in AI_TOOL_NAMES below, and every invocation is checked against the same
// list again (./guard.ts), so tool filtering is never the only protection.
//
// The list is static and explicit. A tool that is not named here (a mutation, a preview, a
// read that the copilot does not need, or one that appears or is renamed later) is denied
// by default. Nothing here can be changed by a prompt, a tool result or a browser.

import { z } from "zod";

export type ToolClass = "READ" | "PREVIEW" | "MUTATION";

/**
 * Every tool this application knows the Gateway publishes (backend 0.4.0), by class.
 * Used to say WHY a tool was denied and to report the inventory; never to allow anything.
 * A discovered tool that is not in this table is UNKNOWN.
 */
export const KNOWN_TOOLS: Readonly<Record<string, ToolClass>> = Object.freeze({
  getServiceHealth: "READ", getPortfolioOverview: "READ", listProjects: "READ", getProjectDetails: "READ", getProjectSnapshots: "READ",
  getProjectPerformance: "READ", getProjectVendors: "READ", getAuditTrail: "READ", getRegistrationOptions: "READ", listImportTemplates: "READ",
  getImportTemplate: "READ", getPortfolioIntelligence: "READ", getSurveyPerformance: "READ", getQuotaIntelligence: "READ",
  getVendorIntelligence: "READ", getQualityIntelligence: "READ", getDeliveryForecast: "READ", getRecoveryOptions: "READ",
  simulateRecoveryScenario: "READ", listRecoveryActions: "READ", getRecoveryAction: "READ",
  previewProjectRegistration: "PREVIEW", previewSnapshot: "PREVIEW", previewCsvImport: "PREVIEW", previewRecoveryAction: "PREVIEW",
  registerProject: "MUTATION", recordSnapshot: "MUTATION", importCsv: "MUTATION", recordSoftLaunchReview: "MUTATION",
  updateFieldworkStage: "MUTATION", recordRecoveryAction: "MUTATION", updateRecoveryActionStatus: "MUTATION",
});

const PROJECT_ID = /^[A-Z]{2,4}-\d{3,6}$/;
const projectId = z.string().regex(PROJECT_ID, "must look like QP-2601");
const jsonText = (maxChars: number) => z.string().min(2).max(maxChars);

// Inner shapes of the two JSON-text arguments. Strict: an unknown field is refused here,
// before the call, exactly as the backend would refuse it.
const filtersShape = z.object({
  search: z.string().max(80).optional(), client: z.string().max(120).optional(), market: z.string().max(120).optional(),
  stage: z.enum(["SOFT_LAUNCH", "FULL_LAUNCH", "COMPLETED"]).optional(),
  risk: z.enum(["CRITICAL", "AT_RISK", "WATCH", "ON_TRACK", "INSUFFICIENT_DATA", "SOFT_LAUNCH_REVIEW", "COMPLETED"]).optional(),
  freshness: z.enum(["FRESH", "OVERDUE", "STALE", "NO_DATA", "NOT_APPLICABLE"]).optional(),
  deadlineWithinDays: z.number().int().min(0).max(365).optional(),
  sort: z.string().max(40).optional(), direction: z.enum(["ASC", "DESC"]).optional(),
}).strict();

const scenarioAction = z.discriminatedUnion("type", [
  z.object({ type: z.literal("USE_COMMITMENT"), commitmentId: z.string().max(60), completes: z.number().int().min(1).max(100_000_000).optional() }).strict(),
  z.object({
    type: z.literal("REQUEST_ADDITIONAL"), vendorId: z.string().regex(/^VN-\d{3,6}$/), completes: z.number().int().min(1).max(100_000_000),
    quotaCellId: z.string().max(32).optional(), cpi: z.number().min(0).optional(), currency: z.string().regex(/^[A-Z]{3}$/).optional(),
    cpiBasis: z.enum(["VALID_COMPLETE", "GROSS_COMPLETE"]).optional(), deliverBy: z.string().max(40).optional(),
  }).strict(),
  z.object({ type: z.literal("EXTEND_DEADLINE"), hours: z.number().int().min(1).max(336) }).strict(),
  z.object({ type: z.literal("RELAX_QUOTA"), cellId: z.string().max(32), newTarget: z.number().int().min(0).max(100_000_000) }).strict(),
]);
const scenarioShape = z.object({
  projectId,
  expectedRevision: z.number().int().min(0).optional(),
  availableBudget: z.number().min(0).max(1e12).optional(),
  budgetCurrency: z.string().regex(/^[A-Z]{3}$/).optional(),
  label: z.string().max(120).optional(),
  actions: z.array(scenarioAction).max(20),
}).strict();

export type ScenarioInput = z.infer<typeof scenarioShape>;

export interface AiToolSpec {
  /** Arguments exactly as the native MCP tool takes them. */
  args: z.ZodObject<z.ZodRawShape>;
  /** For a JSON-text argument: its name and the shape its content must have. */
  json?: { argument: string; shape: z.ZodType };
  /** Which argument (or JSON field) names the project the call is about, if any. */
  project: "projectId" | "json.projectId" | null;
  /** Concise, factual line for the activity log. Describes what the application did, not what a model thought. */
  activity: string;
  /** Whether "ALL" is accepted in place of a project ID (portfolio view of the same tool). */
  allowAll?: boolean;
  /** Scope in which the tool may be called. */
  scopes: ReadonlyArray<"portfolio" | "project">;
}

const projectArgs = z.object({ projectId }).strict();

/**
 * THE allowlist: the read-only tools the model receives. Ten of the Gateway's 32 tools.
 * No mutation, no preview, no audit trail (operator identities), no service health (process
 * detail), no import templates, no recovery action reads.
 */
export const AI_TOOLS: Readonly<Record<string, AiToolSpec>> = Object.freeze({
  getPortfolioIntelligence: {
    args: z.object({ filtersJson: jsonText(600) }).strict(), json: { argument: "filtersJson", shape: filtersShape }, project: null,
    activity: "Retrieved the portfolio command centre", scopes: ["portfolio"],
  },
  getVendorIntelligence: {
    args: z.object({ projectId: z.union([projectId, z.literal("ALL")]) }).strict(), project: "projectId", allowAll: true,
    activity: "Reviewed vendor delivery and recorded commitments", scopes: ["portfolio", "project"],
  },
  getProjectDetails: { args: projectArgs, project: "projectId", activity: "Retrieved the project registration and monitoring baseline", scopes: ["portfolio", "project"] },
  getProjectPerformance: { args: projectArgs, project: "projectId", activity: "Retrieved project performance", scopes: ["portfolio", "project"] },
  getSurveyPerformance: { args: projectArgs, project: "projectId", activity: "Analysed survey traffic, incidence and LOI", scopes: ["portfolio", "project"] },
  getQuotaIntelligence: { args: projectArgs, project: "projectId", activity: "Inspected quota cells and hard requirements", scopes: ["portfolio", "project"] },
  getQualityIntelligence: { args: projectArgs, project: "projectId", activity: "Reviewed quality rejections and replacement requirement", scopes: ["portfolio", "project"] },
  getDeliveryForecast: { args: projectArgs, project: "projectId", activity: "Retrieved the baseline delivery forecast", scopes: ["portfolio", "project"] },
  getRecoveryOptions: { args: projectArgs, project: "projectId", activity: "Listed recovery inputs and candidate scenarios", scopes: ["portfolio", "project"] },
  simulateRecoveryScenario: {
    args: z.object({ scenarioJson: jsonText(6000) }).strict(), json: { argument: "scenarioJson", shape: scenarioShape }, project: "json.projectId",
    activity: "Simulated a recovery scenario (read-only)", scopes: ["portfolio", "project"],
  },
});

export const AI_TOOL_NAMES: readonly string[] = Object.freeze(Object.keys(AI_TOOLS));

export type DenialReason = "MUTATION_TOOL" | "PREVIEW_TOOL" | "READ_TOOL_NOT_ALLOWLISTED" | "UNKNOWN_TOOL";

/** Why a tool is not available to the model, or null when it is on the allowlist. */
export function denialReason(toolName: string): DenialReason | null {
  if (Object.hasOwn(AI_TOOLS, toolName)) return null;
  const known = Object.hasOwn(KNOWN_TOOLS, toolName) ? KNOWN_TOOLS[toolName] : null;
  if (known === "MUTATION") return "MUTATION_TOOL";
  if (known === "PREVIEW") return "PREVIEW_TOOL";
  if (known === "READ") return "READ_TOOL_NOT_ALLOWLISTED";
  return "UNKNOWN_TOOL";
}

export interface ToolInventory {
  discovered: number;
  read: string[];
  preview: string[];
  mutation: string[];
  unknown: string[];
  aiExposed: string[];
  /** Allowlisted names the Gateway did not publish (a renamed or removed tool): never substituted. */
  missing: string[];
}

/** Classifies what the Gateway actually published. Unknown names are reported and never exposed. */
export function classifyInventory(discoveredNames: readonly string[]): ToolInventory {
  const of = (cls: ToolClass) => discoveredNames.filter((name) => Object.hasOwn(KNOWN_TOOLS, name) && KNOWN_TOOLS[name] === cls);
  return {
    discovered: discoveredNames.length,
    read: of("READ"),
    preview: of("PREVIEW"),
    mutation: of("MUTATION"),
    unknown: discoveredNames.filter((name) => !Object.hasOwn(KNOWN_TOOLS, name)),
    aiExposed: discoveredNames.filter((name) => Object.hasOwn(AI_TOOLS, name)),
    missing: AI_TOOL_NAMES.filter((name) => !discoveredNames.includes(name)),
  };
}
