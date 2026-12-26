/**
 * Year-scoped SDI / PFML / WA Cares catalogs for TY2025 and TY2026.
 * MD FAMLI stays PROVISIONAL until 2027. CPA REVIEW ITEM.
 */
import type { StateCode } from './types.ts';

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
  readonly untilYear?: number;
  readonly totalRatePpm?: number;
  readonly employeeSharePpm?: number;
}

interface ProgramSeed {
  readonly state: StateCode;
  readonly program: string;
  readonly ee: number;
  readonly er: number;
  readonly cap: number | null;
  readonly year: number;
  readonly untilYear?: number;
  readonly smallEmployerThreshold?: number;
  readonly maxAnnualEmployeeCents?: number;
  readonly maxWeeklyWageBaseCents?: number;
  readonly weeklyDollarCapCents?: number;
  readonly status?: string;
  readonly notes?: string;
  readonly totalRatePpm?: number;
  readonly employeeSharePpm?: number;
}

function optionalNumber<K extends 'untilYear' | 'totalRatePpm' | 'employeeSharePpm'>(
  seed: ProgramSeed,
  key: K,
): Pick<SdiPfmlProgram, K> | Record<string, never> {
  const value = seed[key];
  return value === undefined ? {} : { [key]: value } as Pick<SdiPfmlProgram, K>;
}

function row(seed: ProgramSeed): SdiPfmlProgram {
  return {
    state: seed.state, program: seed.program, employeeRatePpm: seed.ee, employerRatePpm: seed.er,
    wageCapCents: seed.cap,
    smallEmployerThreshold: seed.smallEmployerThreshold ?? null,
    maxAnnualEmployeeCents: seed.maxAnnualEmployeeCents ?? null,
    maxWeeklyWageBaseCents: seed.maxWeeklyWageBaseCents ?? null,
    weeklyDollarCapCents: seed.weeklyDollarCapCents ?? null,
    status: seed.status ?? 'VERIFIED',
    notes: seed.notes ?? seed.program,
    effectiveYear: seed.year,
    ...optionalNumber(seed, 'untilYear'),
    ...optionalNumber(seed, 'totalRatePpm'),
    ...optionalNumber(seed, 'employeeSharePpm'),
  };
}

/** Every catalogued SDI/PFML program, including inactive PROVISIONAL rows. */
export const SDI_PFML_PROGRAMS: readonly SdiPfmlProgram[] = [
  row({ state: 'CA', program: 'CA SDI / PFL', ee: 12_000, er: 0, cap: null, year: 2025, untilYear: 2025, notes: '1.20% employee-only, uncapped.' }),
  row({ state: 'NY', program: 'NY PFL', ee: 3_880, er: 0, cap: 9_137_388, year: 2025, untilYear: 2025, maxAnnualEmployeeCents: 35_453, notes: '0.388% up to $91,373.88 (max $354.53).' }),
  row({ state: 'NY', program: 'NY DBL', ee: 5_000, er: 0, cap: null, year: 2025, untilYear: 2025, weeklyDollarCapCents: 60, notes: 'NY DBL 0.50% capped at $0.60/week.' }),
  row({ state: 'NJ', program: 'NJ TDI + FLI (Employee)', ee: 5_600, er: 5_000, cap: 16_540_000, year: 2025, untilYear: 2025, notes: 'EE 0.56% on $165,400.' }),
  row({ state: 'WA', program: 'WA PFML', ee: 6_580, er: 2_620, cap: 17_610_000, year: 2025, untilYear: 2025, smallEmployerThreshold: 50, totalRatePpm: 9_200, employeeSharePpm: 715_200, notes: '0.92% total, EE share 71.52%.' }),
  row({ state: 'WA', program: 'WA Cares Fund (LTC)', ee: 5_800, er: 0, cap: null, year: 2025, untilYear: 2025, notes: '0.58% employee-only, uncapped.' }),
  row({ state: 'MA', program: 'MA PFML', ee: 4_600, er: 4_200, cap: 17_610_000, year: 2025, untilYear: 2025, smallEmployerThreshold: 25, notes: '<25 pays 0.46% EE / 0.00% ER.' }),
  row({ state: 'CO', program: 'CO FAMLI', ee: 4_500, er: 4_500, cap: 17_610_000, year: 2025, untilYear: 2025, smallEmployerThreshold: 10, notes: '<10 employees exempt from employer 0.45%.' }),
  row({ state: 'OR', program: 'Paid Leave Oregon', ee: 6_000, er: 4_000, cap: 17_610_000, year: 2025, untilYear: 2025, smallEmployerThreshold: 25, notes: '<25 employees exempt from employer share.' }),
  row({ state: 'CT', program: 'CT Paid Leave', ee: 5_000, er: 0, cap: 17_610_000, year: 2025, untilYear: 2025, notes: '0.50% employee-only on OASDI cap.' }),
  row({ state: 'RI', program: 'RI TDI / TCI', ee: 13_000, er: 0, cap: 8_920_000, year: 2025, untilYear: 2025, notes: '1.30% employee-only up to $89,200.' }),
  row({ state: 'HI', program: 'HI TDI', ee: 5_000, er: 0, cap: null, year: 2025, untilYear: 2025, maxWeeklyWageBaseCents: 144_172, weeklyDollarCapCents: 721, notes: 'EE 0.50% up to $7.21/week.' }),
  row({ state: 'DE', program: 'DE Paid Leave', ee: 4_000, er: 4_000, cap: 17_610_000, year: 2025, untilYear: 2025, smallEmployerThreshold: 10, notes: '<10 EE exempt from ER share.' }),
  row({ state: 'ME', program: 'ME PFML', ee: 5_000, er: 5_000, cap: 17_610_000, year: 2025, untilYear: 2025, smallEmployerThreshold: 15, notes: '<15 pays 0.50% EE only.' }),
  row({ state: 'DC', program: 'DC Universal Paid Leave', ee: 0, er: 7_500, cap: null, year: 2025, untilYear: 2025, notes: '0.75% employer-only, uncapped.' }),
  row({ state: 'CA', program: 'CA SDI / PFL', ee: 13_000, er: 0, cap: null, year: 2026, notes: '1.30% employee-only, uncapped.' }),
  row({ state: 'NY', program: 'NY PFL', ee: 4_320, er: 0, cap: 9_534_900, year: 2026, maxAnnualEmployeeCents: 41_191, notes: '0.432% up to $95,349 (max $411.91).' }),
  row({ state: 'NY', program: 'NY DBL', ee: 5_000, er: 0, cap: null, year: 2026, weeklyDollarCapCents: 60, notes: 'NY DBL 0.50% capped at $0.60/week.' }),
  row({ state: 'NJ', program: 'NJ TDI + FLI (Employee)', ee: 4_200, er: 5_000, cap: 17_110_000, year: 2026, notes: 'EE 0.42% on $171,100. Employer TDI wage base ~$44,800 is PROVISIONAL — VERIFY BEFORE FILING.' }),
  row({ state: 'WA', program: 'WA PFML', ee: 8_072, er: 3_228, cap: 18_450_000, year: 2026, smallEmployerThreshold: 50, totalRatePpm: 11_300, employeeSharePpm: 714_300, notes: '1.13% total, EE share 71.43%.' }),
  row({ state: 'WA', program: 'WA Cares Fund (LTC)', ee: 5_800, er: 0, cap: null, year: 2026, notes: '0.58% employee-only, uncapped.' }),
  row({ state: 'MA', program: 'MA PFML', ee: 4_600, er: 4_200, cap: 18_450_000, year: 2026, smallEmployerThreshold: 25, notes: '<25 pays 0.46% EE / 0.00% ER.' }),
  row({ state: 'CO', program: 'CO FAMLI', ee: 4_400, er: 4_400, cap: 18_450_000, year: 2026, smallEmployerThreshold: 10, notes: '<10 employees exempt from employer 0.44%.' }),
  row({ state: 'OR', program: 'Paid Leave Oregon', ee: 6_000, er: 4_000, cap: 18_450_000, year: 2026, smallEmployerThreshold: 25, notes: '<25 employees exempt from employer share.' }),
  row({ state: 'CT', program: 'CT Paid Leave', ee: 5_000, er: 0, cap: 18_450_000, year: 2026, notes: '0.50% employee-only on OASDI cap.' }),
  row({ state: 'RI', program: 'RI TDI / TCI', ee: 11_000, er: 0, cap: 10_000_000, year: 2026, notes: '1.10% employee-only up to $100,000.' }),
  row({ state: 'HI', program: 'HI TDI', ee: 5_000, er: 0, cap: null, year: 2026, maxWeeklyWageBaseCents: 150_021, weeklyDollarCapCents: 750, notes: 'EE 0.50% up to $7.50/week; weekly wage base $1,500.21.' }),
  row({ state: 'DE', program: 'DE Paid Leave', ee: 4_000, er: 4_000, cap: 18_450_000, year: 2026, smallEmployerThreshold: 10, notes: '<10 EE exempt from ER share.' }),
  row({ state: 'ME', program: 'ME PFML', ee: 5_000, er: 5_000, cap: 18_450_000, year: 2026, smallEmployerThreshold: 15, notes: '<15 pays 0.50% EE only.' }),
  row({ state: 'MN', program: 'MN Paid Leave', ee: 4_400, er: 4_400, cap: 18_450_000, year: 2026, notes: 'Deductions began Jan 1, 2026.' }),
  row({ state: 'DC', program: 'DC Universal Paid Leave', ee: 0, er: 7_500, cap: null, year: 2026, notes: '0.75% employer-only, uncapped.' }),
  row({
    state: 'MD', program: 'MD FAMLI', ee: 4_500, er: 4_500, cap: 18_450_000, year: 2027,
    status: 'PROVISIONAL — VERIFY BEFORE FILING',
    notes: 'Not active in 2025/2026; deductions start Jan 1, 2027.',
  }),
];
