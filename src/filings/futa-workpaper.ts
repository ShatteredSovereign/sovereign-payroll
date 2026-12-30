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
import { form940DueDate } from './irs-calendar.ts';

const PART5_THRESHOLD_CENTS = 50_000;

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
  readonly futaDepositedCents?: number;
}

/** Annual IRS Form 940 FUTA tax return workpaper. */
export interface Form940Workpaper {
  readonly form: '940';
  readonly taxYear: TaxYear;
  readonly clientId?: string;
  readonly engagementId?: string;
  readonly dueDate: string;
  readonly line1aState: string;
  readonly part2Line3TotalPaymentsCents: number;
  readonly part2Line4ExemptPaymentsCents: number;
  readonly part2Line5ExcessOverWageBaseCents: number;
  readonly part2Line6SubtotalCents: number;
  readonly part2Line7TotalTaxableFutaWagesCents: number;
  readonly part2Line8FutaTaxBeforeAdjustmentsCents: number;
  readonly part2Line9AllExcludedCents: number;
  readonly part2Line10SomeExcludedCents: number;
  readonly part2Line11CreditReductionCents: number;
  readonly part2Line12TotalFutaCents: number;
  readonly part4Line13DepositedCents: number;
  readonly part4Line14BalanceDueCents: number;
  readonly part4Line15OverpaymentCents: number;
  readonly part5Line16aCents: number;
  readonly part5Line16bCents: number;
  readonly part5Line16cCents: number;
  readonly part5Line16dCents: number;
  readonly part5Required: boolean;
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

function employeeFutaWages(stubs: readonly PayStub[]): ReadonlyMap<string, number> {
  const byEmp = new Map<string, number>();
  for (const stub of stubs) {
    byEmp.set(stub.employeeId, (byEmp.get(stub.employeeId) ?? 0) + stub.grossPayCents);
  }
  return byEmp;
}

function excessOverWageBase(stubs: readonly PayStub[], wageBaseCents: number): number {
  let excess = 0;
  for (const wages of employeeFutaWages(stubs).values()) {
    excess += Math.max(0, wages - wageBaseCents);
  }
  return excess;
}

function primaryState(stubs: readonly PayStub[]): string {
  return stubs[0]?.stateCode ?? '';
}

function quarterOfPayDate(payDate: string): 1 | 2 | 3 | 4 {
  return Math.ceil(Number(payDate.slice(5, 7)) / 3) as 1 | 2 | 3 | 4;
}

function quarterFutaCents(runs: readonly PayRunResult[], quarter: 1 | 2 | 3 | 4, creditInQ4: number): number {
  const base = sumCents(runs.filter((r) => quarterOfPayDate(r.payDate) === quarter)
    .flatMap((r) => r.stubs.map((s) => s.taxes.employerFutaBaseCents ?? s.taxes.employerFutaCents)));
  return quarter === 4 ? base + creditInQ4 : base;
}

function part4And5(
  runs: readonly PayRunResult[],
  line12: number,
  credit: number,
  deposited: number,
): Pick<Form940Workpaper,
  'part4Line13DepositedCents' | 'part4Line14BalanceDueCents' | 'part4Line15OverpaymentCents'
  | 'part5Line16aCents' | 'part5Line16bCents' | 'part5Line16cCents' | 'part5Line16dCents' | 'part5Required'> {
  const required = line12 > PART5_THRESHOLD_CENTS;
  return {
    part4Line13DepositedCents: deposited,
    part4Line14BalanceDueCents: Math.max(0, line12 - deposited),
    part4Line15OverpaymentCents: Math.max(0, deposited - line12),
    part5Required: required,
    part5Line16aCents: required ? quarterFutaCents(runs, 1, credit) : 0,
    part5Line16bCents: required ? quarterFutaCents(runs, 2, credit) : 0,
    part5Line16cCents: required ? quarterFutaCents(runs, 3, credit) : 0,
    part5Line16dCents: required ? quarterFutaCents(runs, 4, credit) : 0,
  };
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
  const line3 = sumCents(stubs.map((s) => s.grossPayCents + (s.sCorpHealthInsuranceCents ?? 0)));
  const line4 = sumCents(stubs.map((s) => s.sCorpHealthInsuranceCents ?? 0));
  const line5 = excessOverWageBase(stubs, table.futaWageBaseCents);
  const line6 = line4 + line5;
  const line7 = Math.max(0, line3 - line6);
  const line8 = applyRatePpm(line7, table.futaNetRatePpm);
  const line12 = line8 + scheduleATotalCreditReductionCents;
  const deposited = Math.max(0, options?.futaDepositedCents ?? 0);
  return {
    form: '940', taxYear, dueDate: form940DueDate(taxYear), line1aState: primaryState(stubs),
    part2Line3TotalPaymentsCents: line3,
    part2Line4ExemptPaymentsCents: line4,
    part2Line5ExcessOverWageBaseCents: line5,
    part2Line6SubtotalCents: line6,
    part2Line7TotalTaxableFutaWagesCents: line7,
    part2Line8FutaTaxBeforeAdjustmentsCents: line8,
    part2Line9AllExcludedCents: 0,
    part2Line10SomeExcludedCents: 0,
    part2Line11CreditReductionCents: scheduleATotalCreditReductionCents,
    part2Line12TotalFutaCents: line12,
    ...part4And5(runs, line12, scheduleATotalCreditReductionCents, deposited),
    baseFutaRatePpm: table.futaNetRatePpm,
    baseFutaTaxCents,
    scheduleA,
    scheduleATotalCreditReductionCents,
    totalFutaTaxCents: line12,
    statutoryNotes: [
      'IRC §3301: net FUTA is 0.6% on the first $7,000 of FUTA wages ($42.00 at the wage base).',
      'IRC §3302: Schedule A credit reduction is additional FUTA when a state has unpaid Title XII advances.',
      'California TY2026 published credit reduction is 1.5% (15,000 ppm) unless a CPA override is supplied.',
      'Line 3 total payments include >2% S-corp shareholder health insurance; FUTA taxable wages exclude it.',
    ],
  };
}
