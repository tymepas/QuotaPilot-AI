'use strict';
/**
 * Ingestion: turning operator input (a form or a CSV file) into store changes.
 *
 * Every function here works on a dataset object handed to it and is deterministic. The
 * same function serves the preview (run on a throw-away copy) and the commit (run on the
 * copy the store is about to save), so what is previewed is exactly what is saved.
 * A batch is all-or-nothing: if any row has an error, the caller saves nothing.
 *
 * Policy for historical observations (see docs/BUSINESS_RULES.md, "Observation history"):
 *   - counts are CUMULATIVE; observations are never summed;
 *   - an observation identical to a stored one is UNCHANGED (safe to re-send or re-import);
 *   - an observation that differs from a stored one at the same time is a CONFLICT and is
 *     refused, unless it is submitted as an explicit correction, in which case the old
 *     record is kept, marked SUPERSEDED, and linked to the new one;
 *   - an out-of-order (historical) observation is accepted only if every cumulative count
 *     fits between its earlier and later neighbours.
 * Nothing is ever silently overwritten.
 */
const model = require('./model');
const csv = require('./csv');
const { sha256, canonicalJson } = require('./store');
const { RULES, STAGES } = require('./rules');

const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;
const SNAPSHOT_VALUE_FIELDS = [...model.SNAPSHOT_COUNT_FIELDS, 'medianLoiMinutes', 'reportedIncidencePct'];
const VENDOR_VALUE_FIELDS = [...model.VENDOR_COUNT_FIELDS, 'reportedIncidencePct', 'medianLoiMinutes', 'cpi', 'currency'];
const ALLOCATION_VALUE_FIELDS = ['allocatedCompletes', 'cpi', 'currency', 'cpiBasis', 'status'];
const COMMITMENT_VALUE_FIELDS = ['vendorId', 'projectId', 'quotaCellId', 'additionalValidCompletes', 'deliverBy', 'cpi', 'currency', 'cpiBasis', 'capacityBasis', 'status', 'sourceNote', 'updatedAt'];
const PROJECT_VALUE_FIELDS = [
  'projectId', 'projectName', 'clientName', 'market', 'marketCode', 'audience', 'fieldworkStage', 'targetSample', 'expectedIncidencePct',
  'incidencePolicy', 'expectedLoiMinutes', 'currency', 'clientCpi', 'budget', 'startAt', 'fullLaunchAt', 'deadlineAt', 'clientDeliveryAt',
  'timezone', 'expectedUpdateIntervalHours', 'overDeliveryTolerancePct', 'ruleOverrides', 'quotaGroups',
];

const pick = (record, fields) => Object.fromEntries(fields.map((f) => [f, record[f] ?? null]));
const sameValues = (a, b, fields) => canonicalJson(pick(a, fields)) === canonicalJson(pick(b, fields));
const nextId = (collection, idField, prefix, width = 5) => {
  const taken = new Set(collection.map((r) => r[idField]));
  for (let n = collection.length + 1; ; n++) {
    const id = `${prefix}${String(n).padStart(width, '0')}`;
    if (!taken.has(id)) return id;
  }
};

/** Collects the outcome of one ingestion run. */
class Run {
  constructor(ctx, meta) {
    this.ctx = ctx;
    this.meta = meta;
    /** @type {Array<{ row: number|null, field: string|null, code: string, message: string }>} */
    this.errors = [];
    /** @type {Array<{ row: number|null, code: string, message: string }>} */
    this.warnings = [];
    this.counts = { created: 0, updated: 0, unchanged: 0, corrected: 0 };
    this.created = { projects: [], snapshots: [], quotaObservations: [], vendors: [], allocations: [], vendorObservations: [], commitments: [], softLaunchReviews: [] };
    this.updated = [];
    this.superseded = [];
    this.projectIds = new Set();
    this.quotaKeys = new Set();
    this.vendorKeys = new Set();
  }

  fail(row, field, code, message) { this.errors.push({ row, field, code, message }); }
  /** A record already stored with the same values: nothing to save, but the project is still named in the audit event. */
  unchanged(projectId) { this.counts.unchanged += 1; this.projectIds.add(projectId); }
  warn(row, code, message) { this.warnings.push({ row, code, message }); }
  // "Now" is the reference clock of the runtime mode: the fixed clock in demo, the injected clock in test, the system clock in operation.
  get latestAllowedMs() { return this.ctx.referenceNowMs + FUTURE_TOLERANCE_MS; }
  future(what) {
    const now = new Date(this.ctx.referenceNowMs).toISOString().replace('.000Z', 'Z');
    const fixed = this.ctx.clockMode && this.ctx.clockMode !== 'SYSTEM' ? ' This workspace runs on a fixed reference clock.' : '';
    return `${what} is later than the service's current time (${now}). It must be a time that has already been observed.${fixed}`;
  }
  provenance() {
    return { kind: this.meta.sourceKind, importId: this.meta.importId ?? null, requestId: this.meta.requestId ?? null, recordedBy: this.meta.actor };
  }
}

const findProject = (ds, projectId) => ds.projects.find((p) => p.projectId === projectId) || null;

/**
 * Checks that a candidate fits a cumulative series: no known count may be below the nearest
 * earlier observation or above the nearest later one.
 */
function seriesProblems(series, candidate, fields, timeField, describe) {
  const at = model.toMs(candidate[timeField]);
  const problems = [];
  for (const field of fields) {
    const value = candidate[field];
    if (value === null || value === undefined) continue;
    let earlier = null;
    let later = null;
    for (const record of series) {
      const known = record[field];
      if (known === null || known === undefined) continue;
      const t = model.toMs(record[timeField]);
      if (t < at && (earlier === null || t > model.toMs(earlier[timeField]))) earlier = record;
      if (t > at && (later === null || t < model.toMs(later[timeField]))) later = record;
    }
    if (earlier && value < earlier[field]) {
      problems.push({ field, code: 'CUMULATIVE_DECREASE',
        message: `${field} is ${value}, but the earlier ${describe} at ${earlier[timeField]} already reported ${earlier[field]}. Cumulative counts cannot fall: check the value, or correct the earlier observation.` });
    }
    if (later && value > later[field]) {
      problems.push({ field, code: 'EXCEEDS_LATER_OBSERVATION',
        message: `${field} is ${value}, but a later ${describe} at ${later[timeField]} reports ${later[field]}. A historical observation must fit between its neighbours.` });
    }
  }
  return problems;
}

/** Adds one project-grain snapshot. Returns CREATED, UNCHANGED, CORRECTED or ERROR. */
function addProjectSnapshot(ds, run, snapshot, { row = null, correctsSnapshotId = null, field = (f) => f } = {}) {
  const project = findProject(ds, snapshot.projectId);
  if (!project) { run.fail(row, field('projectId'), 'UNKNOWN_PROJECT', `Project ${snapshot.projectId} is not registered. Register it before recording observations.`); return 'ERROR'; }
  const at = model.toMs(snapshot.snapshotAt);
  if (at < model.toMs(project.startAt)) {
    run.fail(row, field('snapshotAt'), 'BEFORE_FIELDWORK_START', `snapshotAt is before the project's fieldwork start (${project.startAt}).`);
    return 'ERROR';
  }
  if (at > run.latestAllowedMs) {
    run.fail(row, field('snapshotAt'), 'IN_THE_FUTURE', run.future('snapshotAt'));
    return 'ERROR';
  }

  const series = model.active(ds.snapshots).filter((s) => s.projectId === project.projectId);
  const sameTime = series.find((s) => s.snapshotAt === snapshot.snapshotAt) || null;
  let corrected = null;
  if (correctsSnapshotId) {
    corrected = series.find((s) => s.snapshotId === correctsSnapshotId) || null;
    if (!corrected) { run.fail(row, 'correctsSnapshotId', 'UNKNOWN_SNAPSHOT', `Snapshot ${correctsSnapshotId} is not a current snapshot of ${project.projectId}.`); return 'ERROR'; }
    if (sameTime && sameTime !== corrected) {
      run.fail(row, field('snapshotAt'), 'CONFLICT', `Another snapshot (${sameTime.snapshotId}) already exists at ${snapshot.snapshotAt}.`);
      return 'ERROR';
    }
    if (corrected.snapshotAt === snapshot.snapshotAt && sameValues(corrected, snapshot, SNAPSHOT_VALUE_FIELDS)) {
      run.unchanged(project.projectId);
      return 'UNCHANGED';
    }
  } else if (sameTime) {
    if (sameValues(sameTime, snapshot, SNAPSHOT_VALUE_FIELDS)) { run.unchanged(project.projectId); return 'UNCHANGED'; }
    run.fail(row, field('snapshotAt'), 'CONFLICT',
      `A different snapshot (${sameTime.snapshotId}) is already stored for ${project.projectId} at ${snapshot.snapshotAt}. Stored observations are not overwritten: record a correction of ${sameTime.snapshotId} instead.`);
    return 'ERROR';
  }

  const others = series.filter((s) => s !== corrected);
  const problems = seriesProblems(others, snapshot, model.MONOTONIC_FIELDS, 'snapshotAt', 'snapshot');
  if (problems.length > 0) {
    for (const p of problems) run.fail(row, field(p.field), p.code, p.message);
    return 'ERROR';
  }

  const snapshotId = nextId(ds.snapshots.filter((s) => s.projectId === project.projectId), 'snapshotId', `${project.projectId}-S`, 2);
  const record = {
    ...pick(snapshot, ['projectId', 'snapshotAt', ...SNAPSHOT_VALUE_FIELDS]),
    snapshotId,
    counting: 'CUMULATIVE',
    recordedAt: run.meta.recordedAt,
    source: run.provenance(),
    status: 'ACTIVE',
    corrects: corrected ? corrected.snapshotId : null,
    supersededBy: null,
  };
  if (corrected) {
    const stored = ds.snapshots.find((s) => s.snapshotId === corrected.snapshotId);
    stored.status = 'SUPERSEDED';
    stored.supersededBy = snapshotId;
    stored.supersededAt = run.meta.recordedAt;
    run.superseded.push({ collection: 'snapshots', id: stored.snapshotId, before: pick(stored, SNAPSHOT_VALUE_FIELDS), after: pick(record, SNAPSHOT_VALUE_FIELDS) });
    run.counts.corrected += 1;
  } else {
    run.counts.created += 1;
  }
  ds.snapshots.push(record);
  run.created.snapshots.push(snapshotId);
  run.projectIds.add(project.projectId);
  run.quotaKeys.add(`${project.projectId}|${record.snapshotAt}`);
  run.vendorKeys.add(`${project.projectId}|${record.snapshotAt}`);
  return corrected ? 'CORRECTED' : 'CREATED';
}

/** Adds one quota-grain observation (net valid completes of one cell). */
function addQuotaObservation(ds, run, input, { row = null, correcting = false, field = (f) => f } = {}) {
  const project = findProject(ds, input.projectId);
  if (!project) { run.fail(row, field('projectId'), 'UNKNOWN_PROJECT', `Project ${input.projectId} is not registered.`); return 'ERROR'; }
  if (!model.cellsOf(project).has(input.cellId)) {
    run.fail(row, field('cellId'), 'UNKNOWN_QUOTA_CELL', `Quota cell "${input.cellId}" is not defined for ${project.projectId}.`);
    return 'ERROR';
  }
  const at = model.toMs(input.observedAt);
  if (at < model.toMs(project.startAt)) { run.fail(row, field('observedAt'), 'BEFORE_FIELDWORK_START', 'observedAt is before the project\'s fieldwork start.'); return 'ERROR'; }
  if (at > run.latestAllowedMs) { run.fail(row, field('observedAt'), 'IN_THE_FUTURE', run.future('observedAt')); return 'ERROR'; }

  const existing = model.active(ds.quotaObservations).find((q) => q.projectId === input.projectId && q.cellId === input.cellId && q.observedAt === input.observedAt);
  if (existing && existing.validCompletes === input.validCompletes) { run.unchanged(input.projectId); return 'UNCHANGED'; }
  if (existing && !correcting) {
    run.fail(row, field('validCompletes'), 'CONFLICT',
      `Cell "${input.cellId}" already has ${existing.validCompletes} valid completes recorded at ${input.observedAt}. Stored observations are not overwritten.`);
    return 'ERROR';
  }
  const snapshot = model.active(ds.snapshots).find((s) => s.projectId === input.projectId && s.snapshotAt === input.observedAt);
  if (snapshot && input.validCompletes > snapshot.grossCompletes - snapshot.rejectedCompletes) {
    run.fail(row, field('validCompletes'), 'EXCEEDS_PROJECT', `Cell "${input.cellId}" has ${input.validCompletes} valid completes, more than the project's ${snapshot.grossCompletes - snapshot.rejectedCompletes} net valid completes at that time.`);
    return 'ERROR';
  }
  const observationId = nextId(ds.quotaObservations, 'observationId', 'QO-');
  if (existing) {
    existing.status = 'SUPERSEDED';
    existing.supersededBy = observationId;
    existing.supersededAt = run.meta.recordedAt;
    run.superseded.push({ collection: 'quotaObservations', id: existing.observationId, before: { validCompletes: existing.validCompletes }, after: { validCompletes: input.validCompletes } });
    run.counts.corrected += 1;
  } else {
    run.counts.created += 1;
  }
  ds.quotaObservations.push({
    observationId, grain: 'QUOTA', projectId: input.projectId, cellId: input.cellId, observedAt: input.observedAt, validCompletes: input.validCompletes,
    recordedAt: run.meta.recordedAt, source: run.provenance(), status: 'ACTIVE', corrects: existing ? existing.observationId : null, supersededBy: null,
  });
  run.created.quotaObservations.push(observationId);
  run.projectIds.add(input.projectId);
  run.quotaKeys.add(`${input.projectId}|${input.observedAt}`);
  return existing ? 'CORRECTED' : 'CREATED';
}

/** Adds one vendor observation (VENDOR grain, or VENDOR_QUOTA when quotaCellId is set). */
function addVendorObservation(ds, run, obs, { row = null, correcting = false, field = (f) => f } = {}) {
  const project = findProject(ds, obs.projectId);
  if (!project) { run.fail(row, field('projectId'), 'UNKNOWN_PROJECT', `Project ${obs.projectId} is not registered.`); return 'ERROR'; }
  if (!ds.vendors.some((v) => v.vendorId === obs.vendorId)) {
    run.fail(row, field('vendorId'), 'UNKNOWN_VENDOR', `Vendor ${obs.vendorId} is not known. Import a vendor allocation for it first.`);
    return 'ERROR';
  }
  if (!ds.allocations.some((a) => a.projectId === obs.projectId && a.vendorId === obs.vendorId)) {
    run.fail(row, field('vendorId'), 'VENDOR_NOT_ALLOCATED', `Vendor ${obs.vendorId} is not allocated to ${obs.projectId}. Import the vendor allocation first.`);
    return 'ERROR';
  }
  if (obs.quotaCellId !== null && !model.cellsOf(project).has(obs.quotaCellId)) {
    run.fail(row, field('quotaCellId'), 'UNKNOWN_QUOTA_CELL', `Quota cell "${obs.quotaCellId}" is not defined for ${project.projectId}.`);
    return 'ERROR';
  }
  const at = model.toMs(obs.observedAt);
  if (at < model.toMs(project.startAt)) { run.fail(row, field('observedAt'), 'BEFORE_FIELDWORK_START', 'observedAt is before the project\'s fieldwork start.'); return 'ERROR'; }
  if (at > run.latestAllowedMs) { run.fail(row, field('observedAt'), 'IN_THE_FUTURE', run.future('observedAt')); return 'ERROR'; }

  const series = model.active(ds.vendorObservations)
    .filter((o) => o.projectId === obs.projectId && o.vendorId === obs.vendorId && (o.quotaCellId ?? null) === (obs.quotaCellId ?? null));
  const existing = series.find((o) => o.observedAt === obs.observedAt) || null;
  if (existing && sameValues(existing, obs, VENDOR_VALUE_FIELDS)) { run.unchanged(obs.projectId); return 'UNCHANGED'; }
  if (existing && !correcting) {
    run.fail(row, field('observedAt'), 'CONFLICT',
      `A different observation is already stored for ${obs.vendorId} on ${obs.projectId}${obs.quotaCellId ? ` in cell ${obs.quotaCellId}` : ''} at ${obs.observedAt}. Stored observations are not overwritten.`);
    return 'ERROR';
  }
  const problems = seriesProblems(series.filter((o) => o !== existing), obs, model.VENDOR_MONOTONIC_FIELDS, 'observedAt', 'vendor observation');
  if (problems.length > 0) {
    for (const p of problems) run.fail(row, field(p.field), p.code, p.message);
    return 'ERROR';
  }
  const snapshot = model.active(ds.snapshots).find((s) => s.projectId === obs.projectId && s.snapshotAt === obs.observedAt);
  if (snapshot && obs.grossCompletes > snapshot.grossCompletes) {
    run.fail(row, field('grossCompletes'), 'EXCEEDS_PROJECT', `Vendor gross completes (${obs.grossCompletes}) exceed the project's ${snapshot.grossCompletes} gross completes at that time.`);
    return 'ERROR';
  }
  const observationId = nextId(ds.vendorObservations, 'observationId', 'VO-');
  if (existing) {
    existing.status = 'SUPERSEDED';
    existing.supersededBy = observationId;
    existing.supersededAt = run.meta.recordedAt;
    run.superseded.push({ collection: 'vendorObservations', id: existing.observationId, before: pick(existing, VENDOR_VALUE_FIELDS), after: pick(obs, VENDOR_VALUE_FIELDS) });
    run.counts.corrected += 1;
  } else {
    run.counts.created += 1;
  }
  ds.vendorObservations.push({
    observationId, grain: obs.quotaCellId === null ? 'VENDOR' : 'VENDOR_QUOTA', counting: 'CUMULATIVE',
    ...pick(obs, ['projectId', 'vendorId', 'quotaCellId', 'observedAt', ...VENDOR_VALUE_FIELDS]),
    recordedAt: run.meta.recordedAt, source: run.provenance(), status: 'ACTIVE', corrects: existing ? existing.observationId : null, supersededBy: null,
  });
  run.created.vendorObservations.push(observationId);
  run.projectIds.add(obs.projectId);
  run.vendorKeys.add(`${obs.projectId}|${obs.observedAt}`);
  return existing ? 'CORRECTED' : 'CREATED';
}

/** Adds or updates a vendor and its allocation to a project. Allocations are current state, so an update is allowed and audited. */
function upsertAllocation(ds, run, input, { row = null, field = (f) => f } = {}) {
  const project = findProject(ds, input.projectId);
  if (!project) { run.fail(row, field('projectId'), 'UNKNOWN_PROJECT', `Project ${input.projectId} is not registered.`); return 'ERROR'; }
  let vendor = ds.vendors.find((v) => v.vendorId === input.vendorId) || null;
  if (!vendor) {
    if (!input.vendorName) { run.fail(row, field('vendorName'), 'REQUIRED', `vendor_name is required the first time ${input.vendorId} is used.`); return 'ERROR'; }
    vendor = { vendorId: input.vendorId, vendorName: input.vendorName, recordedAt: run.meta.recordedAt, source: run.provenance() };
    ds.vendors.push(vendor);
    run.created.vendors.push(vendor.vendorId);
    run.counts.created += 1;
  } else if (input.vendorName && input.vendorName !== vendor.vendorName) {
    run.fail(row, field('vendorName'), 'CONFLICT', `${input.vendorId} is already registered as "${vendor.vendorName}". Vendor names are not overwritten by an import.`);
    return 'ERROR';
  }
  const existing = ds.allocations.find((a) => a.projectId === input.projectId && a.vendorId === input.vendorId) || null;
  const values = pick(input, ALLOCATION_VALUE_FIELDS);
  if (!existing) {
    ds.allocations.push({ allocationId: `${input.projectId}:${input.vendorId}`, projectId: input.projectId, vendorId: input.vendorId, ...values, recordedAt: run.meta.recordedAt, source: run.provenance() });
    run.created.allocations.push(`${input.projectId}:${input.vendorId}`);
    run.counts.created += 1;
    run.projectIds.add(input.projectId);
    return 'CREATED';
  }
  if (sameValues(existing, values, ALLOCATION_VALUE_FIELDS)) { run.unchanged(input.projectId); return 'UNCHANGED'; }
  run.updated.push({ collection: 'allocations', id: existing.allocationId, before: pick(existing, ALLOCATION_VALUE_FIELDS), after: values });
  Object.assign(existing, values, { recordedAt: run.meta.recordedAt, source: run.provenance() });
  run.counts.updated += 1;
  run.projectIds.add(input.projectId);
  return 'UPDATED';
}

/** Adds or updates a vendor commitment / capacity record. */
function upsertCommitment(ds, run, input, { row = null, field = (f) => f } = {}) {
  const project = findProject(ds, input.projectId);
  if (!project) { run.fail(row, field('projectId'), 'UNKNOWN_PROJECT', `Project ${input.projectId} is not registered.`); return 'ERROR'; }
  if (!ds.vendors.some((v) => v.vendorId === input.vendorId)) { run.fail(row, field('vendorId'), 'UNKNOWN_VENDOR', `Vendor ${input.vendorId} is not known. Import a vendor allocation for it first.`); return 'ERROR'; }
  // Without an allocation the vendor is not listed for the project, so its capacity would be counted but shown under no vendor.
  if (!ds.allocations.some((a) => a.projectId === input.projectId && a.vendorId === input.vendorId)) {
    run.fail(row, field('vendorId'), 'VENDOR_NOT_ALLOCATED', `Vendor ${input.vendorId} is not allocated to ${input.projectId}. Import the vendor allocation first.`);
    return 'ERROR';
  }
  if (input.quotaCellId !== null && !model.cellsOf(project).has(input.quotaCellId)) {
    run.fail(row, field('quotaCellId'), 'UNKNOWN_QUOTA_CELL', `Quota cell "${input.quotaCellId}" is not defined for ${project.projectId}.`);
    return 'ERROR';
  }
  if (model.toMs(input.updatedAt) > run.latestAllowedMs) { run.fail(row, field('updatedAt'), 'IN_THE_FUTURE', run.future('updated_at')); return 'ERROR'; }
  const values = pick(input, COMMITMENT_VALUE_FIELDS);
  const existing = ds.commitments.find((c) => c.commitmentId === input.commitmentId) || null;
  if (!existing) {
    ds.commitments.push({ commitmentId: input.commitmentId, ...values, recordedAt: run.meta.recordedAt, source: run.provenance() });
    run.created.commitments.push(input.commitmentId);
    run.counts.created += 1;
    run.projectIds.add(input.projectId);
    return 'CREATED';
  }
  if (sameValues(existing, values, COMMITMENT_VALUE_FIELDS)) { run.unchanged(input.projectId); return 'UNCHANGED'; }
  if (existing.projectId !== input.projectId || existing.vendorId !== input.vendorId) {
    run.fail(row, field('commitmentId'), 'CONFLICT', `${input.commitmentId} already belongs to ${existing.vendorId} on ${existing.projectId}.`);
    return 'ERROR';
  }
  if (model.toMs(input.updatedAt) <= model.toMs(existing.updatedAt)) {
    run.fail(row, field('updatedAt'), 'STALE_UPDATE', `${input.commitmentId} was last updated at ${existing.updatedAt}. A change needs a later updated_at, so older information never replaces newer.`);
    return 'ERROR';
  }
  run.updated.push({ collection: 'commitments', id: existing.commitmentId, before: pick(existing, COMMITMENT_VALUE_FIELDS), after: values });
  Object.assign(existing, values, { recordedAt: run.meta.recordedAt, source: run.provenance() });
  run.counts.updated += 1;
  run.projectIds.add(input.projectId);
  return 'UPDATED';
}

/**
 * Cross-record checks once every row is in:
 *  - a mutually exclusive AND exhaustive quota group, fully observed at a project snapshot's
 *    time, must add up to that snapshot's net valid completes;
 *  - vendor-grain gross completes at one time cannot add up to more than the project's.
 * Overlapping groups and different grains are never added together.
 */
function crossChecks(ds, run) {
  for (const key of run.quotaKeys) {
    const [projectId, at] = key.split('|');
    const project = findProject(ds, projectId);
    const snapshot = model.active(ds.snapshots).find((s) => s.projectId === projectId && s.snapshotAt === at);
    if (!project || !snapshot) continue;
    const byCell = new Map(model.active(ds.quotaObservations).filter((q) => q.projectId === projectId && q.observedAt === at).map((q) => [q.cellId, q.validCompletes]));
    for (const group of project.quotaGroups) {
      if (!(group.mutuallyExclusive && group.exhaustive) || !group.cells.every((c) => byCell.has(c.cellId))) continue;
      const sum = group.cells.reduce((total, c) => total + byCell.get(c.cellId), 0);
      const net = snapshot.grossCompletes - snapshot.rejectedCompletes;
      if (sum !== net) {
        run.fail(null, 'quota', 'QUOTA_DOES_NOT_RECONCILE',
          `Quota group "${group.name}" of ${projectId} is mutually exclusive and exhaustive, so its cells must add up to net valid completes at ${at}: cells total ${sum}, net valid is ${net}.`);
      }
    }
  }
  for (const key of run.vendorKeys) {
    const [projectId, at] = key.split('|');
    const snapshot = model.active(ds.snapshots).find((s) => s.projectId === projectId && s.snapshotAt === at);
    if (!snapshot) continue;
    const vendorGross = model.active(ds.vendorObservations)
      .filter((o) => o.projectId === projectId && o.observedAt === at && o.grain === 'VENDOR')
      .reduce((total, o) => total + o.grossCompletes, 0);
    if (vendorGross > snapshot.grossCompletes) {
      run.fail(null, 'vendors', 'VENDORS_EXCEED_PROJECT',
        `Vendor gross completes for ${projectId} at ${at} add up to ${vendorGross}, more than the project's ${snapshot.grossCompletes}.`);
    }
  }
}

function finish(run, operation, extra = {}) {
  const trim = (list) => list.slice(0, 50);
  // A change with any error is refused as a whole. Counting the rows that were acceptable on
  // their own would suggest that they are saved, so a refused change counts nothing.
  if (run.errors.length > 0) run.counts = { created: 0, updated: 0, unchanged: 0, corrected: 0 };
  const changesNothing = run.errors.length === 0 && run.counts.created + run.counts.updated + run.counts.corrected === 0;
  // What the audit event records. CHANGE: business data changed. REPLAY: an identical request was
  // recognised (a re-sent record, or a file that was already imported) and nothing changed.
  const eventType = changesNothing ? 'REPLAY' : 'CHANGE';
  return {
    ok: run.errors.length === 0,
    errors: run.errors,
    warnings: run.warnings,
    counts: run.counts,
    changesNothing,
    eventType,
    projectIds: [...run.projectIds].sort(),
    created: run.created,
    audit: {
      operation,
      eventType,
      actor: run.meta.actor,
      requestId: run.meta.requestId ?? null,
      importId: run.meta.importId ?? null,
      projectIds: [...run.projectIds].sort(),
      rulesVersion: RULES.version,
      summary: {
        counts: run.counts,
        created: Object.fromEntries(Object.entries(run.created).filter(([, ids]) => ids.length > 0).map(([name, ids]) => [name, { count: ids.length, ids: trim(ids) }])),
        updated: trim(run.updated),
        superseded: trim(run.superseded),
        ...extra,
      },
    },
  };
}

// ---------------------------------------------------------------- operations

/**
 * Registers a project for monitoring. Registration only starts monitoring of a survey that
 * is already in fieldwork; it creates and launches nothing.
 */
function applyRegistration(ds, input, ctx, meta) {
  const run = new Run(ctx, { ...meta, sourceKind: 'MANUAL' });
  const { project, errors } = model.normaliseProjectInput(input);
  for (const e of errors) run.fail(null, e.field, e.code, e.message);
  if (run.errors.length > 0) return finish(run, 'registerProject');

  if (project.fieldworkStage === 'COMPLETED') {
    run.fail(null, 'fieldworkStage', 'NOT_IN_FIELDWORK', 'Only a survey that is in fieldwork (soft launch or full launch) can be registered for monitoring.');
  }
  if (model.toMs(project.startAt) > run.latestAllowedMs) {
    run.fail(null, 'startAt', 'NOT_IN_FIELDWORK', `${run.future('The fieldwork start')} Register the project once it is in fieldwork.`);
  }
  if (project.fullLaunchAt && model.toMs(project.fullLaunchAt) > run.latestAllowedMs) {
    run.fail(null, 'fullLaunchAt', 'IN_THE_FUTURE', `${run.future('The full-launch time')} Leave it empty until full launch has happened.`);
  }
  const existing = findProject(ds, project.projectId);
  if (existing) {
    if (sameValues(existing, project, PROJECT_VALUE_FIELDS)) {
      run.counts.unchanged += 1;
      run.projectIds.add(project.projectId);
      return finish(run, 'registerProject');
    }
    run.fail(null, 'projectId', 'DUPLICATE_PROJECT', `Project ${project.projectId} is already registered with different details. Choose another ID.`);
  }
  if (run.errors.length > 0) return finish(run, 'registerProject');

  if (project.fieldworkStage === 'FULL_LAUNCH' && !project.fullLaunchAt) {
    run.warn(null, 'FULL_LAUNCH_TIME_UNKNOWN', 'No full-launch time was given, so delivery pace will use every snapshot, including any taken during soft launch.');
  }
  if (model.toMs(project.deadlineAt) <= ctx.referenceNowMs) run.warn(null, 'DEADLINE_PASSED', 'The fieldwork deadline has already passed.');
  if (project.clientCpi === null && project.budget === null) run.warn(null, 'FINANCIALS_UNKNOWN', 'No CPI or budget was given. They stay unknown; monitoring does not need them.');

  ds.projects.push({
    ...project,
    closedAt: null,
    rulesVersion: RULES.version,
    registeredAt: meta.recordedAt,
    registeredBy: meta.actor,
    source: run.provenance(),
    stageHistory: [{ stage: project.fieldworkStage, effectiveAt: project.fieldworkStage === 'FULL_LAUNCH' && project.fullLaunchAt ? project.fullLaunchAt : project.startAt, recordedAt: meta.recordedAt, recordedBy: meta.actor }],
  });
  run.created.projects.push(project.projectId);
  run.counts.created += 1;
  run.projectIds.add(project.projectId);
  return finish(run, 'registerProject', {
    after: { projectId: project.projectId, projectName: project.projectName, fieldworkStage: project.fieldworkStage, targetSample: project.targetSample, deadlineAt: project.deadlineAt, quotaGroups: project.quotaGroups.length },
  });
}

/**
 * Records one observation of a project: the project-grain snapshot, and optionally the
 * quota cells and vendors observed at the same time. One atomic change.
 * `input.correctsSnapshotId` turns it into an explicit correction of a stored snapshot.
 */
function applySnapshot(ds, input, ctx, meta) {
  const run = new Run(ctx, { ...meta, sourceKind: 'MANUAL' });
  const raw = input && typeof input === 'object' ? input : {};
  const { snapshot, errors } = model.normaliseSnapshotInput(raw, { also: ['correctsSnapshotId', 'quota', 'vendors'] });
  for (const e of errors) run.fail(null, e.field, e.code, e.message);
  const correctsSnapshotId = model.isBlank(raw.correctsSnapshotId) ? null : String(raw.correctsSnapshotId).trim();
  const quotaRows = Array.isArray(raw.quota) ? raw.quota : [];
  const vendorRows = Array.isArray(raw.vendors) ? raw.vendors : [];
  if (!model.isBlank(raw.quota) && !Array.isArray(raw.quota)) run.fail(null, 'quota', 'INVALID_FORMAT', 'quota must be a list of { cellId, validCompletes }.');
  if (!model.isBlank(raw.vendors) && !Array.isArray(raw.vendors)) run.fail(null, 'vendors', 'INVALID_FORMAT', 'vendors must be a list of vendor observations.');
  if (run.errors.length > 0) return finish(run, 'recordSnapshot');

  const outcome = addProjectSnapshot(ds, run, snapshot, { correctsSnapshotId });
  if (outcome === 'ERROR') return finish(run, 'recordSnapshot');
  const correcting = correctsSnapshotId !== null;

  const seenCells = new Set();
  quotaRows.forEach((entry, index) => {
    const reader = new model.FieldReader(entry);
    const cellId = reader.text('cellId', { required: true, pattern: model.CELL_ID_PATTERN, patternHint: 'must be a quota cell ID of the project' });
    const validCompletes = reader.count('validCompletes');
    reader.rejectUnknown('a quota entry');
    for (const e of reader.errors) run.fail(null, `quota[${index}].${e.field}`, e.code, e.message);
    if (reader.errors.length > 0 || validCompletes === null) return; // an empty cell = not reported, not zero
    if (seenCells.has(cellId)) { run.fail(null, `quota[${index}].cellId`, 'DUPLICATE', `Quota cell "${cellId}" is listed twice.`); return; }
    seenCells.add(cellId);
    addQuotaObservation(ds, run, { projectId: snapshot.projectId, cellId, observedAt: snapshot.snapshotAt, validCompletes }, { correcting, field: (f) => `quota[${index}].${f}` });
  });

  const seenVendors = new Set();
  vendorRows.forEach((entry, index) => {
    // The project and the observation time of a vendor entry are those of the snapshot it belongs to.
    for (const field of ['projectId', 'observedAt']) {
      if (entry && typeof entry === 'object' && Object.hasOwn(entry, field)) {
        run.fail(null, `vendors[${index}].${field}`, 'UNKNOWN_FIELD', `"${field}" is not a field of a vendor entry: it is taken from the snapshot. Remove it.`);
      }
    }
    const { observation, errors: vendorErrors } = model.normaliseVendorObservationInput({ ...entry, projectId: snapshot.projectId, observedAt: snapshot.snapshotAt });
    for (const e of vendorErrors) run.fail(null, `vendors[${index}].${e.field}`, e.code, e.message);
    if (vendorErrors.length > 0) return;
    const key = `${observation.vendorId}|${observation.quotaCellId ?? ''}`;
    if (seenVendors.has(key)) { run.fail(null, `vendors[${index}].vendorId`, 'DUPLICATE', `Vendor ${observation.vendorId} is listed twice for the same grain.`); return; }
    seenVendors.add(key);
    addVendorObservation(ds, run, observation, { correcting, field: (f) => `vendors[${index}].${f}` });
  });

  crossChecks(ds, run);
  return finish(run, 'recordSnapshot', { snapshotAt: snapshot.snapshotAt, correctsSnapshotId });
}

/** Identifier of an import: the hash of its type and exact content. The same file always gets the same ID. */
function importIdOf(kind, text) {
  const normalised = String(text ?? '').replace(/^﻿/, '').replace(/\r\n?/g, '\n').trim();
  return `imp_${sha256(`${kind}\n${normalised}`).slice(0, 32)}`;
}

/**
 * Imports one CSV file of one template. All rows or none.
 * A file that was already imported is recognised by its content hash and changes nothing.
 */
function applyCsvImport(ds, kind, text, ctx, meta) {
  const importId = importIdOf(kind, text);
  const run = new Run(ctx, { ...meta, sourceKind: 'CSV', importId });
  const previous = ds.imports.find((record) => record.importId === importId) || null;
  if (previous) {
    // A replay of a file that was already imported, recognised by its content. It creates no
    // business record and no second import record. Its audit event is a REPLAY that carries the
    // same import ID and names the projects of the original import, so the attempt is traceable
    // to what it repeated. The answer is the same every time the file is sent again.
    for (const projectId of previous.projectIds || []) run.projectIds.add(projectId);
    const replayOf = { importId, importedAt: previous.importedAt, importedBy: previous.importedBy };
    return { ...finish(run, 'importCsv', { kind, rowCount: previous.rowCount, replayOf }), importId, kind, rowCount: previous.rowCount, alreadyImported: { importedAt: previous.importedAt, importedBy: previous.importedBy, counts: previous.counts } };
  }
  const { records, errors, rowCount } = csv.readTemplateRows(kind, text);
  for (const e of errors) run.fail(e.row, e.field, e.code, e.message);
  if (run.errors.length > 0) return { ...finish(run, 'importCsv'), importId, kind, rowCount, alreadyImported: null };

  const column = (f) => csv.columnOf(kind, f);
  const seenKeys = new Map();
  const duplicateInFile = (row, key) => {
    if (seenKeys.has(key)) { run.fail(row, null, 'DUPLICATE_ROW', `This row repeats row ${seenKeys.get(key)} (same key). Each observation may appear once per file.`); return true; }
    seenKeys.set(key, row);
    return false;
  };
  const report = (row, list) => { for (const e of list) run.fail(row, column(e.field), e.code, e.message); return list.length > 0; };

  for (const { row, input } of records) {
    if (kind === 'project-snapshots') {
      const { snapshot, errors: rowErrors } = model.normaliseSnapshotInput(input);
      if (report(row, rowErrors) || duplicateInFile(row, `${snapshot.projectId}|${snapshot.snapshotAt}`)) continue;
      addProjectSnapshot(ds, run, snapshot, { row, field: column });
    } else if (kind === 'quota-observations') {
      const reader = new model.FieldReader(input);
      const observation = {
        projectId: reader.text('projectId', { required: true, upper: true, pattern: model.PROJECT_ID_PATTERN, patternHint: 'must look like QP-2601' }),
        cellId: reader.text('cellId', { required: true, pattern: model.CELL_ID_PATTERN, patternHint: 'must be a quota cell ID' }),
        observedAt: reader.timestamp('observedAt', { required: true }),
        validCompletes: reader.count('validCompletes', { required: true }),
      };
      reader.rejectUnknown('a quota observation');
      if (report(row, reader.errors) || duplicateInFile(row, `${observation.projectId}|${observation.cellId}|${observation.observedAt}`)) continue;
      addQuotaObservation(ds, run, observation, { row, field: column });
    } else if (kind === 'vendor-allocations') {
      const { allocation, errors: rowErrors } = model.normaliseAllocationInput(input);
      if (report(row, rowErrors) || duplicateInFile(row, `${allocation.projectId}|${allocation.vendorId}`)) continue;
      upsertAllocation(ds, run, allocation, { row, field: column });
    } else if (kind === 'vendor-observations') {
      const { observation, errors: rowErrors } = model.normaliseVendorObservationInput(input);
      if (report(row, rowErrors) || duplicateInFile(row, `${observation.projectId}|${observation.vendorId}|${observation.quotaCellId ?? ''}|${observation.observedAt}`)) continue;
      addVendorObservation(ds, run, observation, { row, field: column });
    } else if (kind === 'vendor-commitments') {
      const { commitment, errors: rowErrors } = model.normaliseCommitmentInput(input);
      if (report(row, rowErrors) || duplicateInFile(row, commitment.commitmentId)) continue;
      upsertCommitment(ds, run, commitment, { row, field: column });
    }
  }
  crossChecks(ds, run);

  const result = finish(run, 'importCsv', { kind, rowCount });
  if (result.ok) {
    ds.imports.push({
      importId, kind, rowCount, counts: run.counts, projectIds: result.projectIds,
      importedAt: meta.recordedAt, importedBy: meta.actor, requestId: meta.requestId ?? null,
    });
  }
  return { ...result, importId, kind, rowCount, alreadyImported: null };
}

/**
 * Records a person's soft launch decision. The findings are evidence captured at the time;
 * the decision and its reason are the operator's. Nothing is launched or changed elsewhere.
 * @param {(project: any) => { basedOnSnapshotId: string|null, metrics: object, findings: object[] }} evidenceOf
 */
function applySoftLaunchReview(ds, input, ctx, meta, evidenceOf) {
  const run = new Run(ctx, { ...meta, sourceKind: 'MANUAL' });
  const reader = new model.FieldReader(/** @type {any} */ (input));
  const projectId = reader.text('projectId', { required: true, upper: true, pattern: model.PROJECT_ID_PATTERN, patternHint: 'must look like QP-2601' });
  const decision = reader.oneOf('decision', model.REVIEW_DECISIONS, { required: true });
  const reason = reader.text('reason', { required: true, max: model.LIMITS.longText });
  reader.rejectUnknown('a soft launch review');
  for (const e of reader.errors) run.fail(null, e.field, e.code, e.message);
  if (run.errors.length > 0) return finish(run, 'recordSoftLaunchReview');
  const project = findProject(ds, projectId);
  if (!project) { run.fail(null, 'projectId', 'UNKNOWN_PROJECT', `Project ${projectId} is not registered.`); return finish(run, 'recordSoftLaunchReview'); }
  if (project.fieldworkStage !== 'SOFT_LAUNCH') {
    run.fail(null, 'projectId', 'NOT_IN_SOFT_LAUNCH', `${projectId} is not in soft launch, so there is no soft launch to review.`);
    return finish(run, 'recordSoftLaunchReview');
  }
  const evidence = evidenceOf(project);
  const reviewId = nextId(ds.softLaunchReviews, 'reviewId', 'SLR-', 4);
  ds.softLaunchReviews.push({
    reviewId, projectId, decision, reason, decidedBy: meta.actor, decidedAt: meta.recordedAt,
    basedOnSnapshotId: evidence.basedOnSnapshotId, metrics: evidence.metrics, findings: evidence.findings, rulesVersion: RULES.version,
  });
  run.created.softLaunchReviews.push(reviewId);
  run.counts.created += 1;
  run.projectIds.add(projectId);
  return { ...finish(run, 'recordSoftLaunchReview', { decision, basedOnSnapshotId: evidence.basedOnSnapshotId }), reviewId };
}

/**
 * Records that a project's fieldwork stage changed (soft launch -> full launch -> completed).
 * It records what happened in the survey platform; it does not make it happen.
 */
function applyStageUpdate(ds, input, ctx, meta) {
  const run = new Run(ctx, { ...meta, sourceKind: 'MANUAL' });
  const reader = new model.FieldReader(/** @type {any} */ (input));
  const projectId = reader.text('projectId', { required: true, upper: true, pattern: model.PROJECT_ID_PATTERN, patternHint: 'must look like QP-2601' });
  const stage = reader.oneOf('fieldworkStage', STAGES, { required: true });
  const effectiveAt = reader.timestamp('effectiveAt', { required: true });
  reader.rejectUnknown('a fieldwork stage change');
  for (const e of reader.errors) run.fail(null, e.field, e.code, e.message);
  if (run.errors.length > 0) return finish(run, 'updateFieldworkStage');
  const project = findProject(ds, projectId);
  if (!project) { run.fail(null, 'projectId', 'UNKNOWN_PROJECT', `Project ${projectId} is not registered.`); return finish(run, 'updateFieldworkStage'); }
  if (STAGES.indexOf(stage) <= STAGES.indexOf(project.fieldworkStage)) {
    run.fail(null, 'fieldworkStage', 'INVALID_TRANSITION', `${projectId} is already at ${project.fieldworkStage}. A stage can only move forward.`);
  }
  const at = model.toMs(effectiveAt);
  if (at < model.toMs(project.startAt)) run.fail(null, 'effectiveAt', 'BEFORE_FIELDWORK_START', 'effectiveAt is before the fieldwork start.');
  if (at > run.latestAllowedMs) run.fail(null, 'effectiveAt', 'IN_THE_FUTURE', `${run.future('effectiveAt')} Record a stage change after it has happened.`);
  const previous = (project.stageHistory || []).at(-1) || null;
  if (previous && at >= model.toMs(project.startAt) && at < model.toMs(previous.effectiveAt)) {
    run.fail(null, 'effectiveAt', 'OUT_OF_ORDER', `effectiveAt is before the start of the current stage (${previous.stage} from ${previous.effectiveAt}).`);
  }
  if (stage === 'COMPLETED') {
    const latest = model.active(ds.snapshots).filter((s) => s.projectId === projectId).map((s) => s.snapshotAt).sort().at(-1) || null;
    if (latest && at < model.toMs(latest)) {
      run.fail(null, 'effectiveAt', 'BEFORE_LATEST_OBSERVATION', `Fieldwork cannot have closed before figures that were observed afterwards: the latest snapshot is at ${latest}.`);
    }
  }
  if (run.errors.length > 0) return finish(run, 'updateFieldworkStage');
  if (stage === 'FULL_LAUNCH' && at > model.toMs(project.deadlineAt)) {
    run.warn(null, 'AFTER_DEADLINE', 'This full launch is recorded after the fieldwork deadline. Check the time and the deadline.');
  }

  const before = { fieldworkStage: project.fieldworkStage, fullLaunchAt: project.fullLaunchAt, closedAt: project.closedAt ?? null };
  project.fieldworkStage = stage;
  if (stage === 'FULL_LAUNCH') project.fullLaunchAt = effectiveAt;
  if (stage === 'COMPLETED') project.closedAt = effectiveAt;
  project.stageHistory = [...(project.stageHistory || []), { stage, effectiveAt, recordedAt: meta.recordedAt, recordedBy: meta.actor }];
  run.updated.push({ collection: 'projects', id: projectId, before, after: { fieldworkStage: project.fieldworkStage, fullLaunchAt: project.fullLaunchAt, closedAt: project.closedAt ?? null } });
  run.counts.updated += 1;
  run.projectIds.add(projectId);
  return finish(run, 'updateFieldworkStage', { stage, effectiveAt });
}

module.exports = {
  FUTURE_TOLERANCE_MS, SNAPSHOT_VALUE_FIELDS, VENDOR_VALUE_FIELDS,
  applyRegistration, applySnapshot, applyCsvImport, applySoftLaunchReview, applyStageUpdate, importIdOf, seriesProblems,
};
