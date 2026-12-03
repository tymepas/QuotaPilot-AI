'use strict';
/**
 * Internal recovery actions: a person's recorded decision to follow something up.
 *
 * An action is an INTERNAL tracking record. Recording one, or moving its status, never
 * changes a deadline, a quota target, a vendor commitment, an allocation, a CPI, a budget or
 * any other fieldwork figure, and it contacts nobody. "Request a deadline extension" records
 * that somebody will ask the client; the client's answer is an external decision that stays
 * PENDING here until a person records what happened by the ordinary routes.
 *
 * An action starts as a PROPOSAL (typically prepared by the AI copilot from validated
 * evidence, but never approved by it). The trusted web server shows the proposal to the signed-in
 * operator and, on explicit confirmation, sends it with an APPROVAL and a signed operator grant
 * that covers both. This module then decides, under the store's writer lock:
 *
 *   approval is well formed and issued to the operator named by the grant
 *   approval has not been used before             (APPROVAL_REPLAYED; the use is the saved record)
 *   approval is for this store generation         (STORE_GENERATION_MISMATCH)
 *   approval is for the revision stored right now (STALE_APPROVAL)
 *   approval has not expired at this moment       (APPROVAL_EXPIRED; real system clock)
 *   the proposal is exactly the approved one      (APPROVAL_MISMATCH; SHA-256 of its canonical form)
 *   the proposal still holds against current data (PROPOSAL_STALE; the scenario is simulated again)
 *
 * Any failure saves nothing. The record, its audit event and the consumed grant are written in
 * one atomic file replacement (see store.commit).
 */
const model = require('./model');
const recovery = require('./recovery');
const { RULES } = require('./rules');
const { ServiceError, canonicalJson, sha256 } = require('./store');

const { RECOVERY_ACTION_TYPES: TYPES, RECOVERY_ACTION_STATUSES: STATUSES } = model;
const MAX_APPROVAL_LIFETIME_MS = 15 * 60_000;
const APPROVAL_CLOCK_SKEW_MS = 60_000;
const MAX_EVIDENCE = 12;
const INVESTIGATION_ID_PATTERN = /^inv_[A-Za-z0-9_-]{8,40}$/;
const APPROVAL_ID_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;
const SHA256_PATTERN = /^[a-f0-9]{64}$/;
const NOTICE = 'Internal follow-up record only. Nothing is sent, no sample is deployed, and no deadline, quota, vendor commitment, allocation, CPI or budget is changed. External approvals stay pending until a person records the outcome.';

/** What each type is, which parameters it needs and which external decision it waits for. */
const CATALOGUE = Object.freeze({
  REQUEST_VENDOR_CAPACITY_CONFIRMATION: {
    label: 'Request vendor capacity confirmation', needs: ['vendorId'],
    external: { kind: 'VENDOR', code: 'CAPACITY_CONFIRMATION', message: 'Written confirmation from the vendor. Recording this task does not create or confirm a vendor commitment.' },
  },
  REQUEST_ADDITIONAL_SAMPLE: {
    label: 'Request additional sample', needs: ['vendorId'],
    external: { kind: 'VENDOR', code: 'ADDITIONAL_SAMPLE', message: 'The vendor\'s answer on additional sample. Recording this task deploys no sample and creates no commitment.' },
  },
  REQUEST_TARGETED_QUOTA_RECOVERY: {
    label: 'Request targeted quota recovery', needs: ['quotaCellId'],
    external: { kind: 'VENDOR', code: 'QUOTA_CELL_CAPACITY', message: 'Vendor confirmation of capacity for the named quota cell. Recording this task changes no quota.' },
  },
  REQUEST_UPDATED_OBSERVATIONS: {
    label: 'Request updated observations', needs: [],
    external: { kind: 'SOURCE', code: 'UPDATED_OBSERVATIONS', message: 'A current fieldwork observation from the survey platform or vendor. Recording this task records no observation.' },
  },
  INVESTIGATE_LOW_INCIDENCE: { label: 'Investigate low incidence', needs: [], external: null },
  INVESTIGATE_LOI_DEVIATION: { label: 'Investigate LOI deviation', needs: [], external: null },
  REVIEW_QUALITY_REJECTIONS: { label: 'Review quality rejections', needs: [], external: null },
  REQUEST_DEADLINE_EXTENSION: {
    label: 'Request deadline extension', needs: ['extensionHours'],
    external: { kind: 'CLIENT', code: 'DEADLINE_EXTENSION', message: 'Client approval of the extension. Recording this task does not extend the deadline: the project deadline is unchanged.' },
  },
  REQUEST_QUOTA_RELAXATION: {
    label: 'Request quota relaxation', needs: ['quotaCellId', 'newTarget'],
    external: { kind: 'CLIENT', code: 'QUOTA_RELAXATION', message: 'Client approval of the changed quota. Recording this task changes no quota target.' },
  },
  ESCALATE_DELIVERY_RISK: {
    label: 'Escalate delivery risk', needs: [],
    external: { kind: 'MANAGEMENT', code: 'MANAGEMENT_DECISION', message: 'A management decision on the escalated risk.' },
  },
  REQUEST_BUDGET_APPROVAL: {
    label: 'Request budget approval', needs: [],
    external: { kind: 'COMMERCIAL', code: 'BUDGET_APPROVAL', message: 'Commercial approval of the incremental spend. Recording this task approves no spend and changes no budget.' },
  },
});

/** Internal lifecycle. It tracks the follow-up, not anything that happens outside this product. */
const TRANSITIONS = Object.freeze({
  OPEN: ['IN_PROGRESS', 'COMPLETED', 'CANCELLED'],
  IN_PROGRESS: ['COMPLETED', 'CANCELLED'],
  COMPLETED: [],
  CANCELLED: [],
});

const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const projectOf = (dataset, projectId) => dataset.projects.find((p) => p.projectId === projectId) || null;
const cellIdsOf = (project) => new Set((project.quotaGroups || []).flatMap((g) => g.cells.map((c) => c.cellId)));

/** The material part of a simulation: what an approval of the scenario actually relies on. */
function scenarioDigest(result) {
  return {
    status: result.outcome.status,
    conditions: result.outcome.conditions.map((c) => c.code).sort(),
    remainingShortfallConfirmed: result.aggregate.remainingShortfallConfirmed ?? null,
    remainingShortfallConditional: result.aggregate.remainingShortfallConditional ?? null,
    costStatus: result.cost.status,
    totalCost: result.cost.totalCost ?? null,
    currency: result.cost.currency ?? null,
  };
}

/**
 * Reads a proposal strictly and returns its normalised form. Nothing is trusted from the
 * caller: every reference is checked against the stored data, and an unknown field is refused.
 * @returns {{ proposal: any|null, errors: Array<{ field: string|null, code: string, message: string }> }}
 */
function parseProposal(input, dataset) {
  const errors = [];
  const fail = (field, code, message) => { errors.push({ row: null, field, code, message }); };
  const reader = new model.FieldReader(input);
  const projectId = reader.text('projectId', { required: true, upper: true, pattern: model.PROJECT_ID_PATTERN, patternHint: 'must look like QP-2601' });
  const actionType = reader.oneOf('actionType', TYPES, { required: true });
  const description = reader.text('description', { required: true, max: 500 });
  const sourceRevision = reader.number('sourceRevision', { required: true, integer: true, min: 0 });
  const sourceGeneration = reader.text('sourceGeneration', { required: true, max: 80 });
  reader.expect('parameters', 'scenario', 'scenarioResult', 'evidence', 'investigation');
  reader.rejectUnknown('a recovery action proposal');
  for (const e of reader.errors) fail(e.field, e.code, e.message);

  // ---- parameters: a small, closed set
  const parameters = {};
  const rawParameters = input.parameters === undefined || input.parameters === null ? {} : input.parameters;
  if (!isObject(rawParameters)) fail('parameters', 'INVALID_OBJECT', 'parameters must be an object.');
  else {
    const p = new model.FieldReader(rawParameters);
    const values = {
      vendorId: p.text('vendorId', { upper: true, pattern: model.VENDOR_ID_PATTERN, patternHint: 'must look like VN-101' }),
      commitmentId: p.text('commitmentId', { max: 60 }),
      quotaCellId: p.text('quotaCellId', { pattern: model.CELL_ID_PATTERN, patternHint: 'is not a valid quota cell ID' }),
      completes: p.number('completes', { integer: true, min: 1, max: model.LIMITS.count }),
      extensionHours: p.number('extensionHours', { integer: true, min: 1, max: 336 }),
      newTarget: p.number('newTarget', { integer: true, min: 0, max: model.LIMITS.count }),
      amount: p.number('amount', { min: 0 }),
      currency: p.text('currency', { upper: true, pattern: /^[A-Z]{3}$/, patternHint: 'must be a three-letter currency code' }),
      note: p.text('note', { max: 300 }),
    };
    p.rejectUnknown('recovery action parameters');
    for (const e of p.errors) fail(`parameters.${e.field}`, e.code, e.message);
    // Unknown stays unknown: a parameter that was not given is left out, never stored as zero.
    for (const [key, value] of Object.entries(values)) if (value !== null) parameters[key] = value;
  }

  // ---- originating investigation
  let investigation = null;
  if (!isObject(input.investigation)) fail('investigation', 'REQUIRED', 'investigation is required: the investigation this proposal came from.');
  else {
    const r = new model.FieldReader(input.investigation);
    investigation = {
      investigationId: r.text('investigationId', { required: true, pattern: INVESTIGATION_ID_PATTERN, patternHint: 'is not an investigation ID' }),
      mode: r.oneOf('mode', ['MOCK', 'OPENAI'], { required: true }),
      question: r.text('question', { required: true, max: 500 }),
    };
    r.rejectUnknown('an investigation reference');
    for (const e of r.errors) fail(`investigation.${e.field}`, e.code, e.message);
  }

  // ---- evidence the operator reviewed
  const evidence = [];
  if (!Array.isArray(input.evidence) || input.evidence.length === 0) fail('evidence', 'REQUIRED', 'evidence is required: at least one evidence reference from the investigation.');
  else if (input.evidence.length > MAX_EVIDENCE) fail('evidence', 'TOO_MANY', `evidence holds at most ${MAX_EVIDENCE} references.`);
  else {
    const seen = new Set();
    input.evidence.forEach((item, index) => {
      if (!isObject(item)) { fail(`evidence[${index}]`, 'INVALID_OBJECT', 'An evidence reference must be an object.'); return; }
      const r = new model.FieldReader(item);
      const ref = r.text('ref', { required: true, max: 40, pattern: /^E\d{1,3}\.[A-Z]?\d{1,3}$/, patternHint: 'is not an evidence reference' });
      const tool = r.text('tool', { required: true, max: 60, pattern: /^[A-Za-z][A-Za-z0-9]*$/, patternHint: 'is not a tool name' });
      const label = r.text('label', { required: true, max: 200 });
      const rawValue = r.raw('value');
      const unit = r.text('unit', { max: 80 });
      const observedAt = r.timestamp('observedAt');
      r.rejectUnknown('an evidence reference');
      for (const e of r.errors) fail(`evidence[${index}].${e.field}`, e.code, e.message);
      let value = null;
      if (typeof rawValue === 'number' && Number.isFinite(rawValue)) value = rawValue;
      else if (typeof rawValue === 'boolean') value = rawValue;
      else if (typeof rawValue === 'string') value = rawValue.slice(0, 200);
      else if (rawValue !== null && rawValue !== undefined) fail(`evidence[${index}].value`, 'INVALID_VALUE', 'An evidence value must be a number, text, true, false or null.');
      if (ref && seen.has(ref)) fail(`evidence[${index}].ref`, 'DUPLICATE', `Evidence reference ${ref} is listed twice.`);
      if (ref) seen.add(ref);
      evidence.push({ ref, tool, label, value, unit, observedAt });
    });
  }
  if (errors.length > 0) return { proposal: null, errors };

  // ---- references into the stored data
  const project = projectOf(dataset, projectId);
  if (!project) { fail('projectId', 'UNKNOWN_PROJECT', `Project ${projectId} is not registered.`); return { proposal: null, errors }; }
  if (project.fieldworkStage === 'COMPLETED') fail('projectId', 'PROJECT_CLOSED', `${projectId} has completed fieldwork; no recovery follow-up is recorded for it.`);
  for (const needed of CATALOGUE[actionType].needs) {
    if (parameters[needed] === undefined) fail(`parameters.${needed}`, 'REQUIRED', `${needed} is required for "${CATALOGUE[actionType].label}".`);
  }
  if (parameters.amount !== undefined && parameters.currency === undefined) fail('parameters.currency', 'REQUIRED', 'currency is required when an amount is given.');
  if (parameters.vendorId !== undefined) {
    if (!(dataset.vendors || []).some((v) => v.vendorId === parameters.vendorId)) fail('parameters.vendorId', 'UNKNOWN_VENDOR', `Vendor ${parameters.vendorId} is not known.`);
  }
  if (parameters.commitmentId !== undefined) {
    const commitment = (dataset.commitments || []).find((c) => c.commitmentId === parameters.commitmentId);
    if (!commitment || commitment.projectId !== projectId) fail('parameters.commitmentId', 'UNKNOWN_COMMITMENT', `Commitment ${parameters.commitmentId} is not recorded for ${projectId}.`);
    else if (parameters.vendorId !== undefined && commitment.vendorId !== parameters.vendorId) fail('parameters.commitmentId', 'VENDOR_MISMATCH', `Commitment ${parameters.commitmentId} belongs to another vendor.`);
  }
  if (parameters.quotaCellId !== undefined && !cellIdsOf(project).has(parameters.quotaCellId)) {
    fail('parameters.quotaCellId', 'UNKNOWN_QUOTA_CELL', `Quota cell ${parameters.quotaCellId} is not registered for ${projectId}.`);
  }

  // ---- the scenario the proposal relies on, and what it claims the simulation said
  let scenario = null;
  let scenarioResult = null;
  const rawScenario = input.scenario === undefined ? null : input.scenario;
  const rawResult = input.scenarioResult === undefined ? null : input.scenarioResult;
  if (rawScenario !== null) {
    if (!isObject(rawScenario)) fail('scenario', 'INVALID_OBJECT', 'scenario must be an object or null.');
    else {
      const parsed = recovery.parseScenario(rawScenario, dataset);
      for (const e of parsed.errors) fail(`scenario.${e.field ?? ''}`.replace(/\.$/, ''), e.code ?? 'INVALID_SCENARIO', e.message);
      if (parsed.errors.length === 0) {
        if (parsed.scenario.projectId !== projectId) fail('scenario.projectId', 'PROJECT_MISMATCH', 'The scenario is for another project.');
        // Stored as it was given (minus the revision check, which the approval carries).
        const { expectedRevision: _expectedRevision, ...given } = rawScenario;
        scenario = JSON.parse(JSON.stringify(given));
      }
    }
    if (!isObject(rawResult)) fail('scenarioResult', 'REQUIRED', 'scenarioResult is required with a scenario: the simulated outcome that was reviewed.');
    else {
      const r = new model.FieldReader(rawResult);
      const status = r.text('status', { required: true, max: 40 });
      const conditions = r.raw('conditions');
      const confirmed = r.number('remainingShortfallConfirmed', { integer: true, min: 0 });
      const conditional = r.number('remainingShortfallConditional', { integer: true, min: 0 });
      const costStatus = r.text('costStatus', { required: true, max: 40 });
      const totalCost = r.number('totalCost', { min: 0 });
      const currency = r.text('currency', { max: 3 });
      r.rejectUnknown('a scenario result');
      for (const e of r.errors) fail(`scenarioResult.${e.field}`, e.code, e.message);
      if (!Array.isArray(conditions) || conditions.some((c) => typeof c !== 'string' || c.length > 60)) fail('scenarioResult.conditions', 'INVALID_LIST', 'conditions must be a list of condition codes.');
      else scenarioResult = { status, conditions: [...conditions].sort(), remainingShortfallConfirmed: confirmed, remainingShortfallConditional: conditional, costStatus, totalCost, currency };
    }
    const extension = scenario ? (scenario.actions || []).find((a) => a.type === 'EXTEND_DEADLINE') : null;
    if (actionType === 'REQUEST_DEADLINE_EXTENSION' && scenario && (!extension || Number(extension.hours) !== parameters.extensionHours)) {
      fail('parameters.extensionHours', 'SCENARIO_MISMATCH', 'The extension requested is not the extension that was simulated.');
    }
  } else if (rawResult !== null) {
    fail('scenarioResult', 'NOT_ALLOWED', 'scenarioResult is given only together with the scenario it belongs to.');
  }
  if (errors.length > 0) return { proposal: null, errors };

  return {
    proposal: { projectId, actionType, description, parameters, scenario, scenarioResult, evidence, investigation, sourceRevision, sourceGeneration },
    errors,
  };
}

/** External decisions an action waits for: the type's own, plus those the simulated scenario needs. */
function externalDecisions(actionType, simulation) {
  const decisions = [];
  const add = (kind, code, message) => {
    if (!decisions.some((d) => d.kind === kind && d.code === code)) decisions.push({ kind, code, message, status: 'PENDING' });
  };
  const own = CATALOGUE[actionType].external;
  if (own) add(own.kind, own.code, own.message);
  if (simulation) for (const approval of simulation.approvals || []) add(approval.kind, approval.code, approval.message);
  return decisions;
}

/**
 * Checks a normalised proposal against the data as it is now: its source revision and store
 * generation, and, when it relies on a scenario, a fresh deterministic simulation.
 * @returns {{ problems: Array<{ field: string|null, code: string, message: string }>, simulation: any|null, digest: any|null }}
 */
function revalidate(proposal, dataset, generation, referenceNowMs) {
  const problems = [];
  const stale = (field, message, details) => problems.push({ row: null, field, code: 'PROPOSAL_STALE', message, ...(details ? { details } : {}) });
  if (proposal.sourceGeneration !== generation) stale('sourceGeneration', 'The proposal was prepared against another workspace instance. Run the investigation again.');
  if (proposal.sourceRevision !== dataset.revision) {
    stale('sourceRevision', `The data changed since the investigation (revision ${proposal.sourceRevision}, now ${dataset.revision}). Run the investigation again.`);
  }
  let simulation = null;
  let digest = null;
  if (proposal.scenario && problems.length === 0) {
    const parsed = recovery.parseScenario({ ...proposal.scenario, projectId: proposal.projectId }, dataset);
    if (parsed.errors.length > 0) stale('scenario', 'The scenario is no longer valid against the current data.');
    else {
      simulation = recovery.simulate(dataset, parsed.scenario, referenceNowMs);
      digest = scenarioDigest(simulation);
      if (canonicalJson(digest) !== canonicalJson(proposal.scenarioResult)) {
        stale('scenarioResult', 'The simulated outcome is no longer what was reviewed: the deterministic simulation gives a different result now. Run the investigation again.', { reviewed: proposal.scenarioResult, current: digest });
      }
    }
  }
  return { problems, simulation, digest };
}

/** Canonical text and hash of a proposal: what an approval is bound to. */
function proposalIdentity(proposal) {
  const text = canonicalJson(proposal);
  return { proposalJson: text, proposalSha256: sha256(text) };
}

/** Read-only preview: validates and revalidates a proposal and returns exactly what would be recorded. */
function previewAction(dataset, input, generation, referenceNowMs) {
  const { proposal, errors } = parseProposal(input, dataset);
  const base = { preview: true, saved: false, notice: NOTICE, store: { revision: dataset.revision, storeGeneration: generation } };
  if (!proposal) return { ...base, valid: false, errorCount: errors.length, errors, proposal: null, proposalJson: null, proposalSha256: null };
  const check = revalidate(proposal, dataset, generation, referenceNowMs);
  if (check.problems.length > 0) {
    return { ...base, valid: false, errorCount: check.problems.length, errors: check.problems, proposal: null, proposalJson: null, proposalSha256: null };
  }
  const project = projectOf(dataset, proposal.projectId);
  return {
    ...base,
    valid: true,
    errorCount: 0,
    errors: [],
    proposal,
    ...proposalIdentity(proposal),
    actionTypeLabel: CATALOGUE[proposal.actionType].label,
    project: { projectId: project.projectId, projectName: project.projectName, clientName: project.clientName, deadlineAt: project.deadlineAt },
    revalidation: check.simulation
      ? { simulated: true, outcome: check.simulation.outcome, digest: check.digest, uncertainties: check.simulation.uncertainties, matchesProposal: true }
      : { simulated: false, outcome: null, digest: null, uncertainties: [], matchesProposal: true },
    requiredExternalApprovals: externalDecisions(proposal.actionType, check.simulation),
    outstandingConditions: check.simulation ? check.simulation.outcome.conditions : [],
    wouldChange: { recoveryActions: 1, fieldworkData: 'NOTHING' },
  };
}

/** Reads the approval the trusted web server issued. Its fields are covered by the operator grant. */
function parseApproval(input) {
  const invalid = (message) => new ServiceError('APPROVAL_INVALID', message);
  if (!isObject(input)) throw invalid('The approval is not valid.');
  const known = ['approvalId', 'operatorId', 'expectedRevision', 'storeGeneration', 'issuedAtMs', 'expiresAtMs', 'proposalSha256'];
  if (Object.keys(input).some((key) => !known.includes(key))) throw invalid('The approval carries a field that is not part of an approval.');
  const { approvalId, operatorId, expectedRevision, storeGeneration, issuedAtMs, expiresAtMs, proposalSha256 } = input;
  if (typeof approvalId !== 'string' || !APPROVAL_ID_PATTERN.test(approvalId)) throw invalid('The approval has no valid identifier.');
  if (typeof operatorId !== 'string' || operatorId.trim() === '' || operatorId.length > 80) throw invalid('The approval names no operator.');
  if (!Number.isInteger(expectedRevision) || expectedRevision < 0) throw invalid('The approval names no store revision.');
  if (typeof storeGeneration !== 'string' || storeGeneration.trim() === '' || storeGeneration.length > 80) throw invalid('The approval names no store generation.');
  if (!Number.isInteger(issuedAtMs) || !Number.isInteger(expiresAtMs) || expiresAtMs <= issuedAtMs) throw invalid('The approval has no valid lifetime.');
  if (expiresAtMs - issuedAtMs > MAX_APPROVAL_LIFETIME_MS) throw invalid('The approval is longer-lived than this service accepts.');
  if (typeof proposalSha256 !== 'string' || !SHA256_PATTERN.test(proposalSha256)) throw invalid('The approval is not bound to a proposal.');
  return { approvalId, operatorId: operatorId.trim(), expectedRevision, storeGeneration, issuedAtMs, expiresAtMs, proposalSha256 };
}

const nextActionId = (dataset) => {
  const highest = (dataset.recoveryActions || []).reduce((max, a) => Math.max(max, Number(String(a.actionId).slice(3)) || 0), 0);
  return `RA-${String(highest + 1).padStart(4, '0')}`;
};

function resultOf({ errors = [], created = [], updated = 0, projectIds = [], operation, meta, summary = {}, extra = {} }) {
  const ok = errors.length === 0;
  const counts = { created: ok ? created.length : 0, updated: ok ? updated : 0, unchanged: 0, corrected: 0 };
  return {
    ok,
    errors,
    warnings: [],
    counts,
    changesNothing: false,
    eventType: 'CHANGE',
    projectIds,
    created: { recoveryActions: ok ? created : [] },
    ...extra,
    audit: {
      operation,
      eventType: 'CHANGE',
      actor: meta.actor,
      requestId: meta.requestId ?? null,
      importId: null,
      projectIds,
      rulesVersion: RULES.version,
      summary: { counts, ...summary },
    },
  };
}

/**
 * Records an approved proposal as an internal recovery action. Runs under the writer lock
 * (store.commit): every approval check below is atomic with the save.
 *
 * @param {any} dataset the document as stored right now (a private copy)
 * @param {any} proposalInput
 * @param {any} approvalInput
 * @param {{ referenceNowMs: number, systemNowMs: number, generation: string }} ctx
 * @param {{ recordedAt: string, actor: string, requestId: string|null }} meta the actor comes from the verified grant
 */
function applyRecord(dataset, proposalInput, approvalInput, ctx, meta) {
  const approval = parseApproval(approvalInput);
  if (approval.operatorId !== meta.actor) {
    throw new ServiceError('APPROVAL_INVALID', 'The approval was issued to another operator than the one who authorised this change.');
  }
  // Replay first, so a repeated approval is named as one. The use of an approval is the saved
  // action itself: it is persisted with the store and survives any restart of any process.
  const existing = (dataset.recoveryActions || []).find((a) => a.approval && a.approval.approvalId === approval.approvalId);
  if (existing) {
    throw new ServiceError('APPROVAL_REPLAYED', `This approval has already recorded ${existing.actionId}. Nothing was saved.`, { actionId: existing.actionId });
  }
  if (approval.storeGeneration !== ctx.generation) {
    throw new ServiceError('STORE_GENERATION_MISMATCH', 'This approval was given for another workspace instance (the store was reset or restored since). Nothing was saved. Run the investigation again.');
  }
  if (approval.expectedRevision !== dataset.revision) {
    throw new ServiceError('STALE_APPROVAL', `The data changed after this approval was given (revision ${approval.expectedRevision}, now ${dataset.revision}). Nothing was saved. Review the proposal again.`, { expectedRevision: approval.expectedRevision, currentRevision: dataset.revision });
  }
  // Expiry at the moment of execution, on the real system clock, whatever happened in between.
  if (approval.issuedAtMs > ctx.systemNowMs + APPROVAL_CLOCK_SKEW_MS) throw new ServiceError('APPROVAL_INVALID', 'The approval is dated in the future.');
  if (ctx.systemNowMs >= approval.expiresAtMs) {
    throw new ServiceError('APPROVAL_EXPIRED', 'This approval expired before the action was recorded. Nothing was saved. Review the proposal again.');
  }

  const { proposal, errors } = parseProposal(proposalInput, dataset);
  if (!proposal) return resultOf({ errors, operation: 'recordRecoveryAction', meta });
  const identity = proposalIdentity(proposal);
  if (identity.proposalSha256 !== approval.proposalSha256) {
    throw new ServiceError('APPROVAL_MISMATCH', 'The proposal sent for recording is not the proposal that was approved. Nothing was saved.');
  }
  const check = revalidate(proposal, dataset, ctx.generation, ctx.referenceNowMs);
  if (check.problems.length > 0) return resultOf({ errors: check.problems, operation: 'recordRecoveryAction', meta });

  const actionId = nextActionId(dataset);
  const decisions = externalDecisions(proposal.actionType, check.simulation);
  const action = {
    actionId,
    projectId: proposal.projectId,
    actionType: proposal.actionType,
    actionTypeLabel: CATALOGUE[proposal.actionType].label,
    description: proposal.description,
    parameters: proposal.parameters,
    internalOnly: true,
    status: 'OPEN',
    scenario: proposal.scenario,
    // The deterministic result at the moment of approval: the authority for what was approved.
    scenarioResult: check.simulation
      ? { ...check.digest, outcome: check.simulation.outcome, uncertainties: check.simulation.uncertainties, simulatedAt: meta.recordedAt, referenceTime: check.simulation.context.referenceTime }
      : null,
    evidence: proposal.evidence,
    evidenceDigest: sha256(canonicalJson(proposal.evidence)),
    investigation: proposal.investigation,
    sourceRevision: proposal.sourceRevision,
    storeGeneration: ctx.generation,
    approval: {
      approvalId: approval.approvalId,
      approvedBy: meta.actor,
      approvedAt: meta.recordedAt,
      expiresAt: new Date(approval.expiresAtMs).toISOString(),
      expectedRevision: approval.expectedRevision,
      proposalSha256: approval.proposalSha256,
      meaning: 'The operator approved recording this internal follow-up. It is not a client, vendor or commercial approval.',
    },
    requiredExternalApprovals: decisions,
    outstandingConditions: check.simulation ? check.simulation.outcome.conditions : [],
    history: [{ at: meta.recordedAt, by: meta.actor, event: 'RECORDED', fromStatus: null, toStatus: 'OPEN', note: null }],
    createdAt: meta.recordedAt,
    updatedAt: meta.recordedAt,
  };
  dataset.recoveryActions = [...(dataset.recoveryActions || []), action];
  return resultOf({
    created: [actionId],
    projectIds: [proposal.projectId],
    operation: 'recordRecoveryAction',
    meta,
    summary: {
      actionId, actionType: proposal.actionType, status: 'OPEN', approvalId: approval.approvalId, investigationId: proposal.investigation.investigationId,
      evidenceDigest: action.evidenceDigest, proposalSha256: approval.proposalSha256, internalOnly: true, fieldworkDataChanged: false,
      externalDecisionsPending: decisions.map((d) => `${d.kind}:${d.code}`),
    },
    extra: { action, notice: NOTICE },
  });
}

/** Moves an action along its internal lifecycle. It changes the tracking record only. */
function applyStatusUpdate(dataset, input, _ctx, meta) {
  const reader = new model.FieldReader(input);
  const actionId = reader.text('actionId', { required: true, upper: true, pattern: model.RECOVERY_ACTION_ID_PATTERN, patternHint: 'must look like RA-0001' });
  const status = reader.oneOf('status', STATUSES, { required: true });
  const expectedStatus = reader.oneOf('expectedStatus', STATUSES, { required: true });
  const note = reader.text('note', { max: 500 });
  reader.rejectUnknown('a recovery action status change');
  const errors = reader.errors.map((e) => ({ row: null, ...e }));
  const done = (list) => resultOf({ errors: list, operation: 'updateRecoveryActionStatus', meta });
  if (errors.length > 0) return done(errors);
  const action = (dataset.recoveryActions || []).find((a) => a.actionId === actionId);
  if (!action) return done([{ row: null, field: 'actionId', code: 'UNKNOWN_ACTION', message: `No recovery action ${actionId} is recorded.` }]);
  if (action.status !== expectedStatus) {
    return done([{ row: null, field: 'expectedStatus', code: 'ACTION_STATUS_CONFLICT', message: `${actionId} is ${action.status}, not ${expectedStatus}: it was changed in the meantime. Reload and try again.` }]);
  }
  if (!TRANSITIONS[action.status].includes(status)) {
    return done([{ row: null, field: 'status', code: 'INVALID_TRANSITION', message: `${actionId} cannot move from ${action.status} to ${status}.${TRANSITIONS[action.status].length === 0 ? ' It is closed.' : ` Allowed: ${TRANSITIONS[action.status].join(', ')}.`}` }]);
  }
  if (status === 'CANCELLED' && !note) {
    return done([{ row: null, field: 'note', code: 'REQUIRED', message: 'A note is required when an action is cancelled.' }]);
  }
  const before = action.status;
  action.status = status;
  action.updatedAt = meta.recordedAt;
  action.history = [...action.history, { at: meta.recordedAt, by: meta.actor, event: 'STATUS_CHANGED', fromStatus: before, toStatus: status, note }];
  return resultOf({
    updated: 1,
    projectIds: [action.projectId],
    operation: 'updateRecoveryActionStatus',
    meta,
    summary: { actionId, actionType: action.actionType, fromStatus: before, status, internalOnly: true, fieldworkDataChanged: false },
    extra: { action, notice: NOTICE },
  });
}

const summaryOf = (action, projectsById) => ({
  actionId: action.actionId,
  projectId: action.projectId,
  projectName: projectsById.get(action.projectId)?.projectName ?? null,
  clientName: projectsById.get(action.projectId)?.clientName ?? null,
  actionType: action.actionType,
  actionTypeLabel: action.actionTypeLabel,
  description: action.description,
  status: action.status,
  internalOnly: true,
  approvedBy: action.approval.approvedBy,
  approvedAt: action.approval.approvedAt,
  updatedAt: action.updatedAt,
  evidenceCount: action.evidence.length,
  evidenceSummary: action.evidence.slice(0, 3).map((e) => ({ ref: e.ref, label: e.label, value: e.value, unit: e.unit })),
  scenarioStatus: action.scenarioResult ? action.scenarioResult.status : null,
  requiredExternalApprovals: action.requiredExternalApprovals,
  externalDecisionsPending: action.requiredExternalApprovals.filter((d) => d.status === 'PENDING').length,
  outstandingConditions: action.outstandingConditions,
  historyCount: action.history.length,
  allowedTransitions: TRANSITIONS[action.status],
});

/** Parses the filters of the tracking list. */
function parseListFilters(input, dataset) {
  const reader = new model.FieldReader(input);
  const rawProject = reader.text('projectId', { upper: true, max: 20 });
  const rawStatus = reader.text('status', { upper: true, max: 20 });
  reader.rejectUnknown('recovery action filters');
  const errors = [...reader.errors];
  const projectId = !rawProject || rawProject === 'ALL' ? null : rawProject;
  const status = !rawStatus || rawStatus === 'ALL' ? null : rawStatus;
  if (projectId && !model.PROJECT_ID_PATTERN.test(projectId)) errors.push({ field: 'projectId', code: 'INVALID_FORMAT', message: 'projectId must look like QP-2601, or ALL.' });
  else if (projectId && !projectOf(dataset, projectId)) errors.push({ field: 'projectId', code: 'UNKNOWN_PROJECT', message: `Project ${projectId} is not registered.` });
  if (status && !STATUSES.includes(status)) errors.push({ field: 'status', code: 'INVALID_OPTION', message: `status must be one of: ALL, ${STATUSES.join(', ')}.` });
  return { filters: { projectId, status }, errors };
}

/** The operational tracking list, newest first. */
function buildActionList(dataset, filters) {
  const projectsById = new Map(dataset.projects.map((p) => [p.projectId, p]));
  const all = dataset.recoveryActions || [];
  const inProject = all.filter((a) => filters.projectId === null || a.projectId === filters.projectId);
  const actions = inProject.filter((a) => filters.status === null || a.status === filters.status);
  return {
    scope: filters.projectId ?? 'ALL',
    filters,
    total: actions.length,
    totalRecorded: all.length,
    countsByStatus: Object.fromEntries(STATUSES.map((s) => [s, inProject.filter((a) => a.status === s).length])),
    externalDecisionsPending: actions.filter((a) => ['OPEN', 'IN_PROGRESS'].includes(a.status)).reduce((sum, a) => sum + a.requiredExternalApprovals.filter((d) => d.status === 'PENDING').length, 0),
    actions: [...actions].reverse().map((a) => summaryOf(a, projectsById)),
    filterOptions: {
      statuses: STATUSES,
      projects: [...new Set(all.map((a) => a.projectId))].sort().map((id) => ({ projectId: id, projectName: projectsById.get(id)?.projectName ?? null })),
    },
    notice: NOTICE,
  };
}

/** One action with its history and the audit events that recorded it. */
function buildActionDetail(dataset, actionId) {
  const id = typeof actionId === 'string' ? actionId.trim().toUpperCase() : '';
  if (!model.RECOVERY_ACTION_ID_PATTERN.test(id)) throw new ServiceError('INVALID_INPUT', 'actionId must look like RA-0001.');
  const action = (dataset.recoveryActions || []).find((a) => a.actionId === id);
  if (!action) throw new ServiceError('NOT_FOUND', `No recovery action ${id} is recorded.`);
  const projectsById = new Map(dataset.projects.map((p) => [p.projectId, p]));
  const project = projectsById.get(action.projectId);
  const auditEvents = (dataset.auditEvents || [])
    .filter((e) => e.summary && e.summary.actionId === id)
    .map((e) => ({ seq: e.seq, eventId: e.eventId, operation: e.operation, eventType: e.eventType ?? 'CHANGE', actor: e.actor, occurredAt: e.occurredAt, summary: e.summary }));
  return {
    action,
    summary: summaryOf(action, projectsById),
    // The project as it is now, to show that recording the action changed none of it.
    project: project ? { projectId: project.projectId, projectName: project.projectName, clientName: project.clientName, deadlineAt: project.deadlineAt, targetSample: project.targetSample, fieldworkStage: project.fieldworkStage } : null,
    auditEvents,
    allowedTransitions: TRANSITIONS[action.status],
    notice: NOTICE,
  };
}

/** The catalogue as a caller may see it. */
function describeCatalogue() {
  return TYPES.map((type) => ({
    actionType: type,
    label: CATALOGUE[type].label,
    requiredParameters: CATALOGUE[type].needs,
    externalDecision: CATALOGUE[type].external ? { kind: CATALOGUE[type].external.kind, code: CATALOGUE[type].external.code } : null,
  }));
}

module.exports = {
  NOTICE, CATALOGUE, TRANSITIONS, MAX_APPROVAL_LIFETIME_MS, MAX_EVIDENCE,
  parseProposal, proposalIdentity, scenarioDigest, previewAction, parseApproval, applyRecord, applyStatusUpdate,
  parseListFilters, buildActionList, buildActionDetail, describeCatalogue,
};
