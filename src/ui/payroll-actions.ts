/**
 * Preview and post W-2 payroll runs from the local UI.
 */
import { fail } from '../core/errors.ts';
import { calculatePayRun } from '../engine/calculator.ts';
import type { EmployeeRecord, PayEntryInput, PayRunResult } from '../engine/types.ts';
import { parseId, parseIsoDate } from '../cli/payroll-validate.ts';
import { loadPayrollStore, savePayrollStore } from '../remittance/store.ts';
import type { VaultKeyOptions } from '../storage/vault-key.ts';
import { parseOptionalBonusCents, parseOptionalHours } from './form-parse.ts';
export { saveRemittanceFromForm } from './remittance-form.ts';
import { formField } from './http-util.ts';

const ZERO_YTD = { grossCents: 0, ssWagesCents: 0, medicareWagesCents: 0, futaWagesCents: 0, sutaWagesCents: 0 };
const MONTHS_PER_QUARTER = 3;

function defaultPeriodKey(payDate: string): string {
  const quarter = Math.ceil(Number(payDate.slice(5, 7)) / MONTHS_PER_QUARTER);
  return `${payDate.slice(0, 4)}-Q${quarter}`;
}

function entryFor(emp: EmployeeRecord, form: ReadonlyMap<string, string>): PayEntryInput {
  const hours = parseOptionalHours(formField(form, `hours_${emp.id}`), `Hours for ${emp.id}`);
  const overtime = parseOptionalHours(formField(form, `overtime_${emp.id}`), `Overtime for ${emp.id}`);
  const bonus = parseOptionalBonusCents(formField(form, `bonus_${emp.id}`), `Bonus for ${emp.id}`);
  if (emp.payType === 'hourly' && hours === undefined) {
    fail('INVALID_INPUT', `Hourly employee ${emp.id} requires hours.`);
  }
  return {
    employeeId: emp.id,
    ...(hours !== undefined ? { regularHours: hours } : {}),
    ...(overtime !== undefined ? { overtimeHours: overtime } : {}),
    ...(bonus !== undefined ? { supplementalCents: bonus } : {}),
  };
}

function rollYtd(employees: readonly EmployeeRecord[], run: PayRunResult): readonly EmployeeRecord[] {
  const stubs = new Map(run.stubs.map((s) => [s.employeeId, s]));
  return employees.map((emp) => {
    const stub = stubs.get(emp.id);
    if (!stub) return emp;
    const before = emp.ytd ?? ZERO_YTD;
    return {
      ...emp,
      ytd: {
        grossCents: before.grossCents + stub.grossPayCents,
        ssWagesCents: before.ssWagesCents + stub.taxes.ssTaxableWagesCents,
        medicareWagesCents: before.medicareWagesCents + stub.taxes.medicareTaxableWagesCents,
        futaWagesCents: before.futaWagesCents + stub.taxes.futaTaxableWagesCents,
        sutaWagesCents: before.sutaWagesCents + stub.taxes.sutaTaxableWagesCents,
      },
    };
  });
}

/** Calculates a pay run from UI form fields without writing. */
export function previewPayRunFromForm(
  payrollDataDir: string,
  form: ReadonlyMap<string, string>,
  vault: VaultKeyOptions,
): PayRunResult {
  const snap = loadPayrollStore(payrollDataDir, vault);
  if (snap.employees.length === 0) fail('INVALID_INPUT', 'Add at least one W-2 employee before running payroll.');
  const payDate = parseIsoDate(formField(form, 'payDate'), 'Pay date');
  const periodStart = parseIsoDate(formField(form, 'periodStart'), 'Period start');
  const periodEnd = parseIsoDate(formField(form, 'periodEnd'), 'Period end');
  if (periodStart > periodEnd) fail('INVALID_INPUT', 'Period start must be on or before period end.');
  if (payDate < periodStart) fail('INVALID_INPUT', 'Pay date must be on or after period start.');
  const runId = parseId(formField(form, 'runId') || `PR-${payDate}`, 'Run id');
  return calculatePayRun({
    runId,
    taxYear: snap.taxYear,
    payDate,
    periodStart,
    periodEnd,
    employees: snap.employees,
    entries: snap.employees.map((emp) => entryFor(emp, form)),
  });
}

/** Calculates and records a pay run, rolling YTD forward in one atomic write. */
export function postPayRunFromForm(
  payrollDataDir: string,
  form: ReadonlyMap<string, string>,
  vault: VaultKeyOptions,
): PayRunResult {
  const snap = loadPayrollStore(payrollDataDir, vault);
  const run = previewPayRunFromForm(payrollDataDir, form, vault);
  const periodKey = parseId(formField(form, 'periodKey') || defaultPeriodKey(run.payDate), 'Period key');
  if (snap.lockedPeriods.includes(periodKey)) fail('PERIOD_LOCKED', `Cannot record pay run in locked period: ${periodKey}`);
  if (snap.payRuns.some((r) => r.runId === run.runId)) fail('INVALID_INPUT', `Pay run already recorded: ${run.runId}`);
  savePayrollStore(payrollDataDir, {
    ...snap,
    payRuns: [...snap.payRuns, run],
    employees: rollYtd(snap.employees, run),
  }, vault);
  return run;
}
