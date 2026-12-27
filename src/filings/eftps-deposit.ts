/**
 * Per-run EFTPS federal tax deposit packets for Form 941 (tax type 94105)
 * and Form 940 FUTA (tax type 94005). Zero fund custody: the employer remits
 * on EFTPS with their own bank account.
 */
import { fail } from '../core/errors.ts';
import { sumCents } from '../core/money.ts';
import type { PayRunResult, PayStub } from '../engine/types.ts';
import { isIsoDate } from '../support/license-dates.ts';
import type { TaxYear } from '../tax-tables/types.ts';

const NEXT_DAY_THRESHOLD_CENTS = 10_000_000;
const FUTA_DEPOSIT_THRESHOLD_CENTS = 50_000;
const MS_PER_DAY = 86_400_000;

/** IRS tax type codes used on EFTPS for payroll deposits. */
export const EFTPS_TAX_TYPE_941 = '94105';
export const EFTPS_TAX_TYPE_940 = '94005';

/** One payroll run's federal tax deposit liability for EFTPS keying. */
export interface EftpsRunDepositPacket {
  readonly runId: string;
  readonly payDate: string;
  readonly taxYear: TaxYear;
  readonly federalIncomeTaxWithheldCents: number;
  readonly employeeSocialSecurityCents: number;
  readonly employerSocialSecurityCents: number;
  readonly socialSecurityBothSidesCents: number;
  readonly employeeMedicareCents: number;
  readonly employerMedicareCents: number;
  readonly medicareBothSidesCents: number;
  readonly additionalMedicareCents: number;
  readonly total941DepositCents: number;
  readonly futaCents: number;
  readonly ytdFutaCents: number;
  readonly taxType941: typeof EFTPS_TAX_TYPE_941;
  readonly taxType940: typeof EFTPS_TAX_TYPE_940;
  readonly depositSchedule941: string;
  readonly dueDate941: string;
  readonly depositSchedule940: string;
  readonly dueDate940: string;
  readonly zeroCustodyNotice: string;
}

const ZERO_CUSTODY_NOTICE =
  'Employer remits directly on EFTPS using their own bank account. Sovereign Payroll never holds or transmits client funds.';

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function utcDay(iso: string): Date {
  return new Date(`${iso}T00:00:00.000Z`);
}

function isoFromUtc(dt: Date): string {
  return `${String(dt.getUTCFullYear())}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

/** Next calendar day after an ISO date. */
export function nextCalendarDay(iso: string): string {
  if (!isIsoDate(iso)) fail('INVALID_INPUT', 'Pay date must be YYYY-MM-DD.');
  return isoFromUtc(new Date(utcDay(iso).getTime() + MS_PER_DAY));
}

/** Monthly depositor due date: the 15th of the month after the pay date. */
export function monthlyDepositDueDate(payDate: string): string {
  if (!isIsoDate(payDate)) fail('INVALID_INPUT', 'Pay date must be YYYY-MM-DD.');
  const year = Number(payDate.slice(0, 4));
  const month = Number(payDate.slice(5, 7));
  const nextMonth = month === 12 ? 1 : month + 1;
  const nextYear = month === 12 ? year + 1 : year;
  return `${String(nextYear)}-${pad2(nextMonth)}-15`;
}

function quarterOf(payDate: string): 1 | 2 | 3 | 4 {
  const month = Number(payDate.slice(5, 7));
  if (month <= 3) return 1;
  if (month <= 6) return 2;
  if (month <= 9) return 3;
  return 4;
}

function quarterFutaDueDate(taxYear: TaxYear, quarter: 1 | 2 | 3 | 4): string {
  const map: Record<1 | 2 | 3 | 4, string> = {
    1: `${taxYear}-04-30`,
    2: `${taxYear}-07-31`,
    3: `${taxYear}-10-31`,
    4: `${taxYear + 1}-01-31`,
  };
  return map[quarter];
}

function stubFuta(stubs: readonly PayStub[]): number {
  return sumCents(stubs.map((s) => s.taxes.employerFutaCents));
}

function ytdFutaThrough(runs: readonly PayRunResult[], run: PayRunResult): number {
  const ordered = [...runs].sort((a, b) => a.payDate.localeCompare(b.payDate) || a.runId.localeCompare(b.runId));
  let total = 0;
  for (const candidate of ordered) {
    total += stubFuta(candidate.stubs);
    if (candidate.runId === run.runId) return total;
  }
  return stubFuta(run.stubs);
}

function schedule941(totalCents: number, payDate: string): { readonly schedule: string; readonly dueDate: string } {
  if (totalCents >= NEXT_DAY_THRESHOLD_CENTS) {
    return { schedule: 'Next-day deposit ($100,000 accumulated liability)', dueDate: nextCalendarDay(payDate) };
  }
  return { schedule: 'Monthly depositor (15th of the following month)', dueDate: monthlyDepositDueDate(payDate) };
}

function schedule940(
  taxYear: TaxYear,
  payDate: string,
  ytdFutaCents: number,
): { readonly schedule: string; readonly dueDate: string } {
  if (ytdFutaCents > FUTA_DEPOSIT_THRESHOLD_CENTS) {
    return {
      schedule: 'Quarterly FUTA deposit (accumulated FUTA exceeds $500)',
      dueDate: quarterFutaDueDate(taxYear, quarterOf(payDate)),
    };
  }
  return {
    schedule: 'Annual FUTA deposit with Form 940 (accumulated FUTA is $500 or less)',
    dueDate: `${taxYear + 1}-01-31`,
  };
}

function runLiability(run: PayRunResult): Omit<
  EftpsRunDepositPacket,
  'ytdFutaCents' | 'depositSchedule941' | 'dueDate941' | 'depositSchedule940' | 'dueDate940' | 'zeroCustodyNotice'
> {
  const stubs = run.stubs;
  const employeeSocialSecurityCents = sumCents(stubs.map((s) => s.taxes.employeeSsCents));
  const employerSocialSecurityCents = sumCents(stubs.map((s) => s.taxes.employerSsCents));
  const employeeMedicareCents = sumCents(stubs.map((s) => s.taxes.employeeMedicareCents));
  const employerMedicareCents = sumCents(stubs.map((s) => s.taxes.employerMedicareCents));
  const additionalMedicareCents = sumCents(stubs.map((s) => s.taxes.additionalMedicareCents));
  const federalIncomeTaxWithheldCents = sumCents(stubs.map((s) => s.taxes.federalIncomeTaxCents));
  const socialSecurityBothSidesCents = employeeSocialSecurityCents + employerSocialSecurityCents;
  const medicareBothSidesCents = employeeMedicareCents + employerMedicareCents;
  return {
    runId: run.runId,
    payDate: run.payDate,
    taxYear: run.taxYear,
    federalIncomeTaxWithheldCents,
    employeeSocialSecurityCents,
    employerSocialSecurityCents,
    socialSecurityBothSidesCents,
    employeeMedicareCents,
    employerMedicareCents,
    medicareBothSidesCents,
    additionalMedicareCents,
    total941DepositCents:
      federalIncomeTaxWithheldCents + socialSecurityBothSidesCents + medicareBothSidesCents + additionalMedicareCents,
    futaCents: stubFuta(stubs),
    taxType941: EFTPS_TAX_TYPE_941,
    taxType940: EFTPS_TAX_TYPE_940,
  };
}

/** Builds the EFTPS deposit packet for one recorded payroll run. */
export function buildEftpsRunDepositPacket(
  runs: readonly PayRunResult[],
  runId: string,
): EftpsRunDepositPacket {
  const run = runs.find((candidate) => candidate.runId === runId);
  if (run === undefined) fail('NOT_FOUND', `Pay run not found: ${runId}`);
  const liability = runLiability(run);
  const ytdFutaCents = ytdFutaThrough(runs, run);
  const dep941 = schedule941(liability.total941DepositCents, run.payDate);
  const dep940 = schedule940(run.taxYear, run.payDate, ytdFutaCents);
  return {
    ...liability,
    ytdFutaCents,
    depositSchedule941: dep941.schedule,
    dueDate941: dep941.dueDate,
    depositSchedule940: dep940.schedule,
    dueDate940: dep940.dueDate,
    zeroCustodyNotice: ZERO_CUSTODY_NOTICE,
  };
}
