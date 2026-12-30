/**
 * Bounded RFC-4180 employee CSV import for the local UI.
 */
import { fail } from '../core/errors.ts';
import type { EmployeeRecord } from '../engine/types.ts';
import { parseEmployeeForm } from './form-parse.ts';

const MAX_CSV_CHARS = 200_000;
const MAX_ROWS = 200;
const REQUIRED_HEADERS: readonly string[] = [
  'id', 'fullName', 'ssn', 'payType', 'rate', 'payFrequency', 'filingStatus', 'stateCode',
];

interface CsvParseState {
  rows: string[][];
  row: string[];
  cell: string;
  quoted: boolean;
}

function pushCell(state: CsvParseState): void {
  state.row.push(state.cell);
  state.cell = '';
}

function pushRow(state: CsvParseState): void {
  pushCell(state);
  state.rows.push(state.row);
  state.row = [];
}

function consumeQuoted(state: CsvParseState, text: string, i: number): number {
  const ch = text[i] ?? '';
  if (ch === '"' && text[i + 1] === '"') { state.cell += '"'; return i + 1; }
  if (ch === '"') { state.quoted = false; return i; }
  state.cell += ch;
  return i;
}

function consumePlain(state: CsvParseState, ch: string): void {
  if (ch === '"') state.quoted = true;
  else if (ch === ',') pushCell(state);
  else if (ch === '\n') pushRow(state);
  else if (ch !== '\r') state.cell += ch;
}

function parseCsvRows(text: string): string[][] {
  const state: CsvParseState = { rows: [], row: [], cell: '', quoted: false };
  for (let i = 0; i < text.length; i += 1) {
    if (state.quoted) i = consumeQuoted(state, text, i);
    else consumePlain(state, text[i] ?? '');
  }
  if (state.quoted) fail('INVALID_INPUT', 'CSV has an unclosed quote.');
  if (state.cell.length > 0 || state.row.length > 0) pushRow(state);
  return state.rows.filter((r) => r.some((c) => c.trim().length > 0));
}

const HEADER_LABELS: ReadonlyMap<string, string> = new Map([
  ['id', 'Employee ID'], ['fullName', 'Full name'], ['ssn', 'SSN'], ['payType', 'Pay type'],
  ['rate', 'Rate'], ['payFrequency', 'Pay frequency'], ['filingStatus', 'Filing status'], ['stateCode', 'State'],
  ['w4Step2', 'W-4 step 2'], ['w4Step3', 'W-4 step 3'], ['w4Step4a', 'W-4 step 4a'], ['w4Step4b', 'W-4 step 4b'],
  ['stateWithholding', 'State withholding'], ['routingNumber', 'Bank routing number'],
  ['accountNumber', 'Bank account number'], ['accountType', 'Bank account type'],
  ['w4Step4c', 'W-4 step 4c'], ['streetAddress', 'Street address'], ['city', 'City'], ['zipCode', 'ZIP code'],
  ['stateFilingStatus', 'State filing status'], ['stateAllowances', 'State allowances'], ['laL4Code', 'Louisiana L-4 code'],
]);

function addHeader(map: Map<string, number>, key: string, index: number): void {
  const label = HEADER_LABELS.get(key);
  if (label !== undefined && map.has(key)) {
    fail('INVALID_INPUT', 'The spreadsheet lists the same column more than once: ' + label + '.');
  }
  map.set(key, index);
}

function headerIndex(headers: readonly string[]): ReadonlyMap<string, number> {
  const map = new Map<string, number>();
  const aliases = new Map([...HEADER_LABELS].map(([key, label]) => [label.toLowerCase(), key]));
  headers.forEach((h, i) => {
    const name = h.trim().replace(/^\uFEFF/, '');
    const key = aliases.get(name.toLowerCase()) ?? name;
    addHeader(map, key, i);
  });
  for (const need of REQUIRED_HEADERS) {
    if (!map.has(need)) fail('INVALID_INPUT', 'The spreadsheet is missing the column: ' + (HEADER_LABELS.get(need) ?? need) + '.');
  }
  return map;
}

function cell(row: readonly string[], idx: ReadonlyMap<string, number>, name: string): string {
  const i = idx.get(name);
  if (i === undefined) return '';
  return (row[i] ?? '').trim();
}

function rowToForm(row: readonly string[], idx: ReadonlyMap<string, number>): Map<string, string> {
  const form = new Map<string, string>();
  const keys = [
    'id', 'fullName', 'ssn', 'payType', 'rate', 'payFrequency', 'filingStatus', 'stateCode',
    'w4Step2', 'w4Step3', 'w4Step4a', 'w4Step4b', 'w4Step4c', 'stateWithholding', 'routingNumber', 'accountNumber', 'accountType',
    'streetAddress', 'city', 'zipCode', 'stateFilingStatus', 'stateAllowances', 'laL4Code',
  ];
  for (const key of keys) form.set(key, cell(row, idx, key));
  const step2 = form.get('w4Step2');
  if (step2 === 'true' || step2 === '1') form.set('w4Step2', 'on');
  return form;
}

/** Parses employee CSV text into validated W-2 records. */
export function parseEmployeeCsv(text: string): readonly EmployeeRecord[] {
  if (text.length === 0) fail('INVALID_INPUT', 'CSV import is empty.');
  if (text.length > MAX_CSV_CHARS) fail('INVALID_INPUT', 'CSV import exceeds the size limit.');
  const rows = parseCsvRows(text);
  if (rows.length < 2) fail('INVALID_INPUT', 'CSV import needs a header row and at least one employee.');
  const idx = headerIndex(rows[0] ?? []);
  const data = rows.slice(1);
  if (data.length > MAX_ROWS) fail('INVALID_INPUT', `CSV import is limited to ${MAX_ROWS} employees.`);
  return data.map((row) => parseEmployeeForm(rowToForm(row, idx), undefined));
}
