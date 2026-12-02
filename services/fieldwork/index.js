'use strict';
/**
 * QuotaPilot AI fieldwork backend.
 *
 * A plain JavaScript class. Its public static methods are the whole contract:
 * GraftCode Gateway discovers them from package.json and serves each one both as a
 * generated Graft method and as a native MCP tool. There is no server, route, schema
 * or MCP code in this file.
 *
 * Phase 0 is READ-ONLY: no method changes data.
 *
 * Every method returns the same envelope, as JSON text (the Gateway types JavaScript
 * values as string | integer | number, so structured results cross it as JSON):
 *   success: { ok: true,  data: {...}, meta: {...} }
 *   failure: { ok: false, error: { code, message }, meta: {...} }
 *
 * All records are SYNTHETIC demonstration data.
 */
const { RULES } = require('./src/rules');
const { parseTimestamp, CalculationError } = require('./src/calculations');
const { ServiceError, loadDataset } = require('./src/dataset');
const performance = require('./src/performance');
const pkg = require('./package.json');

const PROJECT_ID_PATTERN = /^[A-Z]{2,4}-\d{3,6}$/;

/**
 * Reference clock. Default: the dataset's own referenceTime, so the synthetic demo
 * and every test see the same "now". QUOTAPILOT_CLOCK=system uses the real clock.
 */
function resolveClock(dataset) {
  if ((process.env.QUOTAPILOT_CLOCK || '').trim().toLowerCase() === 'system') {
    return { mode: 'SYSTEM', nowMs: Date.now() };
  }
  return { mode: 'DATASET_REFERENCE_TIME', nowMs: parseTimestamp(dataset.referenceTime, 'referenceTime') };
}

function buildMeta(clock) {
  return {
    service: pkg.name,
    serviceVersion: pkg.version,
    synthetic: true,
    clockMode: clock ? clock.mode : null,
    referenceTime: clock ? new Date(clock.nowMs).toISOString().replace('.000Z', 'Z') : null,
  };
}

/** Runs one read-only operation and wraps its result or failure in the JSON envelope. */
function respond(operation) {
  let clock = null;
  try {
    const { dataset, source } = loadDataset();
    clock = resolveClock(dataset);
    const data = operation({ dataset, source, nowMs: clock.nowMs, clock });
    return JSON.stringify({ ok: true, data, meta: buildMeta(clock) });
  } catch (err) {
    const known = err instanceof ServiceError || err instanceof CalculationError;
    const error = known
      ? { code: err.code, message: err.message }
      : { code: 'INTERNAL_ERROR', message: 'The fieldwork service failed unexpectedly.' };
    return JSON.stringify({ ok: false, error, meta: buildMeta(clock) });
  }
}

function findProject(dataset, projectId) {
  if (typeof projectId !== 'string' || projectId.trim() === '') {
    throw new ServiceError('INVALID_INPUT', 'projectId is required, for example QP-2601.');
  }
  const id = projectId.trim().toUpperCase();
  if (!PROJECT_ID_PATTERN.test(id)) {
    throw new ServiceError('INVALID_INPUT', 'projectId must look like QP-2601.');
  }
  const project = dataset.projects.find((p) => p.projectId === id);
  if (!project) throw new ServiceError('NOT_FOUND', `No project with ID ${id}.`);
  return project;
}

class FieldworkService {
  /**
   * Reports that the fieldwork service is running, with its runtime process, dataset and rules version (read-only).
   * @returns {string} JSON text: { ok, data: { status, runtime, dataset, rulesVersion, methods }, meta }.
   */
  static getServiceHealth() {
    return respond(({ dataset, source, clock }) => ({
      status: 'OK',
      service: pkg.name,
      serviceVersion: pkg.version,
      readOnly: true,
      // Identifies the process that executed this call, so a caller can prove the call ran remotely.
      runtime: { pid: process.pid, nodeVersion: process.version, platform: process.platform },
      dataset: {
        datasetId: dataset.datasetId,
        synthetic: dataset.synthetic,
        seed: dataset.seed,
        source,
        projectCount: dataset.projects.length,
        snapshotCount: dataset.snapshots.length,
      },
      clock: { mode: clock.mode, referenceTime: buildMeta(clock).referenceTime },
      rulesVersion: RULES.version,
      methods: ['getServiceHealth', 'getPortfolioOverview', 'listProjects', 'getProjectDetails', 'getProjectSnapshots', 'getProjectPerformance'],
    }));
  }

  /**
   * Gets portfolio-level fieldwork totals: active project count, sample target, net valid completes, outstanding sample, risk distribution and data freshness (read-only).
   * @returns {string} JSON text: { ok, data: { activeProjectCount, sample, riskDistribution, freshness, nextDeadlines }, meta }.
   */
  static getPortfolioOverview() {
    return respond(({ dataset, nowMs }) => performance.buildPortfolioOverview(dataset, nowMs, RULES));
  }

  /**
   * Lists every fieldwork project in priority order with its delivery figures, pace, baseline projection, data freshness and risk level (read-only).
   * @returns {string} JSON text: { ok, data: { projects, total }, meta }.
   */
  static listProjects() {
    return respond(({ dataset, nowMs }) => {
      const projects = performance.buildPrioritisedProjects(dataset, nowMs, RULES);
      return { projects, total: projects.length };
    });
  }

  /**
   * Gets one project's registration details and monitoring baseline together with its current performance and risk reasons (read-only).
   * @param {string} projectId Project ID, for example QP-2601.
   * @returns {string} JSON text: { ok, data: { project, performance }, meta }.
   */
  static getProjectDetails(projectId) {
    return respond(({ dataset, nowMs }) => {
      const project = findProject(dataset, projectId);
      const snapshots = performance.snapshotsOf(dataset, project.projectId);
      return { project, performance: performance.buildProjectPerformance(project, snapshots, nowMs, RULES) };
    });
  }

  /**
   * Gets one project's historical fieldwork snapshots, oldest first, with net valid completes and the change since the previous snapshot (read-only).
   * @param {string} projectId Project ID, for example QP-2601.
   * @returns {string} JSON text: { ok, data: { projectId, snapshots, total, metricDefinitions }, meta }.
   */
  static getProjectSnapshots(projectId) {
    return respond(({ dataset }) => {
      const project = findProject(dataset, projectId);
      const snapshots = performance.buildSnapshotSeries(performance.snapshotsOf(dataset, project.projectId));
      return { projectId: project.projectId, snapshots, total: snapshots.length, metricDefinitions: dataset.metricDefinitions };
    });
  }

  /**
   * Calculates one project's deterministic performance: completion, rejection rate, required and observed pace, baseline projection, shortfall, freshness and risk (read-only).
   * @param {string} projectId Project ID, for example QP-2601.
   * @returns {string} JSON text: { ok, data: { observed, incidence, schedule, freshness, pace, projection, quota, risk }, meta }.
   */
  static getProjectPerformance(projectId) {
    return respond(({ dataset, nowMs }) => {
      const project = findProject(dataset, projectId);
      return performance.buildProjectPerformance(project, performance.snapshotsOf(dataset, project.projectId), nowMs, RULES);
    });
  }
}

module.exports = { FieldworkService };
