/**
 * IRS Pub 15-T Worksheet 1A percentage-method withholding for 2020+ Form W-4.
 * CPA REVIEW ITEM.
 */
import { halveBrackets } from './brackets.ts';
import { evaluateBracketsCents } from './federal.ts';
import { nraPeriodAddonCents } from './federal-limits.ts';
import type { FederalTaxTable, FilingStatus, PayFrequency, TaxYear } from './types.ts';

/** 2020+ Form W-4 elections that adjust Pub 15-T withholding. */
export interface W4Election {
  readonly filingStatus: FilingStatus;
  readonly step2Checkbox: boolean;
  readonly step3CreditsCents: number;
  readonly step4aOtherIncomeCents: number;
  readonly step4bDeductionsCents: number;
  readonly step4cExtraCents: number;
  readonly exempt: boolean;
  readonly nonresidentAlien: boolean;
}

/** Builds a W-4 election from optional employee fields. */
export function resolveW4Election(filingStatus: FilingStatus, fields: Partial<W4Election>): W4Election {
  return {
    filingStatus,
    step2Checkbox: fields.step2Checkbox === true,
    step3CreditsCents: fields.step3CreditsCents ?? 0,
    step4aOtherIncomeCents: fields.step4aOtherIncomeCents ?? 0,
    step4bDeductionsCents: fields.step4bDeductionsCents ?? 0,
    step4cExtraCents: fields.step4cExtraCents ?? 0,
    exempt: fields.exempt === true,
    nonresidentAlien: fields.nonresidentAlien === true,
  };
}

function annualTentativeTaxCents(
  annualWagesCents: number,
  election: W4Election,
  table: FederalTaxTable,
): number {
  const std = table.standardDeductionCents[election.filingStatus];
  const brackets = table.brackets[election.filingStatus];
  const deduction = election.step2Checkbox ? Math.trunc(std / 2) : std;
  const schedule = election.step2Checkbox ? halveBrackets(brackets) : brackets;
  const adjusted = annualWagesCents + election.step4aOtherIncomeCents - election.step4bDeductionsCents;
  const taxable = Math.max(0, adjusted - deduction);
  return Math.max(0, evaluateBracketsCents(taxable, schedule) - election.step3CreditsCents);
}

/** Computes per-period federal income tax withholding under Pub 15-T Worksheet 1A. */
export function computePeriodFederalWithholdingCents(options: {
  readonly periodTaxableWagesCents: number;
  readonly periods: number;
  readonly frequency: PayFrequency;
  readonly taxYear: TaxYear;
  readonly table: FederalTaxTable;
  readonly election: W4Election;
}): number {
  if (options.election.exempt) return 0;
  const nra = options.election.nonresidentAlien
    ? nraPeriodAddonCents(options.taxYear, options.frequency)
    : 0;
  const annualWages = (options.periodTaxableWagesCents + nra) * options.periods;
  const annualTax = annualTentativeTaxCents(annualWages, options.election, options.table);
  return Math.round(annualTax / options.periods) + options.election.step4cExtraCents;
}
