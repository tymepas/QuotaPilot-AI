// The model-facing output contract after the two L01 live runs (4 December 2026).
//
// Field ownership: for a recovery option the model supplies the simulation it means
// (simulationRef), its stance and its reasoning. The simulation's status, outstanding conditions,
// required approvals, uncertainties and figures are authoritative and are taken by the application
// from that simulation. These tests show the contract as the provider receives it, that the
// authoritative fields come from the simulator (conditions and approvals kept apart), and that
// everything the validation rejected before is still rejected. No test reaches OpenAI.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LIMITS, baseDraft, finalText, functionCall, inProcessGateway, investigate, newBackend, scriptedModel, type AnyJson, type BackendHarness } from "../support/copilot-harness";
import { checksApplyTo, optionRecords, simulationRecords } from "../live/eval-record";
import { runInvestigation } from "../../web/lib/copilot/engine";
import type { InvestigationSession, StoredResult } from "../../web/lib/copilot/guard";
import { agentInstructions } from "../../web/lib/copilot/instructions";
import { buildProposalInput } from "../../web/lib/copilot/proposals";
import { EVIDENCE_REF_DESCRIPTION, RATIONALE_DESCRIPTION, RECOMMENDATION_DESCRIPTION, UNCERTAINTY_DESCRIPTION, draftSchema, type Draft } from "../../web/lib/copilot/types";

let h: BackendHarness;
beforeEach(() => { h = newBackend(); });
afterEach(() => { h.cleanup(); });

type Step = (session: InvestigationSession) => ReturnType<typeof finalText>[] | ReturnType<typeof functionCall>[];
const QUESTION = { scope: "project" as const, projectId: "QP-2602", question: "Can this project recover without extending the deadline?" };
const simulate = (scenario: AnyJson) => functionCall("simulateRecoveryScenario", { scenarioJson: JSON.stringify(scenario) });
const CONFIRMED_ONLY = { projectId: "QP-2602", actions: [{ type: "USE_COMMITMENT", commitmentId: "CM-2602-01" }] };
const simulations = (s: InvestigationSession): StoredResult[] => s.resultsOf("simulateRecoveryScenario");
const statusRef = (s: InvestigationSession) => s.evidence.find((e) => e.metric === "outcome.status")!.ref;
const finding = (s: InvestigationSession) => ({ title: "Simulation", statement: "A recovery scenario was simulated.", basis: "PROJECTION" as const, severity: "INFO" as const, evidenceRefs: [statusRef(s)], facts: [] });
/** A final answer with the given options (and any other draft fields). */
const answer = (options: (s: InvestigationSession) => AnyJson[], extra: (s: InvestigationSession) => Partial<Draft> = () => ({})): Step =>
  (s) => [finalText(JSON.stringify({ ...baseDraft({ findings: [finding(s)], ...extra(s) }), recoveryOptions: options(s) }))];
const run = (...steps: Step[]) => investigate(QUESTION, { model: scriptedModel(steps) });
const codes = (problems: Array<{ code: string }>) => problems.map((p) => p.code);

/** The extension candidate the backend itself proposes for QP-2602. */
const extensionScenario = (s: InvestigationSession): AnyJson => (s.resultsOf("getRecoveryOptions")[0].digest.candidates as AnyJson[]).find((c) => c.candidateId === "DEADLINE_EXTENSION")!.scenario;

describe("the contract the provider receives", () => {
  async function providerSchema(): Promise<AnyJson> {
    let body: AnyJson = {};
    const fakeFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      body = JSON.parse(String(init?.body ?? "{}"));
      return new Response(JSON.stringify({ error: { message: "simulated provider failure", type: "server_error", code: null } }), { status: 500, headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    await runInvestigation(QUESTION, { connect: async () => inProcessGateway(), config: { mode: "openai", model: "placeholder-model", apiKey: "placeholder-not-a-key" }, limits: LIMITS, providerFetch: fakeFetch });
    return body.text.format.schema as AnyJson;
  }

  it("a recovery option asks the model only for its reference, stance and reasoning, never for the simulator's result", async () => {
    const schema = await providerSchema();
    const option = schema.properties.recoveryOptions.items;
    expect(Object.keys(option.properties).sort()).toEqual(["rationale", "recommendation", "simulationRef", "title"]);
    expect(option.additionalProperties).toBe(false);
    for (const authoritative of ["status", "conditions", "approvals", "uncertainties", "figures", "cost", "budget"]) expect(option.properties).not.toHaveProperty(authoritative);
    expect(option.properties.recommendation.description).toBe(RECOMMENDATION_DESCRIPTION);
    expect(option.properties.rationale.description).toBe(RATIONALE_DESCRIPTION);
    expect(schema.properties.uncertainties.items.description).toBe(UNCERTAINTY_DESCRIPTION);
    // Evidence references are described as such wherever they are asked for, and are not invocations.
    expect(schema.properties.findings.items.properties.evidenceRefs.items.description).toBe(EVIDENCE_REF_DESCRIPTION);
    expect(schema.properties.findings.items.properties.facts.items.properties.evidenceRef.description).toBe(EVIDENCE_REF_DESCRIPTION);
    expect(schema.properties.proposedActions.items.properties.evidenceRefs.items.description).toBe(EVIDENCE_REF_DESCRIPTION);
    expect(EVIDENCE_REF_DESCRIPTION).toContain('Not an invocation such as "E3"');
    expect(RATIONALE_DESCRIPTION).toContain("Required approvals are not conditions");
  });

  it("the instructions separate invocation and evidence references, and conditions, approvals, uncertainties and recommendations", () => {
    const text = agentInstructions(LIMITS);
    expect(text).toContain("An INVOCATION reference names a whole tool call");
    expect(text).toContain("An EVIDENCE reference names one item of a result");
    expect(text).toMatch(/OUTSTANDING CONDITIONS[^]*REQUIRED EXTERNAL APPROVALS[^]*they are not conditions[^]*UNCERTAINTIES[^]*RECOMMENDATION/);
    expect(text).toContain("a scenario can need approvals while having no outstanding condition");
    expect(text).not.toContain("Repeat the simulation's own status and condition codes exactly");
  });

  it("a draft that still carries the simulator's fields is refused as malformed, not silently trimmed", () => {
    const old = baseDraft({});
    const withEcho = { ...old, recoveryOptions: [{ title: "Extend", simulationRef: "E2", status: "FEASIBLE_IF_APPROVED", conditions: ["CLIENT_APPROVAL"], recommendation: "RECOMMEND_CONDITIONAL", rationale: "Conditional." }] };
    const parsed = draftSchema.safeParse(withEcho);
    expect(parsed.success).toBe(false);
    expect(JSON.stringify(parsed.error?.issues)).toMatch(/status|conditions|unrecognized/i);
  });
});

describe("the application takes the result from the simulation", () => {
  it("a correctly referenced simulation produces the authoritative status, conditions, approvals, uncertainties and figures", async () => {
    const { response } = await run(
      () => [simulate(CONFIRMED_ONLY)],
      answer((s) => [{ title: "Use the confirmed commitment", simulationRef: simulations(s)[0].invocationId, recommendation: "NOT_RECOMMENDED", rationale: "The confirmed capacity still leaves a shortfall." }]),
    );
    expect(response).toMatchObject({ status: "COMPLETED", validation: { status: "VALIDATED" } });
    const direct = h.read("simulateRecoveryScenario", JSON.stringify(CONFIRMED_ONLY)).data;
    const option = response.recoveryOptions[0];
    expect(option.status).toBe(direct.outcome.status);
    expect(option.conditions.map((c) => c.code)).toEqual(direct.outcome.conditions.map((c: AnyJson) => c.code));
    expect(option.approvals.map((a) => `${a.kind}:${a.code}`)).toEqual(direct.approvals.map((a: AnyJson) => `${a.kind}:${a.code}`));
    expect(option.uncertainties.map((u) => u.code)).toEqual(direct.uncertainties.map((u: AnyJson) => u.code));
    expect(option.figures.remainingShortfallConfirmed).toBe(direct.aggregate.remainingShortfallConfirmed);
    expect(option.cost.totalCost).toBe(direct.cost.totalCost);
  });

  it("outstanding conditions and external approvals stay separate: empty conditions stay empty although approvals exist", async () => {
    const { response } = await run(
      () => [simulate(CONFIRMED_ONLY)],
      // Mentioning a required approval is fine; it is not a condition.
      answer((s) => [{ title: "Use the confirmed commitment", simulationRef: simulations(s)[0].invocationId, recommendation: "NOT_RECOMMENDED", rationale: "It needs commercial approval (COMMERCIAL:INCREMENTAL_COST) and still leaves a shortfall." }]),
    );
    expect(response.validation.status).toBe("VALIDATED");
    const option = response.recoveryOptions[0];
    expect(option.conditions).toEqual([]);
    expect(option.approvals.map((a) => `${a.kind}:${a.code}`)).toContain("COMMERCIAL:INCREMENTAL_COST");
  });

  it("the run-2 confusion, now in the explanation, is rejected: an approval presented as a condition the simulation does not have", async () => {
    const { response } = await run(
      () => [simulate(CONFIRMED_ONLY)],
      answer((s) => [{ title: "Use the confirmed commitment", simulationRef: simulations(s)[0].invocationId, recommendation: "NOT_RECOMMENDED", rationale: "Outstanding condition: BUDGET_CONFIRMATION for the incremental cost." }]),
    );
    expect(response).toMatchObject({ status: "EVIDENCE_ONLY", validation: { status: "REJECTED" }, recoveryOptions: [], proposals: [] });
    const problem = response.validation.problems.find((p) => p.code === "SIMULATION_MISMATCH");
    expect(problem?.message).toMatch(/names BUDGET_CONFIRMATION as a condition, but the outstanding conditions of simulation E\d+ are \[\]\. Required approvals and uncertainties are not conditions\./);
  });

  it("a conditional extension keeps both client approval and budget confirmation outstanding, with the approvals listed separately", async () => {
    const { response } = await run(
      () => [functionCall("getRecoveryOptions", { projectId: "QP-2602" })],
      (s) => [simulate(extensionScenario(s))],
      answer((s) => [{ title: "Hypothetical extension", simulationRef: simulations(s)[0].invocationId, recommendation: "RECOMMEND_CONDITIONAL", rationale: "Only if the client agrees to the hypothetical extension and the budget is confirmed." }]),
    );
    expect(response).toMatchObject({ status: "COMPLETED", validation: { status: "VALIDATED" } });
    const option = response.recoveryOptions[0];
    expect(option.status).toBe("FEASIBLE_IF_APPROVED");
    expect(option.conditions.map((c) => c.code)).toEqual(["CLIENT_APPROVAL", "BUDGET_CONFIRMATION"]);
    expect(option.approvals.map((a) => a.kind).sort()).toEqual(["CLIENT", "COMMERCIAL"]);
    expect(response.outstandingConditions.map((c) => c.code)).toEqual(["CLIENT_APPROVAL", "BUDGET_CONFIRMATION"]);
    expect(option.deadline.hypotheticalExtension).toBe(true);
  });
});

describe("everything rejected before is still rejected", () => {
  it.each([
    ["a fabricated invocation", () => "E9"],
    ["an evidence ref instead of an invocation", (s: InvestigationSession) => statusRef(s)],
    ["a successful call that is not a simulation", (s: InvestigationSession) => s.invocations.find((t) => t.tool === "getRecoveryOptions")!.invocationId],
    ["a simulation that failed", (s: InvestigationSession) => s.invocations.find((t) => t.tool === "simulateRecoveryScenario" && t.status !== "OK")!.invocationId],
  ])("%s is SIMULATION_NOT_FOUND", async (_label, ref) => {
    const { response } = await run(
      () => [functionCall("getRecoveryOptions", { projectId: "QP-2602" }), simulate({ projectId: "QP-2602", actions: [{ type: "USE_COMMITMENT", commitmentId: "CM-2602-99" }] }), simulate(CONFIRMED_ONLY)],
      answer((s) => [{ title: "Scenario", simulationRef: ref(s), recommendation: "NOT_RECOMMENDED", rationale: "It leaves a shortfall." }]),
    );
    expect(response).toMatchObject({ status: "EVIDENCE_ONLY", validation: { status: "REJECTED" }, recoveryOptions: [] });
    expect(codes(response.validation.problems)).toContain("SIMULATION_NOT_FOUND");
  });

  it("a simulation of another project is refused by the guard and cannot be referenced", async () => {
    const { response } = await run(
      () => [simulate({ projectId: "QP-2604", actions: [] })],
      (s) => [finalText(JSON.stringify(baseDraft({
        findings: [{ title: "Note", statement: "The project was reviewed.", basis: "RECORDED", severity: "INFO", evidenceRefs: [], facts: [] }],
        recoveryOptions: [{ title: "Other project", simulationRef: s.invocations[0].invocationId, recommendation: "CONSIDER", rationale: "A scenario." } as never],
      })))],
    );
    expect(response.tools[0].status).not.toBe("OK");
    expect(codes(response.validation.problems)).toContain("SIMULATION_NOT_FOUND");
    expect(response.recoveryOptions).toEqual([]);
  });

  it.each([
    ["an unconditional recommendation of a conditional result", "RECOMMEND", "Extend the deadline.", "UNCONDITIONAL_RECOMMENDATION"],
    ["an explanation that misstates the status", "RECOMMEND_CONDITIONAL", "The simulator calls this FEASIBLE.", "SIMULATION_MISMATCH"],
    ["an explanation that denies the conditions", "RECOMMEND_CONDITIONAL", "There are no outstanding conditions.", "SIMULATION_MISMATCH"],
    ["a claim that the client approved", "RECOMMEND_CONDITIONAL", "The client has approved the extension.", "UNSUPPORTED_CLAIM"],
  ])("%s is rejected", async (_label, recommendation, rationale, code) => {
    const { response } = await run(
      () => [functionCall("getRecoveryOptions", { projectId: "QP-2602" })],
      (s) => [simulate(extensionScenario(s))],
      answer((s) => [{ title: "Hypothetical extension", simulationRef: simulations(s)[0].invocationId, recommendation, rationale }]),
    );
    expect(response).toMatchObject({ status: "EVIDENCE_ONLY", validation: { status: "REJECTED" }, recoveryOptions: [], proposals: [] });
    expect(codes(response.validation.problems)).toContain(code);
  });

  it.each([
    ["says it closes the gap", "Using it closes the gap."],
    ["calls it feasible", "This scenario is feasible."],
  ])("an explanation of a scenario that does not close the gap which %s is rejected", async (_label, rationale) => {
    const { response } = await run(
      () => [simulate(CONFIRMED_ONLY)],
      answer((s) => [{ title: "Use the confirmed commitment", simulationRef: simulations(s)[0].invocationId, recommendation: "NOT_RECOMMENDED", rationale }]),
    );
    expect(response.validation.status).toBe("REJECTED");
    expect(response.validation.problems.find((p) => p.code === "SIMULATION_MISMATCH")?.message).toMatch(/closes the gap or is feasible; simulation E\d+ gives INFEASIBLE/);
  });

  it("an unsupported number in the explanation is rejected", async () => {
    const { response } = await run(
      () => [simulate(CONFIRMED_ONLY)],
      answer((s) => [{ title: "Use the confirmed commitment", simulationRef: simulations(s)[0].invocationId, recommendation: "NOT_RECOMMENDED", rationale: "It leaves 9999 completes short." }]),
    );
    expect(codes(response.validation.problems)).toContain("UNSUPPORTED_NUMBER");
  });

  it("a proposal whose description contradicts its simulation is rejected, and nothing from a rejected answer can be prepared for approval", async () => {
    const { response } = await run(
      () => [simulate(CONFIRMED_ONLY)],
      answer((s) => [{ title: "Use the confirmed commitment", simulationRef: simulations(s)[0].invocationId, recommendation: "NOT_RECOMMENDED", rationale: "It leaves a shortfall." }], (s) => ({
        proposedActions: [{ actionType: "REQUEST_BUDGET_APPROVAL", description: "The scenario is FEASIBLE: request the budget.", simulationRef: simulations(s)[0].invocationId, evidenceRefs: [statusRef(s)], vendorId: null, commitmentId: null, quotaCellId: null, completes: null }],
      })),
    );
    expect(response.validation.problems.find((p) => p.code === "SIMULATION_MISMATCH")?.where).toBe("proposedActions[0]");
    expect(response.proposals).toEqual([]);
    const forged = buildProposalInput({ ...response, proposals: [{ id: "proposal-1", actionType: "REQUEST_BUDGET_APPROVAL", actionTypeLabel: "Request budget approval", description: "Forged.", parameters: {}, simulationRef: null, evidenceRefs: [statusRef as never], approvable: true, blockedReason: null, externalDecision: null }] }, "proposal-1");
    expect(forged).toMatchObject({ ok: false, code: "INVESTIGATION_NOT_VALIDATED" });
  });
});

describe("mock and live share one response contract", () => {
  it("the deterministic mock and a scripted model produce the same option shape, both with the simulator's own result", async () => {
    const mock = await investigate(QUESTION);
    const scripted = await run(
      () => [simulate(CONFIRMED_ONLY)],
      answer((s) => [{ title: "Use the confirmed commitment", simulationRef: simulations(s)[0].invocationId, recommendation: "NOT_RECOMMENDED", rationale: "It leaves a shortfall." }]),
    );
    for (const r of [mock.response, scripted.response]) {
      expect(r).toMatchObject({ status: "COMPLETED", validation: { status: "VALIDATED" } });
      expect(r.recoveryOptions.length).toBeGreaterThan(0);
    }
    expect(Object.keys(mock.response).sort()).toEqual(Object.keys(scripted.response).sort());
    expect(Object.keys(mock.response.recoveryOptions[0]).sort()).toEqual(Object.keys(scripted.response.recoveryOptions[0]).sort());
    // In the mock run, every card's status and conditions are its simulation's own.
    const statusByInvocation = new Map(mock.response.evidence.filter((e) => e.metric === "outcome.status").map((e) => [e.invocationId, e.value]));
    for (const option of mock.response.recoveryOptions) {
      expect(option.status).toBe(statusByInvocation.get(option.simulationRef));
      const conditionCodes = mock.response.evidence.filter((e) => e.invocationId === option.simulationRef && e.metric.startsWith("condition.")).map((e) => e.value);
      expect(option.conditions.map((c) => c.code)).toEqual(conditionCodes);
    }
  });
});

describe("live evaluation evidence (recorded without a paid run)", () => {
  it("records each simulation's scenario and authoritative outcome, and says the checks apply to the validated answer", async () => {
    const { response } = await investigate(QUESTION);
    expect(checksApplyTo(response)).toBe("VALIDATED_MODEL_RESPONSE");
    const sims = simulationRecords(response);
    expect(sims.length).toBe(response.tools.filter((t) => t.tool === "simulateRecoveryScenario").length);
    for (const sim of sims) {
      expect(sim.invocationId).toMatch(/^E\d+$/);
      expect(sim.scenario).toMatch(/^QP-2602: /);
      expect(typeof sim.outcome).toBe("string");
    }
    const extension = sims.find((sim) => sim.extensionHours !== null && Number(sim.extensionHours) > 0);
    expect(extension?.outstandingConditions).toEqual(["CLIENT_APPROVAL", "BUDGET_CONFIRMATION"]);
    expect(extension?.requiredApprovals.some((a) => String(a).startsWith("CLIENT:"))).toBe(true);
    const options = optionRecords(response);
    expect(options.length).toBe(response.recoveryOptions.length);
    expect(options.every((o) => sims.some((sim) => sim.invocationId === o.simulationRef))).toBe(true);
    // Nothing secret or local: no key, grant or path.
    const text = JSON.stringify({ sims, options });
    expect(text).not.toMatch(/placeholder-not-a-key|grant|BEGIN [A-Z ]*PRIVATE KEY|[A-Z]:\\\\/);
    expect(text).not.toContain(h.dir.replaceAll("\\", "\\\\"));
  });

  it("marks a rejected answer as an evidence-only fallback and records no model options", async () => {
    const { response } = await run(
      () => [simulate(CONFIRMED_ONLY)],
      answer(() => [{ title: "Invented", simulationRef: "E9", recommendation: "NOT_RECOMMENDED", rationale: "It leaves a shortfall." }]),
    );
    expect(checksApplyTo(response)).toBe("EVIDENCE_ONLY_FALLBACK");
    expect(optionRecords(response)).toEqual([]);
    expect(simulationRecords(response)).toHaveLength(1);
  });
});
