/**
 * Historical payroll register import. Preserves actual withholdings instead of
 * recomputing IRS Pub 15-T amounts, then optionally flags variances.
 */
import { createHash } from 'node:crypto';
import { fail } from '../core/errors.ts';
import { sumCents } from '../core/money.ts';
import type { TaxYear } from '../tax-tables/types.ts';
import { calculatePayRun } from './calculator.ts';
import { assertPayPeriodDates } from './pay-dates.ts';
import { csvRegisterGroups, jsonRegisterGroups, type RegisterRunGroup } from './register-runs.ts';
import { stubFromRegisterRow } from './register-stub.ts';
import { assertRunTieOut } from './register-tieout.ts';
import type { RegisterRow } from './register-money.ts';
import type { EmployeeRecord, PayRunResult, PayRunTotals, PayStub } from './types.ts';

const IDEMPOTENCY_HEX_LEN = 24;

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

/** Options for historical payroll register import. */
export interface RegisterImportOptions {
  readonly text: string;
  readonly format: 'csv' | 'json';
  readonly taxYear: TaxYear;
  readonly employees: readonly EmployeeRecord[];
  readonly flagVariances?: boolean;
  readonly runId?: string;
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

function importedRun(header: RegisterRow, stubs: readonly PayStub[], taxYear: TaxYear): PayRunResult {
  const runId = requireText(header, 'runId');
  const payDate = requireText(header, 'payDate');
  const periodStart = requireText(header, 'periodStart');
  const periodEnd = requireText(header, 'periodEnd');
  assertPayPeriodDates(periodStart, periodEnd, payDate);
  if (stubs.length === 0) fail('INVALID_INPUT', `Imported run ${runId} has no employee rows.`);
  const totals = summarize(stubs);
  const digest = createHash('sha256').update(JSON.stringify({ payDate, periodStart, periodEnd, stubs })).digest('hex');
  const run: PayRunResult = {
    schemaVersion: '1.0.0',
    idempotencyKey: `import:${digest.slice(0, IDEMPOTENCY_HEX_LEN)}`,
    runId, taxYear, payDate, periodStart, periodEnd, stubs, totals, source: 'imported-register',
  };
  assertRunTieOut(run);
  return run;
}

function variancesForRun(run: PayRunResult, employees: readonly EmployeeRecord[]): RegisterVariance[] {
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

function importGroups(options: RegisterImportOptions): RegisterRunGroup[] {
  if (options.format === 'csv') return csvRegisterGroups(options.text, options.runId);
  return jsonRegisterGroups(options.text, options.runId);
}

/** Parses a CSV or JSON historical payroll register and preserves actual withholdings. */
export function importPayrollRegister(options: RegisterImportOptions): RegisterImportResult {
  const empMap = new Map(options.employees.map((e) => [e.id, e]));
  const groups = importGroups(options);
  const runs = groups.map((group) => {
    const stubs = group.rows.map((row) => stubFromRegisterRow(row, empMap.get(employeeIdOf(row))));
    return importedRun(group.header, stubs, options.taxYear);
  });
  const variances = options.flagVariances === true ? runs.flatMap((run) => variancesForRun(run, options.employees)) : [];
  return { runs, variances };
}
