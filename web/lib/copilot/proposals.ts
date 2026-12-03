// Turns a proposal of a validated investigation into the proposal the backend previews.
//
// Everything is taken from the investigation record this server holds (its validated
// response and the evidence its own tool calls produced). Nothing comes from a browser, and
// a model's text reaches the backend only as the description that already passed validation.

import type { InvestigationResponse } from "./types";

export type ProposalBuild =
  | { ok: true; input: Record<string, unknown> }
  | { ok: false; code: string; message: string };

const MAX_EVIDENCE = 12;

/** A question is stored with the action as plain text; a leading formula character is neutralised. */
const storedQuestion = (question: string): string => {
  const text = question.slice(0, 480);
  return /^[=+\-@]/.test(text) ? `Question: ${text}` : text;
};

export function buildProposalInput(response: InvestigationResponse, proposalId: string): ProposalBuild {
  const refuse = (code: string, message: string): ProposalBuild => ({ ok: false, code, message });
  if (response.status !== "COMPLETED" || response.validation.status !== "VALIDATED") {
    return refuse("INVESTIGATION_NOT_VALIDATED", "Only a completed, validated investigation can lead to an action. Run the investigation again.");
  }
  if (response.scope !== "project" || !response.projectId) return refuse("NO_PROJECT", "An internal action is recorded for one project.");
  if (!response.store.consistent) return refuse("INVESTIGATION_STALE", "The data changed while the investigation ran. Run it again before preparing an action.");
  if (response.store.revision === null || !response.store.storeGeneration) return refuse("NO_STORE_CONTEXT", "The investigation has no store revision to bind an approval to. Run it again.");
  const proposal = response.proposals.find((p) => p.id === proposalId);
  if (!proposal) return refuse("UNKNOWN_PROPOSAL", "That proposal is not part of this investigation.");
  if (!proposal.approvable) return refuse("PROPOSAL_BLOCKED", proposal.blockedReason ?? "This proposal cannot be reviewed.");

  let scenario: Record<string, unknown> | null = null;
  let scenarioResult: Record<string, unknown> | null = null;
  if (proposal.simulationRef) {
    const option = response.recoveryOptions.find((o) => o.simulationRef === proposal.simulationRef);
    if (!option) return refuse("NO_SIMULATION", "The simulation this proposal rests on is not part of the validated result.");
    scenario = option.scenario;
    // The material outcome the operator is shown. The backend simulates again and compares.
    scenarioResult = {
      status: option.status,
      conditions: option.conditions.map((c) => c.code).sort(),
      remainingShortfallConfirmed: option.figures.remainingShortfallConfirmed,
      remainingShortfallConditional: option.figures.remainingShortfallConditional,
      costStatus: option.cost.status,
      totalCost: option.cost.totalCost,
      currency: option.cost.currency,
    };
  }
  const evidence = proposal.evidenceRefs
    .map((ref) => response.evidence.find((item) => item.ref === ref))
    .filter((item): item is NonNullable<typeof item> => Boolean(item))
    .slice(0, MAX_EVIDENCE)
    .map((item) => ({
      ref: item.ref, tool: item.tool, label: item.label.replace(/^[=+\-@]+/, "").slice(0, 200), value: item.value, unit: item.unit, observedAt: item.observedAt,
    }));
  if (evidence.length === 0) return refuse("NO_EVIDENCE", "The proposal has no evidence in this investigation.");

  return {
    ok: true,
    input: {
      projectId: response.projectId,
      actionType: proposal.actionType,
      description: proposal.description.replace(/^[=+\-@]+/, "").slice(0, 500),
      parameters: proposal.parameters,
      scenario,
      scenarioResult,
      evidence,
      investigation: { investigationId: response.investigationId, mode: response.mode === "openai" ? "OPENAI" : "MOCK", question: storedQuestion(response.question) },
      sourceRevision: response.store.revision,
      sourceGeneration: response.store.storeGeneration,
    },
  };
}
