import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import recovery from '../src/recovery.js';
import serviceModule from '../index.js';
import { ENV_KEYS, freshSeed, REFERENCE_MS } from './helpers/harness.js';

const { FieldworkService } = serviceModule;
const NOW = REFERENCE_MS;
const projectOf = (ds, id) => ds.projects.find((p) => p.projectId === id);

/** Validates and simulates a scenario on a fresh copy of the seed. Throws if the scenario is refused. */
function sim(scenario, ds = freshSeed(), now = NOW) {
  const { scenario: parsed, errors } = recovery.parseScenario(scenario, ds);
  if (errors.length > 0) throw new Error(JSON.stringify(errors));
  return recovery.simulate(ds, parsed, now);
}
const errorsOf = (scenario, ds = freshSeed()) => recovery.parseScenario(scenario, ds).errors.map((e) => [e.field, e.code]);
const commitmentOf = (commitmentId, completes) => ({ type: 'USE_COMMITMENT', commitmentId, ...(completes === undefined ? {} : { completes }) });
const issueCodes = (r) => r.issues.map((i) => i.code);
const uncertaintyCodes = (r) => r.uncertainties.map((u) => u.code);

describe('scenario input is strict', () => {
  it('refuses unknown fields by name, at the top level and in actions', () => {
    expect(errorsOf({ projectId: 'QP-2602', budget: 10, actions: [{ type: 'EXTEND_DEADLINE', hours: 24, days: 1 }] })).toEqual([
      ['budget', 'UNKNOWN_FIELD'], ['actions[0].days', 'UNKNOWN_FIELD'],
    ]);
  });

  it('refuses negative, fractional and zero counts, and non-relaxations', () => {
    expect(errorsOf({ projectId: 'QP-2602', actions: [commitmentOf('CM-2602-01', -1)] })).toEqual([['actions[0].completes', 'OUT_OF_RANGE']]);
    expect(errorsOf({ projectId: 'QP-2602', actions: [commitmentOf('CM-2602-01', 1.5)] })).toEqual([['actions[0].completes', 'INVALID_INTEGER']]);
    expect(errorsOf({ projectId: 'QP-2602', actions: [{ type: 'REQUEST_ADDITIONAL', vendorId: 'VN-101', completes: 0 }] })).toEqual([['actions[0].completes', 'OUT_OF_RANGE']]);
    expect(errorsOf({ projectId: 'QP-2604', actions: [{ type: 'RELAX_QUOTA', cellId: 'A55P', newTarget: 240 }] })).toEqual([['actions[0].newTarget', 'NOT_A_RELAXATION']]);
    expect(errorsOf({ projectId: 'QP-2604', actions: [{ type: 'RELAX_QUOTA', cellId: 'METRO', newTarget: 600 }] })).toEqual([['actions[0].cellId', 'SOFT_TARGET']]);
    expect(errorsOf({ projectId: 'QP-2602', actions: [{ type: 'EXTEND_DEADLINE', hours: 337 }] })).toEqual([['actions[0].hours', 'OUT_OF_RANGE']]);
  });

  it('counts a commitment at most once, and only for its own project', () => {
    expect(errorsOf({ projectId: 'QP-2602', actions: [commitmentOf('CM-2602-01'), commitmentOf('CM-2602-01')] })).toEqual([['actions[1].commitmentId', 'DUPLICATE_COMMITMENT']]);
    expect(errorsOf({ projectId: 'QP-2602', actions: [commitmentOf('CM-2604-01')] })).toEqual([['actions[0].commitmentId', 'OTHER_PROJECT']]);
    expect(errorsOf({ projectId: 'QP-2602', actions: [commitmentOf('CM-0000-01')] })).toEqual([['actions[0].commitmentId', 'NOT_FOUND']]);
  });

  it('evaluates only vendors represented in the data, and quota cells of the project', () => {
    expect(errorsOf({ projectId: 'QP-2602', actions: [{ type: 'REQUEST_ADDITIONAL', vendorId: 'VN-999', completes: 10 }] })).toEqual([['actions[0].vendorId', 'UNKNOWN_VENDOR']]);
    expect(errorsOf({ projectId: 'QP-2604', actions: [{ type: 'REQUEST_ADDITIONAL', vendorId: 'VN-102', completes: 10, quotaCellId: 'A65P' }] })).toEqual([['actions[0].quotaCellId', 'UNKNOWN_QUOTA_CELL']]);
    expect(errorsOf({ projectId: 'QP-2602', availableBudget: 100, actions: [] })).toEqual([['budgetCurrency', 'REQUIRED']]);
    expect(errorsOf({ projectId: 'QP-2602', actions: [{ type: 'EXTEND_DEADLINE', hours: 24 }, { type: 'EXTEND_DEADLINE', hours: 48 }] })).toEqual([['actions[1].type', 'DUPLICATE_EXTENSION']]);
  });
});

describe('baseline and confirmed, conditional and uncounted capacity', () => {
  it('the baseline alone leaves QP-2602 231 short', () => {
    const r = sim({ projectId: 'QP-2602', actions: [] });
    expect(r.aggregate).toMatchObject({ status: 'SHORTFALL_REMAINS', targetSample: 800, netValidCompletes: 475, baselineProjectedNet: 569, baselineShortfall: 231, confirmedAdditional: 0 });
    expect(r.outcome).toMatchObject({ status: 'INFEASIBLE', constraintsSatisfied: true });
    expect(r).toMatchObject({ simulationOnly: true, appliedChanges: [], notice: 'Simulation only. No operational changes have been applied.' });
  });

  it('adds a confirmed commitment as confirmed and an unconfirmed one only to the conditional figure', () => {
    const r = sim({ projectId: 'QP-2602', actions: [commitmentOf('CM-2602-01'), commitmentOf('CM-2602-02')] });
    expect(r.contributions.map((c) => [c.commitmentId, c.tier, c.counted, c.incrementality])).toEqual([
      ['CM-2602-01', 'CONFIRMED', 120, 'INCREMENTAL'], ['CM-2602-02', 'CONDITIONAL', 80, 'INCREMENTAL'],
    ]);
    expect(r.aggregate).toMatchObject({ confirmedAdditional: 120, conditionalAdditional: 200, scenarioProjectedNetConfirmed: 689, scenarioProjectedNetConditional: 769, remainingShortfallConfirmed: 111, remainingShortfallConditional: 31 });
    expect(r.outcome).toMatchObject({ status: 'INFEASIBLE', reasons: ['The total remains 31 short even with every counted addition.'] });
    expect(r.approvals.map((a) => a.code)).toEqual(['INCREMENTAL_COST', 'CONFIRM_CAPACITY']);
  });

  it('counts unknown capacity as nothing, not as confirmed', () => {
    const r = sim({ projectId: 'QP-2602', actions: [commitmentOf('CM-2602-03')] });
    expect(r.contributions[0]).toMatchObject({ commitmentStatus: 'UNKNOWN', recordedCapacity: null, counted: 0, tier: 'NOT_COUNTED' });
    expect(issueCodes(r)).toEqual(['CAPACITY_UNKNOWN']);
    expect(r.issues[0].blocking).toBe(false);
    expect(r.aggregate.confirmedAdditional).toBe(0);
  });

  it('refuses to count a declined commitment, and flags requests above the recorded capacity', () => {
    const ds = freshSeed();
    ds.commitments.find((c) => c.commitmentId === 'CM-2602-02').status = 'DECLINED';
    const declined = sim({ projectId: 'QP-2602', actions: [commitmentOf('CM-2602-02')] }, ds);
    expect(declined.outcome.status).toBe('CONSTRAINT_VIOLATION');
    expect(declined.contributions[0]).toMatchObject({ counted: 0, tier: 'NOT_COUNTED' });
    const over = sim({ projectId: 'QP-2602', actions: [commitmentOf('CM-2602-01', 150)] });
    expect(over.issues).toEqual([expect.objectContaining({ code: 'CAPACITY_EXCEEDED', blocking: true, details: { commitmentId: 'CM-2602-01', requested: 150, recordedCapacity: 120, excess: 30 } })]);
    expect(over.contributions[0].counted).toBe(120);
    expect(over.outcome).toMatchObject({ status: 'CONSTRAINT_VIOLATION', delivery: 'INFEASIBLE', constraintsSatisfied: false });
  });

  it('treats a confirmed commitment without a delivery date as conditional', () => {
    const ds = freshSeed();
    ds.commitments.find((c) => c.commitmentId === 'CM-2602-01').deliverBy = null;
    const r = sim({ projectId: 'QP-2602', actions: [commitmentOf('CM-2602-01')] }, ds);
    expect(r.contributions[0]).toMatchObject({ commitmentStatus: 'CONFIRMED', tier: 'CONDITIONAL' });
    expect(r.aggregate).toMatchObject({ confirmedAdditional: 0, conditionalAdditional: 120 });
    expect(uncertaintyCodes(r)).toContain('TIMING_NOT_STATED');
  });

  it('does not count capacity delivered after the scenario deadline, and counts it within a hypothetical extension only', () => {
    const ds = freshSeed();
    ds.commitments.find((c) => c.commitmentId === 'CM-2602-01').deliverBy = '2026-12-06T12:00:00Z';
    const late = sim({ projectId: 'QP-2602', actions: [commitmentOf('CM-2602-01')] }, ds);
    expect(late.contributions[0]).toMatchObject({ counted: 0, tier: 'NOT_COUNTED' });
    expect(issueCodes(late)).toEqual(['DELIVERY_AFTER_DEADLINE']);
    const extended = sim({ projectId: 'QP-2602', actions: [commitmentOf('CM-2602-01'), { type: 'EXTEND_DEADLINE', hours: 48 }] }, ds);
    expect(extended.contributions[0]).toMatchObject({ counted: 120, tier: 'CONFIRMED', requiresExtension: true });
    expect(extended.outcome.hypothetical).toBe(true);
  });
});

describe('quota cells and overlapping capacity', () => {
  it('applies quota-cell capacity to its cell and to the total, and checks the hard cell separately', () => {
    const base = sim({ projectId: 'QP-2604', actions: [] });
    expect(base.aggregate.status).toBe('BASELINE_SUFFICIENT');
    expect(base.quota.cells.find((c) => c.cellId === 'A55P')).toMatchObject({ validCompletes: 102, observedPerDay: 16.7, baselineProjected: 191, baselineShortfall: 49, status: 'SHORTFALL_REMAINS' });
    expect(base.outcome.status).toBe('INFEASIBLE');
    const r = sim({ projectId: 'QP-2604', actions: [commitmentOf('CM-2604-01')] });
    expect(r.quota.cells.find((c) => c.cellId === 'A55P')).toMatchObject({ confirmedAdditional: 60, remainingShortfallConfirmed: 0, status: 'COVERED_BY_CONFIRMED' });
    // Delivery is covered, but with no budget given the cost is unresolved: not labelled fully feasible.
    expect(r.outcome).toMatchObject({ status: 'FEASIBLE_PENDING_BUDGET', delivery: 'FEASIBLE_PENDING_BUDGET', hypothetical: false });
    expect(r.cost).toMatchObject({ status: 'KNOWN', currency: 'INR', totalCost: 8400 });
    const funded = sim({ projectId: 'QP-2604', availableBudget: 9000, budgetCurrency: 'INR', actions: [commitmentOf('CM-2604-01')] });
    expect(funded.outcome).toMatchObject({ status: 'FEASIBLE', delivery: 'FEASIBLE' });
    expect(funded.budget).toMatchObject({ status: 'WITHIN_BUDGET', remaining: 600 });
  });

  it('never applies project-level capacity to a quota cell', () => {
    const r = sim({ projectId: 'QP-2604', actions: [{ type: 'REQUEST_ADDITIONAL', vendorId: 'VN-102', completes: 100 }] });
    expect(r.quota.cells.find((c) => c.cellId === 'A55P')).toMatchObject({ confirmedAdditional: 0, conditionalAdditional: 0, status: 'SHORTFALL_REMAINS', projectLevelCapacityApplied: false });
    expect(uncertaintyCodes(r)).toEqual(expect.arrayContaining(['PROJECT_CAPACITY_NOT_APPLIED_TO_CELLS', 'INCREMENTALITY_UNVERIFIED']));
  });

  it('does not add project-level and cell-level capacity of one vendor in the confirmed figure', () => {
    const ds = freshSeed();
    ds.commitments.push({ ...ds.commitments.find((c) => c.commitmentId === 'CM-2604-01'), commitmentId: 'CM-2604-03', quotaCellId: null, additionalValidCompletes: 90 });
    const r = sim({ projectId: 'QP-2604', actions: [commitmentOf('CM-2604-01'), commitmentOf('CM-2604-03')] }, ds);
    expect(r.aggregate).toMatchObject({ confirmedAdditional: 90, conditionalAdditional: 150 });
    expect(uncertaintyCodes(r)).toContain('OVERLAP_UNCERTAIN');
  });

  it('keeps a quota relaxation hypothetical and reports the current specification too', () => {
    const r = sim({ projectId: 'QP-2604', actions: [{ type: 'RELAX_QUOTA', cellId: 'A55P', newTarget: 190 }] });
    expect(r.quota.cells.find((c) => c.cellId === 'A55P')).toMatchObject({ target: 240, effectiveTarget: 190, relaxed: true, status: 'BASELINE_SUFFICIENT' });
    expect(r.outcome).toMatchObject({ status: 'FEASIBLE_IF_APPROVED', hypothetical: true });
    expect(r.quota.currentSpecification).toMatchObject({ met: false });
    expect(r.aggregate.projectTargetUnchanged).toBe(true);
    expect(r.approvals.map((a) => a.code)).toEqual(['QUOTA_RELAXATION']);
    expect(uncertaintyCodes(r)).toContain('PARTITION_NO_LONGER_RECONCILES');
  });

  it('does not infer joint feasibility of hard marginal groups from marginal counts', () => {
    const ds = freshSeed();
    const project = projectOf(ds, 'QP-2604');
    project.quotaGroups.find((g) => g.groupId === 'metro').cells[0].enforcement = 'HARD';
    const r = sim({ projectId: 'QP-2604', actions: [commitmentOf('CM-2604-01')] }, ds);
    expect(uncertaintyCodes(r)).toContain('JOINT_QUOTA_FEASIBILITY_NOT_ESTABLISHED');
    expect(r.outcome.delivery).not.toBe('FEASIBLE');
  });
});

describe('capacity from different vendors (Phase 4)', () => {
  const DISTINCT = /added together on the assumption that their completes are distinct respondents; the recorded data does not establish respondent uniqueness across vendors/;

  it('states the distinct-respondent assumption whenever counted capacity comes from more than one vendor', () => {
    const r = sim({ projectId: 'QP-2602', actions: [commitmentOf('CM-2602-01'), commitmentOf('CM-2602-02')] });
    expect(new Set(r.contributions.filter((c) => c.counted > 0).map((c) => c.vendorId)).size).toBe(2);
    const stated = r.assumptions.filter((a) => DISTINCT.test(a));
    expect(stated).toHaveLength(1);
    for (const name of new Set(r.contributions.map((c) => c.vendorName))) expect(stated[0]).toContain(name);
  });

  it('does not state it for one vendor or for no added capacity, and it is an assumption, not an uncertainty code', () => {
    const one = sim({ projectId: 'QP-2602', actions: [commitmentOf('CM-2602-01')] });
    const none = sim({ projectId: 'QP-2602', actions: [] });
    expect(one.assumptions.some((a) => DISTINCT.test(a))).toBe(false);
    expect(none.assumptions.some((a) => DISTINCT.test(a))).toBe(false);
    // Stating it adds no uncertainty code, so outcomes, conditions and copilot stances are unchanged by it.
    const two = sim({ projectId: 'QP-2602', actions: [commitmentOf('CM-2602-01'), commitmentOf('CM-2602-02')] });
    expect(two.uncertainties.some((u) => DISTINCT.test(u.message))).toBe(false);
  });
});

describe('cost and budget', () => {
  it('costs valid completes at a valid-complete CPI, and converts a gross-complete CPI only through the stated rejection rate', () => {
    const r = sim({ projectId: 'QP-2602', actions: [commitmentOf('CM-2602-01'), commitmentOf('CM-2602-02')] });
    expect(r.contributions[0].cost).toEqual({ status: 'KNOWN', cost: 492, currency: 'EUR', grossCompletesNeeded: null, reason: null });
    expect(r.contributions[1].cost).toMatchObject({ status: 'KNOWN', cost: 386.4, grossCompletesNeeded: 84, rejectionAssumption: { vendorId: 'VN-103', ratePct: 3.9, observationId: 'VO-00012' } });
    expect(r.cost).toMatchObject({ status: 'KNOWN', currency: 'EUR', totalCost: 878.4, confirmedTierCost: 492 });
    expect(r.assumptions.join(' ')).toMatch(/costed as 84 gross completes, assuming its observed rejection rate on this project \(3.9%/);
  });

  it('leaves the cost unknown without a declared basis, a CPI or a rejection assumption: never zero', () => {
    const ds = freshSeed();
    ds.commitments.find((c) => c.commitmentId === 'CM-2602-01').cpiBasis = null;
    const undeclared = sim({ projectId: 'QP-2602', actions: [commitmentOf('CM-2602-01')] }, ds);
    expect(undeclared.cost).toMatchObject({ status: 'UNKNOWN', totalCost: null });
    expect(undeclared.contributions[0].cost.reason).toBe('CPI_BASIS_NOT_DECLARED');
    const noCpi = sim({ projectId: 'QP-2602', actions: [{ type: 'REQUEST_ADDITIONAL', vendorId: 'VN-101', completes: 30 }] });
    expect(noCpi.contributions[0].cost).toMatchObject({ status: 'UNKNOWN', reason: 'CPI_NOT_KNOWN' });
    // A new supplier has no rejection history on this project, so a gross-complete CPI cannot be converted.
    const gross = sim({ projectId: 'QP-2602', actions: [{ type: 'REQUEST_ADDITIONAL', vendorId: 'VN-102', completes: 30, cpi: 4, currency: 'EUR', cpiBasis: 'GROSS_COMPLETE' }] });
    expect(gross.contributions[0].cost).toMatchObject({ status: 'UNKNOWN', reason: 'REJECTION_ASSUMPTION_UNAVAILABLE' });
    expect(gross.approvals.map((a) => a.code)).toContain('ADD_SUPPLIER');
  });

  it('reports a partial cost as a lower bound and does not add costs in different currencies', () => {
    const partial = sim({ projectId: 'QP-2602', actions: [commitmentOf('CM-2602-01'), { type: 'REQUEST_ADDITIONAL', vendorId: 'VN-101', completes: 30 }] });
    expect(partial.cost).toMatchObject({ status: 'PARTIAL', totalCost: null, knownSubtotal: 492 });
    const mixed = sim({ projectId: 'QP-2602', actions: [commitmentOf('CM-2602-01'), { type: 'REQUEST_ADDITIONAL', vendorId: 'VN-101', completes: 30, cpi: 3, currency: 'GBP', cpiBasis: 'VALID_COMPLETE' }] });
    expect(mixed.cost).toMatchObject({ status: 'MIXED_CURRENCY', totalCost: null, byCurrency: [{ currency: 'EUR', knownCost: 492 }, { currency: 'GBP', knownCost: 90 }] });
  });

  it('checks the budget: within, over, unknown, partial-but-already-over and in another currency', () => {
    const scenario = (extra) => ({ projectId: 'QP-2602', actions: [commitmentOf('CM-2602-01')], ...extra });
    expect(sim(scenario({ availableBudget: 600, budgetCurrency: 'EUR' })).budget).toMatchObject({ status: 'WITHIN_BUDGET', remaining: 108 });
    const over = sim(scenario({ availableBudget: 400, budgetCurrency: 'EUR' }));
    expect(over.budget).toMatchObject({ status: 'OVER_BUDGET', overBy: 92, remaining: -92 });
    expect(over.outcome.status).toBe('CONSTRAINT_VIOLATION');
    expect(sim(scenario({})).budget).toMatchObject({ status: 'NOT_PROVIDED', available: null });
    const partialOver = sim({ projectId: 'QP-2602', availableBudget: 300, budgetCurrency: 'EUR', actions: [commitmentOf('CM-2602-01'), { type: 'REQUEST_ADDITIONAL', vendorId: 'VN-101', completes: 30 }] });
    expect(partialOver.budget).toMatchObject({ status: 'OVER_BUDGET', overBy: 192 });
    const partialUnknown = sim({ projectId: 'QP-2602', availableBudget: 900, budgetCurrency: 'EUR', actions: [commitmentOf('CM-2602-01'), { type: 'REQUEST_ADDITIONAL', vendorId: 'VN-101', completes: 30 }] });
    expect(partialUnknown.budget.status).toBe('NOT_ASSESSABLE');
    const currency = sim(scenario({ availableBudget: 900, budgetCurrency: 'GBP' }));
    expect(currency.budget.status).toBe('NOT_ASSESSABLE');
    expect(issueCodes(currency)).toEqual(['BUDGET_CURRENCY_MISMATCH']);
  });
});

describe('deadlines, approvals and outcomes', () => {
  it('evaluates a hypothetical extension that needs client approval and names the client delivery date', () => {
    const r = sim({ projectId: 'QP-2602', actions: [commitmentOf('CM-2602-01'), { type: 'EXTEND_DEADLINE', hours: 72 }] });
    expect(r.deadline).toMatchObject({ originalDeadlineAt: '2026-12-05T17:00:00Z', scenarioDeadlineAt: '2026-12-08T17:00:00Z', extensionHours: 72, hypotheticalExtension: true, extensionBeyondClientDelivery: false });
    expect(r.aggregate).toMatchObject({ baselineProjectedNet: 690, scenarioProjectedNetConfirmed: 810, status: 'COVERED_BY_CONFIRMED' });
    expect(r.outcome).toMatchObject({ status: 'FEASIBLE_IF_APPROVED', delivery: 'FEASIBLE_IF_APPROVED' });
    expect(r.approvals.map((a) => [a.kind, a.code])).toEqual([['COMMERCIAL', 'INCREMENTAL_COST'], ['CLIENT', 'DEADLINE_EXTENSION']]);
    const beyond = sim({ projectId: 'QP-2602', actions: [{ type: 'EXTEND_DEADLINE', hours: 120 }] });
    expect(issueCodes(beyond)).toEqual(['EXTENSION_BEYOND_CLIENT_DELIVERY']);
  });

  it('is indeterminate when the baseline cannot be projected, and not applicable once fieldwork is closed', () => {
    const stale = sim({ projectId: 'QP-2606', actions: [{ type: 'REQUEST_ADDITIONAL', vendorId: 'VN-101', completes: 300 }] });
    expect(stale.outcome.status).toBe('INDETERMINATE');
    expect(stale.aggregate).toMatchObject({ status: 'INDETERMINATE', baselineProjectedNet: null, scenarioProjectedNetConditional: null });
    expect(issueCodes(stale)).toContain('BASELINE_UNAVAILABLE');
    expect(sim({ projectId: 'QP-2607', actions: [] }).outcome.status).toBe('INDETERMINATE');
    expect(sim({ projectId: 'QP-2608', actions: [] }).outcome).toMatchObject({ status: 'NOT_APPLICABLE' });
  });

  it('is deterministic: the same data, clock and scenario give the same result', () => {
    const scenario = { projectId: 'QP-2602', availableBudget: 700, budgetCurrency: 'EUR', actions: [commitmentOf('CM-2602-02'), commitmentOf('CM-2602-01'), { type: 'EXTEND_DEADLINE', hours: 24 }] };
    expect(sim(scenario)).toEqual(sim(scenario));
  });

  it('cites its evidence: snapshots, commitments and quota observations', () => {
    const r = sim({ projectId: 'QP-2604', actions: [commitmentOf('CM-2604-01')] });
    expect(r.evidence).toMatchObject({ latestSnapshotId: 'QP-2604-S06', paceFromSnapshotId: 'QP-2604-S03', paceToSnapshotId: 'QP-2604-S06', commitmentIds: ['CM-2604-01'] });
    expect(r.evidence.quotaObservationIds).toHaveLength(3);
  });
});

describe('capacity basis: confirmation and incrementality are separate facts', () => {
  const datasetModel = () => import('../src/model.js');

  it('adds confirmed INCREMENTAL capacity to the confirmed projection', () => {
    const r = sim({ projectId: 'QP-2602', actions: [commitmentOf('CM-2602-01')] });
    expect(r.contributions[0]).toMatchObject({ commitmentStatus: 'CONFIRMED', incrementality: 'INCREMENTAL', capacityBasisDeclared: true, tier: 'CONFIRMED', counted: 120 });
    expect(r.aggregate).toMatchObject({ baselineProjectedNet: 569, confirmedAdditional: 120, scenarioProjectedNetConfirmed: 689 });
    expect(uncertaintyCodes(r)).not.toContain('INCREMENTALITY_UNKNOWN');
  });

  it('never adds confirmed capacity that is already part of normal delivery: the baseline already projects it', () => {
    const r = sim({ projectId: 'QP-2605', actions: [commitmentOf('CM-2605-01', 40)] });
    expect(r.contributions[0]).toMatchObject({ commitmentStatus: 'CONFIRMED', incrementality: 'INCLUDED_IN_BASELINE', tier: 'NOT_COUNTED', counted: 0, requiresExtension: false });
    expect(r.aggregate).toMatchObject({ baselineProjectedNet: 593, confirmedAdditional: 0, conditionalAdditional: 0, scenarioProjectedNetConfirmed: 593, scenarioProjectedNetConditional: 593 });
    expect(r.issues).toEqual([expect.objectContaining({ code: 'CAPACITY_ALREADY_IN_BASELINE', blocking: false })]);
    expect(r.cost.status).toBe('NONE');
    const o = recovery.buildRecoveryOptions(freshSeed(), projectOf(freshSeed(), 'QP-2605'), NOW);
    expect(o.commitments).toEqual([expect.objectContaining({ commitmentId: 'CM-2605-01', status: 'CONFIRMED', capacityBasis: 'INCLUDED_IN_BASELINE', eligibility: 'NOT_COUNTABLE' })]);
    expect(o.candidates.map((c) => c.candidateId)).toEqual(['BASELINE', 'ESCALATION_REQUIRED']);
  });

  it('counts confirmed capacity of UNKNOWN incrementality only as a conditional assumption, declared or not declared', () => {
    for (const basis of ['UNKNOWN', undefined, null]) {
      const ds = freshSeed();
      const c = ds.commitments.find((x) => x.commitmentId === 'CM-2602-01');
      if (basis === undefined) delete c.capacityBasis; else c.capacityBasis = basis;
      const r = sim({ projectId: 'QP-2602', actions: [commitmentOf('CM-2602-01')] }, ds);
      expect(r.contributions[0], String(basis)).toMatchObject({ commitmentStatus: 'CONFIRMED', incrementality: 'UNKNOWN', capacityBasisDeclared: basis === 'UNKNOWN', tier: 'CONDITIONAL', counted: 120 });
      expect(r.aggregate).toMatchObject({ confirmedAdditional: 0, conditionalAdditional: 120, scenarioProjectedNetConfirmed: 569, scenarioProjectedNetConditional: 689 });
      expect(uncertaintyCodes(r)).toContain('INCREMENTALITY_UNKNOWN');
      const o = recovery.buildRecoveryOptions(ds, projectOf(ds, 'QP-2602'), NOW);
      expect(o.commitments.find((x) => x.commitmentId === 'CM-2602-01').eligibility).toBe('CONDITIONAL');
      expect(o.candidates.map((x) => x.candidateId)).not.toContain('CONFIRMED_CAPACITY');
    }
  });

  it('keeps unconfirmed INCREMENTAL capacity conditional', () => {
    const r = sim({ projectId: 'QP-2602', actions: [commitmentOf('CM-2602-02')] });
    expect(r.contributions[0]).toMatchObject({ commitmentStatus: 'UNCONFIRMED', incrementality: 'INCREMENTAL', tier: 'CONDITIONAL', counted: 80 });
    expect(r.aggregate).toMatchObject({ confirmedAdditional: 0, conditionalAdditional: 80 });
  });

  it('prevents double counting: baseline-included and incremental capacity of one vendor, overlapping cell capacity, and a commitment used twice', () => {
    const ds = freshSeed();
    ds.commitments.push({ ...ds.commitments.find((x) => x.commitmentId === 'CM-2605-01'), commitmentId: 'CM-2605-02', additionalValidCompletes: 30, capacityBasis: 'INCREMENTAL' });
    const mixed = sim({ projectId: 'QP-2605', actions: [commitmentOf('CM-2605-01'), commitmentOf('CM-2605-02')] }, ds);
    expect(mixed.contributions.map((c) => [c.commitmentId, c.tier, c.counted])).toEqual([['CM-2605-01', 'NOT_COUNTED', 0], ['CM-2605-02', 'CONFIRMED', 30]]);
    expect(mixed.aggregate).toMatchObject({ confirmedAdditional: 30, conditionalAdditional: 30, scenarioProjectedNetConfirmed: 623 });
    expect(errorsOf({ projectId: 'QP-2605', actions: [commitmentOf('CM-2605-01'), commitmentOf('CM-2605-01')] })).toEqual([['actions[1].commitmentId', 'DUPLICATE_COMMITMENT']]);
    const overlap = freshSeed();
    overlap.commitments.push({ ...overlap.commitments.find((x) => x.commitmentId === 'CM-2604-01'), commitmentId: 'CM-2604-03', quotaCellId: null, additionalValidCompletes: 90 });
    expect(sim({ projectId: 'QP-2604', actions: [commitmentOf('CM-2604-01'), commitmentOf('CM-2604-03')] }, overlap).aggregate).toMatchObject({ confirmedAdditional: 90, conditionalAdditional: 150 });
  });

  it('reads stored commitments without the field as valid and not incremental (backward compatible), and validates the field', async () => {
    const { validateDataset, normaliseCommitmentInput } = await datasetModel();
    const ds = freshSeed();
    for (const c of ds.commitments) delete c.capacityBasis;
    expect(validateDataset(ds)).toEqual([]);
    ds.commitments[0].capacityBasis = 'SOMETIMES';
    expect(validateDataset(ds)).toEqual(['commitment CM-2602-01: unknown capacityBasis']);
    const base = { commitmentId: 'CM-1', vendorId: 'VN-101', projectId: 'QP-2602', additionalValidCompletes: 10, status: 'CONFIRMED', updatedAt: '2026-12-03T07:00:00Z' };
    expect(normaliseCommitmentInput({ ...base, capacityBasis: 'included_in_baseline' }).commitment.capacityBasis).toBe('INCLUDED_IN_BASELINE');
    expect(normaliseCommitmentInput(base).commitment.capacityBasis).toBeNull();
    expect(normaliseCommitmentInput({ ...base, capacityBasis: 'EXTRA' }).errors).toEqual([expect.objectContaining({ field: 'capacityBasis', code: 'INVALID_OPTION' })]);
  });
});

describe('feasibility is never claimed with an unresolved constraint', () => {
  it('a covered plan is fully feasible only when its incremental cost fits a stated budget', () => {
    const scenario = (extra) => ({ projectId: 'QP-2604', actions: [commitmentOf('CM-2604-01')], ...extra });
    expect(sim(scenario({})).outcome.status).toBe('FEASIBLE_PENDING_BUDGET');
    expect(sim(scenario({ availableBudget: 9000, budgetCurrency: 'INR' })).outcome.status).toBe('FEASIBLE');
    expect(sim(scenario({ availableBudget: 8000, budgetCurrency: 'INR' })).outcome.status).toBe('CONSTRAINT_VIOLATION');
    const ds = freshSeed();
    ds.commitments.find((x) => x.commitmentId === 'CM-2604-01').cpiBasis = null;
    const unknownCost = sim(scenario({ availableBudget: 9000, budgetCurrency: 'INR' }), ds);
    expect(unknownCost.outcome.status).toBe('FEASIBLE_PENDING_BUDGET');
    expect(unknownCost.outcome.reasons.join(' ')).toMatch(/not fully known/);
    // A plan with no incremental cost needs no budget.
    expect(sim({ projectId: 'QP-2601', actions: [] }).outcome.status).toBe('FEASIBLE');
  });

  it('the total target alone never makes a plan feasible while a hard cell is short or unknown', () => {
    expect(sim({ projectId: 'QP-2604', actions: [] })).toMatchObject({ aggregate: { status: 'BASELINE_SUFFICIENT' }, quota: { status: 'SHORTFALL_REMAINS' }, outcome: { status: 'INFEASIBLE' } });
    const ds = freshSeed();
    ds.quotaObservations = ds.quotaObservations.filter((q) => q.cellId !== 'A55P');
    expect(sim({ projectId: 'QP-2604', actions: [] }, ds).outcome.status).toBe('INDETERMINATE');
  });
});

describe('targeted review: overlapping quota commitments', () => {
  /**
   * QP-2605 with a second, hard marginal Gender group (derived from the interlocked cells, so its
   * counts are consistent) and confirmed incremental commitments from SampleHarbor (VN-103).
   * Baseline at the deadline: Male 18-44 projected 51 of 150; Male projected short as well.
   */
  function withGenderGroup(commitments) {
    const ds = freshSeed();
    const project = projectOf(ds, 'QP-2605');
    project.quotaGroups.push({
      groupId: 'gender', name: 'Gender', kind: 'MARGINAL', dimensions: ['Gender'], mutuallyExclusive: true, exhaustive: true,
      cells: [{ cellId: 'F', label: 'Female', attributes: { Gender: 'Female' }, target: 300, enforcement: 'HARD' }, { cellId: 'M', label: 'Male', attributes: { Gender: 'Male' }, target: 300, enforcement: 'HARD' }],
    });
    const obs = ds.quotaObservations.filter((q) => q.projectId === 'QP-2605');
    for (const time of [...new Set(obs.map((q) => q.observedAt))]) {
      const at = obs.filter((q) => q.observedAt === time);
      const sum = (prefix) => at.filter((q) => q.cellId.startsWith(prefix)).reduce((t, q) => t + q.validCompletes, 0);
      for (const [cellId, prefix] of [['F', 'F_'], ['M', 'M_']]) ds.quotaObservations.push({ ...at[0], observationId: `QO-T-${cellId}-${time}`, cellId, validCompletes: sum(prefix) });
    }
    const template = { vendorId: 'VN-103', projectId: 'QP-2605', deliverBy: '2026-12-06T12:00:00Z', cpi: 3.1, currency: 'USD', cpiBasis: 'VALID_COMPLETE', capacityBasis: 'INCREMENTAL', status: 'CONFIRMED', sourceNote: 'test', updatedAt: '2026-12-02T09:00:00Z' };
    for (const [commitmentId, quotaCellId, amount] of commitments) ds.commitments.push({ ...template, commitmentId, quotaCellId, additionalValidCompletes: amount });
    return ds;
  }
  const use = (ids, ds, extra = {}) => sim({ projectId: 'QP-2605', actions: ids.map((id) => commitmentOf(id)), ...extra }, ds);

  it('does not add one vendor\'s commitments for cells of overlapping groups, and does not call joint coverage established', () => {
    // 100 "Male 18-44" and 40 "Male" can be the same respondents.
    const ds = withGenderGroup([['CM-T-M1844', 'M_18_44', 100], ['CM-T-M', 'M', 40]]);
    const r = use(['CM-T-M1844', 'CM-T-M'], ds, { availableBudget: 1000, budgetCurrency: 'USD' });
    expect(r.aggregate).toMatchObject({ confirmedAdditional: 100, conditionalAdditional: 140 });
    expect(r.quota.cells.find((c) => c.cellId === 'M_18_44')).toMatchObject({ confirmedAdditional: 100, status: 'COVERED_BY_CONFIRMED' });
    expect(r.quota.cells.find((c) => c.cellId === 'M')).toMatchObject({ confirmedAdditional: 40, status: 'COVERED_BY_CONFIRMED' });
    // Each cell keeps its own evidence, but joint coverage is only conditional on non-overlap.
    expect(r.quota.status).toBe('COVERED_IF_CONDITIONS_MET');
    expect(r.outcome).toMatchObject({ status: 'CONDITIONAL', delivery: 'CONDITIONAL' });
    expect(r.outcome.conditions.map((c) => c.code)).toEqual(['NON_OVERLAP_EVIDENCE']);
    expect(r.outcome.reasons[0]).toMatch(/assumes that one vendor's commitments for overlapping quota groups are different respondents/);
    expect(uncertaintyCodes(r)).toEqual(expect.arrayContaining(['OVERLAP_UNCERTAIN', 'QUOTA_CAPACITY_OVERLAP']));
    expect(r.uncertainties.find((u) => u.code === 'OVERLAP_UNCERTAIN').message).toMatch(/cells of different, overlapping quota groups \(Gender x Age, Gender\).*largest set known to be additive \(100\).*all of them \(140\) on the explicit assumption that they do not overlap/);
  });

  it('adds commitments for different cells of one mutually exclusive group: distinct populations are established', () => {
    const ds = withGenderGroup([['CM-T-M1844', 'M_18_44', 100], ['CM-T-F1844', 'F_18_44', 30]]);
    const r = use(['CM-T-M1844', 'CM-T-F1844'], ds, { availableBudget: 1000, budgetCurrency: 'USD' });
    expect(r.aggregate).toMatchObject({ confirmedAdditional: 130, conditionalAdditional: 130 });
    expect(uncertaintyCodes(r)).not.toContain('OVERLAP_UNCERTAIN');
    expect(uncertaintyCodes(r)).not.toContain('QUOTA_CAPACITY_OVERLAP');
  });

  it('does not add a vendor\'s several commitments for the same cell: distinct IDs do not establish distinct capacity', () => {
    const ds = withGenderGroup([['CM-T-A', 'M_18_44', 60], ['CM-T-B', 'M_18_44', 50]]);
    const r = use(['CM-T-A', 'CM-T-B'], ds);
    expect(r.quota.cells.find((c) => c.cellId === 'M_18_44')).toMatchObject({ confirmedAdditional: 60, conditionalAdditional: 110, status: 'COVERED_IF_CONDITIONS_MET' });
    expect(r.aggregate).toMatchObject({ confirmedAdditional: 60, conditionalAdditional: 110 });
    expect(r.uncertainties.find((u) => u.code === 'OVERLAP_UNCERTAIN').message).toMatch(/more than one commitment for the same cell \(M_18_44\)/);
    // Different vendors for the same cell remain additive.
    ds.commitments.find((c) => c.commitmentId === 'CM-T-B').vendorId = 'VN-101';
    const two = use(['CM-T-A', 'CM-T-B'], ds);
    expect(two.quota.cells.find((c) => c.cellId === 'M_18_44')).toMatchObject({ confirmedAdditional: 110 });
    expect(uncertaintyCodes(two)).not.toContain('OVERLAP_UNCERTAIN');
  });

  it('does not add two project-level commitments of one vendor either', () => {
    const ds = freshSeed();
    ds.commitments.push({ ...ds.commitments.find((c) => c.commitmentId === 'CM-2602-01'), commitmentId: 'CM-2602-09', additionalValidCompletes: 70 });
    const r = sim({ projectId: 'QP-2602', actions: [commitmentOf('CM-2602-01'), commitmentOf('CM-2602-09')] }, ds);
    expect(r.aggregate).toMatchObject({ confirmedAdditional: 120, conditionalAdditional: 190 });
    expect(r.uncertainties.find((u) => u.code === 'OVERLAP_UNCERTAIN').message).toMatch(/more than one project-level commitment/);
  });
});

describe('targeted review: overdue commitments and expired deadlines', () => {
  it('never counts a commitment whose promised date has passed, and tells it apart from one due after the deadline', () => {
    const ds = freshSeed();
    ds.commitments.find((c) => c.commitmentId === 'CM-2602-01').deliverBy = '2026-12-02T12:00:00Z';
    const r = sim({ projectId: 'QP-2602', actions: [commitmentOf('CM-2602-01')] }, ds);
    expect(r.contributions[0]).toMatchObject({ commitmentStatus: 'CONFIRMED', tier: 'NOT_COUNTED', counted: 0 });
    expect(r.issues).toEqual([expect.objectContaining({ code: 'COMMITMENT_OVERDUE', blocking: false })]);
    expect(r.issues[0].message).toMatch(/Reconfirm it with a new delivery date/);
    expect(r.aggregate.confirmedAdditional).toBe(0);
    const o = recovery.buildRecoveryOptions(ds, projectOf(ds, 'QP-2602'), NOW);
    expect(o.commitments.find((c) => c.commitmentId === 'CM-2602-01')).toMatchObject({ eligibility: 'NOT_COUNTABLE', reasons: [expect.stringMatching(/^Overdue/)] });
    const later = freshSeed();
    later.commitments.find((c) => c.commitmentId === 'CM-2602-01').deliverBy = '2026-12-06T12:00:00Z';
    expect(issueCodes(sim({ projectId: 'QP-2602', actions: [commitmentOf('CM-2602-01')] }, later))).toEqual(['DELIVERY_AFTER_DEADLINE']);
    // Reconfirmed with a future date before the deadline, it counts again.
    const renewed = freshSeed();
    expect(sim({ projectId: 'QP-2602', actions: [commitmentOf('CM-2602-01')] }, renewed).contributions[0].tier).toBe('CONFIRMED');
  });

  it('a request dated in the past is not future delivery', () => {
    const r = sim({ projectId: 'QP-2602', actions: [{ type: 'REQUEST_ADDITIONAL', vendorId: 'VN-101', completes: 30, deliverBy: '2026-12-01T00:00:00Z' }] });
    expect(r.contributions[0]).toMatchObject({ tier: 'NOT_COUNTED', counted: 0 });
    expect(issueCodes(r)).toEqual(['DELIVERY_DATE_IN_PAST']);
  });

  it('after the deadline, projects no further delivery unless a hypothetical extension makes room', () => {
    // A fresh observation shortly before the deadline (17:00Z), so the data is current three hours after it.
    const withLate = () => {
      const ds = freshSeed();
      const last = ds.snapshots.find((x) => x.snapshotId === 'QP-2602-S09');
      ds.snapshots.push({ ...last, snapshotId: 'QP-2602-S10', snapshotAt: '2026-12-05T16:00:00Z', starts: last.starts + 400, grossCompletes: 600, rejectedCompletes: 20, terminates: last.terminates + 300, overQuotas: last.overQuotas + 5, dropouts: last.dropouts + 40 });
      return ds;
    };
    const after = Date.parse('2026-12-05T20:00:00Z');
    const r = sim({ projectId: 'QP-2602', actions: [commitmentOf('CM-2602-02'), { type: 'REQUEST_ADDITIONAL', vendorId: 'VN-101', completes: 50 }] }, withLate(), after);
    expect(r.deadline).toMatchObject({ deadlinePassed: true, remainingHours: 0 });
    expect(r.aggregate).toMatchObject({ baselineProjectedNet: 580, confirmedAdditional: 0, conditionalAdditional: 0, scenarioProjectedNetConditional: 580 });
    expect(r.contributions.every((c) => c.tier === 'NOT_COUNTED' && c.counted === 0)).toBe(true);
    expect(issueCodes(r)).toEqual(expect.arrayContaining(['COMMITMENT_OVERDUE', 'NO_TIME_BEFORE_DEADLINE']));
    expect(r.outcome.status).toBe('INFEASIBLE');
    const extended = sim({ projectId: 'QP-2602', actions: [{ type: 'REQUEST_ADDITIONAL', vendorId: 'VN-101', completes: 50 }, { type: 'EXTEND_DEADLINE', hours: 72 }] }, withLate(), after);
    expect(extended.aggregate.baselineProjectedNet).toBeGreaterThan(580);
    expect(extended.aggregate.conditionalAdditional).toBe(50);
    const late = withLate();
    const o = recovery.buildRecoveryOptions(late, projectOf(late, 'QP-2602'), after);
    expect(o.commitments.filter((c) => c.eligibility !== 'NOT_COUNTABLE')).toEqual([]);
  });
});

describe('targeted review: a hypothetical extension with an unresolved budget', () => {
  it('states both client approval and budget confirmation, and neither alone makes it feasible', () => {
    const scenario = (extra) => ({ projectId: 'QP-2602', actions: [commitmentOf('CM-2602-01'), { type: 'EXTEND_DEADLINE', hours: 72 }], ...extra });
    const r = sim(scenario({}));
    expect(r.outcome).toMatchObject({ status: 'FEASIBLE_IF_APPROVED' });
    expect(r.outcome.conditions.map((c) => c.code)).toEqual(['CLIENT_APPROVAL', 'BUDGET_CONFIRMATION']);
    expect(r.outcome.reasons[0]).toMatch(/client approval AND on budget confirmation: client approval alone does not make this plan feasible/);
    const funded = sim(scenario({ availableBudget: 600, budgetCurrency: 'EUR' }));
    expect(funded.outcome.conditions.map((c) => c.code)).toEqual(['CLIENT_APPROVAL']);
    expect(funded.outcome.reasons).toEqual(['Coverage depends on a hypothetical change that needs client approval.']);
    const candidate = recovery.buildRecoveryOptions(freshSeed(), projectOf(freshSeed(), 'QP-2602'), NOW).candidates.find((c) => c.candidateId === 'DEADLINE_EXTENSION');
    expect(candidate.result.outcome.conditions.map((c) => c.code)).toEqual(['CLIENT_APPROVAL', 'BUDGET_CONFIRMATION']);
  });
});

describe('candidate scenarios', () => {
  const options = (id) => recovery.buildRecoveryOptions(freshSeed(), projectOf(freshSeed(), id), NOW);

  it('are generated in a fixed order from recorded evidence only', () => {
    const o = options('QP-2602');
    expect(o.candidates.map((c) => [c.candidateId, c.result.outcome.status])).toEqual([
      ['BASELINE', 'INFEASIBLE'], ['CONFIRMED_CAPACITY', 'INFEASIBLE'], ['LOWEST_KNOWN_COST', 'INFEASIBLE'], ['DEADLINE_EXTENSION', 'FEASIBLE_IF_APPROVED'],
    ]);
    expect(o.candidates.find((c) => c.candidateId === 'LOWEST_KNOWN_COST')).toMatchObject({ heuristic: 'GREEDY_CHEAPEST_KNOWN_UNIT_COST_FIRST' });
    expect(o.candidates.find((c) => c.candidateId === 'LOWEST_KNOWN_COST').description).toMatch(/not proven to be the cheapest/);
    expect(o.candidates.find((c) => c.candidateId === 'DEADLINE_EXTENSION').scenario.actions).toEqual([commitmentOf('CM-2602-01', 120), { type: 'EXTEND_DEADLINE', hours: 72 }]);
    expect(o.commitments.map((c) => [c.commitmentId, c.eligibility])).toEqual([['CM-2602-01', 'CONFIRMED_ELIGIBLE'], ['CM-2602-02', 'CONDITIONAL'], ['CM-2602-03', 'NOT_COUNTABLE']]);
    expect(o.vendors.find((v) => v.vendorId === 'VN-102')).toMatchObject({ relation: 'NOT_ALLOCATED', otherProjects: ['QP-2601', 'QP-2604'] });
    expect(options('QP-2602')).toEqual(o);
  });

  it('the greedy plan takes only what the gap needs, cheapest known first', () => {
    const o = options('QP-2604');
    expect(o.candidates.map((c) => c.candidateId)).toEqual(['BASELINE', 'CONFIRMED_CAPACITY', 'LOWEST_KNOWN_COST', 'HIGHEST_SUPPORTED_DELIVERY']);
    const cheapest = o.candidates.find((c) => c.candidateId === 'LOWEST_KNOWN_COST');
    expect(cheapest.scenario.actions).toEqual([commitmentOf('CM-2604-01', 49)]);
    expect(cheapest.result.cost).toMatchObject({ totalCost: 6860, currency: 'INR' });
    expect(cheapest.result.outcome.status).toBe('FEASIBLE_PENDING_BUDGET');
  });

  it('end in escalation when nothing recorded closes the gap, or ask for evidence when nothing can be projected', () => {
    expect(options('QP-2605').candidates.map((c) => c.candidateId)).toEqual(['BASELINE', 'ESCALATION_REQUIRED']);
    expect(options('QP-2605').candidates[1].gap.hardCellsShort[0]).toMatchObject({ cellId: 'M_18_44' });
    expect(options('QP-2606').candidates.map((c) => c.candidateId)).toEqual(['BASELINE', 'DATA_REQUIRED']);
    expect(options('QP-2608')).toMatchObject({ applicable: false, candidates: [] });
  });
});

describe('through the service: read-only, versioned and strict', () => {
  let dataFile;
  let savedEnv;
  beforeEach(() => {
    savedEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
    for (const key of ENV_KEYS) delete process.env[key];
    dataFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'quotapilot-recovery-')), 'fieldwork.json');
    fs.writeFileSync(dataFile, `${JSON.stringify(freshSeed(), null, 2)}\n`);
    fs.writeFileSync(path.join(path.dirname(dataFile), '.quotapilot-test-store'), '');
    process.env.QUOTAPILOT_MODE = 'test';
    process.env.QUOTAPILOT_DATA_FILE = dataFile;
  });
  afterEach(() => {
    fs.rmSync(path.dirname(dataFile), { recursive: true, force: true });
    for (const [key, value] of Object.entries(savedEnv)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  });
  const call = (method, ...args) => JSON.parse(FieldworkService[method](...args));

  it('simulates without changing a byte of the store', () => {
    const before = fs.readFileSync(dataFile, 'utf8');
    const r = call('simulateRecoveryScenario', JSON.stringify({ projectId: 'QP-2602', expectedRevision: 0, actions: [commitmentOf('CM-2602-01'), { type: 'EXTEND_DEADLINE', hours: 72 }] }));
    expect(r).toMatchObject({ ok: true, data: { outcome: { status: 'FEASIBLE_IF_APPROVED' }, appliedChanges: [] }, meta: { revision: 0 } });
    call('getRecoveryOptions', 'QP-2602');
    expect(fs.readFileSync(dataFile, 'utf8')).toBe(before);
  });

  it('refuses an invalid scenario with every problem listed, and a scenario prepared on another revision', () => {
    const bad = call('simulateRecoveryScenario', JSON.stringify({ projectId: 'QP-2602', actions: [commitmentOf('CM-2602-01', -5)], extra: 1 }));
    expect(bad).toMatchObject({ ok: false, error: { code: 'INVALID_SCENARIO' } });
    expect(bad.error.details.errors.map((e) => e.code)).toEqual(['UNKNOWN_FIELD', 'OUT_OF_RANGE']);
    const stale = call('simulateRecoveryScenario', JSON.stringify({ projectId: 'QP-2602', expectedRevision: 3, actions: [] }));
    expect(stale).toMatchObject({ ok: false, error: { code: 'STALE_REVISION', details: { expectedRevision: 3, currentRevision: 0 } } });
    expect(call('simulateRecoveryScenario', 'not json').error.code).toBe('INVALID_INPUT');
    expect(call('getPortfolioIntelligence', '{"colour":"red"}')).toMatchObject({ ok: false, error: { code: 'INVALID_FILTERS' } });
  });
});
