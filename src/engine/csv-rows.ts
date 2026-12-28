/**
 * Bounded RFC-4180 CSV row parser for payroll register import.
 */
import { fail } from '../core/errors.ts';

const MAX_CSV_CHARS = 1_000_000;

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
  if (ch === '"' && text[i + 1] === '"') {
    state.cell += '"';
    return i + 1;
  }
  if (ch === '"') {
    state.quoted = false;
    return i;
  }
  state.cell += ch;
  return i;
}

function consumeChar(state: CsvParseState, text: string, i: number): number {
  if (state.quoted) return consumeQuoted(state, text, i);
  consumePlain(state, text[i] ?? '');
  return i;
}

function consumePlain(state: CsvParseState, ch: string): void {
  if (ch === '"') state.quoted = true;
  else if (ch === ',') pushCell(state);
  else if (ch === '\n') pushRow(state);
  else if (ch !== '\r') state.cell += ch;
}

function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** Parses RFC-4180 CSV text into rows, dropping blank lines. */
export function parseCsvRows(text: string): string[][] {
  const body = stripBom(text);
  if (body.length === 0) fail('INVALID_INPUT', 'CSV import is empty.');
  if (body.length > MAX_CSV_CHARS) fail('INVALID_INPUT', 'CSV import exceeds the size limit.');
  const state: CsvParseState = { rows: [], row: [], cell: '', quoted: false };
  for (let i = 0; i < body.length; i += 1) i = consumeChar(state, body, i);
  if (state.quoted) fail('INVALID_INPUT', 'CSV has an unclosed quote.');
  if (state.cell.length > 0 || state.row.length > 0) pushRow(state);
  return state.rows.filter((r) => r.some((c) => c.trim().length > 0));
}
