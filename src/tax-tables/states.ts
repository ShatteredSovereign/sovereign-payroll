/**
 * State income tax withholding and SUTA lookup & calculation helpers.
 * CPA REVIEW ITEM.
 */
import { fail } from '../core/errors.ts';
import { applyRatePpm, computeCappedWages } from '../core/money.ts';
import { evaluateBracketsCents } from './federal.ts';
import { STATE_TAX_REGISTRY } from './states-data.ts';
import { PRIORITY_PROGRESSIVE_2026 } from './states-progressive.ts';
import type { FilingStatus, StateCode, StateTaxRule, StateYearOverride, TaxBracket, TaxYear } from './types.ts';

/** Looks up a state tax rule by 2-letter code (fail-closed via ReadonlyMap, FM-026). */
export function getStateTaxRule(code: string): StateTaxRule {
  const upper = code.trim().toUpperCase() as StateCode;
  const rule = STATE_TAX_REGISTRY.get(upper);
  if (!rule) {
    fail('UNSUPPORTED_STATE', `Unsupported state code: ${code}. Expected 2-letter US state or DC.`);
  }
  return rule;
}

/** Lists all 51 supported jurisdictions (50 states + DC) in code order. */
export function listSupportedStates(): readonly StateTaxRule[] {
  return [...STATE_TAX_REGISTRY.values()];
}

interface ResolvedStateParams {
  readonly stdDeductionCents: number;
  readonly personalExemptionCents: number;
  readonly taxableThresholdCents: number;
  readonly taxCreditCents: number;
  readonly ratePpm: number;
  readonly brackets: readonly TaxBracket[] | undefined;
}

function marriedLike(status: FilingStatus): boolean {
  return status === 'married';
}

function progressiveParams(code: StateTaxRule['code'], filingStatus: FilingStatus): ResolvedStateParams | undefined {
  const progressive = PRIORITY_PROGRESSIVE_2026.get(code);
  if (!progressive) return undefined;
  const married = marriedLike(filingStatus);
  return {
    stdDeductionCents: married ? progressive.marriedStdDeductionCents : progressive.singleStdDeductionCents,
    personalExemptionCents: progressive.personalExemptionCents,
    taxableThresholdCents: 0,
    taxCreditCents: progressive.taxCreditSingleCents,
    ratePpm: 0,
    brackets: married ? progressive.bracketsMarried : progressive.bracketsSingle,
  };
}

function firstDefined(values: readonly (number | undefined)[], fallback: number): number {
  for (const value of values) {
    if (value !== undefined) return value;
  }
  return fallback;
}

function yearOverride(rule: StateTaxRule, taxYear: TaxYear): StateYearOverride | undefined {
  return rule.yearOverrides?.[taxYear];
}

function stdDeduction(rule: StateTaxRule, taxYear: TaxYear, married: boolean): number {
  const ov = yearOverride(rule, taxYear);
  const singleStd = firstDefined([ov?.singleStdDeductionCents, rule.singleStdDeductionCents], 0);
  if (!married) return singleStd;
  return firstDefined([ov?.marriedStdDeductionCents, rule.marriedStdDeductionCents], singleStd * 2);
}

function taxableThreshold(rule: StateTaxRule, taxYear: TaxYear, married: boolean): number {
  const ov = yearOverride(rule, taxYear);
  if (married) return firstDefined([ov?.taxableThresholdMarriedCents, rule.taxableThresholdMarriedCents], 0);
  return firstDefined([ov?.taxableThresholdSingleCents, rule.taxableThresholdSingleCents], 0);
}

function overrideBrackets(rule: StateTaxRule, taxYear: TaxYear, married: boolean) {
  const ov = yearOverride(rule, taxYear);
  if (!ov) return undefined;
  if (married) return ov.bracketsMarried ?? ov.brackets;
  return ov.brackets;
}

function overrideParams(rule: StateTaxRule, taxYear: TaxYear, filingStatus: FilingStatus): ResolvedStateParams {
  const ov = yearOverride(rule, taxYear);
  const married = marriedLike(filingStatus);
  return {
    stdDeductionCents: stdDeduction(rule, taxYear, married),
    personalExemptionCents: firstDefined([ov?.personalExemptionCents, rule.personalExemptionCents], 0),
    taxableThresholdCents: taxableThreshold(rule, taxYear, married),
    taxCreditCents: firstDefined([ov?.taxCreditSingleCents, rule.taxCreditSingleCents], 0),
    ratePpm: firstDefined([ov?.withholdingRatePpm, rule.withholdingRatePpm], 0),
    brackets: overrideBrackets(rule, taxYear, married),
  };
}

const PRIORITY_PROGRESSIVE_YEAR: TaxYear = 2026;

function resolveStateParams(rule: StateTaxRule, taxYear: TaxYear, filingStatus: FilingStatus): ResolvedStateParams {
  if (taxYear === PRIORITY_PROGRESSIVE_YEAR) {
    const progressive = progressiveParams(rule.code, filingStatus);
    if (progressive) return progressive;
  }
  return overrideParams(rule, taxYear, filingStatus);
}

/** Computes annualized state income tax withholding in cents. */
export function computeAnnualStateTaxCents(options: {
  annualTaxableWagesCents: number;
  stateCode: StateCode;
  filingStatus: FilingStatus;
  taxYear: TaxYear;
}): number {
  const rule = getStateTaxRule(options.stateCode);
  if (!rule.hasIncomeTax || options.annualTaxableWagesCents <= 0) return 0;
  const params = resolveStateParams(rule, options.taxYear, options.filingStatus);
  const afterDed = Math.max(0, options.annualTaxableWagesCents - params.stdDeductionCents - params.personalExemptionCents);
  const netAnnual = Math.max(0, afterDed - params.taxableThresholdCents);
  const raw = params.brackets ? evaluateBracketsCents(netAnnual, params.brackets) : applyRatePpm(netAnnual, params.ratePpm);
  return Math.max(0, raw - params.taxCreditCents);
}

/** Computes employer SUTA tax for the current pay period given YTD wages and optional custom rate. */
export function computePeriodSutaCents(options: {
  stateCode: StateCode;
  ytdSutaWagesBeforeCents: number;
  currentTaxableWagesCents: number;
  employerSutaRatePpm?: number;
}): { readonly taxableCents: number; readonly taxCents: number } {
  const rule = getStateTaxRule(options.stateCode);
  const ratePpm = options.employerSutaRatePpm ?? rule.defaultSutaRatePpm;
  const taxableCents = computeCappedWages(
    options.ytdSutaWagesBeforeCents,
    options.currentTaxableWagesCents,
    rule.sutaWageBaseCents,
  );
  return { taxableCents, taxCents: applyRatePpm(taxableCents, ratePpm) };
}
