'use strict';
/**
 * Deterministic recovery simulation. READ-ONLY: nothing here changes a deadline, quota target,
 * CPI, allocation, commitment or any external system. A scenario is evaluated against the
 * observed data and the recorded commitments at the reference time, and the result says what
 * would follow IF the stated actions were taken and the stated assumptions held.
 *
 * Confirmation and incrementality are separate facts. A commitment's capacityBasis says whether
 * its capacity is additional to normal fieldwork delivery (INCREMENTAL), already part of it
 * (INCLUDED_IN_BASELINE: the baseline pace projects it, so adding it would count it twice) or
 * UNKNOWN (also the reading of a record that does not declare it).
 *
 * Tiers of evidence, never merged:
 *   CONFIRMED    a CONFIRMED and INCREMENTAL commitment with a stated amount, delivered by the
 *                scenario deadline: the only capacity added to the confirmed projection
 *   CONDITIONAL  an UNCONFIRMED incremental commitment, a confirmed one without a delivery date,
 *                one whose incrementality is UNKNOWN (counted on that explicit assumption), or a
 *                capacity request entered in the scenario: only in the conditional figure
 *   NOT COUNTED  declined or unknown capacity, capacity already included in the baseline,
 *                delivery after the scenario deadline, or the part of a request above the
 *                recorded capacity
 *
 * Aggregate target coverage and hard-quota feasibility are evaluated separately. Project-level
 * capacity is never assumed to reach a particular quota cell, and project-level and
 * cell-level capacity of one vendor are not added together in the confirmed figure.
 *
 * Costs use a DECLARED CPI billing basis. A valid-complete figure is costed at a gross-complete
 * CPI only through a stated rejection assumption (the vendor's observed rejection rate on this
 * project); otherwise the cost is unknown. An unknown cost or budget is never zero and never
 * "within budget".
 */
const calc = require('./calculations');
const analytics = require('./analytics');
const { FieldReader, PROJECT_ID_PATTERN, VENDOR_ID_PATTERN, CELL_ID_PATTERN, CPI_BASES, LIMITS } = require('./model');
const { ANALYTICS } = require('./rules');

const { roundTo, HOUR_MS, DAY_MS } = calc;
const toIso = (ms) => new Date(ms).toISOString().replace('.000Z', 'Z');
const at = (iso) => calc.parseTimestamp(iso);
const known = (v) => v !== null && v !== undefined;
const isActive = (r) => r.status !== 'SUPERSEDED';
const money = (v) => roundTo(v, 2);

const NOTICE = 'Simulation only. No operational changes have been applied.';
const ACTION_TYPES = Object.freeze(['USE_COMMITMENT', 'REQUEST_ADDITIONAL', 'EXTEND_DEADLINE', 'RELAX_QUOTA']);
const BLOCKING = Object.freeze(['CAPACITY_EXCEEDED', 'COMMITMENT_DECLINED', 'DELIVERY_AFTER_DEADLINE', 'OVER_BUDGET', 'BUDGET_CURRENCY_MISMATCH']);

/* ------------------------------------------------------------------------------------------ */
/* Input                                                                                      */
/* ------------------------------------------------------------------------------------------ */

/**
 * Validates a scenario strictly. Unknown fields are refused by name; counts must be
 * non-negative whole numbers; references must belong to the project.
 * @returns {{ scenario: any, errors: Array<{ field: string, code: string, message: string }> }}
 */
function parseScenario(input, dataset) {
  const r = new FieldReader(input);
  const scenario = {
    projectId: r.text('projectId', { required: true, upper: true, pattern: PROJECT_ID_PATTERN, patternHint: 'must look like QP-2601' }),
    expectedRevision: r.number('expectedRevision', { min: 0, integer: true }),
    availableBudget: r.number('availableBudget', { min: 0, max: 1e12 }),
    budgetCurrency: r.text('budgetCurrency', { upper: true, pattern: /^[A-Z]{3}$/, patternHint: 'must be a three-letter currency code' }),
    label: r.text('label', { max: 120 }),
    actions: [],
  };
  r.expect('actions').rejectUnknown('a recovery scenario');
  const errors = r.errors;
  const fail = (field, code, message) => errors.push({ field, code, message });
  if (scenario.availableBudget !== null && scenario.budgetCurrency === null) fail('budgetCurrency', 'REQUIRED', 'budgetCurrency is required when availableBudget is given.');
  if (scenario.availableBudget === null && scenario.budgetCurrency !== null) fail('availableBudget', 'REQUIRED', 'availableBudget is required when budgetCurrency is given.');

  const project = scenario.projectId ? dataset.projects.find((p) => p.projectId === scenario.projectId) : null;
  if (scenario.projectId && !project) fail('projectId', 'NOT_FOUND', `No project with ID ${scenario.projectId}.`);
  const raw = input && typeof input === 'object' ? input.actions : undefined;
  if (raw !== undefined && raw !== null && !Array.isArray(raw)) fail('actions', 'INVALID_FORMAT', 'actions must be a list.');
  const list = Array.isArray(raw) ? raw : [];
  if (list.length > ANALYTICS.maxScenarioActions) fail('actions', 'TOO_MANY', `At most ${ANALYTICS.maxScenarioActions} actions are supported.`);

  const cells = new Map();
  if (project) for (const g of project.quotaGroups || []) for (const c of g.cells) cells.set(c.cellId, { cell: c, group: g });
  const usedCommitments = new Set();
  const relaxedCells = new Set();
  let extensions = 0;

  list.slice(0, ANALYTICS.maxScenarioActions).forEach((rawAction, i) => {
    const at_ = `actions[${i}]`;
    if (!rawAction || typeof rawAction !== 'object' || Array.isArray(rawAction)) { fail(at_, 'INVALID_FORMAT', 'Each action must be an object.'); return; }
    const a = new FieldReader(rawAction);
    const type = a.oneOf('type', ACTION_TYPES, { required: true });
    const action = { index: i, type };
    if (type === 'USE_COMMITMENT') {
      action.commitmentId = a.text('commitmentId', { required: true, pattern: /^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/, patternHint: 'must be a commitment ID' });
      action.completes = a.count('completes');
      a.rejectUnknown('a USE_COMMITMENT action');
      const c = action.commitmentId ? (dataset.commitments || []).find((x) => x.commitmentId === action.commitmentId) : null;
      if (action.commitmentId && !c) a.fail('commitmentId', 'NOT_FOUND', `No commitment with ID ${action.commitmentId}.`);
      else if (c && project && c.projectId !== project.projectId) a.fail('commitmentId', 'OTHER_PROJECT', `${c.commitmentId} belongs to ${c.projectId}, not ${project.projectId}: capacity is relevant only to its own project.`);
      if (action.commitmentId && usedCommitments.has(action.commitmentId)) a.fail('commitmentId', 'DUPLICATE_COMMITMENT', `${action.commitmentId} is used more than once: a commitment is never counted twice.`);
      if (action.commitmentId) usedCommitments.add(action.commitmentId);
    } else if (type === 'REQUEST_ADDITIONAL') {
      action.vendorId = a.text('vendorId', { required: true, upper: true, pattern: VENDOR_ID_PATTERN, patternHint: 'must look like VN-101' });
      action.completes = a.count('completes', { required: true });
      action.quotaCellId = a.text('quotaCellId', { pattern: CELL_ID_PATTERN, patternHint: 'must be a quota cell ID of the project' });
      action.deliverBy = a.timestamp('deliverBy');
      action.cpi = a.number('cpi', { min: 0, max: 100000 });
      action.currency = a.text('currency', { upper: true, pattern: /^[A-Z]{3}$/, patternHint: 'must be a three-letter currency code' });
      action.cpiBasis = a.oneOf('cpiBasis', CPI_BASES);
      action.note = a.text('note', { max: LIMITS.text });
      a.rejectUnknown('a REQUEST_ADDITIONAL action');
      if (action.completes === 0) a.fail('completes', 'OUT_OF_RANGE', 'completes must be at least 1.');
      if (action.vendorId && !(dataset.vendors || []).some((v) => v.vendorId === action.vendorId)) {
        a.fail('vendorId', 'UNKNOWN_VENDOR', `${action.vendorId} is not a vendor represented in the data. Only vendors already in the data can be evaluated.`);
      }
      if (action.quotaCellId && project && !cells.has(action.quotaCellId)) a.fail('quotaCellId', 'UNKNOWN_QUOTA_CELL', `Quota cell "${action.quotaCellId}" is not defined for ${project.projectId}.`);
      if (action.cpi !== null && action.currency === null) a.fail('currency', 'REQUIRED', 'currency is required when cpi is given.');
    } else if (type === 'EXTEND_DEADLINE') {
      action.hours = a.number('hours', { required: true, min: 1, max: ANALYTICS.maxExtensionHours, integer: true });
      a.rejectUnknown('an EXTEND_DEADLINE action');
      extensions += 1;
      if (extensions > 1) a.fail('type', 'DUPLICATE_EXTENSION', 'Only one deadline extension can be evaluated in a scenario.');
    } else if (type === 'RELAX_QUOTA') {
      action.cellId = a.text('cellId', { required: true, pattern: CELL_ID_PATTERN, patternHint: 'must be a quota cell ID of the project' });
      action.newTarget = a.number('newTarget', { required: true, min: 1, max: LIMITS.count, integer: true });
      a.rejectUnknown('a RELAX_QUOTA action');
      const entry = action.cellId && project ? cells.get(action.cellId) : null;
      if (action.cellId && project && !entry) a.fail('cellId', 'UNKNOWN_QUOTA_CELL', `Quota cell "${action.cellId}" is not defined for ${project.projectId}.`);
      if (entry && action.newTarget !== null && action.newTarget >= entry.cell.target) a.fail('newTarget', 'NOT_A_RELAXATION', `A relaxation lowers the target: "${entry.cell.label}" is ${entry.cell.target}.`);
      if (entry && entry.cell.enforcement === 'SOFT') a.fail('cellId', 'SOFT_TARGET', `"${entry.cell.label}" is a soft target and is not a delivery constraint; relaxing it changes nothing.`);
      if (action.cellId && relaxedCells.has(action.cellId)) a.fail('cellId', 'DUPLICATE', `Quota cell "${action.cellId}" is relaxed more than once.`);
      if (action.cellId) relaxedCells.add(action.cellId);
    } else {
      a.rejectUnknown('an action');
    }
    for (const e of a.errors) fail(`${at_}.${e.field}`, e.code, e.message);
    scenario.actions.push(action);
  });
  return { scenario, errors };
}

/* ------------------------------------------------------------------------------------------ */
/* Evaluation                                                                                 */
/* ------------------------------------------------------------------------------------------ */

/** Exact recent pace of a quota cell over the project's pace window (the same basis as the cell view). */
function cellPace(ctx, cellId) {
  const history = ctx.quotaObservations.filter((q) => q.cellId === cellId).sort((a, b) => at(a.observedAt) - at(b.observedAt));
  const pseudo = history.map((h) => ({ snapshotId: h.observationId, snapshotAt: h.observedAt, grossCompletes: h.validCompletes, rejectedCompletes: 0 }));
  const pace = calc.observedNetPace(pseudo, { lookbackHours: ctx.rules.pace.lookbackHours, notBeforeMs: ctx.paceNotBeforeMs });
  return { history, pace, latest: history.length > 0 ? history[history.length - 1] : null };
}

/** Latest VENDOR-grain observation of a vendor on this project. */
function vendorLatest(dataset, projectId, vendorId) {
  const list = (dataset.vendorObservations || []).filter((o) => o.projectId === projectId && o.vendorId === vendorId && o.grain === 'VENDOR' && isActive(o))
    .sort((a, b) => at(a.observedAt) - at(b.observedAt));
  return list.length > 0 ? list[list.length - 1] : null;
}

/** Cost of `completes` valid completes at a CPI with a declared basis. Unknown is null with a reason, never 0. */
function costOf(completes, { cpi, currency, cpiBasis }, rejection) {
  if (completes === 0) return { status: 'NONE', cost: 0, currency: currency ?? null, grossCompletesNeeded: null, reason: null };
  if (!known(cpi)) return { status: 'UNKNOWN', cost: null, currency: null, grossCompletesNeeded: null, reason: 'CPI_NOT_KNOWN' };
  if (!known(cpiBasis)) return { status: 'UNKNOWN', cost: null, currency, grossCompletesNeeded: null, reason: 'CPI_BASIS_NOT_DECLARED' };
  if (cpiBasis === 'VALID_COMPLETE') return { status: 'KNOWN', cost: money(completes * cpi), currency, grossCompletesNeeded: null, reason: null };
  // GROSS_COMPLETE: valid completes need more gross completes. Only a stated, observed rejection rate converts them.
  if (!rejection || rejection.ratePct === null) return { status: 'UNKNOWN', cost: null, currency, grossCompletesNeeded: null, reason: 'REJECTION_ASSUMPTION_UNAVAILABLE' };
  if (rejection.ratePct >= 100) return { status: 'UNKNOWN', cost: null, currency, grossCompletesNeeded: null, reason: 'REJECTION_ASSUMPTION_UNAVAILABLE' };
  const gross = Math.ceil(completes / (1 - rejection.ratePct / 100) - 1e-9);
  return { status: 'KNOWN', cost: money(gross * cpi), currency, grossCompletesNeeded: gross, reason: null, rejectionAssumption: rejection };
}

/**
 * Simulates one validated scenario. Pure: same data, clock and scenario give the same result.
 * @param {any} dataset
 * @param {any} scenario from parseScenario, without errors
 * @param {number} nowMs
 */
function simulate(dataset, scenario, nowMs) {
  const project = dataset.projects.find((p) => p.projectId === scenario.projectId);
  const ctx = analytics.projectContext(dataset, project, nowMs);
  const quota = analytics.buildQuotaIntelligence(dataset, project, nowMs, ctx);
  const p = ctx.performance;
  const target = project.targetSample;
  const vendorNames = new Map((dataset.vendors || []).map((v) => [v.vendorId, v.vendorName]));
  const allocated = new Set((dataset.allocations || []).filter((a) => a.projectId === project.projectId).map((a) => a.vendorId));

  const extension = scenario.actions.find((a) => a.type === 'EXTEND_DEADLINE') || null;
  const extensionMs = extension ? extension.hours * HOUR_MS : 0;
  const scenarioDeadlineMs = ctx.deadlineMs + extensionMs;
  const remainingMs = Math.max(0, scenarioDeadlineMs - nowMs);
  const relaxations = new Map(scenario.actions.filter((a) => a.type === 'RELAX_QUOTA').map((a) => [a.cellId, a.newTarget]));

  const issues = [];
  const issue = (code, severity, message, details = null) => issues.push({ code, severity, blocking: BLOCKING.includes(code), message, details });
  const assumptions = [
    'The baseline continues the observed net pace unchanged from the reference time to the scenario deadline (illustrative constant-pace estimate).',
    'Only commitments recorded as INCREMENTAL are added to the confirmed projection. Capacity already included in normal delivery is never added, because the baseline pace already projects it. Capacity whose relationship to the baseline is unknown counts only in the conditional figure, on the explicit assumption that it is incremental.',
    'Capacity entered in the scenario is a request, not a commitment: it counts only in the conditional figure.',
  ];
  const uncertainties = [];
  const approvals = [];

  // Baseline at the scenario deadline, from the same pace as the Phase 1 projection.
  const exactPace = calc.observedNetPace(ctx.snapshots, { lookbackHours: ctx.rules.pace.lookbackHours, notBeforeMs: ctx.paceNotBeforeMs }).exactPerDay;
  let baselineReason = null;
  if (ctx.closed) baselineReason = 'Fieldwork is closed.';
  else if (p.projection.kind !== 'BASELINE_CONSTANT_PACE') baselineReason = p.projection.assumptions[0];
  if (!baselineReason && (exactPace === null || p.observed.netValidCompletes === null)) baselineReason = 'Delivery pace cannot be observed yet.';
  const baseline = baselineReason
    ? null
    : calc.baselineProjection({ target, netValid: p.observed.netValidCompletes, pacePerDay: exactPace, remainingMs });
  if (!baseline) issue('BASELINE_UNAVAILABLE', 'INFO', `No baseline projection: ${baselineReason} Feasibility cannot be established from additional capacity alone.`);

  // Contributions.
  const contributions = [];
  for (const action of scenario.actions) {
    if (action.type === 'USE_COMMITMENT') {
      const c = dataset.commitments.find((x) => x.commitmentId === action.commitmentId);
      const amount = known(c.additionalValidCompletes) ? c.additionalValidCompletes : null;
      const requested = action.completes ?? amount;
      const vendorName = vendorNames.get(c.vendorId) ?? c.vendorId;
      let counted = 0;
      // An undeclared basis is never read as incremental (backward compatible).
      const basis = known(c.capacityBasis) ? c.capacityBasis : 'UNKNOWN';
      let tier = c.status === 'CONFIRMED' ? 'CONFIRMED' : 'CONDITIONAL';
      let requiresExtension = false;
      const notes = [];
      if (c.status === 'DECLINED') {
        tier = 'NOT_COUNTED';
        issue('COMMITMENT_DECLINED', 'CRITICAL', `${c.commitmentId} (${vendorName}) was declined; it cannot be counted.`, { commitmentId: c.commitmentId });
      } else if (amount === null) {
        tier = 'NOT_COUNTED';
        issue('CAPACITY_UNKNOWN', 'WATCH', `${c.commitmentId} (${vendorName}) has no recorded capacity figure, so it counts as nothing, not as confirmed.`, { commitmentId: c.commitmentId, status: c.status });
      } else {
        counted = Math.min(requested ?? 0, amount);
        if (requested > amount) {
          issue('CAPACITY_EXCEEDED', 'CRITICAL', `${requested} completes requested from ${c.commitmentId} (${vendorName}), which records ${amount}. Only ${amount} are counted; ${requested - amount} exceed the recorded capacity.`, { commitmentId: c.commitmentId, requested, recordedCapacity: amount, excess: requested - amount });
        }
        if (known(c.deliverBy) && at(c.deliverBy) <= nowMs) {
          // Overdue: the promised date has passed. It may already be in the observed counts, or may
          // not come at all, so it is not future capacity until it is reconfirmed with a new date.
          issue('COMMITMENT_OVERDUE', 'WATCH', `${c.commitmentId} (${vendorName}) promised delivery by ${c.deliverBy}, before the reference time ${toIso(nowMs)}. Overdue capacity is not counted as future delivery: it may already be in the observed counts, or may not come. Reconfirm it with a new delivery date.`, { commitmentId: c.commitmentId, deliverBy: c.deliverBy, referenceTime: toIso(nowMs) });
          tier = 'NOT_COUNTED';
          counted = 0;
        } else if (!known(c.deliverBy)) {
          if (tier === 'CONFIRMED') notes.push('Confirmed, but no delivery date is stated: counted as conditional.');
          tier = 'CONDITIONAL';
          uncertainties.push({ code: 'TIMING_NOT_STATED', message: `${c.commitmentId} states no delivery date; it may not arrive before the deadline.` });
        } else if (at(c.deliverBy) > scenarioDeadlineMs) {
          issue('DELIVERY_AFTER_DEADLINE', 'CRITICAL', `${c.commitmentId} (${vendorName}) delivers by ${c.deliverBy}, after the scenario deadline ${toIso(scenarioDeadlineMs)}. It is not counted.`, { commitmentId: c.commitmentId, deliverBy: c.deliverBy });
          tier = 'NOT_COUNTED';
          counted = 0;
        } else if (at(c.deliverBy) > ctx.deadlineMs) {
          requiresExtension = true;
          notes.push('Delivers after the current deadline: it counts only with the hypothetical extension.');
        }
        if (c.status === 'UNCONFIRMED') notes.push('Unconfirmed estimate: needs vendor confirmation.');
        // Incrementality, separately from confirmation.
        if (tier !== 'NOT_COUNTED' && basis === 'INCLUDED_IN_BASELINE') {
          tier = 'NOT_COUNTED';
          counted = 0;
          requiresExtension = false;
          issue('CAPACITY_ALREADY_IN_BASELINE', 'INFO', `${c.commitmentId} (${vendorName}) is part of normal fieldwork delivery, which the baseline pace already projects. It is not added, so it is not counted twice.`, { commitmentId: c.commitmentId, capacityBasis: basis, status: c.status });
        } else if (tier !== 'NOT_COUNTED' && basis === 'UNKNOWN') {
          if (tier === 'CONFIRMED') notes.push('Confirmed, but not recorded as incremental to normal delivery: counted as conditional.');
          tier = 'CONDITIONAL';
          uncertainties.push({ code: 'INCREMENTALITY_UNKNOWN', message: `${c.commitmentId} does not state whether its capacity is additional to normal delivery${known(c.capacityBasis) ? '' : ' (capacity basis not declared)'}. It is counted only in the conditional figure, on the assumption that it is incremental.` });
        }
        if ((nowMs - at(c.updatedAt)) / HOUR_MS > ANALYTICS.commitmentStaleAfterHours) uncertainties.push({ code: 'COMMITMENT_POSSIBLY_OUT_OF_DATE', message: `${c.commitmentId} was last updated at ${c.updatedAt}.` });
      }
      const latest = vendorLatest(dataset, project.projectId, c.vendorId);
      const rejection = latest && known(latest.rejectedCompletes) && latest.grossCompletes > 0
        ? { vendorId: c.vendorId, ratePct: calc.rejectionRatePct(latest.grossCompletes, latest.rejectedCompletes), observationId: latest.observationId, observedAt: latest.observedAt, grossCompletes: latest.grossCompletes }
        : null;
      contributions.push({
        actionIndex: action.index, type: action.type, source: 'RECORDED_COMMITMENT', commitmentId: c.commitmentId, commitmentStatus: c.status,
        vendorId: c.vendorId, vendorName, vendorRelation: allocated.has(c.vendorId) ? 'ALLOCATED' : 'NOT_ALLOCATED',
        scope: c.quotaCellId ? 'QUOTA_CELL' : 'PROJECT', quotaCellId: c.quotaCellId ?? null,
        requested: requested ?? null, recordedCapacity: amount, counted, tier, requiresExtension,
        deliverBy: c.deliverBy ?? null, incrementality: basis, capacityBasisDeclared: known(c.capacityBasis),
        cost: tier === 'NOT_COUNTED' ? costOf(0, c, null) : costOf(counted, { cpi: c.cpi ?? null, currency: c.currency ?? null, cpiBasis: c.cpiBasis ?? null }, rejection),
        evidence: { commitmentId: c.commitmentId, updatedAt: c.updatedAt, sourceNote: c.sourceNote ?? null },
        notes,
      });
    } else if (action.type === 'REQUEST_ADDITIONAL') {
      const vendorName = vendorNames.get(action.vendorId) ?? action.vendorId;
      const relation = allocated.has(action.vendorId) ? 'ALLOCATED' : 'NOT_ALLOCATED';
      let counted = action.completes;
      let tier = 'CONDITIONAL';
      let requiresExtension = false;
      const notes = ['Requested in this scenario; not a recorded commitment.'];
      if (action.deliverBy && at(action.deliverBy) <= nowMs) {
        issue('DELIVERY_DATE_IN_PAST', 'WATCH', `The request to ${vendorName} gives a delivery date (${action.deliverBy}) before the reference time. It is not counted as future delivery.`, { actionIndex: action.index, deliverBy: action.deliverBy });
        tier = 'NOT_COUNTED';
        counted = 0;
      } else if (action.deliverBy && at(action.deliverBy) > scenarioDeadlineMs) {
        issue('DELIVERY_AFTER_DEADLINE', 'CRITICAL', `The request to ${vendorName} delivers by ${action.deliverBy}, after the scenario deadline. It is not counted.`, { actionIndex: action.index });
        tier = 'NOT_COUNTED';
        counted = 0;
      } else if (action.deliverBy && at(action.deliverBy) > ctx.deadlineMs) {
        requiresExtension = true;
      } else if (!action.deliverBy) {
        uncertainties.push({ code: 'TIMING_NOT_STATED', message: `The request to ${vendorName} states no delivery date; it is assumed to arrive before the scenario deadline.` });
      }
      if (relation === 'NOT_ALLOCATED') {
        notes.push('Additional supplier: not allocated to this project. Its performance elsewhere is not evidence of capacity here.');
        approvals.push({ kind: 'COMMERCIAL', code: 'ADD_SUPPLIER', message: `Commercial approval to add ${vendorName} as a supplier to ${project.projectId}.` });
      } else {
        const latest = vendorLatest(dataset, project.projectId, action.vendorId);
        const allocation = (dataset.allocations || []).find((a) => a.projectId === project.projectId && a.vendorId === action.vendorId);
        const delivered = latest ? calc.netValidCompletes(latest.grossCompletes, latest.rejectedCompletes) : null;
        const remainingAllocation = allocation && known(allocation.allocatedCompletes) && delivered !== null ? Math.max(0, allocation.allocatedCompletes - delivered) : null;
        uncertainties.push({
          code: 'INCREMENTALITY_UNVERIFIED',
          message: `${vendorName} is already delivering on this project${remainingAllocation !== null ? ` (${remainingAllocation} of its allocation outstanding)` : ''}. The requested completes are assumed to be on top of that flow, which the baseline pace already contains; if they are not, the scenario overstates delivery.`,
        });
      }
      const latest = vendorLatest(dataset, project.projectId, action.vendorId);
      const rejection = latest && known(latest.rejectedCompletes) && latest.grossCompletes > 0
        ? { vendorId: action.vendorId, ratePct: calc.rejectionRatePct(latest.grossCompletes, latest.rejectedCompletes), observationId: latest.observationId, observedAt: latest.observedAt, grossCompletes: latest.grossCompletes }
        : null;
      contributions.push({
        actionIndex: action.index, type: action.type, source: 'SCENARIO_REQUEST', commitmentId: null, commitmentStatus: null,
        vendorId: action.vendorId, vendorName, vendorRelation: relation,
        scope: action.quotaCellId ? 'QUOTA_CELL' : 'PROJECT', quotaCellId: action.quotaCellId ?? null,
        requested: action.completes, recordedCapacity: null, counted, tier, requiresExtension,
        deliverBy: action.deliverBy ?? null, incrementality: 'ASSERTED_IN_SCENARIO', capacityBasisDeclared: false,
        cost: tier === 'NOT_COUNTED' ? costOf(0, action, null) : costOf(counted, action, rejection),
        evidence: { note: action.note ?? null },
        notes,
      });
    }
  }

  // No time left before the scenario deadline: nothing further can be delivered without a hypothetical extension.
  if (remainingMs <= 0 && !ctx.closed) {
    const lost = contributions.filter((c) => c.counted > 0);
    for (const c of lost) {
      c.counted = 0;
      c.tier = 'NOT_COUNTED';
      c.requiresExtension = false;
      c.cost = { status: 'NONE', cost: 0, currency: c.cost.currency ?? null, grossCompletesNeeded: null, reason: null };
      c.notes.push('No time remains before the scenario deadline.');
    }
    if (lost.length > 0) {
      issue('NO_TIME_BEFORE_DEADLINE', 'WATCH', `The scenario deadline (${toIso(scenarioDeadlineMs)}) is not after the reference time (${toIso(nowMs)}), so no further delivery is counted. Only a hypothetical extension could make room for it.`, { scenarioDeadlineAt: toIso(scenarioDeadlineMs), referenceTime: toIso(nowMs) });
    }
  }

  // Overlap. Capacity is additive only where distinct respondents are established: different vendors
  // (each complete comes from one vendor), or different cells of ONE mutually exclusive quota group.
  // A unique commitment ID does not establish distinct capacity. Within one vendor, project-level
  // capacity, several commitments for one cell, cells of different (overlapping) groups and cells of a
  // group not declared mutually exclusive may describe the same respondents: the confirmed figure then
  // counts only the largest set known to be additive; the conditional figure counts everything, on the
  // explicitly stated assumption that nothing overlaps.
  const groupOfCell = new Map();
  for (const g of project.quotaGroups || []) for (const cell of g.cells) groupOfCell.set(cell.cellId, g);
  const sumOf = (items) => items.reduce((t, x) => t + x.counted, 0);
  const maxOf = (items) => items.reduce((m, x) => Math.max(m, x.counted), 0);
  /** The largest capacity of one vendor's items known to be additive. */
  function additive(items) {
    let best = maxOf(items.filter((x) => x.scope === 'PROJECT'));
    const byGroup = new Map();
    for (const x of items.filter((y) => y.scope === 'QUOTA_CELL')) {
      const g = groupOfCell.get(x.quotaCellId);
      if (!byGroup.has(g.groupId)) byGroup.set(g.groupId, { group: g, cells: new Map() });
      const cells = byGroup.get(g.groupId).cells;
      cells.set(x.quotaCellId, Math.max(cells.get(x.quotaCellId) ?? 0, x.counted));
    }
    for (const { group, cells } of byGroup.values()) {
      const values = [...cells.values()];
      best = Math.max(best, group.mutuallyExclusive ? values.reduce((t, v) => t + v, 0) : Math.max(...values));
    }
    return best;
  }
  const byVendor = new Map();
  for (const c of contributions.filter((x) => x.counted > 0)) {
    if (!byVendor.has(c.vendorId)) byVendor.set(c.vendorId, []);
    byVendor.get(c.vendorId).push(c);
  }
  let confirmedAggregate = 0;
  let conditionalAggregate = 0;
  const overlapVendors = [];
  for (const list of byVendor.values()) {
    const confirmed = list.filter((x) => x.tier === 'CONFIRMED');
    const vendorConfirmed = additive(confirmed);
    const vendorAll = sumOf(list);
    confirmedAggregate += vendorConfirmed;
    conditionalAggregate += vendorAll;
    const cellItems = list.filter((x) => x.scope === 'QUOTA_CELL');
    const groupIds = [...new Set(cellItems.map((x) => groupOfCell.get(x.quotaCellId).groupId))];
    const reasons = [];
    if (list.some((x) => x.scope === 'PROJECT') && cellItems.length > 0) reasons.push('project-level and quota-cell capacity');
    if (list.filter((x) => x.scope === 'PROJECT').length > 1) reasons.push('more than one project-level commitment');
    const perCell = new Map();
    for (const x of cellItems) perCell.set(x.quotaCellId, (perCell.get(x.quotaCellId) ?? 0) + 1);
    const repeated = [...perCell.entries()].filter(([, n]) => n > 1).map(([cellId]) => cellId);
    if (repeated.length > 0) reasons.push(`more than one commitment for the same cell (${repeated.join(', ')})`);
    if (groupIds.length > 1) reasons.push(`cells of different, overlapping quota groups (${groupIds.map((id) => groupOfCell.get(cellItems.find((x) => groupOfCell.get(x.quotaCellId).groupId === id).quotaCellId).name).join(', ')})`);
    for (const id of groupIds) {
      const g = (project.quotaGroups || []).find((x) => x.groupId === id);
      if (!g.mutuallyExclusive && new Set(cellItems.filter((x) => groupOfCell.get(x.quotaCellId).groupId === id).map((x) => x.quotaCellId)).size > 1) reasons.push(`cells of "${g.name}", which is not declared mutually exclusive`);
    }
    if (reasons.length > 0) {
      overlapVendors.push(list[0].vendorId);
      uncertainties.push({
        code: 'OVERLAP_UNCERTAIN',
        message: `${list[0].vendorName} has ${reasons.join('; ')} in this scenario. They may describe the same respondents and nothing establishes that they are distinct, so the confirmed figure counts only the largest set known to be additive (${vendorConfirmed}); the conditional figure counts all of them (${vendorAll}) on the explicit assumption that they do not overlap.`,
      });
    }
  }

  // Aggregate outcome.
  const net = p.observed.netValidCompletes;
  const base = baseline ? baseline.projectedNetAtDeadline : null;
  const aggregateStatus = (() => {
    if (ctx.closed) return 'NOT_APPLICABLE';
    if (net !== null && net >= target) return 'TARGET_ALREADY_COVERED';
    if (base === null) return 'INDETERMINATE';
    if (base >= target) return 'BASELINE_SUFFICIENT';
    if (base + confirmedAggregate >= target) return 'COVERED_BY_CONFIRMED';
    if (base + conditionalAggregate >= target) return 'COVERED_IF_CONDITIONS_MET';
    return 'SHORTFALL_REMAINS';
  })();
  const aggregate = {
    status: aggregateStatus,
    targetSample: target,
    netValidCompletes: net,
    baselineProjectedNet: base,
    baselineShortfall: base === null ? null : Math.max(0, target - base),
    confirmedAdditional: confirmedAggregate,
    conditionalAdditional: conditionalAggregate,
    scenarioProjectedNetConfirmed: base === null ? null : base + confirmedAggregate,
    scenarioProjectedNetConditional: base === null ? null : base + conditionalAggregate,
    remainingShortfallConfirmed: base === null ? null : Math.max(0, target - base - confirmedAggregate),
    remainingShortfallConditional: base === null ? null : Math.max(0, target - base - conditionalAggregate),
    projectTargetUnchanged: true,
    note: 'The project target is never changed by a scenario. Figures are illustrative; the baseline is a constant-pace estimate.',
  };

  // Hard quota cells, separately.
  const groups = project.quotaGroups || [];
  const cellViews = [];
  for (const g of groups) {
    for (const cell of g.cells) {
      if ((cell.enforcement || 'HARD') !== 'HARD') continue;
      const effectiveTarget = relaxations.has(cell.cellId) ? relaxations.get(cell.cellId) : cell.target;
      const { pace, latest } = cellPace(ctx, cell.cellId);
      const valid = latest ? latest.validCompletes : null;
      const assessed = quota.groups.flatMap((x) => x.cells).find((x) => x.cellId === cell.cellId);
      const projectable = !ctx.closed && p.projection.kind === 'BASELINE_CONSTANT_PACE' && pace.exactPerDay !== null && valid !== null
        && assessed && assessed.freshness.status !== 'STALE' && assessed.freshness.status !== 'NO_DATA';
      const cellBase = projectable ? calc.baselineProjection({ target: effectiveTarget, netValid: valid, pacePerDay: pace.exactPerDay, remainingMs }).projectedNetAtDeadline : null;
      const mine = contributions.filter((x) => x.scope === 'QUOTA_CELL' && x.quotaCellId === cell.cellId && x.counted > 0);
      // Different vendors add up; one vendor's several commitments for this cell may duplicate, so only its largest is confirmed.
      const confirmedByVendor = new Map();
      for (const x of mine.filter((y) => y.tier === 'CONFIRMED')) confirmedByVendor.set(x.vendorId, Math.max(confirmedByVendor.get(x.vendorId) ?? 0, x.counted));
      const confirmed = [...confirmedByVendor.values()].reduce((t, v) => t + v, 0);
      const conditional = mine.reduce((t, x) => t + x.counted, 0);
      let status;
      if (valid !== null && valid >= effectiveTarget) status = 'MET';
      else if (ctx.closed) status = 'CLOSED_UNMET';
      else if (cellBase === null) status = 'INDETERMINATE';
      else if (cellBase >= effectiveTarget) status = 'BASELINE_SUFFICIENT';
      else if (cellBase + confirmed >= effectiveTarget) status = 'COVERED_BY_CONFIRMED';
      else if (cellBase + conditional >= effectiveTarget) status = 'COVERED_IF_CONDITIONS_MET';
      else status = 'SHORTFALL_REMAINS';
      cellViews.push({
        groupId: g.groupId, groupName: g.name, cellId: cell.cellId, label: cell.label,
        target: cell.target, effectiveTarget, relaxed: relaxations.has(cell.cellId),
        validCompletes: valid, observedAt: latest ? latest.observedAt : null, observationId: latest ? latest.observationId : null,
        observedPerDay: pace.perDay, baselineProjected: cellBase,
        baselineShortfall: cellBase === null ? null : Math.max(0, effectiveTarget - cellBase),
        confirmedAdditional: confirmed, conditionalAdditional: conditional,
        remainingShortfallConfirmed: cellBase === null ? null : Math.max(0, effectiveTarget - cellBase - confirmed),
        remainingShortfallConditional: cellBase === null ? null : Math.max(0, effectiveTarget - cellBase - conditional),
        status,
        projectLevelCapacityApplied: false,
      });
    }
  }
  // Marginal hard groups whose intersections are not observed: joint feasibility is not inferred.
  const hardMarginal = groups.filter((g) => g.kind === 'MARGINAL' && g.cells.some((c) => (c.enforcement || 'HARD') === 'HARD'));
  const interlocked = groups.filter((g) => g.kind === 'INTERLOCKED');
  const unobserved = [];
  for (let i = 0; i < hardMarginal.length; i++) {
    for (let j = i + 1; j < hardMarginal.length; j++) {
      const covered = interlocked.some((g) => hardMarginal[i].dimensions.every((d) => g.dimensions.includes(d)) && hardMarginal[j].dimensions.every((d) => g.dimensions.includes(d)));
      if (!covered) unobserved.push([hardMarginal[i].name, hardMarginal[j].name]);
    }
  }
  if (unobserved.length > 0) uncertainties.push({ code: 'JOINT_QUOTA_FEASIBILITY_NOT_ESTABLISHED', message: `Hard marginal groups overlap without observed intersections (${unobserved.map((x) => x.join(' x ')).join('; ')}). Meeting each one separately does not prove they can be met together.` });
  const rank = { SHORTFALL_REMAINS: 5, CLOSED_UNMET: 5, INDETERMINATE: 4, COVERED_IF_CONDITIONS_MET: 3, COVERED_BY_CONFIRMED: 2, BASELINE_SUFFICIENT: 1, MET: 0 };
  const worstCell = cellViews.reduce((w, c) => (w === null || rank[c.status] > rank[w] ? c.status : w), null);
  let quotaStatus = cellViews.length === 0 ? 'NO_HARD_QUOTAS' : worstCell === 'MET' ? 'ALL_MET' : worstCell;
  if (unobserved.length > 0 && ['ALL_MET', 'BASELINE_SUFFICIENT', 'COVERED_BY_CONFIRMED', 'COVERED_IF_CONDITIONS_MET'].includes(quotaStatus)) quotaStatus = 'NOT_ESTABLISHED';
  // One vendor's confirmed capacity for cells of different groups covers each cell on its own, but not
  // necessarily all of them together: when two or more of those cells NEED the capacity (a baseline
  // shortfall), joint coverage rests on the assumption that the commitments do not overlap.
  const neededCells = new Set(cellViews.filter((c) => c.baselineShortfall !== null && c.baselineShortfall > 0).map((c) => c.cellId));
  const crossGroupConfirmedVendors = [];
  for (const list of byVendor.values()) {
    const needed = list.filter((x) => x.tier === 'CONFIRMED' && x.scope === 'QUOTA_CELL' && neededCells.has(x.quotaCellId));
    if (new Set(needed.map((x) => groupOfCell.get(x.quotaCellId).groupId)).size > 1) crossGroupConfirmedVendors.push(list[0].vendorName);
  }
  const jointRelyOnOverlap = crossGroupConfirmedVendors.length > 0 && quotaStatus === 'COVERED_BY_CONFIRMED';
  if (jointRelyOnOverlap) {
    quotaStatus = 'COVERED_IF_CONDITIONS_MET';
    uncertainties.push({ code: 'QUOTA_CAPACITY_OVERLAP', message: `${crossGroupConfirmedVendors.join(', ')} committed capacity to cells of different quota groups. Each cell is covered on its own, but covering all of them together assumes those commitments are different respondents, which is not established.` });
  }
  if (contributions.some((c) => c.scope === 'PROJECT' && c.counted > 0) && cellViews.some((c) => c.remainingShortfallConfirmed)) {
    uncertainties.push({ code: 'PROJECT_CAPACITY_NOT_APPLIED_TO_CELLS', message: 'Project-level capacity is counted towards the total only. It is not assumed to reach any particular quota cell.' });
  }

  // Specification: relaxations are hypothetical; the current specification is reported as well.
  const relaxed = cellViews.filter((c) => c.relaxed);
  for (const c of relaxed) {
    const group = groups.find((g) => g.groupId === c.groupId);
    approvals.push({ kind: 'CLIENT', code: 'QUOTA_RELAXATION', message: `Client approval to relax "${c.label}" from ${c.target} to ${c.effectiveTarget}.` });
    if (group && group.mutuallyExclusive && group.exhaustive) {
      uncertainties.push({ code: 'PARTITION_NO_LONGER_RECONCILES', message: `"${group.name}" is a partition of the ${target} target. With "${c.label}" at ${c.effectiveTarget}, its cells would add up to ${group.cells.reduce((t, x) => t + (x.cellId === c.cellId ? c.effectiveTarget : x.target), 0)}; the client must agree how the total is met. The project target is not changed.` });
    }
  }

  // Cost and budget.
  const costed = contributions.filter((c) => c.counted > 0);
  const currencies = [...new Set(costed.filter((c) => c.cost.currency).map((c) => c.cost.currency))];
  const unknownCost = costed.filter((c) => c.cost.status === 'UNKNOWN');
  const knownCost = costed.filter((c) => c.cost.status === 'KNOWN');
  let costStatus;
  if (costed.length === 0) costStatus = 'NONE';
  else if (currencies.length > 1) costStatus = 'MIXED_CURRENCY';
  else if (unknownCost.length === 0) costStatus = 'KNOWN';
  else if (knownCost.length > 0) costStatus = 'PARTIAL';
  else costStatus = 'UNKNOWN';
  const knownSubtotal = currencies.length <= 1 ? money(knownCost.reduce((t, c) => t + c.cost.cost, 0)) : null;
  const confirmedCost = currencies.length <= 1 && costed.filter((c) => c.tier === 'CONFIRMED').every((c) => c.cost.status === 'KNOWN')
    ? money(costed.filter((c) => c.tier === 'CONFIRMED').reduce((t, c) => t + c.cost.cost, 0)) : null;
  for (const c of unknownCost) uncertainties.push({ code: 'COST_UNKNOWN', message: `Cost of ${c.counted} completes from ${c.vendorName} is unknown (${c.cost.reason}).` });
  // Capacity from different vendors is added together (each complete comes from one vendor). That
  // rests on an assumption the data cannot establish, so it is stated whenever it is relied on.
  const countedVendors = [...new Set(contributions.filter((c) => c.counted > 0).map((c) => c.vendorName))];
  if (countedVendors.length > 1) {
    assumptions.push(`Capacity from different vendors (${countedVendors.join(', ')}) is added together on the assumption that their completes are distinct respondents; the recorded data does not establish respondent uniqueness across vendors.`);
  }
  for (const c of knownCost.filter((x) => x.cost.grossCompletesNeeded !== null)) {
    assumptions.push(`${c.vendorName} bills per gross complete: ${c.counted} valid completes are costed as ${c.cost.grossCompletesNeeded} gross completes, assuming its observed rejection rate on this project (${c.cost.rejectionAssumption.ratePct}%, ${c.cost.rejectionAssumption.observationId}) continues.`);
  }
  const cost = {
    status: costStatus,
    currency: currencies.length === 1 ? currencies[0] : null,
    totalCost: costStatus === 'KNOWN' ? knownSubtotal : null,
    knownSubtotal: costStatus === 'PARTIAL' ? knownSubtotal : null,
    confirmedTierCost: confirmedCost,
    byCurrency: currencies.map((cur) => ({ currency: cur, knownCost: money(knownCost.filter((c) => c.cost.currency === cur).reduce((t, c) => t + c.cost.cost, 0)) })),
    unknownItems: unknownCost.length,
    note: costStatus === 'PARTIAL' ? 'Part of the cost is unknown: the known subtotal is a lower bound, not the total.' : costStatus === 'MIXED_CURRENCY' ? 'Costs are in more than one currency and no conversion basis is recorded, so they are not added.' : null,
  };
  if (costed.length > 0) approvals.push({ kind: 'COMMERCIAL', code: 'INCREMENTAL_COST', message: costStatus === 'KNOWN' ? `Commercial approval of the incremental cost (${cost.currency} ${cost.totalCost}).` : 'Commercial approval of an incremental cost that is not fully known.' });

  let budgetStatus = 'NOT_PROVIDED';
  let budgetRemaining = null;
  let overBy = null;
  if (scenario.availableBudget !== null) {
    if (costed.length === 0) { budgetStatus = 'WITHIN_BUDGET'; budgetRemaining = scenario.availableBudget; }
    else if (cost.currency === null || cost.currency !== scenario.budgetCurrency) {
      budgetStatus = 'NOT_ASSESSABLE';
      if (cost.currency !== null) issue('BUDGET_CURRENCY_MISMATCH', 'CRITICAL', `The budget is in ${scenario.budgetCurrency} but the costs are in ${cost.currency}; no conversion basis is recorded.`, { budgetCurrency: scenario.budgetCurrency, costCurrency: cost.currency });
    } else if (costStatus === 'KNOWN') {
      budgetRemaining = money(scenario.availableBudget - cost.totalCost);
      budgetStatus = budgetRemaining >= 0 ? 'WITHIN_BUDGET' : 'OVER_BUDGET';
      if (budgetRemaining < 0) overBy = money(-budgetRemaining);
    } else if (costStatus === 'PARTIAL' && knownSubtotal > scenario.availableBudget) {
      budgetStatus = 'OVER_BUDGET';
      overBy = money(knownSubtotal - scenario.availableBudget);
    } else {
      budgetStatus = 'NOT_ASSESSABLE';
    }
    if (budgetStatus === 'OVER_BUDGET') issue('OVER_BUDGET', 'CRITICAL', `The incremental cost exceeds the available budget of ${scenario.budgetCurrency} ${scenario.availableBudget} by ${scenario.budgetCurrency} ${overBy}${costStatus === 'PARTIAL' ? ' (already on the known part alone)' : ''}.`, { availableBudget: scenario.availableBudget, overBy });
  }
  const budget = {
    status: budgetStatus,
    available: scenario.availableBudget,
    currency: scenario.budgetCurrency,
    remaining: budgetRemaining,
    overBy,
    note: budgetStatus === 'NOT_PROVIDED' ? 'No incremental budget was given, so the budget is unknown, not unlimited.' : budgetStatus === 'NOT_ASSESSABLE' ? 'The cost is not fully known in the budget currency, so it is not known whether it fits.' : null,
  };

  // Deadline.
  if (extension) {
    approvals.push({ kind: 'CLIENT', code: 'DEADLINE_EXTENSION', message: `Client approval to extend the fieldwork deadline by ${extension.hours} hours, to ${toIso(scenarioDeadlineMs)}.` });
  }
  const clientDeliveryMs = project.clientDeliveryAt ? at(project.clientDeliveryAt) : null;
  if (extension && clientDeliveryMs !== null && scenarioDeadlineMs > clientDeliveryMs) {
    issue('EXTENSION_BEYOND_CLIENT_DELIVERY', 'WATCH', `The extended deadline (${toIso(scenarioDeadlineMs)}) is after the client delivery date (${project.clientDeliveryAt}).`, { clientDeliveryAt: project.clientDeliveryAt });
  }
  for (const c of contributions.filter((x) => x.tier === 'CONDITIONAL' && x.counted > 0)) {
    approvals.push({ kind: 'VENDOR', code: 'CONFIRM_CAPACITY', message: `Written confirmation from ${c.vendorName} for ${c.counted} completes${c.deliverBy ? ` by ${c.deliverBy}` : ' with a delivery date'}.` });
  }
  const deadline = {
    originalDeadlineAt: project.deadlineAt,
    scenarioDeadlineAt: toIso(scenarioDeadlineMs),
    extensionHours: extension ? extension.hours : 0,
    hypotheticalExtension: Boolean(extension),
    remainingHours: roundTo(remainingMs / HOUR_MS, 1),
    remainingDays: roundTo(remainingMs / DAY_MS, 2),
    deadlinePassed: ctx.time.deadlinePassed,
    clientDeliveryAt: project.clientDeliveryAt ?? null,
    extensionBeyondClientDelivery: extension && clientDeliveryMs !== null ? scenarioDeadlineMs > clientDeliveryMs : null,
  };

  // Outcome.
  const hypothetical = Boolean(extension) || relaxed.length > 0 || contributions.some((c) => c.requiresExtension && c.counted > 0);
  const blocking = issues.filter((x) => x.blocking);
  let delivery;
  if (ctx.closed) delivery = 'NOT_APPLICABLE';
  else if (aggregateStatus === 'SHORTFALL_REMAINS' || ['SHORTFALL_REMAINS'].includes(quotaStatus)) delivery = 'INFEASIBLE';
  else if (aggregateStatus === 'INDETERMINATE' || ['INDETERMINATE', 'NOT_ESTABLISHED'].includes(quotaStatus)) delivery = 'INDETERMINATE';
  else if (aggregateStatus === 'COVERED_IF_CONDITIONS_MET' || quotaStatus === 'COVERED_IF_CONDITIONS_MET') delivery = 'CONDITIONAL';
  else delivery = hypothetical ? 'FEASIBLE_IF_APPROVED' : 'FEASIBLE';
  // Fully feasible only when the incremental cost is known to fit an available budget: an unknown
  // cost or budget leaves a material commercial constraint unresolved.
  const budgetResolved = costed.length === 0 || budget.status === 'WITHIN_BUDGET';
  if (delivery === 'FEASIBLE' && !budgetResolved) delivery = 'FEASIBLE_PENDING_BUDGET';
  const reasons = [];
  if (delivery === 'INFEASIBLE') reasons.push(aggregateStatus === 'SHORTFALL_REMAINS' ? `The total remains ${aggregate.remainingShortfallConditional} short even with every counted addition.` : 'At least one hard quota cell remains short even with every counted addition.');
  if (delivery === 'INDETERMINATE') reasons.push(aggregateStatus === 'INDETERMINATE' ? 'The baseline cannot be projected.' : quotaStatus === 'NOT_ESTABLISHED' ? 'Joint hard-quota feasibility cannot be established from marginal observations.' : 'At least one hard quota cell cannot be projected.');
  if (delivery === 'CONDITIONAL') reasons.push(jointRelyOnOverlap && aggregateStatus !== 'COVERED_IF_CONDITIONS_MET'
    ? 'Each hard cell is covered on its own, but covering them together assumes that one vendor\'s commitments for overlapping quota groups are different respondents.'
    : 'Coverage depends on capacity that is not confirmed, or not known to be additional to normal delivery.');
  if (delivery === 'FEASIBLE_IF_APPROVED') reasons.push(budgetResolved
    ? 'Coverage depends on a hypothetical change that needs client approval.'
    : 'Coverage depends on a hypothetical change that needs client approval AND on budget confirmation: client approval alone does not make this plan feasible.');
  if (delivery === 'FEASIBLE_PENDING_BUDGET' || (delivery === 'FEASIBLE_IF_APPROVED' && !budgetResolved)) {
    reasons.push(cost.status === 'KNOWN'
      ? `Delivery is covered, but the incremental cost of ${cost.currency} ${cost.totalCost} is not confirmed against an available budget (${budget.status === 'NOT_PROVIDED' ? 'no budget given' : budget.status.toLowerCase().replaceAll('_', ' ')}).`
      : 'Delivery is covered, but the incremental cost is not fully known, so it cannot be confirmed within a budget.');
  }
  if (blocking.length > 0) reasons.unshift(`${blocking.length} constraint violation(s): ${blocking.map((b) => b.code).join(', ')}.`);
  const status = ctx.closed ? 'NOT_APPLICABLE' : blocking.length > 0 ? 'CONSTRAINT_VIOLATION' : delivery;
  // Every condition that still has to be met before the plan could be called feasible, stated together.
  const conditions = [];
  if (!['INFEASIBLE', 'INDETERMINATE', 'NOT_APPLICABLE'].includes(delivery)) {
    if (hypothetical) conditions.push({ code: 'CLIENT_APPROVAL', message: 'Client approval of the hypothetical deadline extension or quota relaxation.' });
    if (!budgetResolved) conditions.push({ code: 'BUDGET_CONFIRMATION', message: cost.status === 'KNOWN' ? `Confirmation that the incremental cost (${cost.currency} ${cost.totalCost}) fits an available budget.` : 'A known incremental cost confirmed within an available budget.' });
    if (aggregateStatus === 'COVERED_IF_CONDITIONS_MET' || (quotaStatus === 'COVERED_IF_CONDITIONS_MET' && !jointRelyOnOverlap)) conditions.push({ code: 'CAPACITY_CONFIRMATION', message: 'Written confirmation of capacity that is unconfirmed or not known to be incremental.' });
    if (jointRelyOnOverlap || (overlapVendors.length > 0 && aggregateStatus === 'COVERED_IF_CONDITIONS_MET')) conditions.push({ code: 'NON_OVERLAP_EVIDENCE', message: 'Evidence that overlapping commitments of one vendor are different respondents.' });
  }

  // Under the CURRENT specification too, when the scenario relaxes a quota.
  let currentSpecification = null;
  if (relaxed.length > 0) {
    const unmetAtCurrent = cellViews.filter((c) => c.relaxed && (c.baselineProjected === null || c.baselineProjected + c.conditionalAdditional < c.target));
    currentSpecification = {
      met: unmetAtCurrent.length === 0 && aggregateStatus !== 'SHORTFALL_REMAINS',
      message: unmetAtCurrent.length === 0
        ? 'The relaxed cells would also reach their current targets in this scenario.'
        : `Under the current specification ${unmetAtCurrent.map((c) => `"${c.label}"`).join(', ')} would still be short. The relaxation changes what counts as delivered only if the client approves it.`,
    };
  }

  const actionsSummary = scenario.actions.map((a) => ({ index: a.index, type: a.type, ...(a.commitmentId ? { commitmentId: a.commitmentId } : {}), ...(a.vendorId ? { vendorId: a.vendorId } : {}), ...(a.completes !== undefined && a.completes !== null ? { completes: a.completes } : {}), ...(a.hours ? { hours: a.hours } : {}), ...(a.cellId ? { cellId: a.cellId, newTarget: a.newTarget } : {}) }));
  return {
    simulationOnly: true,
    notice: NOTICE,
    appliedChanges: [],
    context: { projectId: project.projectId, projectName: project.projectName, fieldworkStage: project.fieldworkStage, referenceTime: toIso(nowMs), rulesVersion: ctx.rules.version, analyticsVersion: ANALYTICS.version, revision: dataset.revision, synthetic: true },
    scenario: { label: scenario.label, actions: actionsSummary, availableBudget: scenario.availableBudget, budgetCurrency: scenario.budgetCurrency },
    outcome: { status, delivery, reasons, conditions, constraintsSatisfied: blocking.length === 0, hypothetical },
    aggregate,
    quota: { status: quotaStatus, cells: cellViews, currentSpecification, note: 'Hard cells only. Soft targets are not delivery constraints. Only quota-cell capacity is applied to a cell.' },
    contributions,
    cost,
    budget,
    deadline,
    issues,
    approvals: dedupe(approvals),
    uncertainties: dedupe(uncertainties),
    assumptions,
    evidence: {
      latestSnapshotId: p.observed.latestSnapshotId,
      latestSnapshotAt: p.observed.asOf,
      paceFromSnapshotId: p.pace.fromSnapshotId,
      paceToSnapshotId: p.pace.toSnapshotId,
      observedPerDay: p.pace.observedPerDay,
      requiredPerDay: p.pace.requiredPerDay,
      freshness: p.freshness.status,
      commitmentIds: contributions.filter((c) => c.commitmentId).map((c) => c.commitmentId),
      quotaObservationIds: cellViews.filter((c) => c.observationId).map((c) => c.observationId),
    },
  };
}

function dedupe(list) {
  const seen = new Set();
  return list.filter((x) => {
    const key = `${x.code}|${x.message}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/* ------------------------------------------------------------------------------------------ */
/* Options and candidates                                                                     */
/* ------------------------------------------------------------------------------------------ */

/** Per valid complete, for ordering only. Unknown cost is null. */
function unitCost(c, dataset) {
  if (!known(c.cpi) || !known(c.cpiBasis)) return null;
  if (c.cpiBasis === 'VALID_COMPLETE') return c.cpi;
  const latest = vendorLatest(dataset, c.projectId, c.vendorId);
  if (!latest || !known(latest.rejectedCompletes) || latest.grossCompletes === 0) return null;
  const rate = calc.rejectionRatePct(latest.grossCompletes, latest.rejectedCompletes);
  return rate >= 100 ? null : c.cpi / (1 - rate / 100);
}

function buildRecoveryOptions(dataset, project, nowMs) {
  const ctx = analytics.projectContext(dataset, project, nowMs);
  const quota = analytics.buildQuotaIntelligence(dataset, project, nowMs, ctx);
  const forecast = analytics.buildDeliveryForecast(dataset, project, nowMs, ctx, quota);
  const vendorNames = new Map((dataset.vendors || []).map((v) => [v.vendorId, v.vendorName]));
  const allocated = (dataset.allocations || []).filter((a) => a.projectId === project.projectId);
  const cellLabels = new Map();
  for (const g of project.quotaGroups || []) for (const c of g.cells) cellLabels.set(c.cellId, { label: c.label, groupName: g.name, enforcement: c.enforcement || 'HARD', target: c.target });

  const commitments = (dataset.commitments || []).filter((c) => c.projectId === project.projectId).map((c) => {
    const reasons = [];
    let eligibility;
    if (c.status === 'DECLINED') { eligibility = 'NOT_COUNTABLE'; reasons.push('Declined.'); }
    else if (!known(c.additionalValidCompletes)) { eligibility = 'NOT_COUNTABLE'; reasons.push('No capacity figure recorded.'); }
    else if (known(c.deliverBy) && at(c.deliverBy) <= nowMs) { eligibility = 'NOT_COUNTABLE'; reasons.push(`Overdue: delivery was promised by ${c.deliverBy}. Reconfirm with a new delivery date before relying on it.`); }
    else if (ctx.time.deadlinePassed) { eligibility = 'NOT_COUNTABLE'; reasons.push('The fieldwork deadline has passed: no further delivery is counted without a hypothetical extension.'); }
    else if (c.capacityBasis === 'INCLUDED_IN_BASELINE') { eligibility = 'NOT_COUNTABLE'; reasons.push('Already part of normal fieldwork delivery, which the baseline projects: adding it would count it twice.'); }
    else if (known(c.deliverBy) && at(c.deliverBy) > ctx.deadlineMs) { eligibility = 'NOT_COUNTABLE'; reasons.push('Delivers after the fieldwork deadline (countable only with an extension).'); }
    else if (c.status === 'CONFIRMED' && known(c.deliverBy) && c.capacityBasis === 'INCREMENTAL') { eligibility = 'CONFIRMED_ELIGIBLE'; }
    else {
      eligibility = 'CONDITIONAL';
      if (c.status !== 'CONFIRMED') reasons.push('Not confirmed.');
      if (c.status === 'CONFIRMED' && !known(c.deliverBy)) reasons.push('Confirmed, but no delivery date stated.');
      if (c.capacityBasis !== 'INCREMENTAL') reasons.push(known(c.capacityBasis) ? 'Not known to be additional to normal delivery.' : 'Capacity basis not declared: not known to be additional to normal delivery.');
    }
    if (known(c.cpi) && !known(c.cpiBasis)) reasons.push('CPI billing basis not declared: cost unknown.');
    const cell = c.quotaCellId ? cellLabels.get(c.quotaCellId) : null;
    return {
      commitmentId: c.commitmentId, vendorId: c.vendorId, vendorName: vendorNames.get(c.vendorId) ?? c.vendorId,
      scope: c.quotaCellId ? 'QUOTA_CELL' : 'PROJECT', quotaCellId: c.quotaCellId ?? null, cellLabel: cell ? cell.label : null,
      status: c.status, capacityBasis: c.capacityBasis ?? null, additionalValidCompletes: c.additionalValidCompletes ?? null, deliverBy: c.deliverBy ?? null,
      cpi: c.cpi ?? null, currency: c.currency ?? null, cpiBasis: c.cpiBasis ?? null, unitCostPerValidComplete: unitCost(c, dataset) === null ? null : money(unitCost(c, dataset)),
      updatedAt: c.updatedAt, ageHours: roundTo((nowMs - at(c.updatedAt)) / HOUR_MS, 1), sourceNote: c.sourceNote ?? null,
      eligibility, reasons,
    };
  });

  const vendors = (dataset.vendors || []).map((v) => {
    const allocation = allocated.find((a) => a.vendorId === v.vendorId) || null;
    const latest = allocation ? vendorLatest(dataset, project.projectId, v.vendorId) : null;
    const elsewhere = (dataset.allocations || []).filter((a) => a.vendorId === v.vendorId && a.projectId !== project.projectId).map((a) => a.projectId);
    return {
      vendorId: v.vendorId, vendorName: v.vendorName, relation: allocation ? 'ALLOCATED' : 'NOT_ALLOCATED',
      allocation: allocation ? { allocatedCompletes: allocation.allocatedCompletes ?? null, cpi: allocation.cpi ?? null, currency: allocation.currency ?? null, cpiBasis: allocation.cpiBasis ?? null, status: allocation.status } : null,
      latestValidCompletes: latest ? calc.netValidCompletes(latest.grossCompletes, latest.rejectedCompletes) : null,
      latestRejectionRatePct: latest ? calc.rejectionRatePct(latest.grossCompletes, latest.rejectedCompletes) : null,
      otherProjects: elsewhere,
      note: allocation ? null : 'Represented in the data on other projects only. Performance elsewhere is not evidence of capacity for this audience.',
    };
  });

  const run = (actions, label) => simulate(dataset, { projectId: project.projectId, expectedRevision: null, availableBudget: null, budgetCurrency: null, label, actions: actions.map((a, index) => ({ index, ...a })) }, nowMs);
  const candidates = [];
  const add = (candidateId, title, strategy, description, actions, extra = {}) => {
    // A candidate with exactly the same actions as an earlier one adds nothing and is not repeated.
    const key = JSON.stringify(actions);
    if (candidates.some((c) => c.scenario && JSON.stringify(c.scenario.actions) === key)) return;
    const result = run(actions, title);
    candidates.push({ candidateId, title, strategy, description, scenario: { projectId: project.projectId, actions }, result: summarise(result), ...extra });
  };

  if (!ctx.closed) {
    add('BASELINE', 'Continue at baseline pace', 'BASELINE', 'No action: observed pace continues to the deadline.', []);
    const eligible = commitments.filter((c) => c.eligibility === 'CONFIRMED_ELIGIBLE');
    const countable = commitments.filter((c) => c.eligibility !== 'NOT_COUNTABLE');
    const commitmentActions = (list) => list.map((c) => ({ type: 'USE_COMMITMENT', commitmentId: c.commitmentId, completes: c.additionalValidCompletes }));
    if (eligible.length > 0) add('CONFIRMED_CAPACITY', 'Use confirmed vendor commitments', 'EXISTING_VENDOR_RECOVERY', 'Every confirmed commitment with a stated amount and a delivery date before the deadline.', commitmentActions(eligible));

    // Greedy: fill each hard cell's projected gap with that cell's cheapest known capacity, then the
    // remaining aggregate gap with project-level capacity. Labelled as a heuristic.
    const baseRun = candidates[0].result;
    const aggregateGap = baseRun.aggregate.baselineShortfall ?? 0;
    const priced = countable.filter((c) => c.unitCostPerValidComplete !== null)
      .sort((a, b) => a.unitCostPerValidComplete - b.unitCostPerValidComplete || a.commitmentId.localeCompare(b.commitmentId));
    if (priced.length > 0 && (aggregateGap > 0 || baseRun.quota.cells.some((c) => c.baselineShortfall > 0))) {
      const picks = [];
      let cellTotal = 0;
      for (const cell of baseRun.quota.cells.filter((c) => c.baselineShortfall > 0)) {
        let need = cell.baselineShortfall;
        for (const c of priced.filter((x) => x.scope === 'QUOTA_CELL' && x.quotaCellId === cell.cellId)) {
          if (need <= 0) break;
          const take = Math.min(need, c.additionalValidCompletes);
          picks.push({ type: 'USE_COMMITMENT', commitmentId: c.commitmentId, completes: take });
          need -= take;
          cellTotal += take;
        }
      }
      let need = aggregateGap - cellTotal;
      for (const c of priced.filter((x) => x.scope === 'PROJECT')) {
        if (need <= 0) break;
        const take = Math.min(need, c.additionalValidCompletes);
        picks.push({ type: 'USE_COMMITMENT', commitmentId: c.commitmentId, completes: take });
        need -= take;
      }
      if (picks.length > 0) {
        add('LOWEST_KNOWN_COST', 'Lowest known incremental cost', 'LOWEST_KNOWN_COST',
          'Greedy heuristic: takes recorded capacity with a known cost, cheapest per valid complete first, only up to each projected gap. It is not proven to be the cheapest possible plan, and capacity with an unknown cost is left out.',
          picks, { heuristic: 'GREEDY_CHEAPEST_KNOWN_UNIT_COST_FIRST' });
      }
    }
    if (countable.some((c) => c.eligibility === 'CONDITIONAL')) {
      add('HIGHEST_SUPPORTED_DELIVERY', 'Highest supported delivery (conditional)', 'CONDITIONAL_RECOVERY', 'Every recorded commitment with a stated amount, confirmed or not. Depends on unconfirmed capacity.', commitmentActions(countable));
    }
    // Hypothetical extension: the shortest whole-day extension that closes the remaining gap at the observed pace.
    const confirmedRun = candidates.find((c) => c.candidateId === 'CONFIRMED_CAPACITY') || candidates[0];
    const gapAfter = confirmedRun.result.aggregate.remainingShortfallConfirmed;
    const pace = forecast.pace.observedPerDay;
    if (gapAfter !== null && gapAfter > 0 && pace !== null && pace > 0) {
      let hours = Math.ceil(gapAfter / pace) * 24;
      for (const cell of confirmedRun.result.quota.cells.filter((c) => c.remainingShortfallConfirmed > 0)) {
        hours = cell.observedPerDay > 0 ? Math.max(hours, Math.ceil(cell.remainingShortfallConfirmed / cell.observedPerDay) * 24) : hours;
      }
      if (hours <= ANALYTICS.maxExtensionHours) {
        add('DEADLINE_EXTENSION', `Hypothetical ${hours / 24}-day deadline extension`, 'DEADLINE_EXTENSION',
          'Confirmed commitments plus the shortest whole-day extension that closes the remaining gap at the observed pace. Requires client approval; nothing is extended.',
          [...(confirmedRun.candidateId === 'CONFIRMED_CAPACITY' ? commitmentActions(eligible) : []), { type: 'EXTEND_DEADLINE', hours }]);
      }
    }
    const best = candidates.map((c) => c.result.outcome.status);
    if (!best.some((s) => ['FEASIBLE', 'FEASIBLE_PENDING_BUDGET', 'FEASIBLE_IF_APPROVED', 'CONDITIONAL'].includes(s))) {
      const top = candidates[candidates.length - 1];
      const indeterminate = best.every((s) => s === 'INDETERMINATE');
      candidates.push(indeterminate
        ? {
          candidateId: 'DATA_REQUIRED', title: 'More evidence needed first', strategy: 'DATA_REQUIRED',
          description: `Recovery cannot be assessed yet: ${top.result.outcome.reasons.join(' ')} Obtain current observations before choosing an action.`,
          scenario: null, result: top.result, gap: null,
        }
        : {
          candidateId: 'ESCALATION_REQUIRED', title: 'Escalation required', strategy: 'ESCALATION',
          description: 'No candidate built from recorded evidence closes the gap. Escalate: new capacity, a client-approved extension or a revised specification is needed.',
          scenario: null, result: top.result,
          gap: { aggregateShortfall: top.result.aggregate.remainingShortfallConditional, hardCellsShort: top.result.quota.cells.filter((c) => c.remainingShortfallConditional > 0).map((c) => ({ cellId: c.cellId, label: c.label, shortfall: c.remainingShortfallConditional })) },
        });
    }
  }

  return {
    context: { projectId: project.projectId, projectName: project.projectName, fieldworkStage: project.fieldworkStage, referenceTime: toIso(nowMs), rulesVersion: ctx.rules.version, analyticsVersion: ANALYTICS.version, revision: dataset.revision, synthetic: true },
    notice: NOTICE,
    applicable: !ctx.closed,
    notApplicableReason: ctx.closed ? 'Fieldwork is closed; recovery is not simulated.' : null,
    baseline: { state: forecast.state, observed: forecast.observed, pace: forecast.pace, baseline: forecast.baseline, time: forecast.time, evidence: forecast.evidence },
    quota: { deliveryStatus: quota.deliveryStatus, outstandingHardRequirements: quota.outstandingHardRequirements, jointFeasibility: quota.jointFeasibility },
    commitments,
    vendors,
    quotaCells: [...cellLabels.entries()].map(([cellId, c]) => ({ cellId, ...c })),
    limits: { maxExtensionHours: ANALYTICS.maxExtensionHours, maxScenarioActions: ANALYTICS.maxScenarioActions },
    candidates,
    candidateOrdering: 'Fixed order: baseline; confirmed commitments; lowest known cost (greedy heuristic); highest supported delivery (conditional); hypothetical deadline extension; then escalation (or "more evidence needed") when none of them closes the gap. A candidate is generated only when the recorded evidence supports it, and never twice with the same actions.',
  };
}

/** The part of a simulation result a candidate list needs. */
function summarise(result) {
  return {
    outcome: result.outcome,
    aggregate: result.aggregate,
    quota: result.quota,
    cost: result.cost,
    budget: result.budget,
    deadline: result.deadline,
    issues: result.issues,
    approvals: result.approvals,
    uncertainties: result.uncertainties,
  };
}

module.exports = { parseScenario, simulate, buildRecoveryOptions, costOf, NOTICE, ACTION_TYPES };
