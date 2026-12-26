/**
 * State income tax withholding and SUTA lookup & calculation helpers.
 */
import { fail } from '../core/errors.ts';
import { applyRatePpm, computeCappedWages } from '../core/money.ts';
import { evaluateBracketsCents } from './federal.ts';
import { STATE_TAX_REGISTRY } from './states-data.ts';
import type { FilingStatus, StateCode, StateTaxRule, TaxYear } from './types.ts';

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

function resolveStateParams(rule: StateTaxRule, taxYear: TaxYear) {
  const ov = rule.yearOverrides?.[taxYear];
  return {
    singleStd: ov?.singleStdDeductionCents ?? rule.singleStdDeductionCents,
    ratePpm: ov?.withholdingRatePpm ?? rule.withholdingRatePpm,
    brackets: ov?.brackets,
  };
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

  const params = resolveStateParams(rule, options.taxYear);
  const deduction = options.filingStatus === 'married' ? params.singleStd * 2 : params.singleStd;
  const netAnnual = Math.max(0, options.annualTaxableWagesCents - deduction);
  if (params.brackets) return evaluateBracketsCents(netAnnual, params.brackets);
  return applyRatePpm(netAnnual, params.ratePpm);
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
