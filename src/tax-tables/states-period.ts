/**
 * Period state income-tax withholding, including CA Method B, NY Method II, and LA L-4.
 * CPA REVIEW ITEM.
 */
import { PAY_PERIODS_PER_YEAR, type FilingStatus, type PayFrequency, type StateCode, type TaxYear } from './types.ts';
import { computeCaMethodBPeriodCents } from './states-ca-method-b.ts';
import { computeNyMethodIiPeriodCents } from './states-ny-method-ii.ts';
import { computeAnnualStateTaxCents } from './states.ts';
import { computeOhioPeriodWithholdingCents } from './states-oh-withholding.ts';

const METHOD_START_YEAR: TaxYear = 2025;
const OH_FORMULA_YEAR: TaxYear = 2026;

/** Period state withholding inputs. */
export interface PeriodStateTaxOptions {
  readonly periodTaxableWagesCents: number;
  readonly stateCode: StateCode;
  readonly filingStatus: FilingStatus;
  readonly taxYear: TaxYear;
  readonly frequency: PayFrequency;
  readonly allowances?: number;
  readonly laStandardDeductionCode?: '0' | '1' | '2';
  readonly payDate?: string;
}

function allowancesOf(options: PeriodStateTaxOptions): number {
  return options.allowances ?? 0;
}

function laPeriodTax(options: PeriodStateTaxOptions, periods: number): number {
  const annual = computeAnnualStateTaxCents({
    annualTaxableWagesCents: options.periodTaxableWagesCents * periods,
    stateCode: 'LA',
    filingStatus: options.filingStatus,
    taxYear: options.taxYear,
    ...(options.laStandardDeductionCode !== undefined
      ? { laStandardDeductionCode: options.laStandardDeductionCode }
      : {}),
  });
  return Math.round(annual / periods);
}

function defaultPeriodTax(options: PeriodStateTaxOptions, periods: number): number {
  const annual = computeAnnualStateTaxCents({
    annualTaxableWagesCents: options.periodTaxableWagesCents * periods,
    stateCode: options.stateCode,
    filingStatus: options.filingStatus,
    taxYear: options.taxYear,
    allowances: allowancesOf(options),
  });
  return Math.round(annual / periods);
}

function methodPeriodTax(options: PeriodStateTaxOptions, periods: number): number | undefined {
  if (options.stateCode === 'CA' && options.taxYear >= METHOD_START_YEAR) {
    return computeCaMethodBPeriodCents({
      periodWagesCents: options.periodTaxableWagesCents, periods,
      filingStatus: options.filingStatus, taxYear: options.taxYear, allowances: allowancesOf(options),
    });
  }
  if (options.stateCode === 'NY' && options.taxYear >= METHOD_START_YEAR) {
    return computeNyMethodIiPeriodCents({
      periodWagesCents: options.periodTaxableWagesCents, filingStatus: options.filingStatus,
      taxYear: options.taxYear, exemptions: allowancesOf(options), frequency: options.frequency,
    });
  }
  if (options.stateCode === 'OH' && options.taxYear === OH_FORMULA_YEAR) {
    return computeOhioPeriodWithholdingCents({
      periodTaxableWagesCents: options.periodTaxableWagesCents,
      periods,
      allowances: allowancesOf(options),
      taxYear: options.taxYear,
      ...(options.payDate !== undefined ? { payDate: options.payDate } : {}),
    });
  }
  return undefined;
}

/** Computes one pay-period of state income-tax withholding in cents. */
export function computePeriodStateTaxCents(options: PeriodStateTaxOptions): number {
  const periods = PAY_PERIODS_PER_YEAR.get(options.frequency) ?? 1;
  const method = methodPeriodTax(options, periods);
  if (method !== undefined) return method;
  if (options.stateCode === 'LA') return laPeriodTax(options, periods);
  return defaultPeriodTax(options, periods);
}
