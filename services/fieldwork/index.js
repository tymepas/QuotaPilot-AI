'use strict';
/**
 * QuotaPilot AI fieldwork backend.
 *
 * Plain JavaScript classes. Their public static methods are the whole contract: GraftCode
 * Gateway discovers them from package.json and serves each one both as a generated Graft
 * method and as a native MCP tool. There is no server, route, schema or MCP code here.
 *
 *   FieldworkService      reads, previews, analytics and recovery simulation. Never changes data.
 *   FieldworkOperations   mutations. Every one is denied unless it carries a valid, signed,
 *                         single-use operator grant minted by the trusted web server
 *                         (see src/auth.js). The Gateway itself authenticates nobody, so
 *                         the decision is made here, inside each mutation.
 *
 * The service monitors surveys that are ALREADY in fieldwork. "Registering" a project only
 * starts monitoring it. Nothing here scripts, hosts, creates or launches a survey.
 *
 * Every method returns the same envelope, as JSON text (the Gateway types JavaScript values
 * as string | integer | number, so structured values cross it as JSON text):
 *   success: { ok: true,  data: {...}, meta: {...} }
 *   failure: { ok: false, error: { code, message, details? }, meta: {...} }
 *
 * All records are SYNTHETIC demonstration data.
 */
const crypto = require('node:crypto');
const { RULES, RISK_LABELS, STAGES, INCIDENCE_POLICIES, THRESHOLD_UNITS, OVERRIDE_BOUNDS, ANALYTICS } = require('./src/rules');
const { parseTimestamp, CalculationError } = require('./src/calculations');
const store = require('./src/store');
const model = require('./src/model');
const csv = require('./src/csv');
const auth = require('./src/auth');
const ingest = require('./src/ingest');
const performance = require('./src/performance');
const analytics = require('./src/analytics');
const recovery = require('./src/recovery');
const actions = require('./src/actions');
const pkg = require('./package.json');

const { ServiceError } = store;
const MAX_PAYLOAD_BYTES = 256 * 1024;
const MAX_LISTED_PROBLEMS = 200;
const toIso = (ms) => new Date(ms).toISOString().replace('.000Z', 'Z');

const READ_METHODS = [
  'getServiceHealth', 'getPortfolioOverview', 'listProjects', 'getProjectDetails', 'getProjectSnapshots', 'getProjectPerformance',
  'getProjectVendors', 'getAuditTrail', 'getRegistrationOptions', 'listImportTemplates', 'getImportTemplate',
];
const PREVIEW_METHODS = ['previewProjectRegistration', 'previewSnapshot', 'previewCsvImport', 'previewRecoveryAction'];
const ACTION_READ_METHODS = ['listRecoveryActions', 'getRecoveryAction'];
const ANALYSIS_METHODS = [
  'getPortfolioIntelligence', 'getSurveyPerformance', 'getQuotaIntelligence', 'getVendorIntelligence', 'getQualityIntelligence',
  'getDeliveryForecast', 'getRecoveryOptions', 'simulateRecoveryScenario',
];
const WRITE_METHODS = ['registerProject', 'recordSnapshot', 'importCsv', 'recordSoftLaunchReview', 'updateFieldworkStage', 'recordRecoveryAction', 'updateRecoveryActionStatus'];

/**
 * The reference clock is decided by the runtime mode and is never guessed:
 *   demo         fixed: the dataset's own referenceTime, so the demo always tells one story
 *   test         deterministic: QUOTAPILOT_TEST_NOW when injected, else the dataset's referenceTime
 *   operational  the real system clock
 * Ingestion time (recordedAt) and grant expiry always use the real system clock.
 */
function resolveClock(dataset, mode) {
  if (mode === 'operational') return { mode: 'SYSTEM', nowMs: Date.now() };
  if (mode === 'test') {
    const injected = (process.env.QUOTAPILOT_TEST_NOW || '').trim();
    return { mode: 'TEST_CLOCK', nowMs: parseTimestamp(injected || dataset.referenceTime, injected ? 'QUOTAPILOT_TEST_NOW' : 'referenceTime') };
  }
  return { mode: 'DEMO_REFERENCE_TIME', nowMs: parseTimestamp(dataset.referenceTime, 'referenceTime') };
}

/** Everything a call needs: the validated dataset, the store it came from and the clock. */
function open() {
  const { dataset, source, store: location, generation } = store.loadDataset();
  const clock = resolveClock(dataset, location.mode);
  return { dataset, source, location, generation, clock, nowMs: clock.nowMs };
}

function buildMeta(ctx) {
  return {
    service: pkg.name,
    serviceVersion: pkg.version,
    synthetic: true,
    mode: ctx ? ctx.location.mode : null,
    storeKind: ctx ? ctx.location.kind : null,
    clockMode: ctx ? ctx.clock.mode : null,
    referenceTime: ctx ? toIso(ctx.clock.nowMs) : null,
    revision: ctx ? ctx.dataset.revision : null,
    // Identity of this store instance. An approval is bound to it together with the revision.
    storeGeneration: ctx ? ctx.generation : null,
  };
}

function failure(err, ctx) {
  const known = err instanceof ServiceError || err instanceof CalculationError;
  const error = known
    ? { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) }
    : { code: 'INTERNAL_ERROR', message: 'The fieldwork service failed unexpectedly.' };
  return JSON.stringify({ ok: false, error, meta: buildMeta(ctx) });
}

/** Runs one read-only operation and wraps its result or failure in the JSON envelope. */
function respond(operation) {
  let ctx = null;
  try {
    ctx = open();
    return JSON.stringify({ ok: true, data: operation(ctx), meta: buildMeta(ctx) });
  } catch (err) {
    return failure(err, ctx);
  }
}

function findProject(dataset, projectId) {
  if (typeof projectId !== 'string' || projectId.trim() === '') {
    throw new ServiceError('INVALID_INPUT', 'projectId is required, for example QP-2601.');
  }
  const id = projectId.trim().toUpperCase();
  if (!model.PROJECT_ID_PATTERN.test(id)) {
    throw new ServiceError('INVALID_INPUT', 'projectId must look like QP-2601.');
  }
  const project = dataset.projects.find((p) => p.projectId === id);
  if (!project) throw new ServiceError('NOT_FOUND', `No project with ID ${id}.`);
  return project;
}

/** Parses a JSON object argument. The Gateway carries structured input as JSON text. */
function parsePayload(text) {
  if (typeof text !== 'string' || text.trim() === '') throw new ServiceError('INVALID_INPUT', 'A JSON payload is required.');
  if (Buffer.byteLength(text, 'utf8') > MAX_PAYLOAD_BYTES) throw new ServiceError('PAYLOAD_TOO_LARGE', 'The payload is larger than 256 KB.');
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw new ServiceError('INVALID_INPUT', 'The payload is not valid JSON.');
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ServiceError('INVALID_INPUT', 'The payload must be a JSON object.');
  return value;
}

function csvKind(kind) {
  const value = typeof kind === 'string' ? kind.trim() : '';
  if (!csv.KINDS.includes(value)) throw new ServiceError('INVALID_INPUT', `Unknown import type. Use one of: ${csv.KINDS.join(', ')}.`);
  return value;
}

/** What a change does to each affected project, calculated by the same rules as every other view. */
function impactOf(before, after, projectIds, nowMs) {
  const summarise = (dataset, projectId) => {
    const project = dataset.projects.find((p) => p.projectId === projectId);
    if (!project) return null;
    const view = performance.buildProjectSummary(project, performance.performanceOf(dataset, project, nowMs, RULES));
    return {
      fieldworkStage: view.fieldworkStage,
      targetSample: view.targetSample,
      netValidCompletes: view.netValidCompletes,
      remainingSample: view.remainingSample,
      completionPct: view.completionPct,
      rejectionRatePct: view.rejectionRatePct,
      pendingReviewCompletes: view.pendingReviewCompletes,
      requiredPerDay: view.requiredPerDay,
      observedPerDay: view.observedPerDay,
      projectedShortfall: view.projectedShortfall,
      freshnessStatus: view.freshnessStatus,
      latestSnapshotAt: view.latestSnapshotAt,
      riskLevel: view.riskLevel,
      riskLabel: view.riskLabel,
      primaryReason: view.primaryReason,
    };
  };
  return projectIds.slice(0, 25).map((projectId) => ({ projectId, before: summarise(before, projectId), after: summarise(after, projectId) }));
}

/** The part of an ingestion result that is safe and useful to return. The audit record stays inside. */
function describe(result) {
  const { audit: _audit, ok, errors, warnings, ...rest } = result;
  // Long lists are capped; the counts always state the true totals.
  return {
    valid: ok,
    errorCount: errors.length,
    warningCount: warnings.length,
    errors: errors.slice(0, MAX_LISTED_PROBLEMS),
    warnings: warnings.slice(0, MAX_LISTED_PROBLEMS),
    ...rest,
  };
}

/**
 * Runs an ingestion function on a throw-away copy of the data and reports what it WOULD do.
 * The same function runs again on commit, so the preview and the saved result agree.
 */
function preview(apply) {
  return respond((ctx) => {
    const working = JSON.parse(JSON.stringify(ctx.dataset));
    const result = apply(working, { referenceNowMs: ctx.nowMs, clockMode: ctx.clock.mode }, { recordedAt: new Date().toISOString(), actor: 'preview', requestId: null });
    return {
      preview: true,
      saved: false,
      ...describe(result),
      impact: result.ok ? impactOf(ctx.dataset, working, result.projectIds, ctx.nowMs) : [],
    };
  });
}

/**
 * Runs one mutation. Deny by default: nothing is parsed, read for the caller or written
 * until the grant has been verified for exactly this operation and these arguments.
 * The actor is taken from the verified grant only, never from the payload.
 *
 * @param {string} operation
 * @param {string[]} args the business arguments, in order (the grant is bound to their hash)
 * @param {unknown} grant
 * @param {(dataset: any, ctx: object, meta: object) => any} apply ingestion function
 */
function mutate(operation, args, grant, apply) {
  let ctx = null;
  try {
    // 1. Authorise before anything else. Fails closed when writes are not enabled.
    auth.verifyGrant({ grant, operation, args, usedGrants: [] });
    ctx = open();
    const requestId = `req_${crypto.randomUUID()}`;
    let before = null;
    let impact = [];

    const committed = store.commit((working, { nowIso, systemNowMs, generation }) => {
      // 2. Verify again under the writer lock, against the grants already used: replay protection.
      const verified = auth.verifyGrant({ grant, operation, args, usedGrants: working.usedGrants });
      before = JSON.parse(JSON.stringify(working));
      const clock = resolveClock(working, ctx.location.mode);
      // generation and systemNowMs belong to this locked save: a check made against them is atomic with it.
      const result = apply(working, { referenceNowMs: clock.nowMs, clockMode: clock.mode, generation, systemNowMs }, { recordedAt: nowIso, actor: verified.actor, requestId });
      if (!result.ok) {
        // All or nothing: a batch with any error saves nothing and does not consume the grant.
        throw new ServiceError('VALIDATION_FAILED', `Nothing was saved: ${result.errors.length} problem${result.errors.length === 1 ? '' : 's'} found.`, { errors: result.errors.slice(0, MAX_LISTED_PROBLEMS), warnings: result.warnings.slice(0, MAX_LISTED_PROBLEMS), errorCount: result.errors.length });
      }
      impact = impactOf(before, working, result.projectIds, clock.nowMs);
      return { result, audit: result.audit, grant: { jti: verified.jti, exp: verified.exp } };
    });

    ctx = open();
    return JSON.stringify({
      ok: true,
      data: {
        saved: true,
        ...describe(committed.result),
        impact,
        eventId: committed.event.eventId,
        recordedAt: committed.event.occurredAt,
        recordedBy: committed.event.actor,
        requestId,
        revision: committed.revision,
      },
      meta: buildMeta(ctx),
    });
  } catch (err) {
    return failure(err, ctx);
  }
}

class FieldworkService {
  /**
   * Reports that the fieldwork service is running, with its runtime mode, dataset, clock, rules version and whether changes are enabled (read-only).
   * @returns {string} JSON text: { ok, data: { status, mode, writes, runtime, dataset, clock, rulesVersion, analyticsVersion, methods }, meta }.
   */
  static getServiceHealth() {
    return respond(({ dataset, source, clock, location, generation }) => ({
      status: 'OK',
      service: pkg.name,
      serviceVersion: pkg.version,
      mode: location.mode,
      readOnly: !auth.writesEnabled(),
      writes: {
        enabled: auth.writesEnabled(),
        authorisation: 'SIGNED_SINGLE_USE_OPERATOR_GRANT',
        note: auth.writesEnabled()
          ? 'Changes need a signed operator grant issued by the QuotaPilot web server. This service cannot issue one.'
          : 'This instance is read-only: changes are disabled.',
      },
      // Identifies the process that executed this call, so a caller can prove the call ran remotely.
      runtime: { pid: process.pid, nodeVersion: process.version, platform: process.platform },
      // The dataset is identified by name and kind only; no file system location is disclosed.
      dataset: {
        datasetId: dataset.datasetId,
        schemaVersion: dataset.schemaVersion,
        synthetic: dataset.synthetic,
        seed: dataset.seed,
        source,
        storeKind: location.kind,
        revision: dataset.revision,
        storeGeneration: generation,
        projectCount: dataset.projects.length,
        snapshotCount: dataset.snapshots.length,
        quotaObservationCount: dataset.quotaObservations.length,
        vendorCount: dataset.vendors.length,
        vendorObservationCount: dataset.vendorObservations.length,
        importCount: dataset.imports.length,
        auditEventCount: dataset.auditEvents.length,
        recoveryActionCount: (dataset.recoveryActions || []).length,
      },
      clock: { mode: clock.mode, referenceTime: toIso(clock.nowMs), fixed: clock.mode !== 'SYSTEM' },
      rulesVersion: RULES.version,
      analyticsVersion: ANALYTICS.version,
      methods: { read: [...READ_METHODS, ...ACTION_READ_METHODS], preview: PREVIEW_METHODS, analysis: ANALYSIS_METHODS, write: WRITE_METHODS },
    }));
  }

  /**
   * Gets portfolio-level fieldwork totals: active project count, sample target, net valid completes, outstanding sample, the share resting on stale data, risk distribution and data freshness (read-only).
   * @returns {string} JSON text: { ok, data: { activeProjectCount, sample, riskDistribution, freshness, nextDeadlines }, meta }.
   */
  static getPortfolioOverview() {
    return respond(({ dataset, nowMs }) => performance.buildPortfolioOverview(dataset, nowMs, RULES));
  }

  /**
   * Lists every monitored fieldwork project in priority order with its delivery figures, pace, baseline projection, data freshness and risk level (read-only).
   * @returns {string} JSON text: { ok, data: { projects, total }, meta }.
   */
  static listProjects() {
    return respond(({ dataset, nowMs }) => {
      const projects = performance.buildPrioritisedProjects(dataset, nowMs, RULES);
      return { projects, total: projects.length };
    });
  }

  /**
   * Gets one project's registration details and monitoring baseline together with its current performance and evidence-backed risk reasons (read-only).
   * @param {string} projectId Project ID, for example QP-2601.
   * @returns {string} JSON text: { ok, data: { project, performance }, meta }.
   */
  static getProjectDetails(projectId) {
    return respond(({ dataset, nowMs }) => {
      const project = findProject(dataset, projectId);
      return { project, performance: performance.performanceOf(dataset, project, nowMs, RULES) };
    });
  }

  /**
   * Gets one project's historical fieldwork snapshots, oldest first, with source observation time, ingestion time, net valid completes, the change since the previous snapshot and any corrections (read-only).
   * @param {string} projectId Project ID, for example QP-2601.
   * @returns {string} JSON text: { ok, data: { projectId, snapshots, total, currentTotal, metricDefinitions }, meta }. A count that was not reported is null, never 0; inProgress is exact only when every outcome count was reported, otherwise null with inProgressUpperBound and inProgressUnreported.
   */
  static getProjectSnapshots(projectId) {
    return respond(({ dataset }) => {
      const project = findProject(dataset, projectId);
      const all = dataset.snapshots.filter((s) => s.projectId === project.projectId);
      const snapshots = performance.buildSnapshotSeries(all, dataset.quotaObservations.filter((q) => q.projectId === project.projectId));
      return {
        projectId: project.projectId,
        countingConvention: 'CUMULATIVE',
        snapshots,
        total: snapshots.length,
        currentTotal: snapshots.filter((s) => s.status === 'ACTIVE').length,
        metricDefinitions: dataset.metricDefinitions,
      };
    });
  }

  /**
   * Calculates one project's deterministic performance: completion, quality position, incidence by the project's policy, required and observed pace, baseline projection, quota groups, freshness and risk with evidence (read-only).
   * @param {string} projectId Project ID, for example QP-2601.
   * @returns {string} JSON text: { ok, data: { observed, quality, incidence, schedule, freshness, pace, projection, quota, softLaunch, availability, rules, risk }, meta }.
   */
  static getProjectPerformance(projectId) {
    return respond(({ dataset, nowMs }) => performance.performanceOf(dataset, findProject(dataset, projectId), nowMs, RULES));
  }

  /**
   * Gets one project's vendor intelligence: each allocated vendor's allocation, latest cumulative observation, vendor-by-quota observations and capacity commitments, kept as separate grains (read-only).
   * @param {string} projectId Project ID, for example QP-2601.
   * @returns {string} JSON text: { ok, data: { projectId, tracked, vendorCount, vendors, capacity, notes }, meta }.
   */
  static getProjectVendors(projectId) {
    return respond(({ dataset }) => performance.buildProjectVendors(dataset, findProject(dataset, projectId)));
  }

  /**
   * Lists recorded changes, newest first: who changed what and when, for one project or for the whole workspace (read-only).
   * @param {string} projectId Project ID, for example QP-2601, or ALL for every project.
   * @returns {string} JSON text: { ok, data: { scope, total, events, note }, meta }. Each event has an eventType: CHANGE (data changed) or REPLAY (an identical request was recognised and nothing changed).
   */
  static getAuditTrail(projectId) {
    return respond(({ dataset }) => {
      const all = typeof projectId === 'string' && projectId.trim().toUpperCase() === 'ALL';
      const project = all ? null : findProject(dataset, projectId);
      return { scope: project ? project.projectId : 'ALL', ...performance.buildAuditTrail(dataset, { projectId: project ? project.projectId : null, limit: 100 }) };
    });
  }

  /**
   * Gets the choices, defaults, limits and provisional rule thresholds needed to register a project for monitoring (read-only).
   * @returns {string} JSON text: { ok, data: { stages, incidencePolicies, quota, defaults, thresholds, limits }, meta }.
   */
  static getRegistrationOptions() {
    return respond(({ dataset, clock }) => ({
      note: 'Registration starts monitoring a survey that is already in fieldwork. It does not create, script, host or launch a survey.',
      stages: [
        { code: 'SOFT_LAUNCH', label: 'Soft launch', registrable: true },
        { code: 'FULL_LAUNCH', label: 'Full launch', registrable: true },
        { code: 'COMPLETED', label: 'Completed', registrable: false },
      ],
      incidencePolicies: Object.values(INCIDENCE_POLICIES).map((p) => ({ ...p, default: p.code === 'POLICY_A' })),
      quota: { kinds: model.QUOTA_KINDS, enforcements: model.ENFORCEMENTS },
      commitmentStatuses: model.COMMITMENT_STATUSES,
      reviewDecisions: model.REVIEW_DECISIONS,
      defaults: {
        incidencePolicy: 'POLICY_A',
        expectedUpdateIntervalHours: RULES.freshness.expectedUpdateIntervalHours,
        overDeliveryTolerancePct: RULES.overDelivery.tolerancePct,
        timezone: 'UTC',
        countingConvention: 'CUMULATIVE',
      },
      thresholds: {
        version: RULES.version,
        provisional: true,
        note: 'Provisional working thresholds, not industry standards. A project may override the listed ones.',
        values: Object.entries(THRESHOLD_UNITS).map(([key, unit]) => {
          const [section, name] = key.split('.');
          const bounds = OVERRIDE_BOUNDS[key] || null;
          return { key, value: RULES[section][name], unit, overridable: bounds !== null, min: bounds ? bounds[0] : null, max: bounds ? bounds[1] : null };
        }),
      },
      limits: { text: model.LIMITS.text, longText: model.LIMITS.longText, quotaGroups: model.LIMITS.quotaGroups, quotaCells: model.LIMITS.quotaCells, payloadBytes: MAX_PAYLOAD_BYTES },
      existingProjectIds: dataset.projects.map((p) => p.projectId),
      knownVendors: dataset.vendors.map((v) => ({ vendorId: v.vendorId, vendorName: v.vendorName })),
      riskLabels: RISK_LABELS,
      stageOrder: STAGES,
      clock: { mode: clock.mode, referenceTime: toIso(clock.nowMs) },
    }));
  }

  /**
   * Lists the CSV import templates, one per observation grain, with their columns, required fields and size limits (read-only).
   * @returns {string} JSON text: { ok, data: { templates, limits }, meta }.
   */
  static listImportTemplates() {
    return respond(() => ({
      templates: csv.KINDS.map((kind) => {
        const t = csv.TEMPLATES[kind];
        return { kind, title: t.title, grain: t.grain, fileName: t.fileName, description: t.description, columns: t.columns.map(({ name, required, type, description }) => ({ name, required, type, description })) };
      }),
      limits: { maxBytes: csv.MAX_BYTES, maxRows: csv.MAX_ROWS },
      rules: [
        'One file holds one grain. Grains are never mixed or added together.',
        'Counts are cumulative since fieldwork start.',
        'An empty cell means "not reported". Zero means zero.',
        'Timestamps are ISO 8601 in UTC, for example 2026-12-03T08:00:00Z.',
        'A file is imported completely or not at all.',
      ],
    }));
  }

  /**
   * Gets one CSV import template as CSV text with example rows (read-only).
   * @param {string} kind Template type: project-snapshots, quota-observations, vendor-allocations, vendor-observations or vendor-commitments.
   * @returns {string} JSON text: { ok, data: { kind, fileName, csv, columns }, meta }.
   */
  static getImportTemplate(kind) {
    return respond(() => {
      const value = csvKind(kind);
      const t = csv.TEMPLATES[value];
      return { kind: value, title: t.title, grain: t.grain, fileName: t.fileName, description: t.description, csv: csv.templateCsv(value), columns: t.columns.map(({ name, required, type, description }) => ({ name, required, type, description })) };
    });
  }

  /**
   * Validates a project registration and shows what would be saved, without saving anything (read-only preview).
   * @param {string} payloadJson JSON object text with the registration fields, for example {"projectId":"QP-2701","projectName":"...","targetSample":500}. A field that is not part of a registration is refused, not ignored.
   * @returns {string} JSON text: { ok, data: { preview, valid, errors, warnings, counts, impact }, meta }.
   */
  static previewProjectRegistration(payloadJson) {
    return preview((dataset, ctx, meta) => ingest.applyRegistration(dataset, parsePayload(payloadJson), ctx, meta));
  }

  /**
   * Validates a fieldwork snapshot for a monitored project and shows the recalculated figures it would produce, without saving anything (read-only preview).
   * @param {string} payloadJson JSON object text with cumulative counts, for example {"projectId":"QP-2601","snapshotAt":"2026-12-03T08:00:00Z","grossCompletes":700,"rejectedCompletes":21}. Leave a count out when it was not reported (never send 0 for unknown). A field that is not part of a snapshot is refused, not ignored.
   * @returns {string} JSON text: { ok, data: { preview, valid, errors, warnings, counts, impact }, meta }.
   */
  static previewSnapshot(payloadJson) {
    return preview((dataset, ctx, meta) => ingest.applySnapshot(dataset, parsePayload(payloadJson), ctx, meta));
  }

  /**
   * Validates a CSV file against one import template and shows row-level problems and what would be saved, without saving anything (read-only preview).
   * @param {string} kind Template type: project-snapshots, quota-observations, vendor-allocations, vendor-observations or vendor-commitments.
   * @param {string} csvText The CSV file content as text, header row first.
   * @returns {string} JSON text: { ok, data: { preview, valid, importId, rowCount, errors, warnings, counts, alreadyImported, impact }, meta }.
   */
  static previewCsvImport(kind, csvText) {
    return preview((dataset, ctx, meta) => ingest.applyCsvImport(dataset, csvKind(kind), csvText, ctx, meta));
  }

  /**
   * Gets the portfolio command centre for a filtered scope: KPIs with reporting coverage, the monitoring table and a rule-based priority queue of operational issues with evidence (read-only).
   * @param {string} filtersJson JSON object text of filters, or {} for all projects: {"search":"","client":"","market":"","stage":"FULL_LAUNCH","risk":"CRITICAL","freshness":"STALE","deadlineWithinDays":3,"sort":"deadlineAt","direction":"ASC"}. Every field is optional; an unknown field is refused.
   * @returns {string} JSON text: { ok, data: { scope, filtersApplied, kpis, attention, projects, filterOptions }, meta }. Aggregates cover active projects in scope; unknown figures are left out and counted, never taken as 0.
   */
  static getPortfolioIntelligence(filtersJson) {
    return respond(({ dataset, nowMs }) => {
      const { filters, errors } = analytics.parsePortfolioFilters(parsePayload(filtersJson));
      if (errors.length > 0) throw new ServiceError('INVALID_FILTERS', `${errors.length} filter problem${errors.length === 1 ? '' : 's'} found.`, { errors });
      return analytics.buildPortfolioIntelligence(dataset, nowMs, filters);
    });
  }

  /**
   * Analyses one project's survey performance: traffic outcomes, incidence by policy with comparability, LOI, interval changes, local calendar days, completion checkpoints and evidence-backed findings with hypotheses (read-only).
   * @param {string} projectId Project ID, for example QP-2601.
   * @returns {string} JSON text: { ok, data: { context, traffic, conversion, incidence, loi, series, intervals, calendarDays, checkpoints, corrections, findings }, meta }. Findings carry a stable code, severity, basis (OBSERVED, CALCULATED, PROJECTION, MISSING_DATA, HUMAN_DECISION) and evidence; hypotheses are not established causes.
   */
  static getSurveyPerformance(projectId) {
    return respond(({ dataset, nowMs }) => analytics.buildSurveyPerformance(dataset, findProject(dataset, projectId), nowMs));
  }

  /**
   * Analyses one project's quota groups and cells: hard and soft targets, latest counts, required and observed pace, baseline cell projections, risk status, joint feasibility and outstanding hard requirements, never summing overlapping groups (read-only).
   * @param {string} projectId Project ID, for example QP-2604.
   * @returns {string} JSON text: { ok, data: { context, deliveryStatus, summary, jointFeasibility, groups, outstandingHardRequirements, findings, notes }, meta }.
   */
  static getQuotaIntelligence(projectId) {
    return respond(({ dataset, nowMs }) => analytics.buildQuotaIntelligence(dataset, findProject(dataset, projectId), nowMs));
  }

  /**
   * Analyses vendor performance for one project (allocations, delivery, rates with their denominators, pace, capacity and commitment status, comparison and data coverage), or across the portfolio with ALL; no composite vendor score is formed (read-only).
   * @param {string} projectId Project ID, for example QP-2605, or ALL for the portfolio vendor overview.
   * @returns {string} JSON text: { ok, data: { context, vendors, comparison, capacity, findings, notes }, meta } for a project, or { ok, data: { scope, vendors, notes }, meta } for ALL.
   */
  static getVendorIntelligence(projectId) {
    return respond(({ dataset, nowMs }) => {
      if (typeof projectId === 'string' && projectId.trim().toUpperCase() === 'ALL') return analytics.buildPortfolioVendors(dataset, nowMs);
      return analytics.buildVendorIntelligence(dataset, findProject(dataset, projectId), nowMs);
    });
  }

  /**
   * Analyses one project's quality position: confirmed rejections, pending review, net valid, replacement requirement, falls in net valid, reopened quota requirements and vendor-level rejections where reported (read-only).
   * @param {string} projectId Project ID, for example QP-2605.
   * @returns {string} JSON text: { ok, data: { context, definitions, position, series, intervals, reopenedQuotaRequirements, vendors, findings }, meta }.
   */
  static getQualityIntelligence(projectId) {
    return respond(({ dataset, nowMs }) => analytics.buildQualityIntelligence(dataset, findProject(dataset, projectId), nowMs));
  }

  /**
   * Explains one project's baseline delivery forecast step by step: observed net valid, required and observed pace, the illustrative constant-pace projection, quota-level projections, evidence availability and assumptions; vendor capacity is never part of it (read-only).
   * @param {string} projectId Project ID, for example QP-2602.
   * @returns {string} JSON text: { ok, data: { context, state, observed, time, pace, baseline, timeToTarget, quota, evidence, assumptions, explanation, risk }, meta }. No probability is given; the projection is not a guarantee.
   */
  static getDeliveryForecast(projectId) {
    return respond(({ dataset, nowMs }) => analytics.buildDeliveryForecast(dataset, findProject(dataset, projectId), nowMs));
  }

  /**
   * Lists one project's recovery inputs and deterministic candidate scenarios (baseline, confirmed commitments, lowest known cost, conditional capacity, hypothetical extension, escalation), each already simulated; simulation only, nothing is changed (read-only).
   * @param {string} projectId Project ID, for example QP-2602.
   * @returns {string} JSON text: { ok, data: { context, notice, baseline, quota, commitments, vendors, quotaCells, candidates, candidateOrdering }, meta }.
   */
  static getRecoveryOptions(projectId) {
    return respond(({ dataset, nowMs }) => recovery.buildRecoveryOptions(dataset, findProject(dataset, projectId), nowMs));
  }

  /**
   * Simulates one recovery scenario against the recorded data and returns delivery, quota, cost, budget, constraint, approval and assumption findings; simulation only, it changes no data, deadline, quota, CPI or allocation (read-only).
   * @param {string} scenarioJson JSON object text: {"projectId":"QP-2602","expectedRevision":0,"availableBudget":600,"budgetCurrency":"EUR","actions":[{"type":"USE_COMMITMENT","commitmentId":"CM-2602-01","completes":120},{"type":"REQUEST_ADDITIONAL","vendorId":"VN-102","completes":50,"cpi":4.5,"currency":"EUR","cpiBasis":"VALID_COMPLETE"},{"type":"EXTEND_DEADLINE","hours":48},{"type":"RELAX_QUOTA","cellId":"A55P","newTarget":200}]}. Unknown fields are refused; omit availableBudget when unknown.
   * @returns {string} JSON text: { ok, data: { simulationOnly, notice, appliedChanges, outcome, aggregate, quota, contributions, cost, budget, deadline, issues, approvals, uncertainties, assumptions, evidence }, meta }. outcome.status is FEASIBLE, FEASIBLE_PENDING_BUDGET, FEASIBLE_IF_APPROVED, CONDITIONAL, INFEASIBLE, INDETERMINATE, CONSTRAINT_VIOLATION or NOT_APPLICABLE.
   */
  static simulateRecoveryScenario(scenarioJson) {
    return respond(({ dataset, nowMs }) => {
      const { scenario, errors } = recovery.parseScenario(parsePayload(scenarioJson), dataset);
      if (errors.length > 0) throw new ServiceError('INVALID_SCENARIO', `The scenario has ${errors.length} problem${errors.length === 1 ? '' : 's'}; nothing was simulated.`, { errors: errors.slice(0, MAX_LISTED_PROBLEMS) });
      if (scenario.expectedRevision !== null && scenario.expectedRevision !== dataset.revision) {
        throw new ServiceError('STALE_REVISION', `The data changed since the scenario was prepared (revision ${scenario.expectedRevision}, now ${dataset.revision}). Reload the recovery options and simulate again.`, { expectedRevision: scenario.expectedRevision, currentRevision: dataset.revision });
      }
      return recovery.simulate(dataset, scenario, nowMs);
    });
  }

  /**
   * Validates a proposed internal recovery follow-up against the current data, simulates its scenario again and shows exactly what would be recorded, without saving anything (read-only preview).
   * @param {string} proposalJson JSON object text: {"projectId":"QP-2602","actionType":"REQUEST_DEADLINE_EXTENSION","description":"...","parameters":{"extensionHours":72},"scenario":{"projectId":"QP-2602","actions":[{"type":"EXTEND_DEADLINE","hours":72}]},"scenarioResult":{"status":"FEASIBLE_IF_APPROVED","conditions":["CLIENT_APPROVAL"],"remainingShortfallConfirmed":0,"remainingShortfallConditional":0,"costStatus":"KNOWN","totalCost":492,"currency":"EUR"},"evidence":[{"ref":"E4.1","tool":"simulateRecoveryScenario","label":"...","value":0,"unit":"completes","observedAt":null}],"investigation":{"investigationId":"inv_...","mode":"MOCK","question":"..."},"sourceRevision":0,"sourceGeneration":"..."}. scenario and scenarioResult are null when the follow-up relies on no simulation. Unknown fields are refused.
   * @returns {string} JSON text: { ok, data: { preview, saved, valid, errors, proposal, proposalJson, proposalSha256, revalidation, requiredExternalApprovals, outstandingConditions, store, notice }, meta }. A valid preview approves nothing: recording needs an operator approval and a signed grant from the QuotaPilot web server.
   */
  static previewRecoveryAction(proposalJson) {
    return respond(({ dataset, generation, nowMs }) => actions.previewAction(dataset, parsePayload(proposalJson), generation, nowMs));
  }

  /**
   * Lists recorded internal recovery follow-ups, newest first, with their internal status, the operator approval and the external decisions still pending, for one project or for all (read-only).
   * @param {string} filtersJson JSON object text: {"projectId":"QP-2602","status":"OPEN"}; use "ALL" or leave a field out for no filter. An unknown field is refused.
   * @returns {string} JSON text: { ok, data: { scope, filters, total, countsByStatus, externalDecisionsPending, actions, filterOptions, notice }, meta }. A recorded action is an internal tracking record; it is never an executed external action.
   */
  static listRecoveryActions(filtersJson) {
    return respond(({ dataset }) => {
      const { filters, errors } = actions.parseListFilters(parsePayload(filtersJson), dataset);
      if (errors.length > 0) throw new ServiceError('INVALID_FILTERS', `${errors.length} filter problem${errors.length === 1 ? '' : 's'} found.`, { errors });
      return { ...actions.buildActionList(dataset, filters), actionTypes: actions.describeCatalogue() };
    });
  }

  /**
   * Gets one recorded internal recovery follow-up with its evidence, approved scenario result, pending external decisions, status history and audit events (read-only).
   * @param {string} actionId Recovery action ID, for example RA-0001.
   * @returns {string} JSON text: { ok, data: { action, summary, project, auditEvents, allowedTransitions, notice }, meta }.
   */
  static getRecoveryAction(actionId) {
    return respond(({ dataset }) => actions.buildActionDetail(dataset, actionId));
  }
}

class FieldworkOperations {
  /**
   * Registers a survey that is already in fieldwork for monitoring; it changes data, so it requires a signed operator grant from the QuotaPilot web server and is refused without one.
   * @param {string} payloadJson JSON object text with the registration fields. A field that is not part of a registration is refused, not ignored.
   * @param {string} grant Signed single-use operator grant issued by the QuotaPilot web server for exactly this payload. An AI agent cannot create one.
   * @returns {string} JSON text: { ok, data: { saved, eventType, changesNothing, counts, warnings, impact, eventId, revision }, meta }. eventType is CHANGE, or REPLAY when an identical record was already stored and nothing changed.
   */
  static registerProject(payloadJson, grant) {
    return mutate('registerProject', [payloadJson], grant, (dataset, ctx, meta) => ingest.applyRegistration(dataset, parsePayload(payloadJson), ctx, meta));
  }

  /**
   * Records a fieldwork snapshot (cumulative counts, optional quota and vendor observations) for a monitored project; it changes data, so it requires a signed operator grant from the QuotaPilot web server and is refused without one.
   * @param {string} payloadJson JSON object text with the snapshot fields. Leave a count out when it was not reported (never send 0 for unknown). A field that is not part of a snapshot is refused, not ignored.
   * @param {string} grant Signed single-use operator grant issued by the QuotaPilot web server for exactly this payload. An AI agent cannot create one.
   * @returns {string} JSON text: { ok, data: { saved, eventType, changesNothing, counts, warnings, impact, eventId, revision }, meta }. eventType is CHANGE, or REPLAY when an identical record was already stored and nothing changed.
   */
  static recordSnapshot(payloadJson, grant) {
    return mutate('recordSnapshot', [payloadJson], grant, (dataset, ctx, meta) => ingest.applySnapshot(dataset, parsePayload(payloadJson), ctx, meta));
  }

  /**
   * Imports one CSV file of one template as a single all-or-nothing batch; it changes data, so it requires a signed operator grant from the QuotaPilot web server and is refused without one.
   * @param {string} kind Template type: project-snapshots, quota-observations, vendor-allocations, vendor-observations or vendor-commitments.
   * @param {string} csvText The CSV file content as text, header row first.
   * @param {string} grant Signed single-use operator grant issued by the QuotaPilot web server for exactly this file. An AI agent cannot create one.
   * @returns {string} JSON text: { ok, data: { saved, eventType, changesNothing, importId, rowCount, counts, warnings, impact, eventId, revision }, meta }. eventType is CHANGE, or REPLAY when this exact file was already imported: a replay saves no record and is recorded as a replay of that import.
   */
  static importCsv(kind, csvText, grant) {
    return mutate('importCsv', [kind, csvText], grant, (dataset, ctx, meta) => ingest.applyCsvImport(dataset, csvKind(kind), csvText, ctx, meta));
  }

  /**
   * Records a person's soft launch decision (Go, Hold or Review required) with its reason and the evidence at that time, touching no survey or sample platform; it changes data here, so it requires a signed operator grant from the QuotaPilot web server and is refused without one.
   * @param {string} payloadJson JSON object text: {"projectId":"QP-2607","decision":"GO|HOLD|REVIEW_REQUIRED","reason":"..."}. Any other field is refused.
   * @param {string} grant Signed single-use operator grant issued by the QuotaPilot web server for exactly this payload. An AI agent cannot create one.
   * @returns {string} JSON text: { ok, data: { saved, eventType, reviewId, counts, impact, eventId, revision }, meta }.
   */
  static recordSoftLaunchReview(payloadJson, grant) {
    return mutate('recordSoftLaunchReview', [payloadJson], grant, (dataset, ctx, meta) =>
      ingest.applySoftLaunchReview(dataset, parsePayload(payloadJson), ctx, meta, (project) =>
        performance.softLaunchEvidence(project, performance.snapshotsOf(dataset, project.projectId), RULES)));
  }

  /**
   * Records that a monitored project's fieldwork stage has moved forward (soft launch to full launch, or to completed) and launches nothing; it changes data here, so it requires a signed operator grant from the QuotaPilot web server and is refused without one.
   * @param {string} payloadJson JSON object text: {"projectId":"QP-2607","fieldworkStage":"FULL_LAUNCH","effectiveAt":"2026-12-03T08:00:00Z"}. Any other field is refused.
   * @param {string} grant Signed single-use operator grant issued by the QuotaPilot web server for exactly this payload. An AI agent cannot create one.
   * @returns {string} JSON text: { ok, data: { saved, eventType, counts, impact, eventId, revision }, meta }.
   */
  static updateFieldworkStage(payloadJson, grant) {
    return mutate('updateFieldworkStage', [payloadJson], grant, (dataset, ctx, meta) => ingest.applyStageUpdate(dataset, parsePayload(payloadJson), ctx, meta));
  }

  /**
   * Records an operator-approved internal recovery follow-up as a tracking record that changes no deadline, quota, commitment or other fieldwork figure and contacts nobody; it changes data here, so it requires a signed operator grant from the QuotaPilot web server and is refused without one.
   * @param {string} proposalJson The exact proposal text returned by previewRecoveryAction (its canonical JSON). Any difference from the approved proposal is refused.
   * @param {string} approvalJson JSON object text issued by the QuotaPilot web server: {"approvalId":"...","operatorId":"...","expectedRevision":0,"storeGeneration":"...","issuedAtMs":0,"expiresAtMs":0,"proposalSha256":"..."}. It is checked under the store lock: another store generation, a changed revision, expiry and reuse each save nothing. An AI agent cannot create one.
   * @param {string} grant Signed single-use operator grant issued by the QuotaPilot web server for exactly this proposal and approval. An AI agent cannot create one.
   * @returns {string} JSON text: { ok, data: { saved, eventType, action, counts, impact, eventId, revision, notice }, meta }. Refusals: APPROVAL_REPLAYED, STORE_GENERATION_MISMATCH, STALE_APPROVAL, APPROVAL_EXPIRED, APPROVAL_MISMATCH, APPROVAL_INVALID, VALIDATION_FAILED.
   */
  static recordRecoveryAction(proposalJson, approvalJson, grant) {
    return mutate('recordRecoveryAction', [proposalJson, approvalJson], grant, (dataset, ctx, meta) =>
      actions.applyRecord(dataset, parsePayload(proposalJson), parsePayload(approvalJson), ctx, meta));
  }

  /**
   * Moves a recorded internal recovery follow-up to another internal status (OPEN, IN_PROGRESS, COMPLETED, CANCELLED), changing the tracking record only and nothing in fieldwork; it changes data here, so it requires a signed operator grant from the QuotaPilot web server and is refused without one.
   * @param {string} payloadJson JSON object text: {"actionId":"RA-0001","status":"IN_PROGRESS","expectedStatus":"OPEN","note":"..."}. Any other field is refused; a note is required to cancel.
   * @param {string} grant Signed single-use operator grant issued by the QuotaPilot web server for exactly this payload. An AI agent cannot create one.
   * @returns {string} JSON text: { ok, data: { saved, eventType, action, counts, impact, eventId, revision, notice }, meta }.
   */
  static updateRecoveryActionStatus(payloadJson, grant) {
    return mutate('updateRecoveryActionStatus', [payloadJson], grant, (dataset, ctx, meta) => actions.applyStatusUpdate(dataset, parsePayload(payloadJson), ctx, meta));
  }
}

module.exports = { FieldworkService, FieldworkOperations };
