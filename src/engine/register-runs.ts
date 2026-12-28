/**
 * Groups historical payroll register rows into runs and derives deterministic run IDs.
 */
import { createHash } from 'node:crypto';
import { fail } from '../core/errors.ts';
import { parseCsvRows } from './csv-rows.ts';
import { fillRegisterDates, normalizeRegisterDates } from './register-dates.ts';
import {
  canonicalRegisterHeaders,
  normalizeRegisterRow,
  writeRegisterCell,
} from './register-headers.ts';
import type { RegisterCell, RegisterRow } from './register-money.ts';

const FALLBACK_HEX_LEN = 12;
const DATE_FIELDS: readonly string[] = ['payDate', 'periodStart', 'periodEnd'];

/** One imported register group: run-level header plus employee rows. */
export interface RegisterRunGroup {
  readonly header: RegisterRow;
  readonly rows: readonly RegisterRow[];
}

function cellText(row: RegisterRow, key: string): string | undefined {
  const value = row[key];
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string' && typeof value !== 'number') fail('INVALID_INPUT', `${key} must be text.`);
  const text = String(value).trim();
  return text.length === 0 ? undefined : text;
}

function csvObjects(text: string): RegisterRow[] {
  const rows = parseCsvRows(text);
  if (rows.length < 2) fail('INVALID_INPUT', 'CSV register needs a header row and at least one data row.');
  const headers = canonicalRegisterHeaders((rows[0] ?? []).map((h) => h.trim()));
  return rows.slice(1).map((row) => csvObject(headers, row));
}

function csvObject(headers: readonly string[], row: readonly string[]): RegisterRow {
  const obj: Record<string, RegisterCell> = {};
  headers.forEach((header, i) => { writeRegisterCell(obj, header, (row[i] ?? '').trim()); });
  return normalizeRegisterDates(obj);
}

function fallbackRunId(text: string): string {
  const digest = createHash('sha256').update(text).digest('hex').slice(0, FALLBACK_HEX_LEN);
  return `run-import-${digest}`;
}

function derivedRunId(row: RegisterRow, text: string): string {
  const payDate = cellText(row, 'payDate');
  if (payDate !== undefined) return `run-${payDate}`;
  const start = cellText(row, 'periodStart');
  const end = cellText(row, 'periodEnd');
  if (start !== undefined && end !== undefined) return `run-${start}-to-${end}`;
  return fallbackRunId(text);
}

function rowRunId(row: RegisterRow, explicitRunId: string | undefined, text: string): string {
  const present = cellText(row, 'runId');
  if (present !== undefined && explicitRunId !== undefined && present !== explicitRunId) {
    fail('INVALID_INPUT', `CSV runId ${present} does not match --run-id ${explicitRunId}.`);
  }
  if (present !== undefined) return present;
  if (explicitRunId !== undefined) return explicitRunId;
  return derivedRunId(row, text);
}

function withRunId(row: RegisterRow, runId: string): RegisterRow {
  return { ...row, runId };
}

function assertUniformDates(group: readonly RegisterRow[], runId: string): void {
  const first = group[0] ?? {};
  for (const row of group) {
    for (const field of DATE_FIELDS) {
      if (cellText(row, field) !== cellText(first, field)) {
        fail('INVALID_INPUT', `Register run ${runId} has mixed ${field} values.`);
      }
    }
  }
}

function groupByRunId(rows: readonly RegisterRow[]): RegisterRunGroup[] {
  const groups = new Map<string, RegisterRow[]>();
  for (const row of rows) {
    const runId = cellText(row, 'runId') ?? '';
    groups.set(runId, [...(groups.get(runId) ?? []), row]);
  }
  return [...groups.entries()].map(([runId, group]) => {
    assertUniformDates(group, runId);
    return { header: group[0] ?? {}, rows: group };
  });
}

function assertConsistentRunIds(rows: readonly RegisterRow[]): void {
  const present = rows.filter((row) => cellText(row, 'runId') !== undefined).length;
  if (present !== 0 && present !== rows.length) {
    fail('INVALID_INPUT', 'Register rows must all include runId or all omit runId.');
  }
}

function assignRunIds(
  rows: readonly RegisterRow[],
  text: string,
  explicitRunId: string | undefined,
): RegisterRow[] {
  assertConsistentRunIds(rows);
  const assigned = rows.map((row) => withRunId(row, rowRunId(row, explicitRunId, text)));
  if (explicitRunId !== undefined) {
    const dates = new Set(assigned.map((row) => cellText(row, 'payDate') ?? cellText(row, 'periodEnd') ?? ''));
    if (dates.size > 1) fail('INVALID_INPUT', '--run-id cannot merge register rows with different pay dates.');
  }
  return assigned.map((row) => fillRegisterDates(row));
}

/** Parses a CSV register into canonical, date-normalized, run-grouped rows. */
export function csvRegisterGroups(text: string, explicitRunId: string | undefined): RegisterRunGroup[] {
  const rows = assignRunIds(csvObjects(text), text, explicitRunId);
  return groupByRunId(rows);
}

function jsonHeaderDates(header: RegisterRow, rows: readonly RegisterRow[]): RegisterRow {
  const merged: Record<string, RegisterCell> = { ...normalizeRegisterDates(normalizeRegisterRow(header)) };
  const first = rows[0] ?? {};
  for (const field of DATE_FIELDS) {
    if (cellText(merged, field) === undefined && cellText(first, field) !== undefined) {
      merged[field] = first[field];
    }
  }
  return merged;
}

function prepareJsonRegisterGroups(
  groups: readonly RegisterRunGroup[],
  text: string,
  explicitRunId: string | undefined,
): RegisterRunGroup[] {
  return groups.map((group) => {
    const rows = group.rows.map((row) => normalizeRegisterDates(normalizeRegisterRow(row)));
    const header = jsonHeaderDates(group.header, rows);
    const runId = rowRunId(header, explicitRunId, text);
    return { header: fillRegisterDates(withRunId(header, runId)), rows: rows.map((row) => fillRegisterDates(row)) };
  });
}

function asCell(value: unknown, label: string): RegisterCell {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value;
  fail('INVALID_INPUT', `${label} must be a scalar value.`);
}

function asRegisterRow(value: unknown, label: string): RegisterRow {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    fail('INVALID_INPUT', `${label} must be an object.`);
  }
  const out: Record<string, RegisterCell> = {};
  for (const [key, cell] of Object.entries(value)) writeRegisterCell(out, key, asCell(cell, `${label}.${key}`));
  return normalizeRegisterRow(out);
}

function headerFromRun(run: object, label: string): RegisterRow {
  const out: Record<string, RegisterCell> = {};
  for (const [key, cell] of Object.entries(run)) {
    if (key === 'stubs') continue;
    writeRegisterCell(out, key, asCell(cell, `${label}.${key}`));
  }
  return normalizeRegisterRow(out);
}

function requireNonEmptyArray(value: unknown, label: string): readonly unknown[] {
  if (!Array.isArray(value) || value.length === 0) fail('INVALID_INPUT', `${label} must be a non-empty array.`);
  const out: unknown[] = [];
  for (const item of value) out.push(item);
  return out;
}

function jsonRunList(runs: unknown): RegisterRunGroup[] {
  return requireNonEmptyArray(runs, 'Register JSON runs').map((run, idx) => {
    if (typeof run !== 'object' || run === null || Array.isArray(run)) {
      fail('INVALID_INPUT', `runs[${idx}] must be an object.`);
    }
    const stubs = requireNonEmptyArray((run as { readonly stubs?: unknown }).stubs, `runs[${idx}].stubs`);
    return {
      header: headerFromRun(run, `runs[${idx}]`),
      rows: stubs.map((stub, j) => asRegisterRow(stub, `runs[${idx}].stubs[${j}]`)),
    };
  });
}

function parseJsonRuns(text: string): RegisterRunGroup[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    fail('INVALID_INPUT', 'Register JSON is not valid JSON.');
  }
  if (Array.isArray(parsed)) return jsonRunList(parsed);
  if (typeof parsed !== 'object' || parsed === null) fail('INVALID_INPUT', 'Register JSON must be an object.');
  return jsonRunList((parsed as { readonly runs?: unknown }).runs);
}

/** Parses a JSON register into canonical, date-normalized, run-grouped rows. */
export function jsonRegisterGroups(text: string, explicitRunId: string | undefined): RegisterRunGroup[] {
  return prepareJsonRegisterGroups(parseJsonRuns(text), text, explicitRunId);
}
