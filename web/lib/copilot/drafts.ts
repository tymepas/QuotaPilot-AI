// Communication drafts built from validated evidence by fixed templates.
//
// A draft is text for a person to review, edit and send from their own mail or chat. Nothing
// here sends anything, names a recipient or an address, promises anything, or states that an
// approval was given. Observed figures and projections are kept apart in the wording, and a
// simulated outcome is always called a simulation.

import type { InvestigationSession } from "./guard";
import type { ValidatedDraft } from "./validate";
import type { CommunicationDraft, EvidenceItem, EvidenceValue } from "./types";

export const DRAFT_NOTICE = "Draft only. QuotaPilot sends nothing: review it, edit it, and send it yourself from your own mail or chat. Recording an internal action does not send it either.";

const show = (value: EvidenceValue | undefined) => (value === null || value === undefined ? "not reported" : String(value));

class Lines {
  private readonly lines: string[] = [];
  readonly refs: string[] = [];
  add(text: string, ...items: Array<EvidenceItem | undefined>): this {
    this.lines.push(text);
    for (const item of items) if (item && !this.refs.includes(item.ref)) this.refs.push(item.ref);
    return this;
  }
  /** Adds the line only when every item it needs exists and has a value. */
  when(items: Array<EvidenceItem | undefined>, text: (...values: string[]) => string): this {
    if (items.every((item) => item && item.value !== null)) this.add(text(...items.map((item) => show(item!.value))), ...items);
    return this;
  }
  blank(): this { this.lines.push(""); return this; }
  get text(): string { return this.lines.join("\n").replace(/\n{3,}/g, "\n\n").trim(); }
}

/** Builds the template drafts that the evidence of a validated project investigation supports. */
export function buildDrafts(session: InvestigationSession, validated: ValidatedDraft): CommunicationDraft[] {
  if (session.scope !== "project" || !session.projectId) return buildPortfolioDrafts(session, validated);
  const id = session.projectId;
  const find = (metric: string, tools: string[]) => {
    for (const tool of tools) {
      const item = session.evidence.find((e) => e.tool === tool && e.metric === metric);
      if (item) return item;
    }
    return undefined;
  };
  const P = ["getProjectPerformance", "getDeliveryForecast"];
  const name = find("project.projectName", ["getProjectDetails"]);
  const title = name?.value ? `${name.value} (${id})` : id;
  const nv = find("observed.netValidCompletes", P);
  const target = find("observed.targetSample", P);
  const remaining = find("observed.remainingSample", P);
  const deadline = find("schedule.deadlineAt", P) ?? find("time.deadlineAt", P) ?? find("project.deadlineAt", ["getProjectDetails"]);
  const required = find("pace.requiredPerDay", P);
  const observed = find("pace.observedPerDay", P);
  const shortfall = find("baseline.projectedShortfall", P) ?? find("projection.projectedShortfall", P);
  const freshness = find("freshness.status", P);
  const drafts: CommunicationDraft[] = [];
  const make = (kind: CommunicationDraft["kind"], heading: string, subject: string, body: Lines) => {
    if (body.refs.length === 0) return;
    drafts.push({ id: `draft-${drafts.length + 1}`, kind, title: heading, subject, body: body.text, evidenceRefs: body.refs.slice(0, 12), source: "TEMPLATE" });
  };
  const option = validated.recoveryOptions.find((o) => o.recommendation === "RECOMMEND" || o.recommendation === "RECOMMEND_CONDITIONAL") ?? validated.recoveryOptions.find((o) => o.recommendation === "CONSIDER");
  const simFact = (metric: string) => (option ? session.evidence.find((e) => e.invocationId === option.simulationRef && e.metric === metric) : undefined);
  const stale = validated.abstained;

  // ---- Client status update
  const client = new Lines().add("Hello [client contact],").blank().add(`Here is the current fieldwork status for ${title}.`, name).blank();
  client.add("Confirmed position (recorded observations):");
  client.when([nv, target], (a, b) => `- Valid completes delivered: ${a} of ${b}.`);
  client.when([remaining], (a) => `- Remaining sample: ${a}.`);
  client.when([deadline], (a) => `- Fieldwork deadline: ${a} (UTC).`);
  if (stale) {
    client.blank().add("Our latest fieldwork observation for this project is not current, so we are not giving a delivery projection today.", freshness)
      .add("We are obtaining updated figures and will confirm the position once we have them.");
  } else {
    client.blank().add("Projection (an estimate, not a commitment):");
    client.when([observed, required], (a, b) => `- Recent pace is ${a} valid completes per day; ${b} per day would be needed to finish on time.`);
    if (shortfall && typeof shortfall.value === "number" && shortfall.value > 0) client.add(`- If the recent pace simply continued, we estimate a shortfall of about ${show(shortfall.value)} completes at the deadline.`, shortfall);
    else if (shortfall && shortfall.value === 0) client.add("- If the recent pace simply continued, the target would be reached by the deadline.", shortfall);
    if (option) {
      client.blank().add("What we are considering:");
      client.add(`- ${option.title}. In our simulation this scenario's outcome is ${option.status}; it is a scenario we are evaluating, not a plan we have put in place.`, simFact("outcome.status"));
      // Only what concerns the client. Cost, budget and vendor matters are internal and stay out of a client message.
      const clientCondition = option.conditions.find((c) => c.code === "CLIENT_APPROVAL");
      if (clientCondition) client.add("- It would depend on your approval, and on confirmations we are still obtaining on our side.", simFact("condition.CLIENT_APPROVAL"));
      else if (option.conditions.length > 0) client.add("- It depends on confirmations we are still obtaining on our side.", simFact("outcome.status"));
    }
    client.blank().add("What we need from you:");
    if (option?.deadline.hypotheticalExtension) client.add("- Whether a change to the fieldwork deadline could be considered. We will send a specific request separately.");
    else client.add("- Nothing at this point. We will update you when the position changes.");
  }
  client.blank().add("Kind regards,").add("[your name]");
  make("CLIENT_STATUS_UPDATE", "Client status update", `Fieldwork status: ${title}`, client);

  // ---- Internal escalation
  if (["CRITICAL", "AT_RISK", "INSUFFICIENT_DATA"].includes(validated.assessment)) {
    const esc = new Lines().add(`Escalation: ${title}`, name).add(`Rule-based assessment: ${validated.assessment.replaceAll("_", " ").toLowerCase()}.`, find("risk.level", P)).blank();
    esc.add("Evidence:");
    esc.when([nv, target, remaining], (a, b, c) => `- Net valid ${a} of ${b}; ${c} remaining.`);
    esc.when([observed, required], (a, b) => `- Pace ${a} per day observed against ${b} per day required.`);
    if (shortfall && shortfall.value !== null) esc.add(`- Baseline projected shortfall: ${show(shortfall.value)} (illustrative constant-pace estimate; no vendor capacity included).`, shortfall);
    if (stale) esc.add("- The latest observation is stale or insufficient: delivery cannot be assessed until current figures arrive.", freshness);
    for (const f of validated.findings.filter((x) => x.severity === "CRITICAL" || x.severity === "AT_RISK").slice(0, 3)) {
      esc.add(`- ${f.statement}`, ...f.evidenceRefs.map((ref) => session.evidenceByRef(ref)));
    }
    if (validated.recoveryOptions.length > 0) {
      esc.blank().add("Recovery options (deterministic simulations, not commitments):");
      for (const o of validated.recoveryOptions.slice(0, 4)) {
        const status = session.evidence.find((e) => e.invocationId === o.simulationRef && e.metric === "outcome.status");
        esc.add(`- ${o.title}: ${o.status}${o.conditions.length > 0 ? `, outstanding ${o.conditions.map((c) => c.code).join(", ")}` : ""}.`, status);
      }
    }
    esc.blank().add("Decisions needed:");
    const decisions = new Set<string>();
    // Decisions of the option under consideration only, not of scenarios that do not close the gap.
    for (const a of option?.approvals ?? []) decisions.add(`- ${a.message}`);
    if (decisions.size === 0) esc.add(stale ? "- Who obtains current observations from the fieldwork source, and by when." : "- Whether to seek new capacity, a client-approved extension or a revised specification.");
    for (const line of [...decisions].slice(0, 4)) esc.add(line, simFact("outcome.status"));
    make("INTERNAL_ESCALATION", "Internal escalation", `Delivery risk: ${title}`, esc);
  }

  // ---- Vendor follow-up
  const R = "getRecoveryOptions";
  // One message is for one vendor: only the first vendor with unconfirmed capacity, and only its own commitments.
  const unconfirmed = session.evidence.filter((e) => e.tool === R && e.metric === "commitment.eligibility" && e.value !== "CONFIRMED_ELIGIBLE");
  const pending = unconfirmed.filter((e) => e.refs.vendorId === unconfirmed[0]?.refs.vendorId).slice(0, 3);
  const vendorName = /\(([^)]+)\)/.exec(pending[0]?.label ?? "")?.[1] ?? null;
  const cell = session.evidence.find((e) => e.tool === "getQuotaIntelligence" && e.metric === "cell.projectedShortfall" && typeof e.value === "number" && e.value > 0);
  if (pending.length > 0 || cell) {
    const vendor = new Lines().add(`Hello [vendor contact${vendorName ? ` at ${vendorName}` : ""}],`, pending[0]).blank().add(`We are reviewing delivery on ${title} and need your confirmation on the points below.`, name).blank();
    vendor.when([deadline], (a) => `Fieldwork deadline: ${a} (UTC).`);
    for (const e of pending) {
      const amount = session.evidence.find((x) => x.tool === R && x.metric === "commitment.additionalValidCompletes" && x.refs.commitmentId === e.refs.commitmentId);
      const status = session.evidence.find((x) => x.tool === R && x.metric === "commitment.status" && x.refs.commitmentId === e.refs.commitmentId);
      vendor.blank().add(`Regarding the capacity we have on record as ${e.refs.commitmentId} (status on our side: ${show(status?.value)}${amount && amount.value !== null ? `, ${show(amount.value)} valid completes` : ", no volume recorded"}):`, e, amount, status);
      vendor.add("- Please confirm in writing the number of additional valid completes you can deliver.");
      vendor.add("- Please confirm the date by which they will be delivered.");
      vendor.add("- Please confirm whether this is in addition to your current delivery on the project, or already part of it.");
    }
    if (cell) {
      const label = cell.label.replace(": baseline projected shortfall", "").replace("Hard cell ", "");
      vendor.blank().add(`Quota requirement: the cell ${label} is behind. Please tell us how many valid completes you can deliver into this specific cell before the deadline.`, cell);
    }
    // A quality concern is raised only with the vendor the evidence is about.
    const quality = session.evidence.find((e) => e.kind === "SIGNAL" && /REJECTION/.test(e.code ?? "") && e.tool === "getVendorIntelligence" && Boolean(e.refs.vendorId) && e.refs.vendorId === pending[0]?.refs.vendorId);
    if (quality) vendor.blank().add("Quality: we are seeing a higher confirmed rejection rate on your completes than on the project's other supply. Please share your quality-check breakdown.", quality);
    vendor.blank().add("Until we have your written confirmation we are not counting this capacity as confirmed.").blank().add("Thank you,").add("[your name]");
    make("VENDOR_FOLLOW_UP", "Vendor follow-up", `Capacity confirmation needed: ${title}`, vendor);
  }

  // ---- Deadline extension request
  if (option && option.deadline.hypotheticalExtension) {
    const hours = simFact("deadline.extensionHours");
    const original = simFact("deadline.originalDeadlineAt");
    const proposed = simFact("deadline.scenarioDeadlineAt");
    const ext = new Lines().add("Hello [client contact],").blank().add(`We would like to ask whether the fieldwork deadline for ${title} could be extended.`, name).blank();
    ext.when([original], (a) => `Current fieldwork deadline: ${a} (UTC).`);
    ext.when([hours, proposed], (a, b) => `Extension we are asking you to consider: ${a} hours, to ${b} (UTC).`);
    ext.blank().add("Why we are asking:");
    ext.when([nv, target], (a, b) => `- Valid completes delivered so far: ${a} of ${b} (recorded).`);
    ext.when([observed, required], (a, b) => `- Recent pace is ${a} per day against ${b} per day needed (calculated from recorded observations).`);
    if (shortfall && typeof shortfall.value === "number" && shortfall.value > 0) ext.add(`- At that pace we estimate a shortfall of about ${show(shortfall.value)} completes at the current deadline (an estimate, not a certainty).`, shortfall);
    ext.blank().add("What the extension would and would not do:");
    ext.add(`- In our simulation, the outcome with this extension is ${option.status}. This is an estimate based on the recent pace continuing; it is not a commitment to deliver.`, simFact("outcome.status"));
    for (const c of option.conditions.filter((x) => x.code !== "CLIENT_APPROVAL")) ext.add(`- It would still depend on: ${c.message}`, simFact(`condition.${c.code}`));
    if (option.quotaStatus !== "NO_HARD_QUOTAS") ext.add("- Mandatory quota requirements are assessed separately from the total and may still need attention.", simFact("quota.status"));
    ext.blank().add("Nothing has been changed on our side. Please let us know whether this extension can be approved.").blank().add("Kind regards,").add("[your name]");
    make("DEADLINE_EXTENSION_REQUEST", "Deadline extension request", `Request to extend fieldwork: ${title}`, ext);
  }
  return drafts;
}

function buildPortfolioDrafts(session: InvestigationSession, validated: ValidatedDraft): CommunicationDraft[] {
  const critical = validated.findings.filter((f) => f.severity === "CRITICAL" || f.severity === "AT_RISK").slice(0, 6);
  if (critical.length === 0) return [];
  const body = new Lines().add("Portfolio delivery risk summary").blank().add("Evidence (rule-based findings from the latest recorded observations):");
  for (const f of critical) body.add(`- ${f.title}: ${f.statement}`, ...f.evidenceRefs.map((ref) => session.evidenceByRef(ref)));
  body.blank().add("Recovery feasibility is assessed per project with the deterministic simulator; nothing here is a commitment.");
  return [{ id: "draft-1", kind: "INTERNAL_ESCALATION", title: "Internal escalation", subject: "Portfolio delivery risk summary", body: body.text, evidenceRefs: body.refs.slice(0, 12), source: "TEMPLATE" }];
}
