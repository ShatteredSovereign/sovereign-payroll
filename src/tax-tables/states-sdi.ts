/**
 * TY2025/TY2026 mandatory state SDI / PFML / WA Cares programs.
 * MD FAMLI is PROVISIONAL and inactive until 2027-01-01. CPA REVIEW ITEM.
 */
import { applyRatePpm, computeCappedWages } from '../core/money.ts';
import { SDI_PFML_PROGRAMS, type SdiPfmlProgram } from './states-sdi-data.ts';
import type { PayFrequency, StateCode, TaxYear } from './types.ts';

const WEEKS: ReadonlyMap<PayFrequency, number> = new Map([
  ['weekly', 1], ['biweekly', 2], ['semimonthly', 2], ['monthly', 4],
]);

/** Lists every catalogued SDI/PFML program, including inactive PROVISIONAL rows. */
export function listSdiPfmlPrograms(): readonly SdiPfmlProgram[] {
  return SDI_PFML_PROGRAMS;
}

function programActive(program: SdiPfmlProgram, taxYear: TaxYear): boolean {
  if (program.status.startsWith('PROVISIONAL')) return false;
  if (program.effectiveYear > taxYear) return false;
  return taxYear <= (program.untilYear ?? taxYear);
}

/** Active programs for a tax year (MD FAMLI excluded until 2027). */
export function listActiveSdiPfmlPrograms(taxYear: TaxYear): readonly SdiPfmlProgram[] {
  return SDI_PFML_PROGRAMS.filter((p) => programActive(p, taxYear));
}

function taxableWages(ytd: number, current: number, cap: number | null): number {
  if (cap === null) return current;
  return computeCappedWages(ytd, current, cap);
}

function weeklyEmployee(program: SdiPfmlProgram, currentWages: number, frequency: PayFrequency): number {
  const weeks = WEEKS.get(frequency) ?? 1;
  const weeklyWages = Math.trunc(currentWages / weeks);
  const wageBase = program.maxWeeklyWageBaseCents ?? weeklyWages;
  const rated = applyRatePpm(Math.min(weeklyWages, wageBase), program.employeeRatePpm);
  const cap = program.weeklyDollarCapCents ?? rated;
  return Math.min(rated, cap) * weeks;
}

function annualCappedEmployee(program: SdiPfmlProgram, taxable: number, ytd: number): number {
  const ee = applyRatePpm(taxable, program.employeeRatePpm);
  if (program.maxAnnualEmployeeCents === null) return ee;
  const already = applyRatePpm(Math.min(ytd, program.wageCapCents ?? ytd), program.employeeRatePpm);
  return Math.min(ee, Math.max(0, program.maxAnnualEmployeeCents - already));
}

function employerRate(program: SdiPfmlProgram, employeeCount: number | undefined): number {
  if (program.smallEmployerThreshold !== null && employeeCount !== undefined && employeeCount < program.smallEmployerThreshold) {
    return 0;
  }
  return program.employerRatePpm;
}

function smallEmployer(program: SdiPfmlProgram, employeeCount: number | undefined): boolean {
  return program.smallEmployerThreshold !== null
    && employeeCount !== undefined
    && employeeCount < program.smallEmployerThreshold;
}

function shareSplit(
  program: SdiPfmlProgram,
  taxable: number,
  employeeCount: number | undefined,
): { employeeCents: number; employerCents: number } {
  const total = applyRatePpm(taxable, program.totalRatePpm ?? 0);
  const employeeCents = applyRatePpm(total, program.employeeSharePpm ?? 0);
  return {
    employeeCents,
    employerCents: smallEmployer(program, employeeCount) ? 0 : total - employeeCents,
  };
}

function applyProgram(
  program: SdiPfmlProgram,
  options: { currentWagesCents: number; ytdWagesCents: number; payFrequency: PayFrequency; employerEmployeeCount?: number },
): { employeeCents: number; employerCents: number; taxableCents: number } {
  const taxable = taxableWages(options.ytdWagesCents, options.currentWagesCents, program.wageCapCents);
  if (program.totalRatePpm !== undefined && program.employeeSharePpm !== undefined) {
    return { ...shareSplit(program, taxable, options.employerEmployeeCount), taxableCents: taxable };
  }
  const weekly = program.weeklyDollarCapCents !== null || program.maxWeeklyWageBaseCents !== null;
  const employeeCents = weekly
    ? weeklyEmployee(program, options.currentWagesCents, options.payFrequency)
    : annualCappedEmployee(program, taxable, options.ytdWagesCents);
  return {
    employeeCents,
    employerCents: applyRatePpm(taxable, employerRate(program, options.employerEmployeeCount)),
    taxableCents: taxable,
  };
}

/** Period SDI/PFML employee and employer amounts for one state. */
export function computePeriodSdiPfmlCents(options: {
  readonly stateCode: StateCode;
  readonly taxYear: TaxYear;
  readonly currentWagesCents: number;
  readonly ytdWagesCents: number;
  readonly payFrequency: PayFrequency;
  readonly employerEmployeeCount?: number;
  readonly exempt?: boolean;
}): { readonly employeeCents: number; readonly employerCents: number; readonly taxableCents: number } {
  if (options.exempt === true) return { employeeCents: 0, employerCents: 0, taxableCents: 0 };
  const programs = listActiveSdiPfmlPrograms(options.taxYear).filter((p) => p.state === options.stateCode);
  let employeeCents = 0;
  let employerCents = 0;
  let taxableCents = 0;
  for (const program of programs) {
    const part = applyProgram(program, options);
    employeeCents += part.employeeCents;
    employerCents += part.employerCents;
    taxableCents = Math.max(taxableCents, part.taxableCents);
  }
  return { employeeCents, employerCents, taxableCents };
}
