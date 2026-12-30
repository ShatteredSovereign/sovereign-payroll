/**
 * IRS Form 941 (Rev. March 2026) quarterly workpaper.
 * Line 1 counts employees paid for the period that includes the 12th of the quarter's last month.
 * Lines 5a-5d Column 2 follow the form: wages times 12.4%, 2.9%, and 0.9%.
 */
import { applyRatePpm, sumCents } from '../core/money.ts';
import { federalTaxableWagesCents } from '../engine/scorp-health.ts';
import type { PayRunResult, PayStub } from '../engine/types.ts';
import type { TaxYear } from '../tax-tables/types.ts';
import { form941DueDate } from './irs-calendar.ts';

const SS_BOTH_PPM = 124_000;
const MEDICARE_BOTH_PPM = 29_000;
const ADDL_MEDICARE_PPM = 9_000;
const PPM_SCALE = 1_000_000;
const TWELFTH: Readonly<Record<1 | 2 | 3 | 4, string>> = {
  1: '03-12', 2: '06-12', 3: '09-12', 4: '12-12',
};
const LINE16_DE_MINIMIS_CENTS = 250_000;

/** Quarterly IRS Form 941 employer federal tax return workpaper. */
export interface Form941Workpaper {
  readonly form: '941';
  readonly taxYear: TaxYear;
  readonly quarter: 1 | 2 | 3 | 4;
  readonly clientId?: string;
  readonly engagementId?: string;
  readonly dueDate: string;
  readonly line1EmployeeCount: number;
  readonly line2WagesTipsCents: number;
  readonly line3FederalIncomeTaxWithheldCents: number;
  readonly line4NoSsMedicareWages: boolean;
  readonly line5aTaxableSsWagesCents: number;
  readonly line5aSsTaxBothSidesCents: number;
  readonly line5bTaxableSsTipsCents: number;
  readonly line5bSsTipsTaxCents: number;
  readonly line5cTaxableMedicareWagesCents: number;
  readonly line5cMedicareTaxBothSidesCents: number;
  readonly line5dAdditionalMedicareWagesCents: number;
  readonly line5dAdditionalMedicareTaxCents: number;
  readonly line5eTotalSsMedicareCents: number;
  readonly line5fUnreportedTipsTaxCents: number;
  readonly line6TotalTaxesCents: number;
  readonly line7FractionsOfCentsCents: number;
  readonly line8SickPayCents: number;
  readonly line9TipsAndGroupTermCents: number;
  readonly line10TotalTaxesAfterAdjustmentsCents: number;
  readonly line11ResearchCreditCents: number;
  readonly line12TotalAfterCreditsCents: number;
  readonly line13TotalDepositsCents: number;
  readonly line14BalanceDueCents: number;
  readonly line15OverpaymentCents: number;
  readonly line16LessThan2500: boolean;
  readonly line16Month1LiabilityCents: number;
  readonly line16Month2LiabilityCents: number;
  readonly line16Month3LiabilityCents: number;
  readonly line16TotalLiabilityCents: number;
}

function twelfthDate(taxYear: TaxYear, quarter: 1 | 2 | 3 | 4): string {
  return `${String(taxYear)}-${TWELFTH[quarter]}`;
}

function periodIncludesTwelfth(run: PayRunResult, twelfth: string): boolean {
  return run.periodStart <= twelfth && twelfth <= run.periodEnd;
}

function line1Count(taxYear: TaxYear, quarter: 1 | 2 | 3 | 4, runs: readonly PayRunResult[]): number {
  const twelfth = twelfthDate(taxYear, quarter);
  const ids = new Set<string>();
  for (const run of runs) {
    if (!periodIncludesTwelfth(run, twelfth)) continue;
    for (const stub of run.stubs) ids.add(stub.employeeId);
  }
  return ids.size;
}

function actualSsMedicare(stubs: readonly PayStub[]): number {
  return sumCents(stubs.map((s) =>
    s.taxes.employeeSsCents + s.taxes.employerSsCents
    + s.taxes.employeeMedicareCents + s.taxes.employerMedicareCents
    + s.taxes.additionalMedicareCents));
}

function additionalMedicareWages(stubs: readonly PayStub[]): number {
  return sumCents(stubs.map((s) => {
    if (s.taxes.additionalMedicareCents <= 0) return 0;
    return Math.round((s.taxes.additionalMedicareCents * PPM_SCALE) / ADDL_MEDICARE_PPM);
  }));
}

function runLiabilityCents(run: PayRunResult): number {
  return sumCents(run.stubs.map((s) =>
    s.taxes.federalIncomeTaxCents + s.taxes.employeeSsCents + s.taxes.employerSsCents
    + s.taxes.employeeMedicareCents + s.taxes.employerMedicareCents
    + s.taxes.additionalMedicareCents));
}

function monthSlot(payDate: string, quarter: 1 | 2 | 3 | 4): 0 | 1 | 2 | null {
  const month = Number(payDate.slice(5, 7));
  const start = (quarter - 1) * 3 + 1;
  if (month < start || month > start + 2) return null;
  return (month - start) as 0 | 1 | 2;
}

function monthlyLiabilities(
  quarter: 1 | 2 | 3 | 4,
  runs: readonly PayRunResult[],
  line12: number,
): readonly [number, number, number] {
  const months: [number, number, number] = [0, 0, 0];
  for (const run of runs) {
    const slot = monthSlot(run.payDate, quarter);
    if (slot === null) continue;
    months[slot] += runLiabilityCents(run);
  }
  const drift = line12 - (months[0] + months[1] + months[2]);
  const last = months[2] !== 0 ? 2 : months[1] !== 0 ? 1 : 0;
  months[last] += drift;
  return months;
}

/** Builds a quarterly Form 941 workpaper from pay runs in that quarter. */
export function buildForm941Workpaper(
  taxYear: TaxYear,
  quarter: 1 | 2 | 3 | 4,
  runs: readonly PayRunResult[],
  depositsCents = 0,
): Form941Workpaper {
  const stubs = runs.flatMap((r) => r.stubs);
  const line2 = sumCents(stubs.map((s) => federalTaxableWagesCents(s)));
  const line3 = sumCents(stubs.map((s) => s.taxes.federalIncomeTaxCents));
  const line5aWages = sumCents(stubs.map((s) => s.taxes.ssTaxableWagesCents));
  const line5cWages = sumCents(stubs.map((s) => s.taxes.medicareTaxableWagesCents));
  const line5dWages = additionalMedicareWages(stubs);
  const line5aTax = applyRatePpm(line5aWages, SS_BOTH_PPM);
  const line5cTax = applyRatePpm(line5cWages, MEDICARE_BOTH_PPM);
  const line5dTax = applyRatePpm(line5dWages, ADDL_MEDICARE_PPM);
  const line5e = line5aTax + line5cTax + line5dTax;
  const line6 = line3 + line5e;
  const line7 = actualSsMedicare(stubs) - line5e;
  const line10 = line6 + line7;
  const deposits = Math.max(0, depositsCents);
  const months = monthlyLiabilities(quarter, runs, line10);
  return {
    form: '941', taxYear, quarter, dueDate: form941DueDate(taxYear, quarter),
    line1EmployeeCount: line1Count(taxYear, quarter, runs),
    line2WagesTipsCents: line2, line3FederalIncomeTaxWithheldCents: line3,
    line4NoSsMedicareWages: line5aWages === 0 && line5cWages === 0,
    line5aTaxableSsWagesCents: line5aWages, line5aSsTaxBothSidesCents: line5aTax,
    line5bTaxableSsTipsCents: 0, line5bSsTipsTaxCents: 0,
    line5cTaxableMedicareWagesCents: line5cWages, line5cMedicareTaxBothSidesCents: line5cTax,
    line5dAdditionalMedicareWagesCents: line5dWages, line5dAdditionalMedicareTaxCents: line5dTax,
    line5eTotalSsMedicareCents: line5e, line5fUnreportedTipsTaxCents: 0,
    line6TotalTaxesCents: line6, line7FractionsOfCentsCents: line7,
    line8SickPayCents: 0, line9TipsAndGroupTermCents: 0,
    line10TotalTaxesAfterAdjustmentsCents: line10,
    line11ResearchCreditCents: 0, line12TotalAfterCreditsCents: line10,
    line13TotalDepositsCents: deposits,
    line14BalanceDueCents: Math.max(0, line10 - deposits),
    line15OverpaymentCents: Math.max(0, deposits - line10),
    line16LessThan2500: line10 < LINE16_DE_MINIMIS_CENTS,
    line16Month1LiabilityCents: months[0],
    line16Month2LiabilityCents: months[1],
    line16Month3LiabilityCents: months[2],
    line16TotalLiabilityCents: line10,
  };
}
