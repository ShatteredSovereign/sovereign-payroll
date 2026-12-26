/**
 * TY2025/TY2026 federal benefit caps, NRA Pub 15-T add-ons, and Form 940 Schedule A
 * FUTA credit-reduction rates. CPA REVIEW ITEM.
 */
import { fail } from '../core/errors.ts';
import type { PayFrequency, TaxYear } from './types.ts';

/** IRS retirement and cafeteria-plan statutory limits for a tax year. */
export interface BenefitLimits {
  readonly taxYear: TaxYear;
  readonly electiveDeferral401kCents: number;
  readonly catchUpAge50PlusCents: number;
  readonly superCatchUpAge60To63Cents: number;
  readonly hsaSelfOnlyCents: number;
  readonly hsaFamilyCents: number;
  readonly hsaCatchUpAge55PlusCents: number;
  readonly healthFsaCents: number;
  readonly healthFsaCarryoverCents: number;
  readonly dependentCareFsaCents: number;
  readonly dependentCareFsaMfsCents: number;
}

const LIMITS: ReadonlyMap<TaxYear, BenefitLimits> = new Map([
  [2024, {
    taxYear: 2024, electiveDeferral401kCents: 2_300_000, catchUpAge50PlusCents: 750_000,
    superCatchUpAge60To63Cents: 750_000, hsaSelfOnlyCents: 415_000, hsaFamilyCents: 830_000,
    hsaCatchUpAge55PlusCents: 100_000, healthFsaCents: 320_000, healthFsaCarryoverCents: 640_000,
    dependentCareFsaCents: 500_000, dependentCareFsaMfsCents: 250_000,
  }],
  [2025, {
    taxYear: 2025, electiveDeferral401kCents: 2_350_000, catchUpAge50PlusCents: 750_000,
    superCatchUpAge60To63Cents: 1_125_000, hsaSelfOnlyCents: 430_000, hsaFamilyCents: 855_000,
    hsaCatchUpAge55PlusCents: 100_000, healthFsaCents: 330_000, healthFsaCarryoverCents: 66_000,
    dependentCareFsaCents: 500_000, dependentCareFsaMfsCents: 250_000,
  }],
  [2026, {
    taxYear: 2026, electiveDeferral401kCents: 2_450_000, catchUpAge50PlusCents: 800_000,
    superCatchUpAge60To63Cents: 1_125_000, hsaSelfOnlyCents: 440_000, hsaFamilyCents: 875_000,
    hsaCatchUpAge55PlusCents: 100_000, healthFsaCents: 340_000, healthFsaCarryoverCents: 68_000,
    dependentCareFsaCents: 750_000, dependentCareFsaMfsCents: 375_000,
  }],
]);

/** Looks up 401(k)/HSA/FSA/Dependent Care FSA caps. CPA REVIEW ITEM. */
export function getBenefitLimits(taxYear: TaxYear): BenefitLimits {
  const limits = LIMITS.get(taxYear);
  if (!limits) fail('UNSUPPORTED_YEAR', `Unsupported benefit-limit tax year: ${taxYear}.`);
  return limits;
}

const CATCH_UP_AGE_YEARS = 50;
const SUPER_CATCH_UP_AGE_MIN = 60;
const SUPER_CATCH_UP_AGE_MAX = 63;
const HSA_CATCH_UP_AGE_YEARS = 55;
const NRA_FALLBACK_YEAR: TaxYear = 2025;
const FUTA_CA_2025_PPM = 12_000;
const FUTA_VI_2025_PPM = 45_000;
const FUTA_CA_2026_PPM = 15_000;

/** Annual 401(k) employee deferral cap including age-based catch-up. */
export function electiveDeferralCapCents(taxYear: TaxYear, ageYears: number | undefined): number {
  const limits = getBenefitLimits(taxYear);
  if (ageYears !== undefined && ageYears >= SUPER_CATCH_UP_AGE_MIN && ageYears <= SUPER_CATCH_UP_AGE_MAX) {
    return limits.electiveDeferral401kCents + limits.superCatchUpAge60To63Cents;
  }
  if (ageYears !== undefined && ageYears >= CATCH_UP_AGE_YEARS) {
    return limits.electiveDeferral401kCents + limits.catchUpAge50PlusCents;
  }
  return limits.electiveDeferral401kCents;
}

/** Annual HSA employee contribution cap. */
export function hsaCapCents(
  taxYear: TaxYear,
  coverage: 'self' | 'family' | undefined,
  ageYears: number | undefined,
): number {
  const limits = getBenefitLimits(taxYear);
  const base = coverage === 'family' ? limits.hsaFamilyCents : limits.hsaSelfOnlyCents;
  const catchUp = ageYears !== undefined && ageYears >= HSA_CATCH_UP_AGE_YEARS ? limits.hsaCatchUpAge55PlusCents : 0;
  return base + catchUp;
}

const NRA_ADDON: ReadonlyMap<TaxYear, Readonly<Record<PayFrequency, number>>> = new Map([
  [2024, { weekly: 28_850, biweekly: 57_690, semimonthly: 62_500, monthly: 125_000 }],
  [2025, { weekly: 28_850, biweekly: 57_690, semimonthly: 62_500, monthly: 125_000 }],
  [2026, { weekly: 30_960, biweekly: 61_920, semimonthly: 67_080, monthly: 134_170 }],
]);

/** Pub 15-T Table 2 NRA wage add-on for the pay period (cents). */
export function nraPeriodAddonCents(taxYear: TaxYear, frequency: PayFrequency): number {
  const row = NRA_ADDON.get(taxYear) ?? NRA_ADDON.get(NRA_FALLBACK_YEAR);
  return row?.[frequency] ?? 0;
}

/** Form 940 Schedule A credit-reduction rates in ppm. CPA REVIEW ITEM. */
const FUTA_CREDIT_REDUCTION: ReadonlyMap<TaxYear, ReadonlyMap<string, number>> = new Map([
  [2025, new Map([['CA', FUTA_CA_2025_PPM], ['VI', FUTA_VI_2025_PPM]])],
  [2026, new Map([['CA', FUTA_CA_2026_PPM], ['VI', 0]])],
]);

/** Additional FUTA credit-reduction rate for a state/territory (0 when none). */
export function futaCreditReductionPpm(taxYear: TaxYear, jurisdiction: string): number {
  return FUTA_CREDIT_REDUCTION.get(taxYear)?.get(jurisdiction.toUpperCase()) ?? 0;
}

/** Effective FUTA rate = 0.6% net + Schedule A credit reduction. */
export function effectiveFutaRatePpm(taxYear: TaxYear, jurisdiction: string, netRatePpm: number): number {
  return netRatePpm + futaCreditReductionPpm(taxYear, jurisdiction);
}

/** Form 940 Schedule A jurisdictions, including VI at 0% after TY2026 repayment. */
export function listFutaCreditReductionStates(taxYear: TaxYear): readonly { code: string; reductionRatePpm: number }[] {
  const row = FUTA_CREDIT_REDUCTION.get(taxYear);
  if (!row) return [];
  return [...row.entries()].map(([code, reductionRatePpm]) => ({ code, reductionRatePpm }));
}
