/**
 * IRS Notice 2008-1: >2% S-corporation shareholder health insurance.
 * Included in W-2 Box 1 and Box 14; excluded from Box 3, Box 5, and FUTA wages.
 * CPA REVIEW ITEM.
 */
import { fail } from '../core/errors.ts';
import { assertNonNegativeCents } from '../core/money.ts';
import { PAY_PERIODS_PER_YEAR } from '../tax-tables/types.ts';
import type { EmployeeRecord, PayStub } from './types.ts';

function requestedHealthCents(emp: EmployeeRecord): { period?: number; annual?: number } {
  const period = emp.sCorpHealthInsuranceCents;
  const annual = emp.sCorpHealthInsuranceAnnualCents;
  if (period !== undefined) assertNonNegativeCents(period, 'sCorpHealthInsuranceCents');
  if (annual !== undefined) assertNonNegativeCents(annual, 'sCorpHealthInsuranceAnnualCents');
  return {
    ...(period !== undefined ? { period } : {}),
    ...(annual !== undefined ? { annual } : {}),
  };
}

function annualPeriodCents(emp: EmployeeRecord, annual: number): number {
  const periods = PAY_PERIODS_PER_YEAR.get(emp.payFrequency);
  if (!periods) fail('INVALID_INPUT', `Unsupported pay frequency: ${emp.payFrequency}`);
  return Math.round(annual / periods);
}

function assertShareholderHealth(emp: EmployeeRecord, requested: { period?: number; annual?: number }): void {
  const hasAmount = (requested.period ?? 0) > 0 || (requested.annual ?? 0) > 0;
  if (emp.isGreaterThan2PercentShareholder !== true && hasAmount) {
    fail('INVALID_INPUT', `Employee ${emp.id} has S-corp health insurance but is not flagged as a >2% shareholder.`);
  }
}

/** Per-period >2% shareholder health insurance in cents (0 when the flag is unset). */
export function periodSCorpHealthCents(emp: EmployeeRecord): number {
  const requested = requestedHealthCents(emp);
  assertShareholderHealth(emp, requested);
  if (emp.isGreaterThan2PercentShareholder !== true) return 0;
  if (requested.period !== undefined) return requested.period;
  if (requested.annual !== undefined) return annualPeriodCents(emp, requested.annual);
  return 0;
}

/** Cash FIT wages after pre-tax deductions (excludes imputed S-corp health). */
export function cashFitWagesCents(stub: Pick<PayStub, 'grossPayCents' | 'totalPreTaxCents'>): number {
  return Math.max(0, stub.grossPayCents - stub.totalPreTaxCents);
}

/** W-2 Box 1 / Form 941 line 2 wages, including >2% shareholder health insurance. */
export function federalTaxableWagesCents(stub: PayStub): number {
  if (stub.federalTaxableWagesCents !== undefined) return stub.federalTaxableWagesCents;
  return cashFitWagesCents(stub) + (stub.sCorpHealthInsuranceCents ?? 0);
}

/** Box 14 label used for >2% shareholder health insurance. */
export const SCORP_HEALTH_BOX14_LABEL = 'S-Corp Health';
