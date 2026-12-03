'use strict';
/**
 * CSV import format: a strict RFC 4180 parser, the documented templates (one per observation
 * grain, never one ambiguous universal sheet) and safe CSV output.
 *
 * No AI model is involved in parsing or column mapping: headers must match a template exactly.
 * Pure: no file, clock or network access.
 */

const MAX_BYTES = 256 * 1024;
const MAX_ROWS = 2000;

const COUNT = 'whole number, 0 or more; empty = not reported';
const TIMESTAMP = 'ISO 8601 UTC timestamp, e.g. 2026-12-03T09:00:00Z';

/**
 * Template definitions. `field` is the backend field the column maps to.
 * Every count is CUMULATIVE since fieldwork start.
 */
const TEMPLATES = Object.freeze({
  'project-snapshots': {
    kind: 'project-snapshots',
    title: 'Project snapshots',
    grain: 'PROJECT',
    fileName: 'quotapilot-project-snapshots-template.csv',
    description: 'One row per project per observation time. Cumulative counts for the whole project. Do not add rows together: each row already contains everything before it.',
    columns: [
      { name: 'project_id', field: 'projectId', required: true, type: 'Project ID, e.g. QP-9001', description: 'A registered project.' },
      { name: 'snapshot_at', field: 'snapshotAt', required: true, type: TIMESTAMP, description: 'When the source observed these counts (not when you import them).' },
      { name: 'starts', field: 'starts', required: false, type: COUNT, description: 'Respondents who entered the survey.' },
      { name: 'gross_completes', field: 'grossCompletes', required: true, type: 'whole number, 0 or more', description: 'Respondents who reached the end, before quality review.' },
      { name: 'rejected_completes', field: 'rejectedCompletes', required: true, type: 'whole number, 0 or more', description: 'Gross completes CONFIRMED rejected by quality review.' },
      { name: 'pending_review_completes', field: 'pendingReviewCompletes', required: false, type: COUNT, description: 'Completes still awaiting a quality decision. Shown separately; never deducted.' },
      { name: 'screening_terminates', field: 'terminates', required: false, type: COUNT, description: 'Respondents screened out as not qualifying.' },
      { name: 'over_quotas', field: 'overQuotas', required: false, type: COUNT, description: 'Respondents turned away because a quota was full.' },
      { name: 'qualified_over_quotas', field: 'qualifiedOverQuotas', required: false, type: COUNT, description: 'Over-quotas the source established as QUALIFIED. Leave empty if the source does not say. Needed for IR Policy B.' },
      { name: 'dropouts', field: 'dropouts', required: false, type: COUNT, description: 'Respondents who abandoned the survey.' },
      { name: 'technical_failures', field: 'technicalFailures', required: false, type: COUNT, description: 'Respondents lost to technical errors, as classified by the source.' },
      { name: 'median_loi_minutes', field: 'medianLoiMinutes', required: false, type: 'number above 0; empty = not reported', description: 'Median length of interview of completes to date, in minutes.' },
      { name: 'reported_incidence_pct', field: 'reportedIncidencePct', required: false, type: 'number 0-100; empty = not reported', description: 'Incidence as reported by the source, when it gives a rate instead of counts.' },
    ],
    examples: [
      ['QP-9001', '2026-12-03T08:00:00Z', '2100', '655', '20', '6', '1210', '30', '', '190', '', '12.4', ''],
      ['QP-9002', '2026-12-03T07:30:00Z', '', '492', '17', '', '1570', '', '', '', '', '15.8', '24.5'],
    ],
  },
  'quota-observations': {
    kind: 'quota-observations',
    title: 'Quota observations',
    grain: 'QUOTA',
    fileName: 'quotapilot-quota-observations-template.csv',
    description: 'One row per quota cell per observation time. Net valid completes in that cell. Cells of different quota groups overlap and are never added together.',
    columns: [
      { name: 'project_id', field: 'projectId', required: true, type: 'Project ID', description: 'A registered project.' },
      { name: 'quota_cell_id', field: 'cellId', required: true, type: 'Quota cell ID', description: 'A cell defined in the project registration.' },
      { name: 'observed_at', field: 'observedAt', required: true, type: TIMESTAMP, description: 'When the source observed the count.' },
      { name: 'valid_completes', field: 'validCompletes', required: true, type: 'whole number, 0 or more', description: 'Net valid completes in the cell (gross minus confirmed rejections).' },
    ],
    examples: [
      ['QP-9004', 'A18_34', '2026-12-03T05:00:00Z', '400'],
      ['QP-9004', 'A55P', '2026-12-03T05:00:00Z', '102'],
    ],
  },
  'vendor-allocations': {
    kind: 'vendor-allocations',
    title: 'Vendor allocations',
    grain: 'ALLOCATION',
    fileName: 'quotapilot-vendor-allocations-template.csv',
    description: 'One row per vendor per project: which vendors supply a project and what was allocated. Creates the vendor if it is new. A changed row updates the allocation and is audited.',
    columns: [
      { name: 'vendor_id', field: 'vendorId', required: true, type: 'Vendor ID, e.g. VN-901', description: 'Stable vendor identifier.' },
      { name: 'vendor_name', field: 'vendorName', required: false, type: 'text', description: 'Required the first time a vendor ID is used.' },
      { name: 'project_id', field: 'projectId', required: true, type: 'Project ID', description: 'A registered project.' },
      { name: 'allocated_completes', field: 'allocatedCompletes', required: false, type: COUNT, description: 'Valid completes allocated to the vendor.' },
      { name: 'cpi', field: 'cpi', required: false, type: 'number, 0 or more; empty = not known', description: 'Agreed cost per interview.' },
      { name: 'currency', field: 'currency', required: false, type: 'three-letter code, e.g. GBP', description: 'Required when cpi is given.' },
      { name: 'cpi_basis', field: 'cpiBasis', required: false, type: 'VALID_COMPLETE or GROSS_COMPLETE; empty = not declared', description: 'What one CPI unit pays for. Without it no cost is calculated from this CPI.' },
      { name: 'status', field: 'status', required: false, type: 'ACTIVE, PAUSED or CLOSED', description: 'Defaults to ACTIVE.' },
    ],
    examples: [
      ['VN-901', 'Example Panel One', 'QP-9001', '600', '2.4', 'GBP', 'VALID_COMPLETE', 'ACTIVE'],
      ['VN-902', 'Example Panel Two', 'QP-9001', '400', '', '', '', 'ACTIVE'],
    ],
  },
  'vendor-observations': {
    kind: 'vendor-observations',
    title: 'Vendor observations',
    grain: 'VENDOR and VENDOR_QUOTA',
    fileName: 'quotapilot-vendor-observations-template.csv',
    description: 'One row per vendor per project per observation time (vendor grain). Fill quota_cell_id to report a vendor inside one quota cell (vendor-by-quota grain). The two grains are stored and shown separately and never added together.',
    columns: [
      { name: 'project_id', field: 'projectId', required: true, type: 'Project ID', description: 'A registered project.' },
      { name: 'vendor_id', field: 'vendorId', required: true, type: 'Vendor ID', description: 'A vendor allocated to the project.' },
      { name: 'quota_cell_id', field: 'quotaCellId', required: false, type: 'Quota cell ID; empty = whole vendor', description: 'Leave empty for vendor grain.' },
      { name: 'observed_at', field: 'observedAt', required: true, type: TIMESTAMP, description: 'When the source observed these counts.' },
      { name: 'starts', field: 'starts', required: false, type: COUNT, description: 'Respondents the vendor sent who entered the survey.' },
      { name: 'gross_completes', field: 'grossCompletes', required: true, type: 'whole number, 0 or more', description: 'Completes from the vendor, before quality review.' },
      { name: 'rejected_completes', field: 'rejectedCompletes', required: false, type: COUNT, description: 'Confirmed rejected completes from the vendor.' },
      { name: 'pending_review_completes', field: 'pendingReviewCompletes', required: false, type: COUNT, description: 'Vendor completes awaiting a quality decision.' },
      { name: 'screening_terminates', field: 'terminates', required: false, type: COUNT, description: 'Screened out.' },
      { name: 'over_quotas', field: 'overQuotas', required: false, type: COUNT, description: 'Turned away because a quota was full.' },
      { name: 'qualified_over_quotas', field: 'qualifiedOverQuotas', required: false, type: COUNT, description: 'Over-quotas the source established as qualified.' },
      { name: 'dropouts', field: 'dropouts', required: false, type: COUNT, description: 'Abandoned the survey.' },
      { name: 'reported_incidence_pct', field: 'reportedIncidencePct', required: false, type: 'number 0-100; empty = not reported', description: 'Incidence as reported by the vendor.' },
      { name: 'median_loi_minutes', field: 'medianLoiMinutes', required: false, type: 'number above 0; empty = not reported', description: 'Median LOI of the vendor\'s completes.' },
      { name: 'cpi', field: 'cpi', required: false, type: 'number, 0 or more; empty = not known', description: 'Cost per interview observed for the vendor.' },
      { name: 'currency', field: 'currency', required: false, type: 'three-letter code', description: 'Required when cpi is given.' },
    ],
    examples: [
      ['QP-9001', 'VN-901', '', '2026-12-03T08:00:00Z', '1250', '400', '9', '4', '720', '18', '', '110', '', '12.2', '2.4', 'GBP'],
      ['QP-9001', 'VN-901', 'F', '2026-12-03T08:00:00Z', '', '205', '4', '', '', '', '', '', '', '', '', ''],
    ],
  },
  'vendor-commitments': {
    kind: 'vendor-commitments',
    title: 'Vendor capacity and commitments',
    grain: 'COMMITMENT',
    fileName: 'quotapilot-vendor-commitments-template.csv',
    description: 'One row per commitment or capacity estimate. A confirmed commitment, an unconfirmed estimate and unknown capacity stay distinct. Past delivery is never treated as future capacity.',
    columns: [
      { name: 'commitment_id', field: 'commitmentId', required: true, type: 'text ID, e.g. CM-9002-01', description: 'Stable identifier. Re-importing the same ID with a later updated_at updates it.' },
      { name: 'vendor_id', field: 'vendorId', required: true, type: 'Vendor ID', description: 'A known vendor.' },
      { name: 'project_id', field: 'projectId', required: true, type: 'Project ID', description: 'A registered project.' },
      { name: 'quota_cell_id', field: 'quotaCellId', required: false, type: 'Quota cell ID; empty = whole project', description: 'Cell the capacity is for, if specific.' },
      { name: 'additional_valid_completes', field: 'additionalValidCompletes', required: false, type: COUNT, description: 'Additional valid completes the vendor estimates. Empty = capacity unknown.' },
      { name: 'deliver_by', field: 'deliverBy', required: false, type: `${TIMESTAMP}; empty = not stated`, description: 'When the vendor expects to deliver them.' },
      { name: 'cpi', field: 'cpi', required: false, type: 'number, 0 or more; empty = not known', description: 'Cost per interview for the additional completes.' },
      { name: 'currency', field: 'currency', required: false, type: 'three-letter code', description: 'Required when cpi is given.' },
      { name: 'cpi_basis', field: 'cpiBasis', required: false, type: 'VALID_COMPLETE or GROSS_COMPLETE; empty = not declared', description: 'What one CPI unit pays for. Without it no cost is calculated from this CPI.' },
      { name: 'capacity_basis', field: 'capacityBasis', required: false, type: 'INCREMENTAL, INCLUDED_IN_BASELINE or UNKNOWN; empty = unknown', description: 'Whether this capacity is additional to normal fieldwork delivery. Only INCREMENTAL capacity is ever added to a projection.' },
      { name: 'status', field: 'status', required: true, type: 'CONFIRMED, UNCONFIRMED, UNKNOWN or DECLINED', description: 'How firm the indication is.' },
      { name: 'source_note', field: 'sourceNote', required: false, type: 'text', description: 'Where the information came from, e.g. "vendor email".' },
      { name: 'updated_at', field: 'updatedAt', required: true, type: TIMESTAMP, description: 'When the vendor last gave this information.' },
    ],
    examples: [
      ['CM-9002-01', 'VN-901', 'QP-9002', '', '120', '2026-12-05T12:00:00Z', '4.1', 'EUR', 'VALID_COMPLETE', 'INCREMENTAL', 'CONFIRMED', 'vendor email', '2026-12-03T07:00:00Z'],
      ['CM-9002-02', 'VN-903', 'QP-9002', '', '', '', '', '', '', '', 'UNKNOWN', 'awaiting reply', '2026-12-03T07:00:00Z'],
    ],
  },
});

const KINDS = Object.freeze(Object.keys(TEMPLATES));

/**
 * Neutralises a value a spreadsheet would run as a formula, then applies CSV quoting.
 * Numbers are written as they are; text starting with = + - @ tab or CR gets a leading apostrophe.
 */
function escapeCell(value) {
  if (value === null || value === undefined) return '';
  let text = typeof value === 'number' ? String(value) : String(value);
  if (typeof value !== 'number' && /^[=+\-@\t\r]/.test(text) && !/^-?\d+(\.\d+)?$/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** Builds CSV text (CRLF line ends, as RFC 4180 and spreadsheets expect). */
function toCsv(header, rows) {
  return `${[header, ...rows].map((row) => row.map(escapeCell).join(',')).join('\r\n')}\r\n`;
}

/** The downloadable template for one kind: header row plus synthetic example rows. */
function templateCsv(kind) {
  const template = TEMPLATES[kind];
  if (!template) return null;
  return toCsv(template.columns.map((c) => c.name), template.examples);
}

/**
 * Parses CSV text. Quoted fields, doubled quotes, commas and line breaks inside quotes,
 * CRLF or LF line ends and a leading byte-order mark are handled. Blank lines are skipped.
 * @param {unknown} text
 * @returns {{ header: string[], rows: Array<{ line: number, cells: string[] }>, errors: Array<{ row: number|null, field: string|null, code: string, message: string }> }}
 */
function parseCsv(text) {
  const errors = [];
  const fail = (row, code, message) => errors.push({ row, field: null, code, message });
  if (typeof text !== 'string' || text.trim() === '') {
    fail(null, 'EMPTY_FILE', 'The file is empty.');
    return { header: [], rows: [], errors };
  }
  if (Buffer.byteLength(text, 'utf8') > MAX_BYTES) {
    fail(null, 'FILE_TOO_LARGE', `The file is larger than ${MAX_BYTES / 1024} KB. Split it into smaller files.`);
    return { header: [], rows: [], errors };
  }
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;

  const records = [];
  let cells = [];
  let cell = '';
  let quoted = false;
  let line = 1;
  let recordLine = 1;
  let afterQuote = false;
  const endRecord = () => {
    cells.push(cell);
    if (!(cells.length === 1 && cells[0].trim() === '')) records.push({ line: recordLine, cells });
    cells = [];
    cell = '';
    afterQuote = false;
  };
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (quoted) {
      if (ch === '"') {
        if (source[i + 1] === '"') { cell += '"'; i++; } else { quoted = false; afterQuote = true; }
      } else {
        if (ch === '\n') line++;
        cell += ch;
      }
      continue;
    }
    if (ch === '"' && cell === '' && !afterQuote) { quoted = true; continue; }
    if (ch === ',') { cells.push(cell); cell = ''; afterQuote = false; continue; }
    if (ch === '\r' && source[i + 1] === '\n') continue;
    if (ch === '\n' || ch === '\r') { endRecord(); line++; recordLine = line; continue; }
    if (afterQuote || ch === '"') {
      fail(recordLine, 'MALFORMED_QUOTES', 'Unexpected character after or inside a quoted value. Quotes inside a value must be doubled.');
      return { header: [], rows: [], errors };
    }
    cell += ch;
  }
  if (quoted) {
    fail(recordLine, 'UNTERMINATED_QUOTE', 'A quoted value is never closed.');
    return { header: [], rows: [], errors };
  }
  if (cell !== '' || cells.length > 0) endRecord();

  if (records.length === 0) {
    fail(null, 'EMPTY_FILE', 'The file has no header row.');
    return { header: [], rows: [], errors };
  }
  const header = records[0].cells.map((h) => h.trim().toLowerCase());
  const rows = records.slice(1).map((r) => ({ line: r.line, cells: r.cells.map((c) => c.trim()) }));
  if (rows.length === 0) fail(null, 'NO_DATA_ROWS', 'The file has a header but no data rows.');
  if (rows.length > MAX_ROWS) fail(null, 'TOO_MANY_ROWS', `The file has ${rows.length} data rows; the limit is ${MAX_ROWS}. Split it into smaller files.`);
  return { header, rows, errors };
}

/**
 * Parses a file against one template: exact header names (any order), no unknown or
 * duplicate columns, the same number of cells on every row.
 * @returns {{ records: Array<{ row: number, input: Record<string, string> }>, errors: Array<{ row: number|null, field: string|null, code: string, message: string }>, rowCount: number }}
 */
function readTemplateRows(kind, text) {
  const template = TEMPLATES[kind];
  if (!template) {
    return { records: [], rowCount: 0, errors: [{ row: null, field: null, code: 'UNKNOWN_TEMPLATE', message: `Unknown import type. Use one of: ${KINDS.join(', ')}.` }] };
  }
  const parsed = parseCsv(text);
  const errors = [...parsed.errors];
  if (parsed.header.length === 0) return { records: [], rowCount: 0, errors };

  const byName = new Map(template.columns.map((c) => [c.name, c]));
  const seen = new Set();
  for (const name of parsed.header) {
    if (name === '') errors.push({ row: 1, field: null, code: 'EMPTY_HEADER', message: 'A header cell is empty.' });
    else if (!byName.has(name)) errors.push({ row: 1, field: name, code: 'UNKNOWN_COLUMN', message: `Column "${name}" is not part of the ${template.title} template.` });
    else if (seen.has(name)) errors.push({ row: 1, field: name, code: 'DUPLICATE_COLUMN', message: `Column "${name}" appears more than once.` });
    seen.add(name);
  }
  for (const column of template.columns) {
    if (column.required && !seen.has(column.name)) {
      errors.push({ row: 1, field: column.name, code: 'MISSING_COLUMN', message: `Required column "${column.name}" is missing.` });
    }
  }
  if (errors.length > 0) return { records: [], rowCount: parsed.rows.length, errors };

  const records = [];
  for (const row of parsed.rows) {
    if (row.cells.length !== parsed.header.length) {
      errors.push({ row: row.line, field: null, code: 'WRONG_CELL_COUNT', message: `Row has ${row.cells.length} values but the header has ${parsed.header.length} columns.` });
      continue;
    }
    const input = {};
    parsed.header.forEach((name, index) => { input[byName.get(name).field] = row.cells[index]; });
    records.push({ row: row.line, input });
  }
  return { records, errors, rowCount: parsed.rows.length };
}

/** Maps a backend field name back to the column name of a template, for error messages. */
function columnOf(kind, field) {
  const column = TEMPLATES[kind] && TEMPLATES[kind].columns.find((c) => c.field === field);
  return column ? column.name : field;
}

module.exports = { MAX_BYTES, MAX_ROWS, TEMPLATES, KINDS, escapeCell, toCsv, templateCsv, parseCsv, readTemplateRows, columnOf };
