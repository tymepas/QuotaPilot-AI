// Contract check between the backend's responses and the web app's response schemas.
//
// NOT an integration test: the backend classes run in this process on a throw-away store,
// with no Gateway and no network. It exists because some response shapes only occur after
// a change has been saved (a correction, an import, a soft launch decision, audit events),
// and the Gateway-level write tests run only behind the verified network gate. Here every
// read, preview and saved result, before and after a full set of changes, is parsed with
// the exact schemas the web app uses (web/lib/schemas.ts).

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ZodType } from "zod";
import { createHarness, registration } from "../../services/fieldwork/tests/helpers/harness.js";
import {
  auditTrailSchema, deliveryForecastSchema, healthSchema, importTemplateSchema, importTemplatesSchema, metaSchema, performanceSchema, portfolioIntelligenceSchema,
  portfolioSchema, portfolioVendorsSchema, previewSchema, projectDetailsSchema, projectListSchema, qualityIntelligenceSchema, quotaIntelligenceSchema,
  recoveryOptionsSchema, registrationOptionsSchema, savedSchema, simulationSchema, snapshotListSchema, surveyPerformanceSchema, validationDetailsSchema,
  vendorIntelligenceSchema, vendorsSchema,
} from "../../web/lib/schemas";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyData = Record<string, any>;
type Harness = ReturnType<typeof createHarness>;

const SNAPSHOT = {
  projectId: "QP-2601", snapshotAt: "2026-12-03T08:30:00Z", starts: 2060, grossCompletes: 662, rejectedCompletes: 21, terminates: 1215,
  overQuotas: 27, dropouts: 145, medianLoiMinutes: 12.4,
};
const CSV = "project_id,snapshot_at,gross_completes,rejected_completes\nQP-2602,2026-12-03T08:00:00Z,500,17\nQP-2604,2026-12-03T08:00:00Z,880,18\n";

let h: Harness;

/** Parses an envelope's data and meta with the web app's schemas; a mismatch fails with the path. */
function conforms(label: string, envelope: AnyData, schema: ZodType): AnyData {
  expect(envelope.ok, `${label}: ${envelope.error?.code ?? ""}`).toBe(true);
  const meta = metaSchema.safeParse(envelope.meta);
  expect(meta.success, `${label} meta: ${meta.success ? "" : JSON.stringify(meta.error.issues.slice(0, 3))}`).toBe(true);
  const data = schema.safeParse(envelope.data);
  expect(data.success, `${label}: ${data.success ? "" : JSON.stringify(data.error.issues.slice(0, 3))}`).toBe(true);
  return envelope.data;
}

function everyReadConforms(projectIds: string[]): void {
  conforms("getServiceHealth", h.read("getServiceHealth"), healthSchema);
  conforms("getPortfolioOverview", h.read("getPortfolioOverview"), portfolioSchema);
  conforms("listProjects", h.read("listProjects"), projectListSchema);
  conforms("getAuditTrail ALL", h.read("getAuditTrail", "ALL"), auditTrailSchema);
  conforms("getRegistrationOptions", h.read("getRegistrationOptions"), registrationOptionsSchema);
  const templates = conforms("listImportTemplates", h.read("listImportTemplates"), importTemplatesSchema);
  for (const template of templates.templates) conforms(`getImportTemplate ${template.kind}`, h.read("getImportTemplate", template.kind), importTemplateSchema);
  for (const projectId of projectIds) {
    conforms(`getProjectDetails ${projectId}`, h.read("getProjectDetails", projectId), projectDetailsSchema);
    conforms(`getProjectPerformance ${projectId}`, h.read("getProjectPerformance", projectId), performanceSchema);
    conforms(`getProjectSnapshots ${projectId}`, h.read("getProjectSnapshots", projectId), snapshotListSchema);
    conforms(`getProjectVendors ${projectId}`, h.read("getProjectVendors", projectId), vendorsSchema);
    conforms(`getAuditTrail ${projectId}`, h.read("getAuditTrail", projectId), auditTrailSchema);
    // Phase 2 analytics and recovery simulation.
    conforms(`getSurveyPerformance ${projectId}`, h.read("getSurveyPerformance", projectId), surveyPerformanceSchema);
    conforms(`getQuotaIntelligence ${projectId}`, h.read("getQuotaIntelligence", projectId), quotaIntelligenceSchema);
    conforms(`getVendorIntelligence ${projectId}`, h.read("getVendorIntelligence", projectId), vendorIntelligenceSchema);
    conforms(`getQualityIntelligence ${projectId}`, h.read("getQualityIntelligence", projectId), qualityIntelligenceSchema);
    conforms(`getDeliveryForecast ${projectId}`, h.read("getDeliveryForecast", projectId), deliveryForecastSchema);
    const options = conforms(`getRecoveryOptions ${projectId}`, h.read("getRecoveryOptions", projectId), recoveryOptionsSchema);
    for (const candidate of options.candidates) {
      if (!candidate.scenario) continue;
      conforms(`simulateRecoveryScenario ${projectId} ${candidate.candidateId}`, h.read("simulateRecoveryScenario", JSON.stringify(candidate.scenario)), simulationSchema);
    }
  }
  conforms("getPortfolioIntelligence {}", h.read("getPortfolioIntelligence", "{}"), portfolioIntelligenceSchema);
  conforms("getPortfolioIntelligence filtered", h.read("getPortfolioIntelligence", JSON.stringify({ market: "United States", sort: "deadlineAt", direction: "DESC" })), portfolioIntelligenceSchema);
  conforms("getVendorIntelligence ALL", h.read("getVendorIntelligence", "ALL"), portfolioVendorsSchema);
  // Every recovery action type, a budget and constraint violations together.
  conforms("simulateRecoveryScenario all actions", h.read("simulateRecoveryScenario", JSON.stringify({
    projectId: "QP-2604", availableBudget: 100, budgetCurrency: "INR",
    actions: [
      { type: "USE_COMMITMENT", commitmentId: "CM-2604-01", completes: 70 }, { type: "USE_COMMITMENT", commitmentId: "CM-2604-02" },
      { type: "REQUEST_ADDITIONAL", vendorId: "VN-101", completes: 20, quotaCellId: "A55P", cpi: 150, currency: "INR", cpiBasis: "GROSS_COMPLETE" },
      { type: "EXTEND_DEADLINE", hours: 24 }, { type: "RELAX_QUOTA", cellId: "A55P", newTarget: 200 },
    ],
  })), simulationSchema);
}

beforeAll(() => {
  h = createHarness({ mode: "test", writes: true });
  process.env.QUOTAPILOT_TEST_NOW = "2026-12-03T09:00:00Z";
});
afterAll(() => {
  h.cleanup();
});

describe("web response schemas accept what the backend returns", () => {
  it("every read on the seeded store", () => {
    everyReadConforms(h.read("listProjects").data.projects.map((p: AnyData) => p.projectId));
  });

  it("previews: valid, invalid and CSV", () => {
    expect(conforms("registration preview", h.read("previewProjectRegistration", JSON.stringify(registration())), previewSchema).valid).toBe(true);
    expect(conforms("invalid registration preview", h.read("previewProjectRegistration", JSON.stringify(registration({ targetSample: 0, timezone: "Mars/Olympus_Mons" }))), previewSchema).valid).toBe(false);
    expect(conforms("snapshot preview", h.read("previewSnapshot", JSON.stringify(SNAPSHOT)), previewSchema).impact).toHaveLength(1);
    expect(conforms("CSV preview", h.read("previewCsvImport", "project-snapshots", CSV), previewSchema).rowCount).toBe(2);
    expect(conforms("bad CSV preview", h.read("previewCsvImport", "project-snapshots", `${CSV}QP-9999,yesterday,-4,\n`), previewSchema).valid).toBe(false);
  });

  it("every saved result, including a no-op, a correction and a repeated import", () => {
    conforms("registerProject", h.write("registerProject", JSON.stringify(registration())), savedSchema);
    expect(conforms("registerProject again", h.write("registerProject", JSON.stringify(registration())), savedSchema).changesNothing).toBe(true);
    conforms("recordSnapshot", h.write("recordSnapshot", JSON.stringify(SNAPSHOT)), savedSchema);
    const latest = h.read("getProjectSnapshots", "QP-2601").data.snapshots.at(-1).snapshotId;
    expect(conforms("correction", h.write("recordSnapshot", JSON.stringify({ ...SNAPSHOT, grossCompletes: 663, correctsSnapshotId: latest })), savedSchema).counts.corrected).toBe(1);
    expect(conforms("importCsv", h.write("importCsv", "project-snapshots", CSV), savedSchema).importId).toMatch(/^imp_/);
    expect(conforms("importCsv again", h.write("importCsv", "project-snapshots", CSV), savedSchema).changesNothing).toBe(true);
    expect(conforms("already imported preview", h.read("previewCsvImport", "project-snapshots", CSV), previewSchema).alreadyImported).not.toBeNull();
    expect(conforms("recordSoftLaunchReview", h.write("recordSoftLaunchReview", JSON.stringify({ projectId: "QP-2607", decision: "HOLD", reason: "Waiting for more completes." })), savedSchema).reviewId).toBe("SLR-0001");
    conforms("updateFieldworkStage", h.write("updateFieldworkStage", JSON.stringify({ projectId: "QP-2607", fieldworkStage: "FULL_LAUNCH", effectiveAt: "2026-12-03T08:00:00Z" })), savedSchema);
  });

  it("a refused change carries validation details the web app can show", () => {
    const refused = h.write("recordSnapshot", JSON.stringify({ ...SNAPSHOT, snapshotAt: "2026-12-03T08:50:00Z", grossCompletes: 670, rejectedCompletes: 700 }));
    expect(refused).toMatchObject({ ok: false, error: { code: "VALIDATION_FAILED" } });
    const details = validationDetailsSchema.safeParse(refused.error.details);
    expect(details.success).toBe(true);
    expect(metaSchema.safeParse(refused.meta).success).toBe(true);
  });

  it("every read again, now with a registered project, a superseded snapshot, an import, a review and audit events", () => {
    const projectIds = h.read("listProjects").data.projects.map((p: AnyData) => p.projectId);
    expect(projectIds).toContain("QP-2701");
    everyReadConforms(projectIds);
    const history = h.read("getProjectSnapshots", "QP-2601").data.snapshots;
    expect(history.some((s: AnyData) => s.status === "SUPERSEDED")).toBe(true);
    expect(h.read("getProjectPerformance", "QP-2607").data.softLaunch.latestReview).toMatchObject({ decision: "HOLD", decidedBy: "operator-1" });
    expect(h.read("getAuditTrail", "ALL").data.total).toBeGreaterThanOrEqual(8);
  });
});
