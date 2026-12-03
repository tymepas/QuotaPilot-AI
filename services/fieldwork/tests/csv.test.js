import { describe, expect, it } from 'vitest';
import csv from '../src/csv.js';
import model from '../src/model.js';

const { parseCsv, readTemplateRows, templateCsv, escapeCell, toCsv, columnOf, TEMPLATES, KINDS, MAX_BYTES, MAX_ROWS } = csv;

const errorCodes = (result) => result.errors.map((e) => e.code);
const headerOf = (kind) => TEMPLATES[kind].columns.map((c) => c.name);

describe('CSV limits', () => {
  it('are 256 KB and 2000 data rows', () => {
    expect(MAX_BYTES).toBe(256 * 1024);
    expect(MAX_ROWS).toBe(2000);
  });
});

describe('parseCsv', () => {
  it('parses a header and data rows, with the file line of every row', () => {
    expect(parseCsv('a,b\n1,2\n3,4\n')).toEqual({
      header: ['a', 'b'],
      rows: [{ line: 2, cells: ['1', '2'] }, { line: 3, cells: ['3', '4'] }],
      errors: [],
    });
  });
  it('accepts a file with no trailing line break', () => {
    expect(parseCsv('a,b\n1,2').rows).toEqual([{ line: 2, cells: ['1', '2'] }]);
  });
  it('accepts CRLF, LF and lone CR line ends alike', () => {
    const lf = parseCsv('a,b\n1,2\n3,4\n');
    expect(parseCsv('a,b\r\n1,2\r\n3,4\r\n')).toEqual(lf);
    expect(parseCsv('a,b\r1,2\r3,4\r')).toEqual(lf);
  });
  it('ignores a leading byte-order mark', () => {
    expect(parseCsv('﻿a,b\n1,2\n')).toEqual(parseCsv('a,b\n1,2\n'));
    expect(parseCsv('﻿a,b\n1,2\n').header[0]).toBe('a');
  });
  it('keeps commas, doubled quotes and line breaks that are inside quoted fields', () => {
    const parsed = parseCsv('name,note\n"Smith, Jane","said ""hello"""\n"two\nlines",x\nlast,row\n');
    expect(parsed.errors).toEqual([]);
    expect(parsed.rows).toEqual([
      { line: 2, cells: ['Smith, Jane', 'said "hello"'] },
      { line: 3, cells: ['two\nlines', 'x'] },
      { line: 5, cells: ['last', 'row'] },
    ]);
  });
  it('keeps a CRLF inside a quoted field and still counts lines correctly', () => {
    const parsed = parseCsv('a,b\r\n"two\r\nlines",x\r\nlast,row\r\n');
    expect(parsed.rows).toEqual([{ line: 2, cells: ['two\r\nlines', 'x'] }, { line: 4, cells: ['last', 'row'] }]);
  });
  it('treats an empty quoted field and an empty unquoted field as empty text', () => {
    expect(parseCsv('a,b,c\n"",,x\n').rows[0].cells).toEqual(['', '', 'x']);
    expect(parseCsv('a,b\n1,\n').rows[0].cells).toEqual(['1', '']);
  });
  it('lower-cases and trims header names, and trims cell values', () => {
    const parsed = parseCsv(' Project_ID , SNAPSHOT_AT \n  QP-2601 ,  2026-12-03T08:00:00Z  \n');
    expect(parsed.header).toEqual(['project_id', 'snapshot_at']);
    expect(parsed.rows[0].cells).toEqual(['QP-2601', '2026-12-03T08:00:00Z']);
  });
  it('skips blank lines but keeps the real file line numbers', () => {
    expect(parseCsv('a,b\n\n1,2\n\n\n3,4\n\n').rows).toEqual([{ line: 3, cells: ['1', '2'] }, { line: 6, cells: ['3', '4'] }]);
  });
  it.each([['empty text', ''], ['whitespace only', '  \n \r\n'], ['null', null], ['undefined', undefined], ['a number', 42], ['an object', {}]])(
    'reports %s as an empty file', (_label, text) => {
      expect(parseCsv(text)).toEqual({ header: [], rows: [], errors: [{ row: null, field: null, code: 'EMPTY_FILE', message: 'The file is empty.' }] });
    });
  it('reports a header with no data rows', () => {
    const parsed = parseCsv('a,b\n');
    expect(parsed.header).toEqual(['a', 'b']);
    expect(parsed.errors).toEqual([{ row: null, field: null, code: 'NO_DATA_ROWS', message: 'The file has a header but no data rows.' }]);
  });
  it('reports malformed quoting with the line it is on', () => {
    expect(parseCsv('a,b\n1,2\n"x"y,2\n')).toEqual({
      header: [], rows: [],
      errors: [{ row: 3, field: null, code: 'MALFORMED_QUOTES', message: 'Unexpected character after or inside a quoted value. Quotes inside a value must be doubled.' }],
    });
    expect(parseCsv('a,b\nx"y,2\n').errors).toMatchObject([{ row: 2, code: 'MALFORMED_QUOTES' }]);
  });
  it('reports a quoted value that is never closed', () => {
    expect(parseCsv('a,b\n1,2\n"x,2\n3,4\n').errors).toEqual([{ row: 3, field: null, code: 'UNTERMINATED_QUOTE', message: 'A quoted value is never closed.' }]);
  });
  it('refuses a file larger than 256 KB, measured in bytes', () => {
    const atLimit = `a\n${'x'.repeat(MAX_BYTES - 2)}`;
    expect(Buffer.byteLength(atLimit, 'utf8')).toBe(MAX_BYTES);
    expect(errorCodes(parseCsv(atLimit))).toEqual([]);
    const over = parseCsv(`${atLimit}x`);
    expect(over).toEqual({ header: [], rows: [], errors: [{ row: null, field: null, code: 'FILE_TOO_LARGE', message: 'The file is larger than 256 KB. Split it into smaller files.' }] });
    // Fewer characters than the limit, but more bytes.
    const multiByte = `a\n${'é'.repeat(MAX_BYTES / 2)}`;
    expect(multiByte.length).toBeLessThan(MAX_BYTES);
    expect(errorCodes(parseCsv(multiByte))).toEqual(['FILE_TOO_LARGE']);
  });
  it('refuses more than 2000 data rows', () => {
    const rows = (count) => `a,b\n${Array.from({ length: count }, (_, i) => `${i},x`).join('\n')}\n`;
    const atLimit = parseCsv(rows(MAX_ROWS));
    expect(atLimit.errors).toEqual([]);
    expect(atLimit.rows).toHaveLength(2000);
    expect(parseCsv(rows(MAX_ROWS + 1)).errors).toEqual([
      { row: null, field: null, code: 'TOO_MANY_ROWS', message: 'The file has 2001 data rows; the limit is 2000. Split it into smaller files.' },
    ]);
  });
});

describe('import templates', () => {
  it('are exactly five, one per observation grain', () => {
    expect(KINDS).toEqual(['project-snapshots', 'quota-observations', 'vendor-allocations', 'vendor-observations', 'vendor-commitments']);
    expect(KINDS.map((kind) => TEMPLATES[kind].grain)).toEqual(['PROJECT', 'QUOTA', 'ALLOCATION', 'VENDOR and VENDOR_QUOTA', 'COMMITMENT']);
    expect(Object.isFrozen(TEMPLATES)).toBe(true);
  });
  it('declare the expected columns', () => {
    expect(headerOf('project-snapshots')).toEqual([
      'project_id', 'snapshot_at', 'starts', 'gross_completes', 'rejected_completes', 'pending_review_completes', 'screening_terminates', 'over_quotas',
      'qualified_over_quotas', 'dropouts', 'technical_failures', 'median_loi_minutes', 'reported_incidence_pct',
    ]);
    expect(headerOf('quota-observations')).toEqual(['project_id', 'quota_cell_id', 'observed_at', 'valid_completes']);
    expect(headerOf('vendor-allocations')).toEqual(['vendor_id', 'vendor_name', 'project_id', 'allocated_completes', 'cpi', 'currency', 'cpi_basis', 'status']);
    expect(headerOf('vendor-observations')).toEqual([
      'project_id', 'vendor_id', 'quota_cell_id', 'observed_at', 'starts', 'gross_completes', 'rejected_completes', 'pending_review_completes',
      'screening_terminates', 'over_quotas', 'qualified_over_quotas', 'dropouts', 'reported_incidence_pct', 'median_loi_minutes', 'cpi', 'currency',
    ]);
    expect(headerOf('vendor-commitments')).toEqual([
      'commitment_id', 'vendor_id', 'project_id', 'quota_cell_id', 'additional_valid_completes', 'deliver_by', 'cpi', 'currency', 'cpi_basis', 'capacity_basis', 'status', 'source_note', 'updated_at',
    ]);
  });
  it('mark only the identifying and essential columns as required', () => {
    const required = (kind) => TEMPLATES[kind].columns.filter((c) => c.required).map((c) => c.name);
    expect(required('project-snapshots')).toEqual(['project_id', 'snapshot_at', 'gross_completes', 'rejected_completes']);
    expect(required('quota-observations')).toEqual(['project_id', 'quota_cell_id', 'observed_at', 'valid_completes']);
    expect(required('vendor-allocations')).toEqual(['vendor_id', 'project_id']);
    expect(required('vendor-observations')).toEqual(['project_id', 'vendor_id', 'observed_at', 'gross_completes']);
    expect(required('vendor-commitments')).toEqual(['commitment_id', 'vendor_id', 'project_id', 'status', 'updated_at']);
  });
  it('keep source-reported incidence in its own column, apart from the counts incidence is calculated from', () => {
    const column = TEMPLATES['project-snapshots'].columns.find((c) => c.name === 'reported_incidence_pct');
    expect(column).toMatchObject({ field: 'reportedIncidencePct', required: false });
    expect(columnOf('project-snapshots', 'terminates')).toBe('screening_terminates');
  });
  it.each(KINDS)('%s: every column has a unique name, a field, a type and a description', (kind) => {
    const columns = TEMPLATES[kind].columns;
    expect(new Set(columns.map((c) => c.name)).size).toBe(columns.length);
    expect(new Set(columns.map((c) => c.field)).size).toBe(columns.length);
    for (const column of columns) {
      expect(column.name).toMatch(/^[a-z_]+$/);
      expect(column.field).toMatch(/^[a-zA-Z]+$/);
      expect(column.type.length).toBeGreaterThan(0);
      expect(column.description.length).toBeGreaterThan(0);
      expect(typeof column.required).toBe('boolean');
    }
  });
  it.each(KINDS)('%s: the downloadable template is its header plus example rows, with CRLF line ends', (kind) => {
    const text = templateCsv(kind);
    const lines = text.split('\r\n');
    expect(lines[0]).toBe(headerOf(kind).join(','));
    expect(lines.at(-1)).toBe('');
    expect(lines).toHaveLength(TEMPLATES[kind].examples.length + 2);
    expect(text.replaceAll('\r\n', '')).not.toMatch(/[\r\n]/);
  });
  it.each(KINDS)('%s: the template parses back against itself without a problem', (kind) => {
    const { records, errors, rowCount } = readTemplateRows(kind, templateCsv(kind));
    expect(errors).toEqual([]);
    expect(rowCount).toBe(TEMPLATES[kind].examples.length);
    expect(records.map((r) => r.row)).toEqual(TEMPLATES[kind].examples.map((_, i) => i + 2));
    for (const record of records) expect(Object.keys(record.input)).toEqual(TEMPLATES[kind].columns.map((c) => c.field));
  });
  it('has example rows that pass field validation, with empty cells read as unknown', () => {
    const rows = (kind) => readTemplateRows(kind, templateCsv(kind)).records.map((r) => r.input);
    for (const input of rows('project-snapshots')) expect(model.normaliseSnapshotInput(input).errors).toEqual([]);
    for (const input of rows('vendor-observations')) expect(model.normaliseVendorObservationInput(input).errors).toEqual([]);
    for (const input of rows('vendor-allocations')) expect(model.normaliseAllocationInput(input).errors).toEqual([]);
    for (const input of rows('vendor-commitments')) expect(model.normaliseCommitmentInput(input).errors).toEqual([]);
    const second = model.normaliseSnapshotInput(rows('project-snapshots')[1]).snapshot;
    expect(second).toMatchObject({ starts: null, pendingReviewCompletes: null, overQuotas: null, dropouts: null, technicalFailures: null, reportedIncidencePct: 24.5 });
    expect(model.normaliseVendorObservationInput(rows('vendor-observations')[1]).observation).toMatchObject({ grain: 'VENDOR_QUOTA', quotaCellId: 'F', starts: null });
    expect(model.normaliseCommitmentInput(rows('vendor-commitments')[1]).commitment).toMatchObject({ status: 'UNKNOWN', additionalValidCompletes: null });
  });
  it('gives null for an unknown template', () => {
    expect(templateCsv('everything')).toBeNull();
    expect(templateCsv(undefined)).toBeNull();
  });
  it('maps a backend field back to its column name for error messages', () => {
    expect(columnOf('quota-observations', 'cellId')).toBe('quota_cell_id');
    expect(columnOf('vendor-commitments', 'additionalValidCompletes')).toBe('additional_valid_completes');
    expect(columnOf('project-snapshots', 'notAField')).toBe('notAField');
    expect(columnOf('no-such-kind', 'projectId')).toBe('projectId');
  });
});

describe('readTemplateRows: header validation', () => {
  const kind = 'quota-observations';
  const good = 'project_id,quota_cell_id,observed_at,valid_completes\nQP-2604,A55P,2026-12-03T05:00:00Z,102\n';

  it('maps each cell to the backend field of its column', () => {
    expect(readTemplateRows(kind, good)).toEqual({
      records: [{ row: 2, input: { projectId: 'QP-2604', cellId: 'A55P', observedAt: '2026-12-03T05:00:00Z', validCompletes: '102' } }],
      errors: [],
      rowCount: 1,
    });
  });
  it('accepts the columns in any order and header names in any case', () => {
    const reordered = 'VALID_COMPLETES,Observed_At,quota_cell_id,PROJECT_ID\n102,2026-12-03T05:00:00Z,A55P,QP-2604\n';
    expect(readTemplateRows(kind, reordered).records).toEqual(readTemplateRows(kind, good).records);
  });
  it('accepts a file that leaves optional columns out altogether', () => {
    const { records, errors } = readTemplateRows('project-snapshots', 'project_id,snapshot_at,gross_completes,rejected_completes\nQP-2601,2026-12-03T08:00:00Z,700,21\n');
    expect(errors).toEqual([]);
    expect(records).toEqual([{ row: 2, input: { projectId: 'QP-2601', snapshotAt: '2026-12-03T08:00:00Z', grossCompletes: '700', rejectedCompletes: '21' } }]);
  });
  it('rejects an unknown import type', () => {
    expect(readTemplateRows('everything', good)).toEqual({
      records: [], rowCount: 0,
      errors: [{ row: null, field: null, code: 'UNKNOWN_TEMPLATE', message: `Unknown import type. Use one of: ${KINDS.join(', ')}.` }],
    });
  });
  it('rejects a missing required column, naming it', () => {
    const result = readTemplateRows(kind, 'project_id,quota_cell_id,observed_at\nQP-2604,A55P,2026-12-03T05:00:00Z\n');
    expect(result.records).toEqual([]);
    expect(result.errors).toEqual([{ row: 1, field: 'valid_completes', code: 'MISSING_COLUMN', message: 'Required column "valid_completes" is missing.' }]);
  });
  it('rejects an unknown column, naming it', () => {
    const result = readTemplateRows(kind, 'project_id,quota_cell_id,observed_at,valid_completes,comment\nQP-2604,A55P,2026-12-03T05:00:00Z,102,hello\n');
    expect(result.records).toEqual([]);
    expect(result.errors).toEqual([{ row: 1, field: 'comment', code: 'UNKNOWN_COLUMN', message: 'Column "comment" is not part of the Quota observations template.' }]);
  });
  it('rejects a column of another template rather than guessing a mapping', () => {
    const result = readTemplateRows(kind, 'project_id,cell_id,observed_at,valid_completes\nQP-2604,A55P,2026-12-03T05:00:00Z,102\n');
    expect(result.errors.map((e) => [e.code, e.field])).toEqual([['UNKNOWN_COLUMN', 'cell_id'], ['MISSING_COLUMN', 'quota_cell_id']]);
  });
  it('rejects a duplicated column, naming it', () => {
    const result = readTemplateRows(kind, 'project_id,quota_cell_id,observed_at,valid_completes,Valid_Completes\nQP-2604,A55P,2026-12-03T05:00:00Z,102,103\n');
    expect(result.records).toEqual([]);
    expect(result.errors).toEqual([{ row: 1, field: 'valid_completes', code: 'DUPLICATE_COLUMN', message: 'Column "valid_completes" appears more than once.' }]);
  });
  it('rejects an empty header cell', () => {
    const result = readTemplateRows(kind, 'project_id,quota_cell_id,observed_at,valid_completes,\nQP-2604,A55P,2026-12-03T05:00:00Z,102,\n');
    expect(result.errors).toEqual([{ row: 1, field: null, code: 'EMPTY_HEADER', message: 'A header cell is empty.' }]);
  });
  it('reports every header problem at once and reads no rows', () => {
    const result = readTemplateRows(kind, 'project_id,project_id,extra\nQP-2604,QP-2604,x\n');
    expect(result.errors.map((e) => `${e.code}:${e.field}`)).toEqual([
      'DUPLICATE_COLUMN:project_id', 'UNKNOWN_COLUMN:extra', 'MISSING_COLUMN:quota_cell_id', 'MISSING_COLUMN:observed_at', 'MISSING_COLUMN:valid_completes',
    ]);
    expect(result.errors.every((e) => e.row === 1)).toBe(true);
    expect(result.records).toEqual([]);
    expect(result.rowCount).toBe(1);
  });
  it('reports a row with the wrong number of cells by its file line, and still reads the good rows', () => {
    const text = `${good}QP-2604,A18_34,2026-12-03T05:00:00Z\nQP-2604,A35_54,2026-12-03T05:00:00Z,345,extra\nQP-2604,A35_54,2026-12-03T05:00:00Z,345\n`;
    const result = readTemplateRows(kind, text);
    expect(result.errors).toEqual([
      { row: 3, field: null, code: 'WRONG_CELL_COUNT', message: 'Row has 3 values but the header has 4 columns.' },
      { row: 4, field: null, code: 'WRONG_CELL_COUNT', message: 'Row has 5 values but the header has 4 columns.' },
    ]);
    expect(result.records.map((r) => r.row)).toEqual([2, 5]);
    expect(result.rowCount).toBe(4);
  });
  it('passes parser problems through (empty file, no rows, bad quoting, too large)', () => {
    expect(errorCodes(readTemplateRows(kind, ''))).toEqual(['EMPTY_FILE']);
    expect(errorCodes(readTemplateRows(kind, 'project_id,quota_cell_id,observed_at,valid_completes\n'))).toEqual(['NO_DATA_ROWS']);
    expect(errorCodes(readTemplateRows(kind, 'project_id,quota_cell_id,observed_at,valid_completes\n"QP-2604,A55P'))).toEqual(['UNTERMINATED_QUOTE']);
    expect(errorCodes(readTemplateRows(kind, `${good}${'x'.repeat(MAX_BYTES)}`))).toEqual(['FILE_TOO_LARGE']);
  });
  it('reads quoted cells, embedded commas, CRLF line ends and a byte-order mark', () => {
    const text = '﻿vendor_id,vendor_name,project_id,allocated_completes,cpi,currency,status\r\nVN-901,"Panel One, Inc.",QP-2701,600,2.4,GBP,ACTIVE\r\nVN-902,"The ""Second"" Panel",QP-2701,,,,\r\n';
    const { records, errors } = readTemplateRows('vendor-allocations', text);
    expect(errors).toEqual([]);
    expect(records).toEqual([
      { row: 2, input: { vendorId: 'VN-901', vendorName: 'Panel One, Inc.', projectId: 'QP-2701', allocatedCompletes: '600', cpi: '2.4', currency: 'GBP', status: 'ACTIVE' } },
      { row: 3, input: { vendorId: 'VN-902', vendorName: 'The "Second" Panel', projectId: 'QP-2701', allocatedCompletes: '', cpi: '', currency: '', status: '' } },
    ]);
  });
});

describe('escapeCell (CSV output)', () => {
  it('writes unknown values as empty cells and plain values unchanged', () => {
    expect(escapeCell(null)).toBe('');
    expect(escapeCell(undefined)).toBe('');
    expect(escapeCell('')).toBe('');
    expect(escapeCell('QP-9001')).toBe('QP-9001');
    expect(escapeCell(0)).toBe('0');
    expect(escapeCell(12.4)).toBe('12.4');
    expect(escapeCell(true)).toBe('true');
  });
  it.each([
    ['=1+1', "'=1+1"],
    ['=SUM(A1:A9)', "'=SUM(A1:A9)"],
    ['+1+1', "'+1+1"],
    ['+5', "'+5"],
    ['-2+3', "'-2+3"],
    ['-cmd', "'-cmd"],
    ['@SUM(A1)', "'@SUM(A1)"],
    ['\tTabbed', "'\tTabbed"],
  ])('neutralises %j with a leading apostrophe', (value, expected) => {
    expect(escapeCell(value)).toBe(expected);
  });
  it('neutralises and quotes a formula that also needs CSV quoting', () => {
    expect(escapeCell('=HYPERLINK("http://example.test","click")')).toBe('"\'=HYPERLINK(""http://example.test"",""click"")"');
    expect(escapeCell('\r=1+1')).toBe('"\'\r=1+1"');
    expect(escapeCell('=1,2')).toBe('"\'=1,2"');
  });
  it('leaves real negative numbers alone, as numbers or as numeric text', () => {
    expect(escapeCell(-5)).toBe('-5');
    expect(escapeCell(-0.25)).toBe('-0.25');
    expect(escapeCell('-5')).toBe('-5');
    expect(escapeCell('-12.75')).toBe('-12.75');
  });
  it('does not touch a formula character that is not the first character', () => {
    expect(escapeCell('a=b')).toBe('a=b');
    expect(escapeCell('Monitor - Q4')).toBe('Monitor - Q4');
    expect(escapeCell('name@example.test')).toBe('name@example.test');
  });
  it('quotes commas, quotes and line breaks', () => {
    expect(escapeCell('Smith, Jane')).toBe('"Smith, Jane"');
    expect(escapeCell('said "hi"')).toBe('"said ""hi"""');
    expect(escapeCell('two\nlines')).toBe('"two\nlines"');
    expect(escapeCell('two\r\nlines')).toBe('"two\r\nlines"');
  });
});

describe('toCsv', () => {
  it('writes CRLF line ends and escapes every cell, header included', () => {
    expect(toCsv(['a', 'b'], [['1', 'x, y'], [null, '=2']])).toBe('a,b\r\n1,"x, y"\r\n,\'=2\r\n');
  });
  it('round-trips ordinary values through the parser', () => {
    const header = ['id', 'name', 'note'];
    const rows = [['1', 'Smith, Jane', 'said "hi"'], ['2', 'two\nlines', ''], ['3', 'plain', '-7']];
    const parsed = parseCsv(toCsv(header, rows));
    expect(parsed.errors).toEqual([]);
    expect(parsed.header).toEqual(header);
    expect(parsed.rows.map((r) => r.cells)).toEqual(rows);
  });
  it('writes a formula so that it reads back as inert text, never as the original formula', () => {
    const parsed = parseCsv(toCsv(['note'], [['=cmd|\' /C calc\'!A0'], ['@SUM(1)']]));
    expect(parsed.rows.map((r) => r.cells[0])).toEqual(['\'=cmd|\' /C calc\'!A0', '\'@SUM(1)']);
    for (const row of parsed.rows) expect(row.cells[0]).not.toMatch(/^[=+\-@]/);
  });
});
