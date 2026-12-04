// What the live evaluation records about one investigation. Bounded and sanitised: identifiers,
// codes, statuses, the Gateway's own argument summaries and validation messages. Never a
// credential, a grant, private reasoning or a raw model response (none of them is in an
// InvestigationResponse). Kept apart from the paid test so a unit test can check it on a mock run.

import type { InvestigationResponse } from "../../web/lib/copilot/types";
import { UNASSESSED_RATIONALE } from "../../web/lib/copilot/validate";

const clip = (text: unknown, max: number) => String(text ?? "").slice(0, max);

/** Whose output the checks describe: the model's validated answer, or the application's evidence-only fallback. */
export function checksApplyTo(r: InvestigationResponse): "VALIDATED_MODEL_RESPONSE" | "EVIDENCE_ONLY_FALLBACK" | "NO_RESPONSE" {
  if (r.status === "COMPLETED" && r.validation.status === "VALIDATED") return "VALIDATED_MODEL_RESPONSE";
  return r.status === "EVIDENCE_ONLY" ? "EVIDENCE_ONLY_FALLBACK" : "NO_RESPONSE";
}

/** Every simulation the investigation ran, with the simulator's own (authoritative) outcome. */
export function simulationRecords(r: InvestigationResponse) {
  return r.tools.filter((t) => t.tool === "simulateRecoveryScenario").slice(0, 12).map((t) => {
    const items = r.evidence.filter((e) => e.invocationId === t.invocationId);
    const value = (metric: string) => items.find((e) => e.metric === metric)?.value ?? null;
    return {
      invocationId: t.invocationId,
      callStatus: t.status,
      scenario: clip(t.argumentSummary, 220),
      outcome: value("outcome.status"),
      extensionHours: value("deadline.extensionHours"),
      remainingShortfallConfirmed: value("aggregate.remainingShortfallConfirmed"),
      outstandingConditions: items.filter((e) => e.metric.startsWith("condition.")).map((e) => clip(e.value, 40)).slice(0, 6),
      requiredApprovals: items.filter((e) => e.metric.startsWith("approval.")).map((e) => clip(e.value, 60)).slice(0, 6),
    };
  });
}

/** The recovery options of a validated answer: what the model chose, beside the authoritative result. Empty for a fallback. */
export function optionRecords(r: InvestigationResponse) {
  if (checksApplyTo(r) !== "VALIDATED_MODEL_RESPONSE") return [];
  return r.recoveryOptions.slice(0, 8).map((o) => ({
    simulationRef: o.simulationRef,
    title: clip(o.title, 140),
    recommendation: o.recommendation,
    // True when the application added the card for a simulation the model did not discuss.
    addedByApplication: o.rationale === UNASSESSED_RATIONALE,
    authoritativeStatus: o.status,
    outstandingConditions: o.conditions.map((c) => c.code),
    requiredApprovals: o.approvals.map((a) => `${a.kind}:${a.code}`),
    uncertainties: o.uncertainties.map((u) => u.code),
  }));
}

/** Where and why a draft was rejected. */
export function problemRecords(r: InvestigationResponse) {
  return r.validation.problems.slice(0, 20).map((p) => ({ code: p.code, where: clip(p.where, 80), message: clip(p.message, 300) }));
}
