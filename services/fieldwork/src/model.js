'use strict';
/**
 * Data model (schema version 2): field parsing, record normalisation and whole-store validation.
 *
 * Observation grains are kept in separate collections and are never aggregated together:
 *   snapshots            PROJECT grain        cumulative counts for the whole project
 *   quotaObservations    QUOTA grain          net valid completes of one quota cell
 *   vendorObservations   VENDOR grain         cumulative counts of one vendor on one project
 *                        VENDOR_QUOTA grain   the same, for one vendor in one quota cell
 *
 * All counts are CUMULATIVE since fieldwork start. Cumulative snapshots are never summed.
 * `null` always means unknown / not reported and is never read as zero.
 * Pure: no file, clock or network access.
 */
const { parseTimestamp } = require('./calculations');
const { STAGES, INCIDENCE_POLICIES, validateRuleOverrides, RULES } = require('./rules');
const { isKnownTimezone } = require('./timezones');

const SCHEMA_VERSION = 2;
/** Internal follow-up records (Phase 3). Tracking records only: none of them changes fieldwork data. */
const RECOVERY_ACTION_ID_PATTERN = /^RA-\d{4,8}$/;
const RECOVERY_ACTION_TYPES = Object.freeze([
  'REQUEST_VENDOR_CAPACITY_CONFIRMATION', 'REQUEST_ADDITIONAL_SAMPLE', 'REQUEST_TARGETED_QUOTA_RECOVERY', 'REQUEST_UPDATED_OBSERVATIONS',
  'INVESTIGATE_LOW_INCIDENCE', 'INVESTIGATE_LOI_DEVIATION', 'REVIEW_QUALITY_REJECTIONS', 'REQUEST_DEADLINE_EXTENSION',
  'REQUEST_QUOTA_RELAXATION', 'ESCALATE_DELIVERY_RISK', 'REQUEST_BUDGET_APPROVAL',
]);
const RECOVERY_ACTION_STATUSES = Object.freeze(['OPEN', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED']);
const PROJECT_ID_PATTERN = /^[A-Z]{2,4}-\d{3,6}$/;
const VENDOR_ID_PATTERN = /^VN-\d{3,6}$/;
const CELL_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;
const GROUP_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;
const CURRENCY_PATTERN = /^[A-Z]{3}$/;
const MARKET_CODE_PATTERN = /^[A-Z]{2}$/;

const QUOTA_KINDS = Object.freeze(['MARGINAL', 'INTERLOCKED']);
const ENFORCEMENTS = Object.freeze(['HARD', 'SOFT']);
const COMMITMENT_STATUSES = Object.freeze(['CONFIRMED', 'UNCONFIRMED', 'UNKNOWN', 'DECLINED']);
const REVIEW_DECISIONS = Object.freeze(['GO', 'HOLD', 'REVIEW_REQUIRED']);
const ALLOCATION_STATUSES = Object.freeze(['ACTIVE', 'PAUSED', 'CLOSED']);
/** What one unit of a CPI pays for. Without a declared basis a cost is not calculated (see src/recovery.js). */
const CPI_BASES = Object.freeze(['VALID_COMPLETE', 'GROSS_COMPLETE']);
/**
 * How a commitment's capacity relates to the baseline (normal fieldwork) delivery. Confirmation
 * status is a separate fact: a confirmed commitment is not necessarily incremental.
 *   INCREMENTAL           explicitly additional to normal delivery: may be added to the projection
 *   INCLUDED_IN_BASELINE  already part of normal delivery, which the baseline pace projects: never added
 *   UNKNOWN               the relationship is not known (also the reading of a record without the field)
 */
const CAPACITY_BASES = Object.freeze(['INCREMENTAL', 'INCLUDED_IN_BASELINE', 'UNKNOWN']);
const SOURCE_KINDS = Object.freeze(['SEED', 'MANUAL', 'CSV']);

/** Cumulative count fields of a project snapshot. grossCompletes and rejectedCompletes are required; the rest may be unknown. */
const SNAPSHOT_COUNT_FIELDS = Object.freeze([
  'starts', 'grossCompletes', 'rejectedCompletes', 'pendingReviewCompletes', 'terminates', 'overQuotas',
  'qualifiedOverQuotas', 'dropouts', 'technicalFailures',
]);
/** Fields that can only grow in a cumulative series. Pending review can fall when reviews are resolved. */
const MONOTONIC_FIELDS = Object.freeze(['starts', 'grossCompletes', 'rejectedCompletes', 'terminates', 'overQuotas', 'qualifiedOverQuotas', 'dropouts', 'technicalFailures']);
const VENDOR_COUNT_FIELDS = Object.freeze(['starts', 'grossCompletes', 'rejectedCompletes', 'pendingReviewCompletes', 'terminates', 'overQuotas', 'qualifiedOverQuotas', 'dropouts']);
const VENDOR_MONOTONIC_FIELDS = Object.freeze(['starts', 'grossCompletes', 'rejectedCompletes', 'terminates', 'overQuotas', 'qualifiedOverQuotas', 'dropouts']);

const LIMITS = Object.freeze({ text: 200, longText: 1000, count: 100000000, quotaGroups: 12, quotaCells: 200, unknownFields: 10 });

/** Edit distance between two short strings (for "did you mean" suggestions only). */
function editDistance(a, b) {
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    previous = current;
  }
  return previous[b.length];
}

/**
 * The accepted field a misspelt name most likely stands for, or null. Letter case, "_" and
 * "-" are ignored (project_id, ProjectID), up to two typing errors are allowed, and a name that
 * is the start of exactly one field (or starts with one) is matched to it.
 */
function nearestField(name, known) {
  const plain = (text) => String(text).toLowerCase().replace(/[_\-\s]/g, '');
  const wanted = plain(name).slice(0, 80);
  if (wanted.length < 3) return null;
  let best = null;
  let bestDistance = 3;
  for (const field of known) {
    const distance = editDistance(wanted, plain(field));
    if (distance < bestDistance) { best = field; bestDistance = distance; }
  }
  if (best) return best;
  // A shortened or lengthened name (pendingReview for pendingReviewCompletes), when only one field fits.
  const related = wanted.length < 4 ? [] : known.filter((field) => {
    const candidate = plain(field);
    return candidate.length >= 4 && (candidate.startsWith(wanted) || wanted.startsWith(candidate));
  });
  return related.length === 1 ? related[0] : null;
}

const isBlank = (v) => v === null || v === undefined || (typeof v === 'string' && v.trim() === '');
const isCount = (v) => Number.isInteger(v) && v >= 0;
const isText = (v) => typeof v === 'string' && v.trim().length > 0;
const isPositiveNumber = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0;

/** True for text that a spreadsheet would evaluate as a formula. */
const looksLikeFormula = (text) => /^[=+\-@\t\r]/.test(text);

/**
 * Collects field problems while normalising one record. Blank ('' / null / undefined) always
 * means "not provided"; "0" and 0 mean zero.
 */
class FieldReader {
  /** @param {Record<string, unknown>} input */
  constructor(input) {
    this.input = input && typeof input === 'object' ? input : {};
    /** @type {Array<{ field: string, code: string, message: string }>} */
    this.errors = [];
    /** Every field this payload may carry: each one that was read, plus those declared with expect(). */
    this.fields = new Set();
  }

  fail(field, code, message) { this.errors.push({ field, code, message }); return null; }

  /** The raw value of a field, recording that the field is part of this payload. */
  raw(field) {
    this.fields.add(field);
    return this.input[field];
  }

  /** Declares fields that are part of the payload but are read elsewhere (nested lists and objects). */
  expect(...fields) {
    for (const field of fields) this.fields.add(field);
    return this;
  }

  /**
   * Strict validation: reports every field of the payload that is not part of it, so a
   * misspelt or unsupported field is refused instead of being silently dropped (which
   * would turn the value into "not reported"). Call it after every field has been read.
   * @param {string} what what the payload is, for the message: "a project registration"
   */
  rejectUnknown(what) {
    const known = [...this.fields];
    const unknown = Object.keys(this.input).filter((key) => !this.fields.has(key));
    for (const key of unknown.slice(0, LIMITS.unknownFields)) {
      // The name comes from the caller: it is shortened and stripped to plain characters before it is echoed.
      const name = key.slice(0, 60).replace(/[^\w.\- ]/g, '?') + (key.length > 60 ? '...' : '');
      const near = nearestField(key, known);
      this.errors.push({
        field: name,
        code: 'UNKNOWN_FIELD',
        message: `"${name}" is not a field of ${what}. ${near ? `Did you mean "${near}"?` : `Accepted fields: ${known.join(', ')}.`} Correct or remove it: an unknown field is refused, never ignored.`,
      });
    }
    if (unknown.length > LIMITS.unknownFields) {
      this.errors.push({ field: null, code: 'UNKNOWN_FIELD', message: `${unknown.length - LIMITS.unknownFields} more unknown fields were not listed.` });
    }
    return this;
  }

  text(field, { required = false, max = LIMITS.text, pattern = null, patternHint = '', upper = false } = {}) {
    const raw = this.raw(field);
    if (isBlank(raw)) return required ? this.fail(field, 'REQUIRED', `${field} is required.`) : null;
    if (typeof raw !== 'string' && typeof raw !== 'number') return this.fail(field, 'INVALID_TEXT', `${field} must be text.`);
    let value = String(raw).trim();
    if (upper) value = value.toUpperCase();
    if (value.length > max) return this.fail(field, 'TOO_LONG', `${field} must be at most ${max} characters.`);
    if (looksLikeFormula(value)) return this.fail(field, 'FORMULA_NOT_ALLOWED', `${field} must not start with =, +, -, @ or a control character.`);
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)) return this.fail(field, 'INVALID_TEXT', `${field} contains control characters.`);
    if (pattern && !pattern.test(value)) return this.fail(field, 'INVALID_FORMAT', `${field} ${patternHint || 'has an invalid format'}.`);
    return value;
  }

  number(field, { required = false, min = null, max = null, minExclusive = false, integer = false } = {}) {
    const raw = this.raw(field);
    if (isBlank(raw)) return required ? this.fail(field, 'REQUIRED', `${field} is required.`) : null;
    let value;
    if (typeof raw === 'number') value = raw;
    else if (typeof raw === 'string' && /^-?\d+(\.\d+)?$/.test(raw.trim())) value = Number(raw.trim());
    else return this.fail(field, 'INVALID_NUMBER', `${field} must be a number${integer ? ' (whole)' : ''}; leave it empty if unknown.`);
    if (!Number.isFinite(value)) return this.fail(field, 'INVALID_NUMBER', `${field} must be a finite number.`);
    if (integer && !Number.isInteger(value)) return this.fail(field, 'INVALID_INTEGER', `${field} must be a whole number.`);
    if (min !== null && (minExclusive ? value <= min : value < min)) {
      return this.fail(field, 'OUT_OF_RANGE', `${field} must be ${minExclusive ? 'greater than' : 'at least'} ${min}.`);
    }
    if (max !== null && value > max) return this.fail(field, 'OUT_OF_RANGE', `${field} must be at most ${max}.`);
    return value;
  }

  /** Non-negative whole number of respondents; null when not provided. */
  count(field, { required = false } = {}) {
    return this.number(field, { required, min: 0, max: LIMITS.count, integer: true });
  }

  timestamp(field, { required = false } = {}) {
    const raw = this.raw(field);
    if (isBlank(raw)) return required ? this.fail(field, 'REQUIRED', `${field} is required.`) : null;
    try {
      const ms = parseTimestamp(String(raw).trim(), field);
      return new Date(ms).toISOString().replace('.000Z', 'Z');
    } catch {
      return this.fail(field, 'INVALID_TIMESTAMP', `${field} must be an ISO 8601 UTC timestamp such as 2026-12-03T09:00:00Z.`);
    }
  }

  oneOf(field, allowed, { required = false, fallback = null } = {}) {
    const raw = this.raw(field);
    if (isBlank(raw)) return required ? this.fail(field, 'REQUIRED', `${field} is required.`) : fallback;
    const value = String(raw).trim().toUpperCase();
    if (!allowed.includes(value)) return this.fail(field, 'INVALID_OPTION', `${field} must be one of: ${allowed.join(', ')}.`);
    return value;
  }

  boolean(field, { fallback = false } = {}) {
    const raw = this.raw(field);
    if (isBlank(raw)) return fallback;
    if (raw === true || raw === false) return raw;
    const value = String(raw).trim().toLowerCase();
    if (['true', 'yes', '1'].includes(value)) return true;
    if (['false', 'no', '0'].includes(value)) return false;
    return this.fail(field, 'INVALID_BOOLEAN', `${field} must be true or false.`);
  }
}

/**
 * Checked against a fixed list, never against the runtime's Intl data: the Gateway's embedded
 * runtime and the test runtime must give the same answer (see src/timezones.js).
 */
function isValidTimezone(tz) {
  return typeof tz === 'string' && tz.length <= 64 && isKnownTimezone(tz);
}

/**
 * Normalises the quota groups of a registration.
 * @returns {{ groups: any[], errors: Array<{ field: string, code: string, message: string }> }}
 */
function normaliseQuotaGroups(rawGroups, targetSample) {
  const errors = [];
  const fail = (field, code, message) => errors.push({ field, code, message });
  if (isBlank(rawGroups)) return { groups: [], errors };
  if (!Array.isArray(rawGroups)) { fail('quotaGroups', 'INVALID_FORMAT', 'quotaGroups must be a list.'); return { groups: [], errors }; }
  if (rawGroups.length > LIMITS.quotaGroups) fail('quotaGroups', 'TOO_MANY', `At most ${LIMITS.quotaGroups} quota groups are supported.`);

  const groups = [];
  const groupIds = new Set();
  const cellIds = new Set();
  rawGroups.slice(0, LIMITS.quotaGroups).forEach((raw, gi) => {
    const at = `quotaGroups[${gi}]`;
    const reader = new FieldReader(raw);
    const groupId = reader.text('groupId', { required: true, pattern: GROUP_ID_PATTERN, patternHint: 'must be 1-32 letters, digits, "_" or "-"' });
    const name = reader.text('name', { required: true });
    const kind = reader.oneOf('kind', QUOTA_KINDS, { required: true });
    const mutuallyExclusive = reader.boolean('mutuallyExclusive', { fallback: true });
    const exhaustive = reader.boolean('exhaustive', { fallback: true });
    reader.expect('dimensions', 'cells').rejectUnknown('a quota group');
    for (const e of reader.errors) fail(`${at}.${e.field}`, e.code, e.message);

    const dimensions = Array.isArray(raw && raw.dimensions) ? raw.dimensions.map((d) => String(d).trim()).filter(Boolean) : [];
    if (dimensions.some((d) => d.length > LIMITS.text || looksLikeFormula(d))) fail(`${at}.dimensions`, 'INVALID_TEXT', 'Dimension names must be plain text.');
    if (new Set(dimensions).size !== dimensions.length) fail(`${at}.dimensions`, 'DUPLICATE', 'Dimension names must be unique within a group.');
    if (kind === 'MARGINAL' && dimensions.length !== 1) fail(`${at}.dimensions`, 'INVALID_DIMENSIONS', 'A marginal group has exactly one dimension.');
    if (kind === 'INTERLOCKED' && dimensions.length < 2) fail(`${at}.dimensions`, 'INVALID_DIMENSIONS', 'An interlocked group combines two or more dimensions.');
    if (groupId && groupIds.has(groupId)) fail(`${at}.groupId`, 'DUPLICATE', `Quota group ID ${groupId} is used more than once.`);
    if (groupId) groupIds.add(groupId);

    const rawCells = Array.isArray(raw && raw.cells) ? raw.cells : [];
    if (rawCells.length === 0) fail(`${at}.cells`, 'REQUIRED', 'A quota group needs at least one cell.');
    if (rawCells.length > LIMITS.quotaCells) fail(`${at}.cells`, 'TOO_MANY', `At most ${LIMITS.quotaCells} cells per group are supported.`);
    const cells = [];
    const signatures = new Set();
    rawCells.slice(0, LIMITS.quotaCells).forEach((rawCell, ci) => {
      const cat = `${at}.cells[${ci}]`;
      const cr = new FieldReader(rawCell);
      const cellId = cr.text('cellId', { required: true, pattern: CELL_ID_PATTERN, patternHint: 'must be 1-32 letters, digits, "_" or "-"' });
      const label = cr.text('label', { required: true });
      const target = cr.number('target', { required: true, min: 1, max: LIMITS.count, integer: true });
      const enforcement = cr.oneOf('enforcement', ENFORCEMENTS, { fallback: 'HARD' });
      cr.expect('attributes').rejectUnknown('a quota cell');
      for (const e of cr.errors) fail(`${cat}.${e.field}`, e.code, e.message);
      if (cellId && cellIds.has(cellId)) fail(`${cat}.cellId`, 'DUPLICATE', `Quota cell ID ${cellId} is used more than once in this project.`);
      if (cellId) cellIds.add(cellId);

      const attributes = {};
      const rawAttributes = rawCell && typeof rawCell.attributes === 'object' && rawCell.attributes !== null ? rawCell.attributes : {};
      for (const dimension of dimensions) {
        const value = rawAttributes[dimension];
        if (isBlank(value)) { fail(`${cat}.attributes`, 'REQUIRED', `Cell needs a value for dimension "${dimension}".`); continue; }
        const text = String(value).trim();
        if (text.length > LIMITS.text || looksLikeFormula(text)) { fail(`${cat}.attributes`, 'INVALID_TEXT', `Attribute "${dimension}" must be plain text.`); continue; }
        attributes[dimension] = text;
      }
      for (const key of Object.keys(rawAttributes)) {
        if (!dimensions.includes(key)) fail(`${cat}.attributes`, 'UNKNOWN_DIMENSION', `Attribute "${key}" is not a dimension of this group.`);
      }
      const signature = dimensions.map((d) => attributes[d]).join('\u0001');
      if (mutuallyExclusive && Object.keys(attributes).length === dimensions.length && dimensions.length > 0) {
        if (signatures.has(signature)) fail(`${cat}.attributes`, 'OVERLAPPING_CELLS', 'Two cells of a mutually exclusive group have the same attribute values.');
        signatures.add(signature);
      }
      cells.push({ cellId, label, attributes, target, enforcement });
    });

    if (mutuallyExclusive && exhaustive && Number.isInteger(targetSample) && cells.every((c) => Number.isInteger(c.target))) {
      const sum = cells.reduce((total, c) => total + c.target, 0);
      if (sum !== targetSample) {
        fail(`${at}.cells`, 'TARGETS_DO_NOT_RECONCILE',
          `Group "${name || groupId}" is mutually exclusive and exhaustive, so its cell targets must sum to the target sample (${sum} given, ${targetSample} expected).`);
      }
    }
    groups.push({ groupId, name, kind, dimensions, mutuallyExclusive, exhaustive, cells });
  });
  return { groups, errors };
}

/**
 * Normalises a project registration. Registration means "start monitoring a survey that is
 * already in fieldwork"; nothing is created or launched anywhere else.
 * Financial fields (clientCpi, budget) are optional and stay null when not provided.
 * @param {unknown} input
 * @returns {{ project: any, errors: Array<{ field: string, code: string, message: string }> }}
 */
function normaliseProjectInput(input) {
  const r = new FieldReader(/** @type {any} */ (input));
  const project = {
    projectId: r.text('projectId', { required: true, upper: true, pattern: PROJECT_ID_PATTERN, patternHint: 'must look like QP-2701 (2-4 letters, a dash, 3-6 digits)' }),
    projectName: r.text('projectName', { required: true }),
    clientName: r.text('clientName', { required: true }),
    market: r.text('market', { required: true }),
    marketCode: r.text('marketCode', { upper: true, pattern: MARKET_CODE_PATTERN, patternHint: 'must be a two-letter country code such as GB' }),
    audience: r.text('audience', { max: LIMITS.longText }),
    fieldworkStage: r.oneOf('fieldworkStage', STAGES, { required: true }),
    targetSample: r.number('targetSample', { required: true, min: 1, max: LIMITS.count, integer: true }),
    expectedIncidencePct: r.number('expectedIncidencePct', { required: true, min: 0, minExclusive: true, max: 100 }),
    incidencePolicy: r.oneOf('incidencePolicy', Object.keys(INCIDENCE_POLICIES), { fallback: 'POLICY_A' }),
    expectedLoiMinutes: r.number('expectedLoiMinutes', { required: true, min: 0, minExclusive: true, max: 600 }),
    currency: r.text('currency', { required: true, upper: true, pattern: CURRENCY_PATTERN, patternHint: 'must be a three-letter currency code such as GBP' }),
    clientCpi: r.number('clientCpi', { min: 0, max: 100000 }),
    budget: r.number('budget', { min: 0, max: 1e12 }),
    startAt: r.timestamp('startAt', { required: true }),
    fullLaunchAt: r.timestamp('fullLaunchAt'),
    deadlineAt: r.timestamp('deadlineAt', { required: true }),
    clientDeliveryAt: r.timestamp('clientDeliveryAt'),
    timezone: r.text('timezone', { required: true, max: 64 }),
    expectedUpdateIntervalHours: r.number('expectedUpdateIntervalHours', { min: 0.25, max: 24 * 14 }),
    overDeliveryTolerancePct: r.number('overDeliveryTolerancePct', { min: 0, max: 100 }),
    countingConvention: 'CUMULATIVE',
    ruleOverrides: null,
    quotaGroups: [],
  };
  r.expect('ruleOverrides', 'quotaGroups').rejectUnknown('a project registration');
  const errors = r.errors;
  const fail = (field, code, message) => errors.push({ field, code, message });

  if (project.expectedUpdateIntervalHours === null) project.expectedUpdateIntervalHours = RULES.freshness.expectedUpdateIntervalHours;
  if (project.overDeliveryTolerancePct === null) project.overDeliveryTolerancePct = RULES.overDelivery.tolerancePct;
  if (project.timezone !== null && !isValidTimezone(project.timezone)) {
    fail('timezone', 'INVALID_TIMEZONE', 'timezone must be an IANA time zone such as Europe/London, or UTC.');
  }
  const ms = (value) => (value ? Date.parse(value) : null);
  if (project.startAt && project.deadlineAt && ms(project.deadlineAt) <= ms(project.startAt)) {
    fail('deadlineAt', 'INVALID_ORDER', 'The fieldwork deadline must be after the fieldwork start.');
  }
  if (project.fullLaunchAt && project.startAt && ms(project.fullLaunchAt) < ms(project.startAt)) {
    fail('fullLaunchAt', 'INVALID_ORDER', 'Full launch cannot be before the fieldwork start.');
  }
  if (project.fullLaunchAt && project.deadlineAt && ms(project.fullLaunchAt) > ms(project.deadlineAt)) {
    fail('fullLaunchAt', 'INVALID_ORDER', 'Full launch cannot be after the fieldwork deadline.');
  }
  if (project.clientDeliveryAt && project.deadlineAt && ms(project.clientDeliveryAt) < ms(project.deadlineAt)) {
    fail('clientDeliveryAt', 'INVALID_ORDER', 'Client delivery cannot be before fieldwork closes.');
  }
  if (project.fieldworkStage === 'SOFT_LAUNCH' && project.fullLaunchAt) {
    fail('fullLaunchAt', 'INCONSISTENT_STAGE', 'A project in soft launch has no full-launch time yet. Leave it empty.');
  }

  const rawOverrides = /** @type {any} */ (input) && /** @type {any} */ (input).ruleOverrides;
  if (!isBlank(rawOverrides)) {
    const cleaned = {};
    if (typeof rawOverrides === 'object' && !Array.isArray(rawOverrides)) {
      for (const [key, value] of Object.entries(rawOverrides)) {
        if (isBlank(value)) continue;
        cleaned[key] = typeof value === 'string' && /^-?\d+(\.\d+)?$/.test(value.trim()) ? Number(value.trim()) : value;
      }
    }
    const problems = typeof rawOverrides === 'object' && !Array.isArray(rawOverrides) ? validateRuleOverrides(cleaned) : ['ruleOverrides must be an object'];
    for (const problem of problems) fail('ruleOverrides', 'INVALID_OVERRIDE', problem);
    project.ruleOverrides = Object.keys(cleaned).length > 0 ? cleaned : null;
  }

  const quota = normaliseQuotaGroups(/** @type {any} */ (input) && /** @type {any} */ (input).quotaGroups, project.targetSample);
  project.quotaGroups = quota.groups;
  errors.push(...quota.errors);
  return { project, errors };
}

/** All quota cells of a project, with the group each belongs to. */
function cellsOf(project) {
  const cells = new Map();
  for (const group of project.quotaGroups || []) for (const cell of group.cells) cells.set(cell.cellId, { cell, group });
  return cells;
}

/**
 * Normalises one project-grain snapshot (cumulative counts).
 * `also` names fields of the surrounding payload that the caller reads itself (the manual
 * snapshot payload carries correctsSnapshotId, quota and vendors); anything else unknown is refused.
 * @returns {{ snapshot: any, errors: Array<{ field: string, code: string, message: string }> }}
 */
function normaliseSnapshotInput(input, { also = [] } = {}) {
  const r = new FieldReader(/** @type {any} */ (input));
  const snapshot = {
    projectId: r.text('projectId', { required: true, upper: true, pattern: PROJECT_ID_PATTERN, patternHint: 'must look like QP-2601' }),
    snapshotAt: r.timestamp('snapshotAt', { required: true }),
    counting: 'CUMULATIVE',
    starts: r.count('starts'),
    grossCompletes: r.count('grossCompletes', { required: true }),
    rejectedCompletes: r.count('rejectedCompletes', { required: true }),
    pendingReviewCompletes: r.count('pendingReviewCompletes'),
    terminates: r.count('terminates'),
    overQuotas: r.count('overQuotas'),
    qualifiedOverQuotas: r.count('qualifiedOverQuotas'),
    dropouts: r.count('dropouts'),
    technicalFailures: r.count('technicalFailures'),
    medianLoiMinutes: r.number('medianLoiMinutes', { min: 0, minExclusive: true, max: 600 }),
    reportedIncidencePct: r.number('reportedIncidencePct', { min: 0, max: 100 }),
  };
  r.expect(...also).rejectUnknown('a snapshot');
  const errors = r.errors;
  errors.push(...snapshotConsistencyErrors(snapshot));
  return { snapshot, errors };
}

/** Internal consistency of one set of cumulative counts (project or vendor grain). */
function snapshotConsistencyErrors(s) {
  const errors = [];
  const fail = (field, code, message) => errors.push({ field, code, message });
  const known = (v) => v !== null && v !== undefined;
  if (known(s.grossCompletes) && known(s.rejectedCompletes) && s.rejectedCompletes > s.grossCompletes) {
    fail('rejectedCompletes', 'EXCEEDS_GROSS', 'Confirmed rejected completes cannot exceed gross completes.');
  }
  if (known(s.grossCompletes) && known(s.rejectedCompletes) && known(s.pendingReviewCompletes)
    && s.pendingReviewCompletes > s.grossCompletes - s.rejectedCompletes) {
    fail('pendingReviewCompletes', 'EXCEEDS_UNREVIEWED', 'Completes pending review cannot exceed gross completes minus confirmed rejections.');
  }
  if (known(s.qualifiedOverQuotas) && known(s.overQuotas) && s.qualifiedOverQuotas > s.overQuotas) {
    fail('qualifiedOverQuotas', 'EXCEEDS_OVER_QUOTAS', 'Qualified over-quotas cannot exceed all over-quotas.');
  }
  if (known(s.qualifiedOverQuotas) && !known(s.overQuotas)) {
    fail('overQuotas', 'REQUIRED', 'Report all over-quotas when reporting qualified over-quotas.');
  }
  if (known(s.starts) && known(s.grossCompletes)) {
    const outcomes = s.grossCompletes + (s.terminates ?? 0) + (s.overQuotas ?? 0) + (s.dropouts ?? 0) + (s.technicalFailures ?? 0);
    if (s.starts < outcomes) fail('starts', 'BELOW_OUTCOMES', 'Starts cannot be lower than the sum of the reported outcomes (completes, terminates, over-quotas, dropouts, technical failures).');
  }
  return errors;
}

/** Normalises one vendor observation (VENDOR grain, or VENDOR_QUOTA when quotaCellId is given). */
function normaliseVendorObservationInput(input) {
  const r = new FieldReader(/** @type {any} */ (input));
  const observation = {
    projectId: r.text('projectId', { required: true, upper: true, pattern: PROJECT_ID_PATTERN, patternHint: 'must look like QP-2601' }),
    vendorId: r.text('vendorId', { required: true, upper: true, pattern: VENDOR_ID_PATTERN, patternHint: 'must look like VN-101' }),
    quotaCellId: r.text('quotaCellId', { pattern: CELL_ID_PATTERN, patternHint: 'must be a quota cell ID of the project' }),
    observedAt: r.timestamp('observedAt', { required: true }),
    counting: 'CUMULATIVE',
    starts: r.count('starts'),
    grossCompletes: r.count('grossCompletes', { required: true }),
    rejectedCompletes: r.count('rejectedCompletes'),
    pendingReviewCompletes: r.count('pendingReviewCompletes'),
    terminates: r.count('terminates'),
    overQuotas: r.count('overQuotas'),
    qualifiedOverQuotas: r.count('qualifiedOverQuotas'),
    dropouts: r.count('dropouts'),
    reportedIncidencePct: r.number('reportedIncidencePct', { min: 0, max: 100 }),
    medianLoiMinutes: r.number('medianLoiMinutes', { min: 0, minExclusive: true, max: 600 }),
    cpi: r.number('cpi', { min: 0, max: 100000 }),
    currency: r.text('currency', { upper: true, pattern: CURRENCY_PATTERN, patternHint: 'must be a three-letter currency code' }),
  };
  observation.grain = observation.quotaCellId ? 'VENDOR_QUOTA' : 'VENDOR';
  r.rejectUnknown('a vendor observation');
  const errors = r.errors;
  errors.push(...snapshotConsistencyErrors(observation));
  if (observation.cpi !== null && observation.currency === null) errors.push({ field: 'currency', code: 'REQUIRED', message: 'currency is required when cpi is given.' });
  return { observation, errors };
}

/** Normalises one vendor + project allocation row. */
function normaliseAllocationInput(input) {
  const r = new FieldReader(/** @type {any} */ (input));
  const allocation = {
    vendorId: r.text('vendorId', { required: true, upper: true, pattern: VENDOR_ID_PATTERN, patternHint: 'must look like VN-101' }),
    vendorName: r.text('vendorName'),
    projectId: r.text('projectId', { required: true, upper: true, pattern: PROJECT_ID_PATTERN, patternHint: 'must look like QP-2601' }),
    allocatedCompletes: r.count('allocatedCompletes'),
    cpi: r.number('cpi', { min: 0, max: 100000 }),
    currency: r.text('currency', { upper: true, pattern: CURRENCY_PATTERN, patternHint: 'must be a three-letter currency code' }),
    cpiBasis: r.oneOf('cpiBasis', CPI_BASES),
    status: r.oneOf('status', ALLOCATION_STATUSES, { fallback: 'ACTIVE' }),
  };
  r.rejectUnknown('a vendor allocation');
  const errors = r.errors;
  if (allocation.cpi !== null && allocation.currency === null) errors.push({ field: 'currency', code: 'REQUIRED', message: 'currency is required when cpi is given.' });
  if (allocation.cpiBasis !== null && allocation.cpi === null) errors.push({ field: 'cpiBasis', code: 'REQUIRES_CPI', message: 'cpiBasis describes a CPI: give cpi as well, or leave cpiBasis empty.' });
  return { allocation, errors };
}

/** Normalises one vendor capacity / commitment row. */
function normaliseCommitmentInput(input) {
  const r = new FieldReader(/** @type {any} */ (input));
  const commitment = {
    commitmentId: r.text('commitmentId', { required: true, pattern: /^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/, patternHint: 'must be 1-48 letters, digits, "_" or "-"' }),
    vendorId: r.text('vendorId', { required: true, upper: true, pattern: VENDOR_ID_PATTERN, patternHint: 'must look like VN-101' }),
    projectId: r.text('projectId', { required: true, upper: true, pattern: PROJECT_ID_PATTERN, patternHint: 'must look like QP-2601' }),
    quotaCellId: r.text('quotaCellId', { pattern: CELL_ID_PATTERN, patternHint: 'must be a quota cell ID of the project' }),
    additionalValidCompletes: r.count('additionalValidCompletes'),
    deliverBy: r.timestamp('deliverBy'),
    cpi: r.number('cpi', { min: 0, max: 100000 }),
    currency: r.text('currency', { upper: true, pattern: CURRENCY_PATTERN, patternHint: 'must be a three-letter currency code' }),
    cpiBasis: r.oneOf('cpiBasis', CPI_BASES),
    capacityBasis: r.oneOf('capacityBasis', CAPACITY_BASES),
    status: r.oneOf('status', COMMITMENT_STATUSES, { required: true }),
    sourceNote: r.text('sourceNote', { max: LIMITS.longText }),
    updatedAt: r.timestamp('updatedAt', { required: true }),
  };
  r.rejectUnknown('a vendor commitment');
  const errors = r.errors;
  if (commitment.cpi !== null && commitment.currency === null) errors.push({ field: 'currency', code: 'REQUIRED', message: 'currency is required when cpi is given.' });
  if (commitment.cpiBasis !== null && commitment.cpi === null) errors.push({ field: 'cpiBasis', code: 'REQUIRES_CPI', message: 'cpiBasis describes a CPI: give cpi as well, or leave cpiBasis empty.' });
  if (commitment.status === 'CONFIRMED' && commitment.additionalValidCompletes === null) {
    errors.push({ field: 'additionalValidCompletes', code: 'REQUIRED', message: 'A confirmed commitment must state the additional valid completes.' });
  }
  return { commitment, errors };
}

const toMs = (iso) => Date.parse(iso);

/** Active (not superseded) records of a collection. */
const active = (records) => records.filter((rec) => rec.status !== 'SUPERSEDED');

/**
 * Checks an ordered cumulative series: a count that is known in two consecutive
 * observations must not fall. Unknown values are skipped, never assumed.
 * @returns {string[]} problems
 */
function monotonicProblems(series, fields, timeField, idField) {
  const problems = [];
  const last = {};
  for (const record of series) {
    for (const field of fields) {
      const value = record[field];
      if (value === null || value === undefined) continue;
      if (last[field] && value < last[field].value) {
        problems.push(`${record[idField]}: cumulative ${field} fell from ${last[field].value} (${last[field].id}) to ${value}`);
      }
      last[field] = { value, id: record[idField] };
    }
  }
  return problems;
}

/**
 * Validates a whole store document. Runs on every load and before every write, so a
 * store that fails here is never served and never written.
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
  if (dataset.schemaVersion !== SCHEMA_VERSION) return [`schemaVersion must be ${SCHEMA_VERSION} (found ${JSON.stringify(dataset.schemaVersion)})`];
  if (dataset.synthetic !== true) fail('dataset.synthetic must be true: only synthetic data is allowed');
  if (!isText(dataset.datasetId)) fail('datasetId is required');
  if (!Number.isInteger(dataset.revision) || dataset.revision < 0) fail('revision must be a non-negative integer');
  tryTime(dataset.referenceTime, 'referenceTime');
  const collections = ['projects', 'snapshots', 'quotaObservations', 'vendors', 'allocations', 'vendorObservations', 'commitments', 'softLaunchReviews', 'imports', 'usedGrants', 'auditEvents'];
  for (const name of collections) if (!Array.isArray(dataset[name])) fail(`${name} must be an array`);
  if (problems.length > 0) return problems;

  // ---- projects
  const projectsById = new Map();
  for (const p of dataset.projects) {
    const id = p && p.projectId;
    if (!isText(id)) { fail('a project has no projectId'); continue; }
    if (!PROJECT_ID_PATTERN.test(id)) fail(`${id}: projectId has an invalid format`);
    if (projectsById.has(id)) fail(`${id}: duplicate projectId`);
    projectsById.set(id, p);
    for (const field of ['projectName', 'clientName', 'market', 'currency', 'timezone']) {
      if (!isText(p[field])) fail(`${id}: ${field} is required`);
    }
    if (!STAGES.includes(p.fieldworkStage)) fail(`${id}: unknown fieldworkStage`);
    if (!Number.isInteger(p.targetSample) || p.targetSample <= 0) fail(`${id}: targetSample must be a positive integer`);
    if (!isPositiveNumber(p.expectedIncidencePct) || p.expectedIncidencePct > 100) fail(`${id}: expectedIncidencePct must be in (0, 100]`);
    if (!isPositiveNumber(p.expectedLoiMinutes)) fail(`${id}: expectedLoiMinutes must be positive`);
    if (!INCIDENCE_POLICIES[p.incidencePolicy]) fail(`${id}: unknown incidencePolicy`);
    if (!isPositiveNumber(p.expectedUpdateIntervalHours)) fail(`${id}: expectedUpdateIntervalHours must be positive`);
    if (typeof p.overDeliveryTolerancePct !== 'number' || p.overDeliveryTolerancePct < 0) fail(`${id}: overDeliveryTolerancePct must be zero or more`);
    for (const field of ['clientCpi', 'budget']) {
      if (p[field] !== null && !(typeof p[field] === 'number' && p[field] >= 0)) fail(`${id}: ${field} must be a non-negative number or null`);
    }
    const start = tryTime(p.startAt, `${id}.startAt`);
    const deadline = tryTime(p.deadlineAt, `${id}.deadlineAt`);
    if (start !== null && deadline !== null && deadline <= start) fail(`${id}: deadlineAt must be after startAt`);
    if (p.fullLaunchAt !== null) {
      const launch = tryTime(p.fullLaunchAt, `${id}.fullLaunchAt`);
      if (launch !== null && start !== null && launch < start) fail(`${id}: fullLaunchAt is before startAt`);
    }
    if (p.clientDeliveryAt !== null) {
      const delivery = tryTime(p.clientDeliveryAt, `${id}.clientDeliveryAt`);
      if (delivery !== null && deadline !== null && delivery < deadline) fail(`${id}: clientDeliveryAt is before deadlineAt`);
    }
    for (const problem of validateRuleOverrides(p.ruleOverrides)) fail(`${id}: ${problem}`);
    if (!Array.isArray(p.quotaGroups)) { fail(`${id}: quotaGroups must be an array`); continue; }
    const quota = normaliseQuotaGroups(p.quotaGroups, p.targetSample);
    for (const e of quota.errors) fail(`${id}: ${e.field}: ${e.message}`);
  }

  // ---- project snapshots (PROJECT grain)
  const snapshotsByProject = new Map();
  const snapshotIds = new Set();
  for (const s of dataset.snapshots) {
    const id = s && s.snapshotId;
    if (!isText(id)) { fail('a snapshot has no snapshotId'); continue; }
    if (snapshotIds.has(id)) fail(`${id}: duplicate snapshotId`);
    snapshotIds.add(id);
    const project = projectsById.get(s.projectId);
    if (!project) { fail(`${id}: unknown projectId`); continue; }
    const at = tryTime(s.snapshotAt, `${id}.snapshotAt`);
    tryTime(s.recordedAt, `${id}.recordedAt`);
    for (const field of ['grossCompletes', 'rejectedCompletes']) {
      if (!isCount(s[field])) fail(`${id}: ${field} must be a non-negative integer`);
    }
    for (const field of SNAPSHOT_COUNT_FIELDS) {
      if (s[field] !== null && s[field] !== undefined && !isCount(s[field])) fail(`${id}: ${field} must be a non-negative integer or null`);
    }
    if (s.rejectedCompletes > s.grossCompletes) fail(`${id}: rejectedCompletes exceeds grossCompletes`);
    if (isCount(s.starts) && s.starts < s.grossCompletes + (s.terminates ?? 0) + (s.overQuotas ?? 0) + (s.dropouts ?? 0) + (s.technicalFailures ?? 0)) {
      fail(`${id}: starts is below the sum of its outcomes`);
    }
    if (s.medianLoiMinutes !== null && !isPositiveNumber(s.medianLoiMinutes)) fail(`${id}: medianLoiMinutes must be positive or null`);
    if (s.reportedIncidencePct !== null && !(typeof s.reportedIncidencePct === 'number' && s.reportedIncidencePct >= 0 && s.reportedIncidencePct <= 100)) {
      fail(`${id}: reportedIncidencePct must be between 0 and 100, or null`);
    }
    if (!s.source || !SOURCE_KINDS.includes(s.source.kind)) fail(`${id}: source.kind is required`);
    if (s.status !== 'ACTIVE' && s.status !== 'SUPERSEDED') fail(`${id}: status must be ACTIVE or SUPERSEDED`);
    if (s.status === 'ACTIVE') {
      if (!snapshotsByProject.has(s.projectId)) snapshotsByProject.set(s.projectId, []);
      snapshotsByProject.get(s.projectId).push({ ...s, at });
    }
  }
  for (const [, list] of snapshotsByProject) {
    list.sort((a, b) => a.at - b.at);
    for (let i = 1; i < list.length; i++) {
      if (list[i].at === list[i - 1].at) fail(`${list[i].snapshotId}: same timestamp as ${list[i - 1].snapshotId}`);
    }
    // Cumulative counts never fall. Net valid completes MAY fall; that is not checked here.
    problems.push(...monotonicProblems(list, MONOTONIC_FIELDS, 'snapshotAt', 'snapshotId'));
  }

  // ---- quota observations (QUOTA grain)
  const quotaKeys = new Set();
  const quotaByProjectTime = new Map();
  for (const q of dataset.quotaObservations) {
    const label = `quota observation ${q && q.observationId}`;
    if (!isText(q.observationId)) { fail('a quota observation has no observationId'); continue; }
    const project = projectsById.get(q.projectId);
    if (!project) { fail(`${label}: unknown projectId`); continue; }
    if (!cellsOf(project).has(q.cellId)) fail(`${label}: unknown quota cell ${q.cellId}`);
    tryTime(q.observedAt, `${label}.observedAt`);
    if (!isCount(q.validCompletes)) fail(`${label}: validCompletes must be a non-negative integer`);
    if (q.status !== 'ACTIVE' && q.status !== 'SUPERSEDED') fail(`${label}: status must be ACTIVE or SUPERSEDED`);
    if (q.status !== 'ACTIVE') continue;
    const key = `${q.projectId}|${q.cellId}|${q.observedAt}`;
    if (quotaKeys.has(key)) fail(`${label}: duplicate observation for cell ${q.cellId} at ${q.observedAt}`);
    quotaKeys.add(key);
    const group = `${q.projectId}|${q.observedAt}`;
    if (!quotaByProjectTime.has(group)) quotaByProjectTime.set(group, new Map());
    quotaByProjectTime.get(group).set(q.cellId, q.validCompletes);
  }
  // A mutually exclusive and exhaustive group, fully observed at a project snapshot's time, must add up to that snapshot's net valid completes.
  for (const [key, byCell] of quotaByProjectTime) {
    const [projectId, observedAt] = key.split('|');
    const project = projectsById.get(projectId);
    const snapshot = (snapshotsByProject.get(projectId) || []).find((s) => s.snapshotAt === observedAt);
    if (!project || !snapshot) continue;
    for (const group of project.quotaGroups) {
      if (!(group.mutuallyExclusive && group.exhaustive)) continue;
      if (!group.cells.every((c) => byCell.has(c.cellId))) continue;
      const sum = group.cells.reduce((total, c) => total + byCell.get(c.cellId), 0);
      const net = snapshot.grossCompletes - snapshot.rejectedCompletes;
      if (sum !== net) fail(`${projectId}: quota group "${group.name}" at ${observedAt} sums to ${sum}, but net valid completes are ${net}`);
    }
  }

  // ---- vendors, allocations
  const vendorsById = new Map();
  for (const v of dataset.vendors) {
    if (!isText(v.vendorId) || !VENDOR_ID_PATTERN.test(v.vendorId)) { fail('a vendor has an invalid vendorId'); continue; }
    if (vendorsById.has(v.vendorId)) fail(`${v.vendorId}: duplicate vendorId`);
    vendorsById.set(v.vendorId, v);
    if (!isText(v.vendorName)) fail(`${v.vendorId}: vendorName is required`);
  }
  const allocationKeys = new Set();
  for (const a of dataset.allocations) {
    const key = `${a.projectId}|${a.vendorId}`;
    if (!projectsById.has(a.projectId)) fail(`allocation ${key}: unknown projectId`);
    if (!vendorsById.has(a.vendorId)) fail(`allocation ${key}: unknown vendorId`);
    if (allocationKeys.has(key)) fail(`allocation ${key}: duplicate`);
    allocationKeys.add(key);
    if (a.allocatedCompletes !== null && !isCount(a.allocatedCompletes)) fail(`allocation ${key}: allocatedCompletes must be a non-negative integer or null`);
    if (!ALLOCATION_STATUSES.includes(a.status)) fail(`allocation ${key}: unknown status`);
    if (a.cpiBasis !== undefined && a.cpiBasis !== null && !CPI_BASES.includes(a.cpiBasis)) fail(`allocation ${key}: unknown cpiBasis`);
  }

  // ---- vendor observations (VENDOR and VENDOR_QUOTA grains, validated as separate series)
  const vendorSeries = new Map();
  const observationIds = new Set();
  for (const o of dataset.vendorObservations) {
    const label = `vendor observation ${o && o.observationId}`;
    if (!isText(o.observationId)) { fail('a vendor observation has no observationId'); continue; }
    if (observationIds.has(o.observationId)) fail(`${label}: duplicate observationId`);
    observationIds.add(o.observationId);
    const project = projectsById.get(o.projectId);
    if (!project) { fail(`${label}: unknown projectId`); continue; }
    if (!allocationKeys.has(`${o.projectId}|${o.vendorId}`)) fail(`${label}: vendor ${o.vendorId} is not allocated to ${o.projectId}`);
    if (o.quotaCellId !== null && !cellsOf(project).has(o.quotaCellId)) fail(`${label}: unknown quota cell ${o.quotaCellId}`);
    if (o.grain !== (o.quotaCellId === null ? 'VENDOR' : 'VENDOR_QUOTA')) fail(`${label}: grain does not match quotaCellId`);
    const at = tryTime(o.observedAt, `${label}.observedAt`);
    if (!isCount(o.grossCompletes)) fail(`${label}: grossCompletes must be a non-negative integer`);
    for (const field of VENDOR_COUNT_FIELDS) {
      if (o[field] !== null && o[field] !== undefined && !isCount(o[field])) fail(`${label}: ${field} must be a non-negative integer or null`);
    }
    if (isCount(o.rejectedCompletes) && o.rejectedCompletes > o.grossCompletes) fail(`${label}: rejectedCompletes exceeds grossCompletes`);
    if (o.status !== 'ACTIVE' && o.status !== 'SUPERSEDED') fail(`${label}: status must be ACTIVE or SUPERSEDED`);
    if (o.status !== 'ACTIVE') continue;
    const key = `${o.projectId}|${o.vendorId}|${o.quotaCellId ?? ''}`;
    if (!vendorSeries.has(key)) vendorSeries.set(key, []);
    vendorSeries.get(key).push({ ...o, at });
  }
  for (const [, list] of vendorSeries) {
    list.sort((a, b) => a.at - b.at);
    for (let i = 1; i < list.length; i++) {
      if (list[i].at === list[i - 1].at) fail(`vendor observation ${list[i].observationId}: same timestamp as ${list[i - 1].observationId}`);
    }
    problems.push(...monotonicProblems(list, VENDOR_MONOTONIC_FIELDS, 'observedAt', 'observationId').map((p) => `vendor observation ${p}`));
  }

  // ---- commitments, reviews, imports
  const commitmentIds = new Set();
  for (const c of dataset.commitments) {
    const label = `commitment ${c && c.commitmentId}`;
    if (!isText(c.commitmentId)) { fail('a commitment has no commitmentId'); continue; }
    if (commitmentIds.has(c.commitmentId)) fail(`${label}: duplicate commitmentId`);
    commitmentIds.add(c.commitmentId);
    const project = projectsById.get(c.projectId);
    if (!project) { fail(`${label}: unknown projectId`); continue; }
    if (!vendorsById.has(c.vendorId)) fail(`${label}: unknown vendorId`);
    if (c.quotaCellId !== null && !cellsOf(project).has(c.quotaCellId)) fail(`${label}: unknown quota cell ${c.quotaCellId}`);
    if (!COMMITMENT_STATUSES.includes(c.status)) fail(`${label}: unknown status`);
    if (c.cpiBasis !== undefined && c.cpiBasis !== null && !CPI_BASES.includes(c.cpiBasis)) fail(`${label}: unknown cpiBasis`);
    if (c.capacityBasis !== undefined && c.capacityBasis !== null && !CAPACITY_BASES.includes(c.capacityBasis)) fail(`${label}: unknown capacityBasis`);
    if (c.additionalValidCompletes !== null && !isCount(c.additionalValidCompletes)) fail(`${label}: additionalValidCompletes must be a non-negative integer or null`);
    if (c.deliverBy !== null) tryTime(c.deliverBy, `${label}.deliverBy`);
    tryTime(c.updatedAt, `${label}.updatedAt`);
  }
  for (const review of dataset.softLaunchReviews) {
    const label = `soft launch review ${review && review.reviewId}`;
    if (!projectsById.has(review.projectId)) fail(`${label}: unknown projectId`);
    if (!REVIEW_DECISIONS.includes(review.decision)) fail(`${label}: unknown decision`);
    if (!isText(review.reason)) fail(`${label}: reason is required`);
    if (!isText(review.decidedBy)) fail(`${label}: decidedBy is required`);
  }
  const importIds = new Set();
  for (const record of dataset.imports) {
    if (!isText(record.importId)) { fail('an import record has no importId'); continue; }
    if (importIds.has(record.importId)) fail(`import ${record.importId}: duplicate importId`);
    importIds.add(record.importId);
  }
  for (const grant of dataset.usedGrants) {
    if (!isText(grant.jti) || !Number.isFinite(grant.exp)) fail('usedGrants entries need jti and exp');
  }

  // ---- optional since Phase 3: the store generation and recorded internal recovery actions.
  // A document written before they existed has neither, and stays valid.
  if (dataset.storeGeneration !== undefined && !isText(dataset.storeGeneration)) fail('storeGeneration must be text when present');
  if (dataset.recoveryActions !== undefined) {
    if (!Array.isArray(dataset.recoveryActions)) fail('recoveryActions must be an array when present');
    else {
      const actionIds = new Set();
      const approvalIds = new Set();
      for (const action of dataset.recoveryActions) {
        const label = `recovery action ${action && action.actionId}`;
        if (!action || !isText(action.actionId) || !RECOVERY_ACTION_ID_PATTERN.test(action.actionId)) { fail('a recovery action has no valid actionId'); continue; }
        if (actionIds.has(action.actionId)) fail(`${label}: duplicate actionId`);
        actionIds.add(action.actionId);
        if (!projectsById.has(action.projectId)) fail(`${label}: unknown projectId`);
        if (!RECOVERY_ACTION_TYPES.includes(action.actionType)) fail(`${label}: unknown actionType`);
        if (!RECOVERY_ACTION_STATUSES.includes(action.status)) fail(`${label}: unknown status`);
        if (action.internalOnly !== true) fail(`${label}: internalOnly must be true`);
        if (!isText(action.description)) fail(`${label}: description is required`);
        const approval = action.approval;
        if (!approval || !isText(approval.approvalId) || !isText(approval.approvedBy)) fail(`${label}: approval is incomplete`);
        else {
          // One approval records one action, ever: a second record with the same approval is a replay.
          if (approvalIds.has(approval.approvalId)) fail(`${label}: approval ${approval.approvalId} was used twice`);
          approvalIds.add(approval.approvalId);
          tryTime(approval.approvedAt, `${label}.approval.approvedAt`);
        }
        if (!Array.isArray(action.history) || action.history.length === 0) fail(`${label}: history is required`);
      }
    }
  }
  return problems;
}

module.exports = {
  SCHEMA_VERSION, PROJECT_ID_PATTERN, VENDOR_ID_PATTERN, CELL_ID_PATTERN,
  RECOVERY_ACTION_ID_PATTERN, RECOVERY_ACTION_TYPES, RECOVERY_ACTION_STATUSES,
  QUOTA_KINDS, ENFORCEMENTS, COMMITMENT_STATUSES, REVIEW_DECISIONS, ALLOCATION_STATUSES, SOURCE_KINDS, CPI_BASES, CAPACITY_BASES,
  SNAPSHOT_COUNT_FIELDS, MONOTONIC_FIELDS, VENDOR_COUNT_FIELDS, VENDOR_MONOTONIC_FIELDS, LIMITS,
  FieldReader, looksLikeFormula, isBlank, isValidTimezone,
  normaliseProjectInput, normaliseQuotaGroups, normaliseSnapshotInput, normaliseVendorObservationInput,
  normaliseAllocationInput, normaliseCommitmentInput, snapshotConsistencyErrors,
  cellsOf, active, toMs, monotonicProblems, validateDataset,
};
