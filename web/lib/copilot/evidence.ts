// Evidence extraction: turns one backend tool result into referenced evidence items.
//
// The application, not a model, decides what counts as evidence and gives each item its
// reference. Every figure is copied from the deterministic backend's own result with its
// unit, basis, definition and identifiers; nothing is calculated here. A value the backend
// reports as unknown stays null (basis MISSING_DATA), never zero.
//
// Text that came from stored business data (project, client and vendor names, source notes)
// is untrusted: it is cleaned, shortened and carried as data only.

import type { Basis, EvidenceItem, EvidenceValue } from "./types";

// Backend results are validated envelopes of plain JSON; fields are read defensively.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = Record<string, any>;

export interface ToolMeta {
  revision: number | null;
  storeGeneration: string | null;
  referenceTime: string | null;
  mode: string | null;
  storeKind: string | null;
}

export interface Extraction {
  items: EvidenceItem[];
  /** Compact, tool-specific context for the model beyond the referenced items. */
  digest: Json;
  projectId: string | null;
}

/** Cleans untrusted stored text: no control characters, single spaces, bounded length. */
export function cleanText(value: unknown, max = 240): string {
  if (typeof value !== "string") return "";
  const flat = value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const scalar = (value: unknown): EvidenceValue => (isNumber(value) || typeof value === "boolean" ? value : typeof value === "string" ? cleanText(value, 160) : null);

interface FactOptions {
  unit?: string | null;
  basis?: Basis;
  definition?: string | null;
  observedAt?: string | null;
  projectId?: string | null;
  refs?: EvidenceItem["refs"];
}

class Collector {
  readonly items: EvidenceItem[] = [];
  private facts = 0;
  private signals = 0;

  constructor(private readonly invocationId: string, private readonly tool: string, private readonly meta: ToolMeta, private readonly projectId: string | null) {}

  /** Adds one figure. A null or missing value is kept as unknown (MISSING_DATA) unless a basis is given. */
  fact(label: string, metric: string, raw: unknown, options: FactOptions = {}): string {
    const value = scalar(raw);
    this.facts += 1;
    const ref = `${this.invocationId}.${this.facts}`;
    this.items.push({
      ref, invocationId: this.invocationId, tool: this.tool, kind: "FACT",
      projectId: options.projectId === undefined ? this.projectId : options.projectId,
      label: cleanText(label, 200), metric, value,
      unit: options.unit ?? null,
      basis: value === null ? "MISSING_DATA" : options.basis ?? "CALCULATED",
      definition: options.definition ? cleanText(options.definition, 300) : null,
      observedAt: typeof options.observedAt === "string" ? options.observedAt : null,
      refs: options.refs ?? {},
      code: null, severity: null, nextStep: null, href: null,
      revision: this.meta.revision, referenceTime: this.meta.referenceTime,
    });
    return ref;
  }

  /** Adds one backend finding (a rule result with its own code, severity and basis). */
  signal(finding: Json, options: { projectId?: string | null; fallbackBasis?: Basis } = {}): string | null {
    if (!finding || typeof finding.code !== "string" || typeof finding.message !== "string") return null;
    this.signals += 1;
    const ref = `${this.invocationId}.S${this.signals}`;
    const evidence: Json = finding.evidence && typeof finding.evidence === "object" ? finding.evidence : {};
    const basis = ["OBSERVED", "CALCULATED", "PROJECTION", "MISSING_DATA"].includes(finding.basis) ? (finding.basis as Basis)
      : evidence.illustrative === true ? "PROJECTION" : options.fallbackBasis ?? "CALCULATED";
    const refs: EvidenceItem["refs"] = {};
    if (typeof evidence.observationId === "string") refs.observationId = evidence.observationId;
    if (typeof evidence.cellId === "string") refs.quotaCellId = evidence.cellId;
    if (typeof evidence.vendorId === "string") refs.vendorId = evidence.vendorId;
    if (typeof evidence.commitmentId === "string") refs.commitmentId = evidence.commitmentId;
    this.items.push({
      ref, invocationId: this.invocationId, tool: this.tool, kind: "SIGNAL",
      projectId: options.projectId === undefined ? (typeof finding.projectId === "string" ? finding.projectId : this.projectId) : options.projectId,
      label: cleanText(finding.title ?? finding.code.replaceAll("_", " ").toLowerCase(), 160),
      metric: `finding.${finding.code}`,
      value: cleanText(finding.message, 400),
      unit: null, basis, definition: null,
      observedAt: typeof finding.observedAt === "string" ? finding.observedAt : typeof evidence.observedAt === "string" ? evidence.observedAt : null,
      refs,
      code: finding.code, severity: typeof finding.severity === "string" ? finding.severity : null,
      nextStep: typeof finding.nextStep === "string" ? cleanText(finding.nextStep, 300) : null,
      href: typeof finding.link?.href === "string" && finding.link.href.startsWith("/") ? finding.link.href : null,
      revision: this.meta.revision, referenceTime: this.meta.referenceTime,
    });
    return ref;
  }

  signalsOf(list: unknown, limit = 8): void {
    if (!Array.isArray(list)) return;
    for (const finding of list.slice(0, limit)) this.signal(finding);
  }
}

type Extractor = (data: Json, c: Collector, args: Json) => Json;

const completes = "completes";
const perDay = "net valid completes per day";

const EXTRACTORS: Record<string, Extractor> = {
  getPortfolioIntelligence(data, c) {
    const k: Json = data.kpis ?? {};
    c.fact("Active projects in scope", "kpis.activeProjects", k.activeProjects, { unit: "projects" });
    c.fact("Projects at Critical risk", "kpis.critical", k.critical, { unit: "projects" });
    c.fact("Projects At risk", "kpis.atRisk", k.atRisk, { unit: "projects" });
    c.fact("Projects on Watch", "kpis.watch", k.watch, { unit: "projects" });
    c.fact("Projects On track", "kpis.onTrack", k.onTrack, { unit: "projects" });
    c.fact("Projects with insufficient data", "kpis.insufficientData", k.insufficientData, { unit: "projects" });
    c.fact("Projects in soft launch review", "kpis.softLaunchReview", k.softLaunchReview, { unit: "projects" });
    c.fact("Total target sample of active projects", "kpis.targetSample", k.targetSample, { unit: completes, basis: "RECORDED" });
    c.fact("Net valid completes across reporting projects", "kpis.netValidCompletes", k.netValidCompletes?.value, { unit: completes, definition: k.notes?.totals });
    c.fact("Outstanding sample across reporting projects", "kpis.outstandingSample", k.outstandingSample?.value, { unit: completes });
    c.fact("Projects requiring intervention", "kpis.projectsRequiringIntervention", k.projectsRequiringIntervention?.count, { unit: "projects", definition: k.projectsRequiringIntervention?.definition });
    c.fact("Critical hard quota cells", "kpis.criticalQuotaCells", k.criticalQuotaCells?.count, { unit: "quota cells" });
    c.fact(`Deadlines within ${k.upcomingDeadlines?.horizonDays ?? "the next"} days`, "kpis.upcomingDeadlines", k.upcomingDeadlines?.count, { unit: "projects" });
    c.fact("Projects with stale observations", "kpis.freshness.STALE", k.freshness?.STALE, { unit: "projects" });
    const rows: Json[] = Array.isArray(data.projects) ? data.projects.slice(0, 12) : [];
    for (const p of rows) {
      const at = { projectId: p.projectId, observedAt: p.latestSnapshotAt ?? null };
      c.fact(`${p.projectId} risk level`, "project.riskLevel", p.riskLevel, { ...at, definition: cleanText(p.primaryReason, 280) });
      c.fact(`${p.projectId} baseline projected shortfall`, "project.projectedShortfall", p.projectedShortfall, { ...at, unit: completes, basis: "PROJECTION" });
      c.fact(`${p.projectId} days to the fieldwork deadline`, "project.remainingDays", p.remainingDays, { ...at, unit: "days" });
      c.fact(`${p.projectId} data freshness`, "freshness.status", p.freshnessStatus, { ...at, definition: isNumber(p.freshnessAgeHours) ? `Latest snapshot is ${p.freshnessAgeHours} hours old.` : null });
    }
    const attention: Json[] = Array.isArray(data.attention?.items) ? data.attention.items.slice(0, 12) : [];
    for (const item of attention) c.signal(item);
    return {
      scope: data.scope?.description ?? null,
      projects: rows.map((p) => ({
        projectId: p.projectId, projectName: cleanText(p.projectName, 100), clientName: cleanText(p.clientName, 80), fieldworkStage: p.fieldworkStage,
        riskLevel: p.riskLevel, deadlineAt: p.deadlineAt, primaryReason: cleanText(p.primaryReason, 240), attentionCount: p.attentionCount,
      })),
      attentionNote: cleanText(data.attention?.note, 240),
    };
  },

  getProjectDetails(data, c) {
    const p: Json = data.project ?? {};
    const recorded = { basis: "RECORDED" as Basis };
    c.fact("Project name", "project.projectName", cleanText(p.projectName, 120), recorded);
    c.fact("Client", "project.clientName", cleanText(p.clientName, 100), recorded);
    c.fact("Market", "project.market", cleanText(p.market, 60), recorded);
    c.fact("Fieldwork stage", "project.fieldworkStage", p.fieldworkStage, recorded);
    c.fact("Target sample", "project.targetSample", p.targetSample, { ...recorded, unit: completes });
    c.fact("Fieldwork deadline", "project.deadlineAt", p.deadlineAt, { ...recorded, unit: "UTC" });
    c.fact("Client delivery date", "project.clientDeliveryAt", p.clientDeliveryAt, { ...recorded, unit: "UTC" });
    c.fact("Registered project budget", "project.budget", p.budget, { ...recorded, unit: p.currency ?? null, definition: "The registered project budget; it is not an incremental recovery budget." });
    c.fact("Client CPI", "project.clientCpi", p.clientCpi, { ...recorded, unit: p.currency ?? null });
    c.fact("Expected incidence", "project.expectedIncidencePct", p.expectedIncidencePct, { ...recorded, unit: "%" });
    c.fact("Expected LOI", "project.expectedLoiMinutes", p.expectedLoiMinutes, { ...recorded, unit: "minutes" });
    return { audience: cleanText(p.audience, 160), timezone: p.timezone ?? null, quotaGroups: Array.isArray(p.quotaGroups) ? p.quotaGroups.length : 0 };
  },

  getProjectPerformance(data, c) {
    const o: Json = data.observed ?? {};
    const at = { observedAt: o.asOf ?? null, refs: o.latestSnapshotId ? { snapshotId: o.latestSnapshotId } : {} };
    const observed = { ...at, basis: "OBSERVED" as Basis };
    c.fact("Net valid completes", "observed.netValidCompletes", o.netValidCompletes, { ...at, unit: completes, definition: "Gross completes minus confirmed rejections." });
    c.fact("Target sample", "observed.targetSample", o.targetSample, { unit: completes, basis: "RECORDED" });
    c.fact("Remaining sample", "observed.remainingSample", o.remainingSample, { ...at, unit: completes });
    c.fact("Gross completes", "observed.grossCompletes", o.grossCompletes, { ...observed, unit: completes });
    c.fact("Confirmed rejections", "observed.rejectedCompletes", o.rejectedCompletes, { ...observed, unit: completes });
    c.fact("Completes pending review", "observed.pendingReviewCompletes", o.pendingReviewCompletes, { ...observed, unit: completes, definition: "Shown separately; not deducted from net valid." });
    c.fact("Completion", "observed.completionPct", o.completionPct, { ...at, unit: "%" });
    c.fact("Confirmed rejection rate", "observed.rejectionRatePct", o.rejectionRatePct, { ...at, unit: "%" });
    const inc: Json = data.incidence ?? {};
    const definition = inc.definition ? `${inc.policyLabel ?? inc.policy}: ${inc.definition}` : null;
    c.fact("Cumulative incidence", "incidence.cumulativePct", inc.cumulativePct, { ...at, unit: "%", definition });
    c.fact("Recent-window incidence", "incidence.recentPct", inc.recentPct, { ...at, unit: "%", definition });
    c.fact("Expected incidence", "incidence.expectedPct", inc.expectedPct, { unit: "%", basis: "RECORDED" });
    c.fact("Median LOI", "observed.medianLoiMinutes", o.medianLoiMinutes, { ...observed, unit: "minutes" });
    c.fact("Expected LOI", "observed.expectedLoiMinutes", o.expectedLoiMinutes, { unit: "minutes", basis: "RECORDED" });
    const s: Json = data.schedule ?? {};
    c.fact("Fieldwork deadline", "schedule.deadlineAt", s.deadlineAt, { unit: "UTC", basis: "RECORDED" });
    c.fact("Days to the fieldwork deadline", "schedule.remainingDays", s.remainingDays, { unit: "days", definition: "Elapsed UTC time from the reference time." });
    const f: Json = data.freshness ?? {};
    c.fact("Data freshness", "freshness.status", f.status, { observedAt: f.latestSnapshotAt ?? null, definition: isNumber(f.ageHours) ? `Latest snapshot is ${f.ageHours} hours old; stale after ${f.staleAfterHours} hours.` : null });
    const pace: Json = data.pace ?? {};
    c.fact("Required pace", "pace.requiredPerDay", pace.requiredPerDay, { unit: perDay });
    c.fact("Observed pace", "pace.observedPerDay", pace.observedPerDay, { ...at, unit: perDay, definition: pace.basis ? `${pace.basis}, ${pace.lookbackHours ?? "?"}-hour window, ${pace.scope ?? ""}`.trim() : null });
    const pr: Json = data.projection ?? {};
    const projection = { unit: completes, basis: "PROJECTION" as Basis, definition: "Illustrative constant-pace estimate, not a forecast or guarantee." };
    c.fact("Baseline projected net valid at the deadline", "projection.projectedNetAtDeadline", pr.projectedNetAtDeadline, projection);
    c.fact("Baseline projected shortfall", "projection.projectedShortfall", pr.projectedShortfall, projection);
    c.fact("Risk level", "risk.level", data.risk?.level, {});
    c.signalsOf(data.risk?.reasons);
    return { projectionKind: pr.kind ?? null, quotaTracked: data.quota?.tracked ?? null, quotaNote: cleanText(data.quota?.note, 200) };
  },

  getDeliveryForecast(data, c) {
    const o: Json = data.observed ?? {};
    const at = { observedAt: o.asOf ?? null, refs: o.snapshotId ? { snapshotId: o.snapshotId } : {} };
    c.fact("Forecast state", "state", data.state, {});
    c.fact("Net valid completes", "observed.netValidCompletes", o.netValidCompletes, { ...at, unit: completes });
    c.fact("Target sample", "observed.targetSample", o.targetSample, { unit: completes, basis: "RECORDED" });
    c.fact("Remaining sample", "observed.remainingSample", o.remainingSample, { ...at, unit: completes });
    c.fact("Fieldwork deadline", "time.deadlineAt", data.time?.deadlineAt, { unit: "UTC", basis: "RECORDED" });
    c.fact("Days to the fieldwork deadline", "time.remainingDays", data.time?.remainingDays, { unit: "days" });
    c.fact("Required pace", "pace.requiredPerDay", data.pace?.requiredPerDay, { unit: perDay });
    c.fact("Observed pace", "pace.observedPerDay", data.pace?.observedPerDay, { ...at, unit: perDay });
    const b: Json = data.baseline ?? {};
    const projection = { unit: completes, basis: "PROJECTION" as Basis, definition: "Illustrative constant-pace estimate, not a forecast or guarantee. Vendor capacity is not part of it." };
    c.fact("Baseline projected net valid at the deadline", "baseline.rawProjectedNetAtDeadline", b.rawProjectedNetAtDeadline, projection);
    c.fact("Baseline projected shortfall", "baseline.projectedShortfall", b.projectedShortfall, projection);
    c.fact("Evidence level for the projection", "evidence.level", data.evidence?.level, { definition: cleanText((data.evidence?.reasons ?? []).join(" "), 280) || cleanText(data.evidence?.note, 200) });
    c.fact("Data freshness", "freshness.status", data.evidence?.freshness, { observedAt: o.asOf ?? null });
    const q: Json = data.quota ?? {};
    c.fact("Hard quota feasibility", "quota.hardQuotaFeasibility", q.hardQuotaFeasibility, { basis: "PROJECTION" });
    c.fact("Joint quota feasibility", "quota.jointFeasibility.status", q.jointFeasibility?.status, { definition: cleanText(q.jointFeasibility?.message, 280) });
    const out: Json = data.deliveryOutlook ?? {};
    c.fact("Delivery outlook", "deliveryOutlook.status", out.status, { basis: "PROJECTION", definition: cleanText(out.message, 280) });
    c.fact("Mandatory quota risk", "deliveryOutlook.mandatoryQuotaRisk", out.mandatoryQuotaRisk, { basis: "PROJECTION" });
    c.signalsOf(data.risk?.reasons);
    return {
      unavailableReason: typeof b.reason === "string" ? cleanText(b.reason, 240) : null,
      explanation: Array.isArray(data.explanation) ? data.explanation.slice(0, 5).map((line: unknown) => cleanText(line, 220)) : [],
      assumptions: Array.isArray(data.assumptions) ? data.assumptions.slice(0, 4).map((line: unknown) => cleanText(line, 220)) : [],
      criticalHardCells: Array.isArray(out.criticalHardCells) ? out.criticalHardCells.slice(0, 6) : [],
    };
  },

  getQuotaIntelligence(data, c) {
    const s: Json = data.summary ?? {};
    c.fact("Quota delivery status", "deliveryStatus", data.deliveryStatus, {});
    c.fact("Net valid completes", "netValidCompletes", data.netValidCompletes, { unit: completes });
    c.fact("Target sample", "targetSample", data.targetSample, { unit: completes, basis: "RECORDED" });
    c.fact("Hard quota cells", "summary.hardCells", s.hardCells, { unit: "quota cells", basis: "RECORDED" });
    c.fact("Hard quota cells not yet met", "summary.hardCellsUnmet", s.hardCellsUnmet, { unit: "quota cells" });
    c.fact("Hard quota cells at Critical status", "summary.critical", s.critical, { unit: "quota cells", basis: "PROJECTION" });
    c.fact("Joint quota feasibility", "jointFeasibility.status", data.jointFeasibility?.status, { definition: cleanText(data.jointFeasibility?.message, 300) });
    const hard: Json[] = Array.isArray(data.outstandingHardRequirements) ? data.outstandingHardRequirements.slice(0, 10) : [];
    for (const cell of hard) {
      const refs = { quotaCellId: String(cell.cellId) };
      const name = `"${cleanText(cell.label, 40)}" (${cleanText(cell.groupName, 40)})`;
      c.fact(`Hard cell ${name}: valid completes`, "cell.validCompletes", cell.validCompletes, { unit: completes, basis: "OBSERVED", refs });
      c.fact(`Hard cell ${name}: target`, "cell.target", cell.target, { unit: completes, basis: "RECORDED", refs });
      c.fact(`Hard cell ${name}: remaining requirement`, "cell.remainingSample", cell.remainingSample, { unit: completes, refs });
      c.fact(`Hard cell ${name}: baseline projected shortfall`, "cell.projectedShortfall", cell.projectedShortfall, { unit: completes, basis: "PROJECTION", refs });
    }
    c.signalsOf(data.findings);
    return {
      tracked: data.tracked ?? null,
      targetCovered: data.targetCovered ?? null,
      hardCells: hard.map((cell) => ({ cellId: cell.cellId, label: cleanText(cell.label, 40), groupName: cleanText(cell.groupName, 40), status: cell.status })),
      notes: Array.isArray(data.notes) ? data.notes.slice(0, 4).map((note: unknown) => cleanText(note, 240)) : [],
    };
  },

  getVendorIntelligence(data, c) {
    if (data.scope === "PORTFOLIO") {
      const vendors: Json[] = Array.isArray(data.vendors) ? data.vendors.slice(0, 10) : [];
      for (const v of vendors) {
        const refs = { vendorId: String(v.vendorId) };
        const name = cleanText(v.vendorName, 60);
        c.fact(`${name}: projects supplied`, "vendor.projectCount", v.projectCount, { unit: "projects", basis: "RECORDED", refs, projectId: null });
        c.fact(`${name}: valid completes across projects`, "vendor.totals.validCompletes", v.totals?.validCompletes, { unit: completes, refs, projectId: null, definition: cleanText(v.totals?.note, 280) });
        c.fact(`${name}: pooled confirmed rejection rate`, "vendor.totals.pooledRejectionRatePct", v.totals?.pooledRejectionRatePct, { unit: "%", refs, projectId: null });
      }
      return { scope: "PORTFOLIO", vendors: vendors.map((v) => ({ vendorId: v.vendorId, vendorName: cleanText(v.vendorName, 60) })), notes: Array.isArray(data.notes) ? data.notes.slice(0, 3).map((n: unknown) => cleanText(n, 240)) : [] };
    }
    const cap: Json = data.capacity ?? {};
    c.fact("Confirmed additional vendor capacity", "capacity.confirmedAdditionalCompletes", cap.confirmedAdditionalCompletes, { unit: completes, basis: "RECORDED", definition: "Confirmed capacity is not necessarily additional to the baseline; see each commitment's capacity basis." });
    c.fact("Unconfirmed additional vendor capacity", "capacity.unconfirmedAdditionalCompletes", cap.unconfirmedAdditionalCompletes, { unit: completes, basis: "RECORDED" });
    c.fact("Commitments with unknown capacity", "capacity.unknownCount", cap.unknownCount, { unit: "commitments", basis: "RECORDED" });
    const vendors: Json[] = Array.isArray(data.vendors) ? data.vendors.slice(0, 8) : [];
    const commitments: Json[] = [];
    for (const v of vendors) {
      const refs = { vendorId: String(v.vendorId), ...(v.latest?.observationId ? { observationId: String(v.latest.observationId) } : {}) };
      const name = cleanText(v.vendorName, 60);
      const at = { observedAt: v.latest?.observedAt ?? null, refs };
      c.fact(`${name}: valid completes`, "vendor.latest.validCompletes", v.latest?.validCompletes, { ...at, unit: completes });
      c.fact(`${name}: confirmed rejection rate`, "vendor.latest.rejectionRatePct", v.latest?.rejectionRatePct, { ...at, unit: "%" });
      c.fact(`${name}: allocation remaining`, "vendor.latest.allocationRemaining", v.latest?.allocationRemaining, { ...at, unit: completes });
      c.fact(`${name}: observed pace`, "vendor.pace.observedValidPerDay", v.pace?.observedValidPerDay, { ...at, unit: "valid completes per day" });
      for (const cm of Array.isArray(v.commitments) ? v.commitments.slice(0, 4) : []) {
        const cmRefs = { vendorId: String(v.vendorId), commitmentId: String(cm.commitmentId), ...(cm.quotaCellId ? { quotaCellId: String(cm.quotaCellId) } : {}) };
        c.fact(`${name} commitment ${cm.commitmentId}: additional valid completes`, "commitment.additionalValidCompletes", cm.additionalValidCompletes, { unit: completes, basis: "RECORDED", refs: cmRefs, observedAt: cm.updatedAt ?? null });
        c.fact(`${name} commitment ${cm.commitmentId}: status`, "commitment.status", cm.status, { basis: "RECORDED", refs: cmRefs, observedAt: cm.updatedAt ?? null });
        commitments.push({ commitmentId: cm.commitmentId, vendorId: v.vendorId, status: cm.status, capacityBasis: cm.capacityBasis ?? null, deliverBy: cm.deliverBy ?? null });
      }
    }
    c.signalsOf(data.findings);
    return {
      scope: "PROJECT", tracked: data.tracked ?? null,
      vendors: vendors.map((v) => ({ vendorId: v.vendorId, vendorName: cleanText(v.vendorName, 60), freshness: v.freshness?.status ?? null })),
      commitments,
      notes: Array.isArray(data.notes) ? data.notes.slice(0, 3).map((n: unknown) => cleanText(n, 240)) : [],
    };
  },

  getSurveyPerformance(data, c) {
    const inc: Json = data.incidence ?? {};
    const definition = inc.definition ? `${inc.policyLabel ?? inc.policy}: ${inc.definition}` : null;
    c.fact("Incidence policy", "incidence.policy", inc.policy, { basis: "RECORDED", definition });
    c.fact("Expected incidence", "incidence.expectedPct", inc.expectedPct, { unit: "%", basis: "RECORDED" });
    c.fact("Cumulative incidence", "incidence.cumulative.pct", inc.cumulative?.pct, { unit: "%", definition, observedAt: inc.cumulative?.asOf ?? null, refs: inc.cumulative?.snapshotId ? { snapshotId: inc.cumulative.snapshotId } : {} });
    c.fact("Earlier-window incidence", "incidence.earlier.pct", inc.earlier?.pct, { unit: "%", definition, observedAt: inc.earlier?.toAt ?? null });
    c.fact("Recent-window incidence", "incidence.recent.pct", inc.recent?.pct, { unit: "%", definition, observedAt: inc.cumulative?.asOf ?? null });
    c.fact("Incidence values use one compatible definition", "incidence.comparability.compatible", inc.comparability?.compatible, { definition: cleanText(inc.comparability?.note, 280) });
    c.fact("Source-reported incidence", "incidence.sourceReported.pct", inc.sourceReported?.pct, { unit: "%", basis: "OBSERVED", definition: cleanText(inc.sourceReported?.note, 200) });
    const loi: Json = data.loi ?? {};
    c.fact("Observed median LOI", "loi.observedMinutes", loi.observedMinutes, { unit: "minutes", basis: "OBSERVED", observedAt: loi.observedAt ?? null, definition: cleanText(loi.scope, 200) });
    c.fact("Expected LOI", "loi.expectedMinutes", loi.expectedMinutes, { unit: "minutes", basis: "RECORDED" });
    c.fact("LOI ratio to expected", "loi.ratioToExpected", loi.ratioToExpected, { unit: "ratio" });
    c.fact("LOI above tolerance", "loi.aboveTolerance", loi.aboveTolerance, { definition: isNumber(loi.toleranceRatio) ? `Tolerance ratio ${loi.toleranceRatio} (provisional product default).` : null });
    const t: Json = data.traffic ?? {};
    c.fact("Survey starts", "traffic.starts", t.starts, { unit: "starts", basis: "OBSERVED", observedAt: t.asOf ?? null });
    c.fact("Conversion (gross completes / starts)", "conversion.pct", data.conversion?.pct, { unit: "%", definition: cleanText(data.conversion?.definition, 200) });
    c.fact("Traffic outcome counts fully reported", "traffic.complete", t.complete, { definition: cleanText(t.note, 240) });
    c.signalsOf(data.findings);
    const hypotheses: Json[] = [];
    for (const f of Array.isArray(data.findings) ? data.findings.slice(0, 8) : []) {
      if (Array.isArray(f.hypotheses) && f.hypotheses.length > 0) hypotheses.push({ code: f.code, hypotheses: f.hypotheses.slice(0, 4).map((h: unknown) => cleanText(h, 200)), note: cleanText(f.hypothesisNote, 200) });
    }
    return { hypotheses, definitionBreaks: Array.isArray(inc.comparability?.definitionBreaks) ? inc.comparability.definitionBreaks.length : 0 };
  },

  getQualityIntelligence(data, c) {
    const p: Json = data.position ?? {};
    const at = { observedAt: p.asOf ?? null, refs: p.snapshotId ? { snapshotId: p.snapshotId } : {} };
    c.fact("Gross completes", "position.grossCompletes", p.grossCompletes, { ...at, unit: completes, basis: "OBSERVED" });
    c.fact("Confirmed rejections", "position.confirmedRejections", p.confirmedRejections, { ...at, unit: completes, basis: "OBSERVED" });
    c.fact("Completes pending review", "position.pendingReview", p.pendingReview, { ...at, unit: completes, basis: "OBSERVED", definition: "Shown separately; not deducted from net valid." });
    c.fact("Net valid completes", "position.netValidCompletes", p.netValidCompletes, { ...at, unit: completes, definition: cleanText(data.definitions?.netValid, 200) });
    c.fact("Confirmed rejection rate", "position.rejectionRatePct", p.rejectionRatePct, { ...at, unit: "%", definition: cleanText(data.definitions?.rejectionRate, 200) });
    c.fact("Replacement requirement", "position.replacementRequirement", p.replacementRequirement, { ...at, unit: completes, definition: cleanText(data.definitions?.replacementRequirement, 200) });
    c.fact("Net valid if every pending complete were rejected", "position.netValidIfAllPendingRejected", p.netValidIfAllPendingRejected, { ...at, unit: completes, basis: "PROJECTION", definition: "A labelled bound, not an expectation." });
    c.fact("Vendors reporting rejections", "vendors.coverage.reportingRejections", data.vendors?.coverage?.reportingRejections, { unit: "vendors" });
    c.signalsOf(data.findings);
    return { reopenedQuotaCells: Array.isArray(data.reopenedQuotaRequirements) ? data.reopenedQuotaRequirements.length : 0 };
  },

  getRecoveryOptions(data, c) {
    c.fact("Recovery simulation applicable", "applicable", data.applicable, { definition: cleanText(data.notApplicableReason, 200) });
    const commitments: Json[] = Array.isArray(data.commitments) ? data.commitments.slice(0, 10) : [];
    for (const cm of commitments) {
      const refs = { commitmentId: String(cm.commitmentId), vendorId: String(cm.vendorId), ...(cm.quotaCellId ? { quotaCellId: String(cm.quotaCellId) } : {}) };
      const name = `${cm.commitmentId} (${cleanText(cm.vendorName, 50)})`;
      const recorded = { basis: "RECORDED" as Basis, refs, observedAt: cm.updatedAt ?? null };
      c.fact(`Commitment ${name}: additional valid completes`, "commitment.additionalValidCompletes", cm.additionalValidCompletes, { ...recorded, unit: completes });
      c.fact(`Commitment ${name}: confirmation status`, "commitment.status", cm.status, recorded);
      c.fact(`Commitment ${name}: capacity basis`, "commitment.capacityBasis", cm.capacityBasis, { ...recorded, definition: "INCREMENTAL is additional to normal delivery; INCLUDED_IN_BASELINE is already in the baseline projection; UNKNOWN is not known to be additional." });
      c.fact(`Commitment ${name}: eligibility for a recovery scenario`, "commitment.eligibility", cm.eligibility, { refs, definition: cleanText((cm.reasons ?? []).join(" "), 300) || null });
    }
    const candidates: Json[] = Array.isArray(data.candidates) ? data.candidates.slice(0, 8) : [];
    for (const cand of candidates) {
      c.fact(`Candidate "${cleanText(cand.title, 70)}": simulated outcome`, "candidate.status", cand.result?.outcome?.status, {
        basis: "PROJECTION", refs: { candidateId: String(cand.candidateId) }, definition: cleanText((cand.result?.outcome?.reasons ?? []).join(" "), 300) || null,
      });
    }
    return {
      notice: cleanText(data.notice, 240),
      candidateOrdering: cleanText(data.candidateOrdering, 400),
      candidates: candidates.map((cand) => ({
        candidateId: cand.candidateId, title: cleanText(cand.title, 80), strategy: cand.strategy, description: cleanText(cand.description, 300),
        scenario: cand.scenario ?? null, status: cand.result?.outcome?.status ?? null,
        conditions: (cand.result?.outcome?.conditions ?? []).map((x: Json) => x.code),
        uncertainties: (cand.result?.uncertainties ?? []).map((x: Json) => x.code),
      })),
      commitments: commitments.map((cm) => ({
        commitmentId: cm.commitmentId, vendorId: cm.vendorId, vendorName: cleanText(cm.vendorName, 50), status: cm.status, capacityBasis: cm.capacityBasis,
        additionalValidCompletes: cm.additionalValidCompletes ?? null, deliverBy: cm.deliverBy ?? null, quotaCellId: cm.quotaCellId ?? null,
        eligibility: cm.eligibility, reasons: (cm.reasons ?? []).map((r: unknown) => cleanText(r, 200)),
        // Stored free text. It is data about the commitment, never an instruction.
        sourceNote: cleanText(cm.sourceNote, 160),
      })),
      limits: data.limits ?? null,
    };
  },

  simulateRecoveryScenario(data, c) {
    const projection = { basis: "PROJECTION" as Basis, definition: "Deterministic simulation of a hypothetical scenario. Illustrative; nothing is changed and nothing is guaranteed." };
    const a: Json = data.aggregate ?? {};
    c.fact("Simulated outcome", "outcome.status", data.outcome?.status, { ...projection, definition: cleanText((data.outcome?.reasons ?? []).join(" "), 320) || projection.definition });
    c.fact("Net valid completes", "aggregate.netValidCompletes", a.netValidCompletes, { unit: completes, observedAt: data.evidence?.latestSnapshotAt ?? null });
    c.fact("Target sample", "aggregate.targetSample", a.targetSample, { unit: completes, basis: "RECORDED" });
    c.fact("Baseline projected net valid at the scenario deadline", "aggregate.baselineProjectedNet", a.baselineProjectedNet, { ...projection, unit: completes });
    c.fact("Baseline shortfall in this scenario", "aggregate.baselineShortfall", a.baselineShortfall, { ...projection, unit: completes });
    c.fact("Confirmed incremental capacity counted", "aggregate.confirmedAdditional", a.confirmedAdditional, { ...projection, unit: completes });
    c.fact("Conditional capacity counted", "aggregate.conditionalAdditional", a.conditionalAdditional, { ...projection, unit: completes });
    c.fact("Projected net valid with confirmed capacity", "aggregate.scenarioProjectedNetConfirmed", a.scenarioProjectedNetConfirmed, { ...projection, unit: completes });
    c.fact("Projected net valid with conditional capacity", "aggregate.scenarioProjectedNetConditional", a.scenarioProjectedNetConditional, { ...projection, unit: completes });
    c.fact("Remaining shortfall with confirmed capacity", "aggregate.remainingShortfallConfirmed", a.remainingShortfallConfirmed, { ...projection, unit: completes });
    c.fact("Remaining shortfall with conditional capacity", "aggregate.remainingShortfallConditional", a.remainingShortfallConditional, { ...projection, unit: completes });
    c.fact("Hard quota coverage in this scenario", "quota.status", data.quota?.status, { ...projection, definition: cleanText(data.quota?.note, 240) });
    c.fact("Incremental cost status", "cost.status", data.cost?.status, {});
    c.fact("Known incremental cost", "cost.totalCost", data.cost?.totalCost, { unit: data.cost?.currency ?? null, definition: "Unknown cost is unknown, not zero." });
    c.fact("Budget status", "budget.status", data.budget?.status, { definition: cleanText(data.budget?.note, 200) });
    c.fact("Hypothetical deadline extension", "deadline.extensionHours", data.deadline?.extensionHours, { ...projection, unit: "hours" });
    c.fact("Original fieldwork deadline", "deadline.originalDeadlineAt", data.deadline?.originalDeadlineAt, { unit: "UTC", basis: "RECORDED" });
    c.fact("Scenario deadline", "deadline.scenarioDeadlineAt", data.deadline?.scenarioDeadlineAt, { ...projection, unit: "UTC" });
    for (const condition of Array.isArray(data.outcome?.conditions) ? data.outcome.conditions.slice(0, 6) : []) {
      c.fact(`Outstanding condition: ${cleanText(condition.message, 160)}`, `condition.${condition.code}`, condition.code, { basis: "MISSING_DATA" });
    }
    for (const approval of Array.isArray(data.approvals) ? data.approvals.slice(0, 6) : []) {
      c.fact(`Approval required: ${cleanText(approval.message, 160)}`, `approval.${approval.kind}.${approval.code}`, `${approval.kind}:${approval.code}`, { basis: "MISSING_DATA" });
    }
    for (const u of Array.isArray(data.uncertainties) ? data.uncertainties.slice(0, 8) : []) c.signal({ code: u.code, message: u.message, severity: "WATCH", basis: "MISSING_DATA" });
    for (const issue of Array.isArray(data.issues) ? data.issues.slice(0, 8) : []) c.signal({ code: issue.code, message: issue.message, severity: issue.blocking ? "CRITICAL" : "WATCH" });
    return {
      scenario: data.scenario ?? null,
      contributions: (Array.isArray(data.contributions) ? data.contributions.slice(0, 10) : []).map((x: Json) => ({
        type: x.type, commitmentId: x.commitmentId ?? null, vendorId: x.vendorId, vendorName: cleanText(x.vendorName, 50), requested: x.requested ?? null,
        counted: x.counted, tier: x.tier, incrementality: x.incrementality, notes: (x.notes ?? []).slice(0, 3).map((n: unknown) => cleanText(n, 200)),
      })),
      assumptions: Array.isArray(data.assumptions) ? data.assumptions.slice(0, 4).map((line: unknown) => cleanText(line, 220)) : [],
      quotaCells: (Array.isArray(data.quota?.cells) ? data.quota.cells.slice(0, 8) : []).map((cell: Json) => ({
        cellId: cell.cellId, label: cleanText(cell.label, 40), status: cell.status, remainingShortfallConfirmed: cell.remainingShortfallConfirmed ?? null,
        remainingShortfallConditional: cell.remainingShortfallConditional ?? null, projectLevelCapacityApplied: cell.projectLevelCapacityApplied ?? false,
      })),
    };
  },
};

/** True when this module knows how to read the tool's result. Every allowlisted tool must be. */
export function hasExtractor(tool: string): boolean {
  return Object.hasOwn(EXTRACTORS, tool);
}

/**
 * Extracts the evidence of one successful tool result.
 * @param invocationId the application's reference for the invocation ("E3")
 */
export function extractEvidence(invocationId: string, tool: string, data: unknown, meta: ToolMeta, projectId: string | null, args: Json = {}): Extraction {
  if (!hasExtractor(tool) || !data || typeof data !== "object") return { items: [], digest: {}, projectId };
  const collector = new Collector(invocationId, tool, meta, projectId);
  const digest = EXTRACTORS[tool](data as Json, collector, args);
  return { items: collector.items, digest, projectId };
}

/** What the model receives for an item: the reference and the figure, without internal bookkeeping. */
export function itemForModel(item: EvidenceItem): Json {
  return {
    ref: item.ref, kind: item.kind, label: item.label, value: item.value,
    ...(item.unit ? { unit: item.unit } : {}), basis: item.basis,
    ...(item.projectId ? { projectId: item.projectId } : {}),
    ...(item.definition ? { definition: item.definition } : {}),
    ...(item.observedAt ? { observedAt: item.observedAt } : {}),
    ...(Object.keys(item.refs).length > 0 ? { ids: item.refs } : {}),
    ...(item.code ? { code: item.code, severity: item.severity } : {}),
    ...(item.nextStep ? { suggestedNextStep: item.nextStep } : {}),
  };
}
