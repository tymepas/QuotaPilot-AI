'use strict';
/**
 * Loads and validates the fieldwork dataset (persistent local JSON storage).
 *
 * The runtime store is data/fieldwork.json (created by `npm run data:reset`, git-ignored).
 * If it does not exist the committed deterministic seed, data/seed.json, is read instead.
 * QUOTAPILOT_DATA_FILE overrides the store location (used for isolated test data).
 * The store is read on every call, so a reset is visible immediately.
 */
const fs = require('node:fs');
const path = require('node:path');
const { parseTimestamp } = require('./calculations');
const { STAGES } = require('./rules');

const DATA_DIR = path.join(__dirname, '..', 'data');
const SEED_FILE = path.join(DATA_DIR, 'seed.json');

class ServiceError extends Error {
  /**
   * @param {string} code
   * @param {string} message
   */
  constructor(code, message) {
    super(message);
    this.name = 'ServiceError';
    this.code = code;
  }
}

/** Path of the runtime store. */
function storeFile() {
  const override = process.env.QUOTAPILOT_DATA_FILE;
  return override && override.trim() ? path.resolve(override.trim()) : path.join(DATA_DIR, 'fieldwork.json');
}

const isCount = (v) => Number.isInteger(v) && v >= 0;
const isPositiveNumber = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0;
const isText = (v) => typeof v === 'string' && v.trim().length > 0;

/**
 * Checks a dataset against the declared metric definitions.
 * @param {any} dataset
 * @returns {string[]} problems found; empty when the dataset is valid
 */
function validateDataset(dataset) {
  const problems = [];
  const fail = (message) => problems.push(message);
  const tryTime = (value, name) => {
    try {
      return parseTimestamp(value, name);
    } catch {
      fail(`${name} is not an ISO 8601 UTC timestamp`);
      return null;
    }
  };

  if (!dataset || typeof dataset !== 'object') return ['dataset is not an object'];
  if (dataset.synthetic !== true) fail('dataset.synthetic must be true: only synthetic data is allowed');
  tryTime(dataset.referenceTime, 'referenceTime');
  if (!Array.isArray(dataset.projects) || !Array.isArray(dataset.snapshots)) {
    fail('projects and snapshots must be arrays');
    return problems;
  }

  const projectsById = new Map();
  for (const p of dataset.projects) {
    const id = p && p.projectId;
    if (!isText(id)) { fail('a project has no projectId'); continue; }
    if (projectsById.has(id)) fail(`${id}: duplicate projectId`);
    projectsById.set(id, p);
    for (const field of ['projectName', 'clientName', 'market', 'currency']) {
      if (!isText(p[field])) fail(`${id}: ${field} is required`);
    }
    if (!STAGES.includes(p.fieldworkStage)) fail(`${id}: unknown fieldworkStage`);
    if (!Number.isInteger(p.targetSample) || p.targetSample <= 0) fail(`${id}: targetSample must be a positive integer`);
    if (!isPositiveNumber(p.expectedIncidencePct) || p.expectedIncidencePct > 100) fail(`${id}: expectedIncidencePct must be in (0, 100]`);
    if (!isPositiveNumber(p.expectedLoiMinutes)) fail(`${id}: expectedLoiMinutes must be positive`);
    const start = tryTime(p.startAt, `${id}.startAt`);
    const deadline = tryTime(p.deadlineAt, `${id}.deadlineAt`);
    if (start !== null && deadline !== null && deadline <= start) fail(`${id}: deadlineAt must be after startAt`);
    if (p.quotaGroup !== null && p.quotaGroup !== undefined) {
      const cells = p.quotaGroup.cells;
      if (!isText(p.quotaGroup.dimension) || !Array.isArray(cells) || cells.length === 0) {
        fail(`${id}: quotaGroup needs a dimension and cells`);
      } else {
        const sum = cells.reduce((total, c) => total + (Number.isInteger(c.target) && c.target > 0 ? c.target : NaN), 0);
        if (sum !== p.targetSample) fail(`${id}: quota cell targets of the single dimension must sum to targetSample`);
      }
    }
  }

  const byProject = new Map();
  const seenIds = new Set();
  for (const s of dataset.snapshots) {
    const id = s && s.snapshotId;
    if (!isText(id)) { fail('a snapshot has no snapshotId'); continue; }
    if (seenIds.has(id)) fail(`${id}: duplicate snapshotId`);
    seenIds.add(id);
    const project = projectsById.get(s.projectId);
    if (!project) { fail(`${id}: unknown projectId`); continue; }
    const at = tryTime(s.snapshotAt, `${id}.snapshotAt`);
    for (const field of ['starts', 'grossCompletes', 'rejectedCompletes', 'terminates', 'overQuotas', 'dropouts']) {
      if (!isCount(s[field])) fail(`${id}: ${field} must be a non-negative integer`);
    }
    if (s.rejectedCompletes > s.grossCompletes) fail(`${id}: rejectedCompletes exceeds grossCompletes`);
    if (s.starts < s.grossCompletes + s.terminates + s.overQuotas + s.dropouts) {
      fail(`${id}: starts is below the sum of its outcomes`);
    }
    if (s.medianLoiMinutes !== null && !isPositiveNumber(s.medianLoiMinutes)) fail(`${id}: medianLoiMinutes must be positive or null`);
    if (project.quotaGroup && s.quotaCompletes) {
      const net = s.grossCompletes - s.rejectedCompletes;
      const sum = project.quotaGroup.cells.reduce((total, c) => total + (isCount(s.quotaCompletes[c.cellId]) ? s.quotaCompletes[c.cellId] : NaN), 0);
      if (sum !== net) fail(`${id}: quota cell completes must sum to net valid completes`);
    } else if (!project.quotaGroup && s.quotaCompletes) {
      fail(`${id}: quotaCompletes given for a project without a quotaGroup`);
    }
    if (!byProject.has(s.projectId)) byProject.set(s.projectId, []);
    byProject.get(s.projectId).push({ s, at });
  }

  for (const [projectId, list] of byProject) {
    list.sort((a, b) => a.at - b.at);
    const project = projectsById.get(projectId);
    for (let i = 1; i < list.length; i++) {
      const prev = list[i - 1];
      const cur = list[i];
      if (cur.at === prev.at) fail(`${cur.s.snapshotId}: same timestamp as ${prev.s.snapshotId}`);
      // Cumulative counts never fall. Net valid completes MAY fall; that is not checked here.
      for (const field of ['starts', 'grossCompletes', 'rejectedCompletes', 'terminates', 'overQuotas', 'dropouts']) {
        if (cur.s[field] < prev.s[field]) fail(`${cur.s.snapshotId}: cumulative ${field} fell`);
      }
    }
    const latest = list[list.length - 1];
    if (project.latestSnapshotAt !== latest.s.snapshotAt) fail(`${projectId}: latestSnapshotAt does not match its latest snapshot`);
  }
  for (const [projectId, project] of projectsById) {
    if (!byProject.has(projectId) && project.latestSnapshotAt !== null) {
      fail(`${projectId}: latestSnapshotAt must be null when there are no snapshots`);
    }
  }
  return problems;
}

/**
 * Reads the runtime store, falling back to the committed seed.
 * @returns {{ dataset: any, source: 'RUNTIME_STORE'|'SEED' }}
 */
function loadDataset() {
  const runtime = storeFile();
  const useRuntime = fs.existsSync(runtime);
  const file = useRuntime ? runtime : SEED_FILE;
  let dataset;
  try {
    dataset = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    const code = err && /** @type {any} */ (err).code === 'ENOENT' ? 'DATA_NOT_INITIALISED' : 'DATA_UNREADABLE';
    throw new ServiceError(code, 'The fieldwork dataset could not be read. Run "npm run data:reset" to restore the synthetic demo data.');
  }
  const problems = validateDataset(dataset);
  if (problems.length > 0) {
    throw new ServiceError('DATA_INVALID', `The fieldwork dataset failed validation: ${problems.slice(0, 3).join('; ')}`);
  }
  return { dataset, source: useRuntime ? 'RUNTIME_STORE' : 'SEED' };
}

module.exports = { ServiceError, loadDataset, validateDataset, storeFile, SEED_FILE };
