/**
 * Ohio employer withholding from the published optional computer formulas.
 * Pay dates before August 1, 2026 use the October 1, 2025 tables.
 * Pay dates on or after August 1, 2026 use the August 1, 2026 tables.
 * Source: Ohio Department of Taxation employer withholding computer formulas.
 */
import { applyRatePpm } from '../core/money.ts';
import type { TaxYear } from './types.ts';

const EXEMPTION_CENTS = 65_000;
const LOW_CAP_CENTS = 2_605_000;
const MID_CAP_CENTS = 10_000_000;
const AUG_2026 = '2026-08-01';
const OH_FORMULA_YEAR: TaxYear = 2026;

interface OhioFormula {
  readonly lowRatePpm: number;
  readonly midBaseCents: number;
  readonly midRatePpm: number;
  readonly highBaseCents: number;
  readonly highRatePpm: number;
}

const OCT_2025: OhioFormula = {
  lowRatePpm: 17_750, midBaseCents: 46_239, midRatePpm: 29_900,
  highBaseCents: 267_350, highRatePpm: 36_400,
};
const AUG_2026_FORMULA: OhioFormula = {
  lowRatePpm: 16_000, midBaseCents: 41_680, midRatePpm: 29_900,
  highBaseCents: 262_791, highRatePpm: 34_000,
};

function formulaFor(taxYear: TaxYear, payDate: string | undefined): OhioFormula {
  if (taxYear === OH_FORMULA_YEAR && (payDate === undefined || payDate >= AUG_2026)) return AUG_2026_FORMULA;
  return OCT_2025;
}

function annualTaxCents(taxableCents: number, formula: OhioFormula): number {
  if (taxableCents <= LOW_CAP_CENTS) return applyRatePpm(taxableCents, formula.lowRatePpm);
  if (taxableCents <= MID_CAP_CENTS) {
    return formula.midBaseCents + applyRatePpm(taxableCents - LOW_CAP_CENTS, formula.midRatePpm);
  }
  return formula.highBaseCents + applyRatePpm(taxableCents - MID_CAP_CENTS, formula.highRatePpm);
}

/** Annual Ohio withholding from the published computer formula, in cents. */
export function computeOhioAnnualWithholdingCents(options: {
  readonly annualTaxableWagesCents: number;
  readonly allowances: number;
  readonly taxYear: TaxYear;
  readonly payDate?: string;
}): number {
  const taxable = Math.max(0, options.annualTaxableWagesCents - EXEMPTION_CENTS * Math.max(0, options.allowances));
  return annualTaxCents(taxable, formulaFor(options.taxYear, options.payDate));
}

/** One pay period of Ohio withholding from the published computer formula. */
export function computeOhioPeriodWithholdingCents(options: {
  readonly periodTaxableWagesCents: number;
  readonly periods: number;
  readonly allowances: number;
  readonly taxYear: TaxYear;
  readonly payDate?: string;
}): number {
  const annual = computeOhioAnnualWithholdingCents({
    annualTaxableWagesCents: options.periodTaxableWagesCents * options.periods,
    allowances: options.allowances,
    taxYear: options.taxYear,
    ...(options.payDate !== undefined ? { payDate: options.payDate } : {}),
  });
  return Math.round(annual / options.periods);
}
