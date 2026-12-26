/**
 * TY2026 mandatory state SDI / PFML / WA Cares programs.
 * MD FAMLI is PROVISIONAL and inactive until 2027-01-01. CPA REVIEW ITEM.
 */
import { applyRatePpm, computeCappedWages } from '../core/money.ts';
import type { PayFrequency, StateCode, TaxYear } from './types.ts';

/** One statutory SDI/PFML program. */
export interface SdiPfmlProgram {
  readonly state: StateCode;
  readonly program: string;
  readonly employeeRatePpm: number;
  readonly employerRatePpm: number;
  readonly wageCapCents: number | null;
  readonly smallEmployerThreshold: number | null;
  readonly maxAnnualEmployeeCents: number | null;
  readonly maxWeeklyWageBaseCents: number | null;
  readonly weeklyDollarCapCents: number | null;
  readonly status: string;
  readonly notes: string;
  readonly effectiveYear: number;
}

const PROGRAMS: readonly SdiPfmlProgram[] = [
  { state: 'CA', program: 'CA SDI / PFL', employeeRatePpm: 13_000, employerRatePpm: 0, wageCapCents: null, smallEmployerThreshold: null, maxAnnualEmployeeCents: null, maxWeeklyWageBaseCents: null, weeklyDollarCapCents: null, status: 'VERIFIED', notes: '1.30% employee-only, uncapped.', effectiveYear: 2026 },
  { state: 'NY', program: 'NY PFL', employeeRatePpm: 4_320, employerRatePpm: 0, wageCapCents: 9_534_900, smallEmployerThreshold: null, maxAnnualEmployeeCents: 41_191, maxWeeklyWageBaseCents: null, weeklyDollarCapCents: null, status: 'VERIFIED', notes: '0.432% up to $95,349 (max $411.91).', effectiveYear: 2026 },
  { state: 'NY', program: 'NY DBL', employeeRatePpm: 5_000, employerRatePpm: 0, wageCapCents: null, smallEmployerThreshold: null, maxAnnualEmployeeCents: null, maxWeeklyWageBaseCents: null, weeklyDollarCapCents: 60, status: 'VERIFIED', notes: 'NY DBL 0.50% capped at $0.60/week.', effectiveYear: 2026 },
  { state: 'NJ', program: 'NJ TDI + FLI (Employee)', employeeRatePpm: 4_200, employerRatePpm: 5_000, wageCapCents: 17_110_000, smallEmployerThreshold: null, maxAnnualEmployeeCents: null, maxWeeklyWageBaseCents: null, weeklyDollarCapCents: null, status: 'VERIFIED', notes: 'EE 0.42% on $171,100. Employer TDI wage base ~$44,800 is PROVISIONAL — VERIFY BEFORE FILING.', effectiveYear: 2026 },
  { state: 'WA', program: 'WA PFML', employeeRatePpm: 8_072, employerRatePpm: 3_228, wageCapCents: 18_450_000, smallEmployerThreshold: 50, maxAnnualEmployeeCents: null, maxWeeklyWageBaseCents: null, weeklyDollarCapCents: null, status: 'VERIFIED', notes: 'Employers <50 exempt from ER share.', effectiveYear: 2026 },
  { state: 'WA', program: 'WA Cares Fund (LTC)', employeeRatePpm: 5_800, employerRatePpm: 0, wageCapCents: null, smallEmployerThreshold: null, maxAnnualEmployeeCents: null, maxWeeklyWageBaseCents: null, weeklyDollarCapCents: null, status: 'VERIFIED', notes: '0.58% employee-only, uncapped.', effectiveYear: 2026 },
  { state: 'MA', program: 'MA PFML', employeeRatePpm: 4_600, employerRatePpm: 4_200, wageCapCents: 18_450_000, smallEmployerThreshold: 25, maxAnnualEmployeeCents: null, maxWeeklyWageBaseCents: null, weeklyDollarCapCents: null, status: 'VERIFIED', notes: '<25 pays 0.46% EE / 0.00% ER.', effectiveYear: 2026 },
  { state: 'CO', program: 'CO FAMLI', employeeRatePpm: 4_400, employerRatePpm: 4_400, wageCapCents: 18_450_000, smallEmployerThreshold: 10, maxAnnualEmployeeCents: null, maxWeeklyWageBaseCents: null, weeklyDollarCapCents: null, status: 'VERIFIED', notes: '<10 employees exempt from employer 0.44%.', effectiveYear: 2026 },
  { state: 'OR', program: 'Paid Leave Oregon', employeeRatePpm: 6_000, employerRatePpm: 4_000, wageCapCents: 18_450_000, smallEmployerThreshold: 25, maxAnnualEmployeeCents: null, maxWeeklyWageBaseCents: null, weeklyDollarCapCents: null, status: 'VERIFIED', notes: '<25 employees exempt from employer share.', effectiveYear: 2026 },
  { state: 'CT', program: 'CT Paid Leave', employeeRatePpm: 5_000, employerRatePpm: 0, wageCapCents: 18_450_000, smallEmployerThreshold: null, maxAnnualEmployeeCents: null, maxWeeklyWageBaseCents: null, weeklyDollarCapCents: null, status: 'VERIFIED', notes: '0.50% employee-only on OASDI cap.', effectiveYear: 2026 },
  { state: 'RI', program: 'RI TDI / TCI', employeeRatePpm: 11_000, employerRatePpm: 0, wageCapCents: 10_000_000, smallEmployerThreshold: null, maxAnnualEmployeeCents: null, maxWeeklyWageBaseCents: null, weeklyDollarCapCents: null, status: 'VERIFIED', notes: '1.10% employee-only up to $100,000.', effectiveYear: 2026 },
  { state: 'HI', program: 'HI TDI', employeeRatePpm: 5_000, employerRatePpm: 0, wageCapCents: null, smallEmployerThreshold: null, maxAnnualEmployeeCents: null, maxWeeklyWageBaseCents: 150_021, weeklyDollarCapCents: 750, status: 'VERIFIED', notes: 'EE 0.50% up to $7.50/week; weekly wage base $1,500.21.', effectiveYear: 2026 },
  { state: 'DE', program: 'DE Paid Leave', employeeRatePpm: 4_000, employerRatePpm: 4_000, wageCapCents: 18_450_000, smallEmployerThreshold: 10, maxAnnualEmployeeCents: null, maxWeeklyWageBaseCents: null, weeklyDollarCapCents: null, status: 'VERIFIED', notes: '<10 EE exempt from ER share.', effectiveYear: 2026 },
  { state: 'ME', program: 'ME PFML', employeeRatePpm: 5_000, employerRatePpm: 5_000, wageCapCents: 18_450_000, smallEmployerThreshold: 15, maxAnnualEmployeeCents: null, maxWeeklyWageBaseCents: null, weeklyDollarCapCents: null, status: 'VERIFIED', notes: '<15 pays 0.50% EE only.', effectiveYear: 2026 },
  { state: 'MN', program: 'MN Paid Leave', employeeRatePpm: 4_400, employerRatePpm: 4_400, wageCapCents: 18_450_000, smallEmployerThreshold: null, maxAnnualEmployeeCents: null, maxWeeklyWageBaseCents: null, weeklyDollarCapCents: null, status: 'VERIFIED', notes: 'Deductions began Jan 1, 2026.', effectiveYear: 2026 },
  { state: 'DC', program: 'DC Universal Paid Leave', employeeRatePpm: 0, employerRatePpm: 7_500, wageCapCents: null, smallEmployerThreshold: null, maxAnnualEmployeeCents: null, maxWeeklyWageBaseCents: null, weeklyDollarCapCents: null, status: 'VERIFIED', notes: '0.75% employer-only, uncapped.', effectiveYear: 2026 },
  { state: 'MD', program: 'MD FAMLI', employeeRatePpm: 4_500, employerRatePpm: 4_500, wageCapCents: 18_450_000, smallEmployerThreshold: null, maxAnnualEmployeeCents: null, maxWeeklyWageBaseCents: null, weeklyDollarCapCents: null, status: 'PROVISIONAL — VERIFY BEFORE FILING', notes: 'Not active in 2025/2026; deductions start Jan 1, 2027.', effectiveYear: 2027 },
];

const WEEKS: ReadonlyMap<PayFrequency, number> = new Map([
  ['weekly', 1], ['biweekly', 2], ['semimonthly', 2], ['monthly', 4],
]);
const SDI_PFML_START_YEAR: TaxYear = 2026;

/** Lists every catalogued SDI/PFML program, including inactive PROVISIONAL rows. */
export function listSdiPfmlPrograms(): readonly SdiPfmlProgram[] {
  return PROGRAMS;
}

/** Active programs for a tax year (MD FAMLI excluded until 2027). */
export function listActiveSdiPfmlPrograms(taxYear: TaxYear): readonly SdiPfmlProgram[] {
  return PROGRAMS.filter((p) => p.effectiveYear <= taxYear && !p.status.startsWith('PROVISIONAL'));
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

function applyProgram(
  program: SdiPfmlProgram,
  options: { currentWagesCents: number; ytdWagesCents: number; payFrequency: PayFrequency; employerEmployeeCount?: number },
): { employeeCents: number; employerCents: number; taxableCents: number } {
  const taxable = taxableWages(options.ytdWagesCents, options.currentWagesCents, program.wageCapCents);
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
  if (options.exempt === true || options.taxYear < SDI_PFML_START_YEAR) {
    return { employeeCents: 0, employerCents: 0, taxableCents: 0 };
  }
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
