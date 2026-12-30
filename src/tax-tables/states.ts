/**
 * State income tax withholding and SUTA lookup & calculation helpers.
 * CPA REVIEW ITEM.
 */
import { fail } from '../core/errors.ts';
import { applyRatePpm, computeCappedWages } from '../core/money.ts';
import { evaluateBracketsCents } from './federal.ts';
import { computeCaMethodBAnnualCents } from './states-ca-method-b.ts';
import { STATE_TAX_REGISTRY } from './states-data.ts';
import { computeNyMethodIiAnnualCents } from './states-ny-method-ii.ts';
import { computeOhioAnnualWithholdingCents } from './states-oh-withholding.ts';
import { PRIORITY_PROGRESSIVE_2026 } from './states-progressive.ts';
import { REST_PROGRESSIVE_2026 } from './states-progressive-rest.ts';
import type { FilingStatus, StateCode, StateTaxRule, StateYearOverride, TaxBracket, TaxYear } from './types.ts';

/** Looks up a state tax rule by 2-letter code (fail-closed via ReadonlyMap, FM-026). */
export function getStateTaxRule(code: string): StateTaxRule {
  const upper = code.trim().toUpperCase() as StateCode;
  const rule = STATE_TAX_REGISTRY.get(upper);
  if (!rule) {
    fail('UNSUPPORTED_STATE', `Unsupported state code: ${code}. Expected 2-letter US state, DC, or VI.`);
  }
  return rule;
}

/** Lists all 52 supported jurisdictions (50 states + DC + VI) in code order. */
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

function laMarriedDeduction(status: FilingStatus, code: '0' | '1' | '2' | undefined): boolean {
  if (code === '1') return false;
  if (code === '2') return true;
  return status === 'married' || status === 'head_of_household';
}

function progressiveSchedule(code: StateTaxRule['code']) {
  return PRIORITY_PROGRESSIVE_2026.get(code) ?? REST_PROGRESSIVE_2026.get(code);
}

function progressiveParams(code: StateTaxRule['code'], filingStatus: FilingStatus): ResolvedStateParams | undefined {
  const progressive = progressiveSchedule(code);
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

function laStdDeduction(
  rule: StateTaxRule,
  taxYear: TaxYear,
  filingStatus: FilingStatus,
  laCode: '0' | '1' | '2' | undefined,
): number {
  if (taxYear >= LA_FORMULA_START_YEAR && laCode === '0') return 0;
  return stdDeduction(rule, taxYear, laMarriedDeduction(filingStatus, taxYear >= LA_FORMULA_START_YEAR ? laCode : undefined));
}

function overrideParams(
  rule: StateTaxRule,
  taxYear: TaxYear,
  filingStatus: FilingStatus,
  laCode: '0' | '1' | '2' | undefined,
): ResolvedStateParams {
  const ov = yearOverride(rule, taxYear);
  const married = rule.code === 'LA'
    ? laMarriedDeduction(filingStatus, taxYear >= LA_FORMULA_START_YEAR ? laCode : undefined)
    : marriedLike(filingStatus);
  return {
    stdDeductionCents: rule.code === 'LA'
      ? laStdDeduction(rule, taxYear, filingStatus, laCode)
      : stdDeduction(rule, taxYear, married),
    personalExemptionCents: firstDefined([ov?.personalExemptionCents, rule.personalExemptionCents], 0),
    taxableThresholdCents: taxableThreshold(rule, taxYear, married),
    taxCreditCents: firstDefined([ov?.taxCreditSingleCents, rule.taxCreditSingleCents], 0),
    ratePpm: firstDefined([ov?.withholdingRatePpm, rule.withholdingRatePpm], 0),
    brackets: overrideBrackets(rule, taxYear, married),
  };
}

const PRIORITY_PROGRESSIVE_YEAR: TaxYear = 2026;
const LA_FORMULA_START_YEAR: TaxYear = 2025;
const METHOD_START_YEAR: TaxYear = 2025;

function resolveStateParams(
  rule: StateTaxRule,
  taxYear: TaxYear,
  filingStatus: FilingStatus,
  laCode: '0' | '1' | '2' | undefined,
): ResolvedStateParams {
  if (taxYear === PRIORITY_PROGRESSIVE_YEAR && rule.code !== 'CA' && rule.code !== 'NY') {
    const progressive = progressiveParams(rule.code, filingStatus);
    if (progressive) return progressive;
  }
  return overrideParams(rule, taxYear, filingStatus, laCode);
}

function methodAnnualTax(options: {
  annualTaxableWagesCents: number;
  stateCode: StateCode;
  filingStatus: FilingStatus;
  taxYear: TaxYear;
  allowances?: number;
}): number | undefined {
  const allowances = options.allowances ?? 0;
  if (options.stateCode === 'CA' && options.taxYear >= METHOD_START_YEAR) {
    return computeCaMethodBAnnualCents(options.annualTaxableWagesCents, options.filingStatus, options.taxYear, allowances);
  }
  if (options.stateCode === 'NY' && options.taxYear >= METHOD_START_YEAR) {
    return computeNyMethodIiAnnualCents(options.annualTaxableWagesCents, options.filingStatus, options.taxYear, allowances);
  }
  if (options.stateCode === 'OH' && options.taxYear === PRIORITY_PROGRESSIVE_YEAR) {
    return computeOhioAnnualWithholdingCents({
      annualTaxableWagesCents: options.annualTaxableWagesCents,
      allowances,
      taxYear: options.taxYear,
    });
  }
  return undefined;
}

/** Computes annualized state income tax withholding in cents. */
export function computeAnnualStateTaxCents(options: {
  annualTaxableWagesCents: number;
  stateCode: StateCode;
  filingStatus: FilingStatus;
  taxYear: TaxYear;
  allowances?: number;
  laStandardDeductionCode?: '0' | '1' | '2';
}): number {
  const rule = getStateTaxRule(options.stateCode);
  if (!rule.hasIncomeTax || options.annualTaxableWagesCents <= 0) return 0;
  const method = methodAnnualTax(options);
  if (method !== undefined) return method;
  const params = resolveStateParams(rule, options.taxYear, options.filingStatus, options.laStandardDeductionCode);
  const exemptionUnits = options.allowances !== undefined && options.allowances > 0 ? options.allowances : 1;
  const afterDed = Math.max(
    0,
    options.annualTaxableWagesCents - params.stdDeductionCents - params.personalExemptionCents * exemptionUnits,
  );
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
