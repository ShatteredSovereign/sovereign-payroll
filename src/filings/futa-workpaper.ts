/**
 * Form 940 FUTA workpaper with base 0.6% FUTA separated from Schedule A credit reduction.
 * CPA REVIEW ITEM.
 *
 * Statutory notes:
 * - IRC §3301 / Form 940: net FUTA is 0.6% (6,000 ppm) on the first $7,000 of FUTA wages
 *   ($42.00 per employee once the wage base is reached).
 * - IRC §3302 / Form 940 Schedule A: credit reduction applies when a state has outstanding
 *   federal unemployment Title XII advances. California TY2026 published reduction is 1.5%.
 */
import { applyRatePpm, sumCents } from '../core/money.ts';
import type { PayRunResult, PayStub } from '../engine/types.ts';
import { futaCreditReductionPpm, listFutaCreditReductionStates } from '../tax-tables/federal-limits.ts';
import { getFederalTaxTable } from '../tax-tables/federal.ts';
import type { TaxYear } from '../tax-tables/types.ts';

/** Form 940 Schedule A credit-reduction row. */
export interface Form940ScheduleARow {
  readonly stateCode: string;
  readonly futaTaxableWagesCents: number;
  readonly reductionRatePpm: number;
  readonly creditReductionCents: number;
  readonly statutoryNote: string;
}

/** Optional CPA override of Schedule A credit-reduction rates, in ppm, keyed by state. */
export interface Form940WorkpaperOptions {
  readonly creditReductionOverridesPpm?: Readonly<Record<string, number>>;
}

/** Annual IRS Form 940 FUTA tax return workpaper. */
export interface Form940Workpaper {
  readonly form: '940';
  readonly taxYear: TaxYear;
  readonly clientId?: string;
  readonly engagementId?: string;
  readonly part2Line3TotalPaymentsCents: number;
  readonly part2Line7TotalTaxableFutaWagesCents: number;
  readonly part2Line8FutaTaxBeforeAdjustmentsCents: number;
  readonly baseFutaRatePpm: number;
  readonly baseFutaTaxCents: number;
  readonly scheduleA: readonly Form940ScheduleARow[];
  readonly scheduleATotalCreditReductionCents: number;
  readonly totalFutaTaxCents: number;
  readonly statutoryNotes: readonly string[];
}

function overrideRate(
  taxYear: TaxYear,
  stateCode: string,
  overrides: Readonly<Record<string, number>> | undefined,
): number {
  const override = overrides?.[stateCode] ?? overrides?.[stateCode.toUpperCase()];
  return override ?? futaCreditReductionPpm(taxYear, stateCode);
}

function scheduleNote(stateCode: string, ratePpm: number, overridden: boolean): string {
  const source = overridden ? 'CPA override' : 'published Schedule A';
  return `${stateCode} FUTA credit reduction ${ratePpm} ppm (${source}); IRC §3302 / Form 940 Schedule A.`;
}

function scheduleARows(
  taxYear: TaxYear,
  stubs: readonly PayStub[],
  overrides: Readonly<Record<string, number>> | undefined,
): readonly Form940ScheduleARow[] {
  const published = new Map(listFutaCreditReductionStates(taxYear).map((row) => [row.code, row.reductionRatePpm]));
  const codes = new Set([...published.keys(), ...Object.keys(overrides ?? {}).map((c) => c.toUpperCase())]);
  return [...codes].sort().map((code) => {
    const wages = sumCents(stubs.filter((s) => s.stateCode === code).map((s) => s.taxes.futaTaxableWagesCents));
    const reductionRatePpm = overrideRate(taxYear, code, overrides);
    const overridden = overrides?.[code] !== undefined || overrides?.[code.toLowerCase()] !== undefined;
    return {
      stateCode: code,
      futaTaxableWagesCents: wages,
      reductionRatePpm,
      creditReductionCents: applyRatePpm(wages, reductionRatePpm),
      statutoryNote: scheduleNote(code, reductionRatePpm, overridden),
    };
  });
}

function stubBaseFutaCents(stub: PayStub, netRatePpm: number): number {
  if (stub.taxes.employerFutaBaseCents !== undefined) return stub.taxes.employerFutaBaseCents;
  return applyRatePpm(stub.taxes.futaTaxableWagesCents, netRatePpm);
}

/** Builds an annual Form 940 FUTA workpaper from all pay runs in a tax year. */
export function buildForm940Workpaper(
  taxYear: TaxYear,
  runs: readonly PayRunResult[],
  options?: Form940WorkpaperOptions,
): Form940Workpaper {
  const stubs = runs.flatMap((r) => r.stubs);
  const table = getFederalTaxTable(taxYear);
  const scheduleA = scheduleARows(taxYear, stubs, options?.creditReductionOverridesPpm);
  const baseFutaTaxCents = sumCents(stubs.map((s) => stubBaseFutaCents(s, table.futaNetRatePpm)));
  const scheduleATotalCreditReductionCents = sumCents(scheduleA.map((r) => r.creditReductionCents));
  return {
    form: '940',
    taxYear,
    part2Line3TotalPaymentsCents: sumCents(stubs.map((s) => s.grossPayCents + (s.sCorpHealthInsuranceCents ?? 0))),
    part2Line7TotalTaxableFutaWagesCents: sumCents(stubs.map((s) => s.taxes.futaTaxableWagesCents)),
    part2Line8FutaTaxBeforeAdjustmentsCents: baseFutaTaxCents,
    baseFutaRatePpm: table.futaNetRatePpm,
    baseFutaTaxCents,
    scheduleA,
    scheduleATotalCreditReductionCents,
    totalFutaTaxCents: baseFutaTaxCents + scheduleATotalCreditReductionCents,
    statutoryNotes: [
      'IRC §3301: net FUTA is 0.6% on the first $7,000 of FUTA wages ($42.00 at the wage base).',
      'IRC §3302: Schedule A credit reduction is additional FUTA when a state has unpaid Title XII advances.',
      'California TY2026 published credit reduction is 1.5% (15,000 ppm) unless a CPA override is supplied.',
      'Line 3 total payments include >2% S-corp shareholder health insurance; FUTA taxable wages exclude it.',
    ],
  };
}
