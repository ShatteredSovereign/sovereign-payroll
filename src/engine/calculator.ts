/**
 * W-2 Pay Run and 1099-NEC Contractor Batch calculator with exact conservation checks (FM-018, FM-023, FM-024).
 */
import { createHash } from 'node:crypto';
import { fail } from '../core/errors.ts';
import { assertNonNegativeCents, sumCents } from '../core/money.ts';
import { PAY_PERIODS_PER_YEAR, type TaxYear } from '../tax-tables/types.ts';
import { capPeriodBenefits } from './benefit-caps.ts';
import { assertPayPeriodDates } from './pay-dates.ts';
import { cashFitWagesCents, periodSCorpHealthCents } from './scorp-health.ts';
import { computeEmployeeTaxes } from './withholding.ts';
import type {
  ContractorPaymentInput,
  ContractorPaymentResult,
  ContractorRecord,
  EmployeeRecord,
  PayEntryInput,
  PayRunInput,
  PayRunResult,
  PayRunTotals,
  PayStub,
} from './types.ts';

function assertHours(hours: number, employeeId: string): number {
  if (!Number.isFinite(hours) || hours < 0) {
    fail('INVALID_INPUT', `Invalid hours for hourly employee ${employeeId}.`);
  }
  return hours;
}

function computeEarningsCents(emp: EmployeeRecord, entry: PayEntryInput) {
  const supplementalPayCents = assertNonNegativeCents(entry.supplementalCents ?? 0, 'supplementalCents');
  if (emp.payType === 'salary') {
    const DEFAULT_BIWEEKLY_PERIODS = 26;
    const periods = PAY_PERIODS_PER_YEAR.get(emp.payFrequency) ?? DEFAULT_BIWEEKLY_PERIODS;
    return { regularPayCents: Math.round(emp.rateCents / periods), overtimePayCents: 0, supplementalPayCents };
  }
  const regHours = assertHours(entry.regularHours ?? 0, emp.id);
  const otHours = assertHours(entry.overtimeHours ?? 0, emp.id);
  return {
    regularPayCents: Math.round(emp.rateCents * regHours),
    overtimePayCents: Math.round((emp.rateCents * 3 * otHours) / 2),
    supplementalPayCents,
  };
}

function extractDeductions(emp: EmployeeRecord, taxYear: TaxYear) {
  const capped = capPeriodBenefits(emp, taxYear);
  const postTaxDeductionCents = assertNonNegativeCents(emp.postTaxDeductionCents ?? 0, 'postTaxDeductionCents');
  const garnishmentCents = assertNonNegativeCents(emp.garnishmentCents ?? 0, 'garnishmentCents');
  return {
    ...capped,
    totalPreTaxCents:
      capped.preTax401kCents + capped.preTaxHsaCents + capped.preTaxSection125Cents +
      capped.preTaxHealthFsaCents + capped.preTaxDependentCareFsaCents,
    postTaxDeductionCents,
    garnishmentCents,
  };
}

function buildPayStub(options: {
  emp: EmployeeRecord;
  entry: PayEntryInput;
  taxYear: TaxYear;
  payDate: string;
  futaOverrides?: Readonly<Record<string, number>>;
}): PayStub {
  const { emp, entry, taxYear } = options;
  const earnings = computeEarningsCents(emp, entry);
  const grossPayCents = earnings.regularPayCents + earnings.overtimePayCents + earnings.supplementalPayCents;
  const ded = extractDeductions(emp, taxYear);
  const sCorpHealthInsuranceCents = periodSCorpHealthCents(emp);
  const taxes = computeEmployeeTaxes({
    employee: emp, taxYear, payDate: options.payDate,
    regularPlusOtCents: earnings.regularPayCents + earnings.overtimePayCents,
    supplementalCents: earnings.supplementalPayCents,
    preTax401kCents: ded.preTax401kCents, preTaxHsaCents: ded.preTaxHsaCents,
    preTaxSection125Cents: ded.preTaxSection125Cents, preTaxHealthFsaCents: ded.preTaxHealthFsaCents,
    preTaxDependentCareFsaCents: ded.preTaxDependentCareFsaCents, sCorpHealthInsuranceCents,
    ...(options.futaOverrides !== undefined ? { futaCreditReductionOverridesPpm: options.futaOverrides } : {}),
  });
  const totalEmployeeTaxesCents = employeeTaxTotal(taxes);
  const totalEmployerTaxesCents = employerTaxTotal(taxes);
  const netPayCents =
    grossPayCents - ded.totalPreTaxCents - totalEmployeeTaxesCents - ded.postTaxDeductionCents - ded.garnishmentCents;

  if (netPayCents < 0) {
    fail('CONSERVATION_VIOLATION', `Negative net pay for employee ${emp.id}: ${netPayCents} cents.`);
  }
  return withScorpHealth({
    employeeId: emp.id,
    fullName: emp.fullName,
    stateCode: emp.stateCode,
    ...earnings,
    grossPayCents,
    ...ded,
    taxes,
    totalEmployeeTaxesCents,
    totalEmployerTaxesCents,
    netPayCents,
  }, sCorpHealthInsuranceCents);
}

function withScorpHealth(stub: PayStub, sCorpHealthInsuranceCents: number): PayStub {
  return {
    ...stub,
    sCorpHealthInsuranceCents,
    federalTaxableWagesCents: cashFitWagesCents(stub) + sCorpHealthInsuranceCents,
  };
}

function employeeTaxTotal(taxes: PayStub['taxes']): number {
  return taxes.federalIncomeTaxCents + taxes.stateIncomeTaxCents + taxes.employeeSsCents
    + taxes.employeeMedicareCents + taxes.additionalMedicareCents + taxes.employeeSdiPfmlCents;
}

function employerTaxTotal(taxes: PayStub['taxes']): number {
  return taxes.employerSsCents + taxes.employerMedicareCents + taxes.employerFutaCents
    + taxes.employerSutaCents + taxes.employerSdiPfmlCents;
}

function summarizeRun(stubs: readonly PayStub[]): PayRunTotals {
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

const IDEMPOTENCY_HEX_LEN = 24;

function computeIdempotencyKey(prefix: string, payload: unknown): string {
  const digest = createHash('sha256').update(JSON.stringify(payload)).digest('hex').slice(0, IDEMPOTENCY_HEX_LEN);
  return `${prefix}:${digest}`;
}

/** Calculates a complete W-2 pay run with conservation verification. */
export function calculatePayRun(input: PayRunInput): PayRunResult {
  if (input.entries.length === 0) fail('INVALID_INPUT', 'Pay run must contain at least one employee entry.');
  assertPayPeriodDates(input.periodStart, input.periodEnd, input.payDate);
  const empMap = new Map(input.employees.map((e) => [e.id, e]));
  const stubs = input.entries.map((entry) => {
    const emp = empMap.get(entry.employeeId);
    if (!emp) fail('NOT_FOUND', `Employee not found in pay run: ${entry.employeeId}`);
    return buildPayStub({
      emp, entry, taxYear: input.taxYear, payDate: input.payDate,
      ...(input.futaCreditReductionOverridesPpm !== undefined
        ? { futaOverrides: input.futaCreditReductionOverridesPpm }
        : {}),
    });
  });
  const totals = summarizeRun(stubs);
  const lhs =
    totals.totalNetPayCents +
    totals.totalPreTaxCents +
    totals.totalEmployeeTaxesCents +
    totals.totalPostTaxCents +
    totals.totalGarnishmentsCents;
  if (lhs !== totals.grossPayCents) {
    fail('CONSERVATION_VIOLATION', `Pay run conservation tie-out failed: ${lhs} !== ${totals.grossPayCents}`);
  }
  return {
    schemaVersion: '1.0.0',
    idempotencyKey: computeIdempotencyKey('payrun', {
      runId: input.runId,
      taxYear: input.taxYear,
      payDate: input.payDate,
      entries: input.entries,
    }),
    runId: input.runId,
    taxYear: input.taxYear,
    payDate: input.payDate,
    periodStart: input.periodStart,
    periodEnd: input.periodEnd,
    stubs,
    totals,
  };
}

/** Calculates a 1099-NEC contractor payment batch. */
export function calculateContractorBatch(options: {
  batchId: string;
  taxYear: TaxYear;
  payDate: string;
  contractors: readonly ContractorRecord[];
  payments: readonly ContractorPaymentInput[];
}): ContractorPaymentResult {
  if (options.payments.length === 0) fail('INVALID_INPUT', 'Contractor batch must contain at least one payment.');
  const contractorMap = new Map(options.contractors.map((c) => [c.id, c]));
  const items = options.payments.map((p) => {
    const c = contractorMap.get(p.contractorId);
    if (!c) fail('NOT_FOUND', `Contractor not found: ${p.contractorId}`);
    return {
      contractorId: c.id,
      fullName: c.fullName,
      stateCode: c.stateCode,
      amountCents: assertNonNegativeCents(p.amountCents, 'contractor amountCents'),
      description: p.description,
    };
  });
  return {
    schemaVersion: '1.0.0',
    idempotencyKey: computeIdempotencyKey('nec1099', {
      batchId: options.batchId,
      taxYear: options.taxYear,
      payDate: options.payDate,
      payments: options.payments,
    }),
    batchId: options.batchId,
    taxYear: options.taxYear,
    payDate: options.payDate,
    items,
    totalNonEmployeeCompCents: sumCents(items.map((i) => i.amountCents)),
  };
}
