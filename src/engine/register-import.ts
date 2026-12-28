/**
 * Historical payroll register import. Preserves actual withholdings instead of
 * recomputing IRS Pub 15-T amounts, then optionally flags variances.
 */
import { createHash } from 'node:crypto';
import { fail } from '../core/errors.ts';
import { sumCents } from '../core/money.ts';
import type { TaxYear } from '../tax-tables/types.ts';
import { calculatePayRun } from './calculator.ts';
import { parseCsvRows } from './csv-rows.ts';
import { assertPayPeriodDates } from './pay-dates.ts';
import { stubFromRegisterRow } from './register-stub.ts';
import type { RegisterCell, RegisterRow } from './register-money.ts';
import type { EmployeeRecord, PayRunResult, PayRunTotals, PayStub } from './types.ts';

const IDEMPOTENCY_HEX_LEN = 24;
const BLOCKED_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);

/** One imported historical pay run plus optional Pub 15-T variance rows. */
export interface RegisterImportResult {
  readonly runs: readonly PayRunResult[];
  readonly variances: readonly RegisterVariance[];
}

/** Difference between an imported withholding and a Pub 15-T recomputation. */
export interface RegisterVariance {
  readonly runId: string;
  readonly employeeId: string;
  readonly field: string;
  readonly importedCents: number;
  readonly computedCents: number;
  readonly deltaCents: number;
}

function asCell(value: unknown, label: string): RegisterCell {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value;
  fail('INVALID_INPUT', `${label} must be a scalar value.`);
}

function writeRegisterCell(out: Record<string, RegisterCell>, key: string, value: RegisterCell): void {
  if (BLOCKED_KEYS.has(key)) fail('INVALID_INPUT', `Register field ${key} is not allowed.`);
  Object.defineProperty(out, key, {
    value, enumerable: true, configurable: true, writable: true,
  });
}

function asRegisterRow(value: unknown, label: string): RegisterRow {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    fail('INVALID_INPUT', `${label} must be an object.`);
  }
  const out: Record<string, RegisterCell> = {};
  for (const [key, cell] of Object.entries(value)) writeRegisterCell(out, key, asCell(cell, `${label}.${key}`));
  return out;
}

function summarize(stubs: readonly PayStub[]): PayRunTotals {
  return {
    grossPayCents: sumCents(stubs.map((s) => s.grossPayCents)),
    totalPreTaxCents: sumCents(stubs.map((s) => s.totalPreTaxCents)),
    federalIncomeTaxCents: sumCents(stubs.map((s) => s.taxes.federalIncomeTaxCents)),
    stateIncomeTaxCents: sumCents(stubs.map((s) => s.taxes.stateIncomeTaxCents)),
    employeeFicaCents: sumCents(
      stubs.map((s) => s.taxes.employeeSsCents + s.taxes.employeeMedicareCents + s.taxes.additionalMedicareCents),
    ),
    employerFicaCents: sumCents(stubs.map((s) => s.taxes.employerSsCents + s.taxes.employerMedicareCents)),
    employerFutaCents: sumCents(stubs.map((s) => s.taxes.employerFutaCents)),
    employerSutaCents: sumCents(stubs.map((s) => s.taxes.employerSutaCents)),
    employeeSdiPfmlCents: sumCents(stubs.map((s) => s.taxes.employeeSdiPfmlCents)),
    employerSdiPfmlCents: sumCents(stubs.map((s) => s.taxes.employerSdiPfmlCents)),
    totalEmployeeTaxesCents: sumCents(stubs.map((s) => s.totalEmployeeTaxesCents)),
    totalEmployerTaxesCents: sumCents(stubs.map((s) => s.totalEmployerTaxesCents)),
    totalPostTaxCents: sumCents(stubs.map((s) => s.postTaxDeductionCents)),
    totalGarnishmentsCents: sumCents(stubs.map((s) => s.garnishmentCents)),
    totalNetPayCents: sumCents(stubs.map((s) => s.netPayCents)),
  };
}

function employeeIdOf(row: RegisterRow): string {
  const value = row['employeeId'];
  return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
}

function requireText(row: RegisterRow, key: string): string {
  const value = row[key];
  if (typeof value !== 'string' || value.trim().length === 0) fail('INVALID_INPUT', `Register run is missing ${key}.`);
  return value.trim();
}

function importedRun(
  header: RegisterRow,
  stubs: readonly PayStub[],
  taxYear: TaxYear,
): PayRunResult {
  const runId = requireText(header, 'runId');
  const payDate = requireText(header, 'payDate');
  const periodStart = requireText(header, 'periodStart');
  const periodEnd = requireText(header, 'periodEnd');
  assertPayPeriodDates(periodStart, periodEnd, payDate);
  if (stubs.length === 0) fail('INVALID_INPUT', `Imported run ${runId} has no employee rows.`);
  const totals = summarize(stubs);
  const digest = createHash('sha256').update(JSON.stringify({ runId, payDate, stubs })).digest('hex');
  return {
    schemaVersion: '1.0.0',
    idempotencyKey: `import:${digest.slice(0, IDEMPOTENCY_HEX_LEN)}`,
    runId,
    taxYear,
    payDate,
    periodStart,
    periodEnd,
    stubs,
    totals,
    source: 'imported-register',
  };
}

function csvObjects(text: string): RegisterRow[] {
  const rows = parseCsvRows(text);
  if (rows.length < 2) fail('INVALID_INPUT', 'CSV register needs a header row and at least one data row.');
  const headers = (rows[0] ?? []).map((h) => h.trim());
  return rows.slice(1).map((row) => {
    const obj: Record<string, RegisterCell> = {};
    headers.forEach((h, i) => { writeRegisterCell(obj, h, (row[i] ?? '').trim()); });
    return obj;
  });
}

function jsonRuns(text: string): { header: RegisterRow; rows: RegisterRow[] }[] {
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

function headerFromRun(run: object, label: string): RegisterRow {
  const out: Record<string, RegisterCell> = {};
  for (const [key, cell] of Object.entries(run)) {
    if (key === 'stubs') continue;
    writeRegisterCell(out, key, asCell(cell, `${label}.${key}`));
  }
  return out;
}

function requireNonEmptyArray(value: unknown, label: string): readonly unknown[] {
  if (!Array.isArray(value) || value.length === 0) fail('INVALID_INPUT', `${label} must be a non-empty array.`);
  const out: unknown[] = [];
  for (const item of value) out.push(item);
  return out;
}

function jsonRunList(runs: unknown): { header: RegisterRow; rows: RegisterRow[] }[] {
  return requireNonEmptyArray(runs, 'Register JSON runs').map((run, idx) => {
    if (typeof run !== 'object' || run === null || Array.isArray(run)) {
      fail('INVALID_INPUT', `runs[${idx}] must be an object.`);
    }
    const stubs = requireNonEmptyArray(
      (run as { readonly stubs?: unknown }).stubs,
      `runs[${idx}].stubs`,
    );
    return {
      header: headerFromRun(run, `runs[${idx}]`),
      rows: stubs.map((s, j) => asRegisterRow(s, `runs[${idx}].stubs[${j}]`)),
    };
  });
}

function groupCsvRuns(rows: readonly RegisterRow[]): { header: RegisterRow; rows: RegisterRow[] }[] {
  const groups = new Map<string, RegisterRow[]>();
  for (const row of rows) {
    const runId = requireText(row, 'runId');
    groups.set(runId, [...(groups.get(runId) ?? []), row]);
  }
  return [...groups.entries()].map(([, group]) => ({ header: group[0] ?? {}, rows: group }));
}

function variancesForRun(
  run: PayRunResult,
  employees: readonly EmployeeRecord[],
): RegisterVariance[] {
  const known = employees.filter((e) => run.stubs.some((s) => s.employeeId === e.id));
  if (known.length === 0) return [];
  const computed = calculatePayRun({
    runId: `${run.runId}-recompute`,
    taxYear: run.taxYear,
    payDate: run.payDate,
    periodStart: run.periodStart,
    periodEnd: run.periodEnd,
    employees: known,
    entries: known.map((e) => ({ employeeId: e.id })),
  });
  const byId = new Map(computed.stubs.map((s) => [s.employeeId, s]));
  const out: RegisterVariance[] = [];
  for (const stub of run.stubs) {
    const calc = byId.get(stub.employeeId);
    if (!calc) continue;
    const imported = stub.taxes.federalIncomeTaxCents;
    const computedFit = calc.taxes.federalIncomeTaxCents;
    if (imported !== computedFit) {
      out.push({
        runId: run.runId, employeeId: stub.employeeId, field: 'federalIncomeTaxCents',
        importedCents: imported, computedCents: computedFit, deltaCents: imported - computedFit,
      });
    }
  }
  return out;
}

/** Parses a CSV or JSON historical payroll register and preserves actual withholdings. */
export function importPayrollRegister(options: {
  readonly text: string;
  readonly format: 'csv' | 'json';
  readonly taxYear: TaxYear;
  readonly employees: readonly EmployeeRecord[];
  readonly flagVariances?: boolean;
}): RegisterImportResult {
  const empMap = new Map(options.employees.map((e) => [e.id, e]));
  const groups = options.format === 'csv' ? groupCsvRuns(csvObjects(options.text)) : jsonRuns(options.text);
  const runs = groups.map((group) => {
    const stubs = group.rows.map((row) => stubFromRegisterRow(row, empMap.get(employeeIdOf(row))));
    return importedRun(group.header, stubs, options.taxYear);
  });
  const variances = options.flagVariances === true ? runs.flatMap((run) => variancesForRun(run, options.employees)) : [];
  return { runs, variances };
}
