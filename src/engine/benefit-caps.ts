/**
 * Annual IRS cap enforcement for 401(k), HSA, health FSA, and dependent-care FSA.
 * CPA REVIEW ITEM.
 */
import { assertNonNegativeCents } from '../core/money.ts';
import {
  electiveDeferralCapCents,
  getBenefitLimits,
  hsaCapCents,
} from '../tax-tables/federal-limits.ts';
import type { TaxYear } from '../tax-tables/types.ts';
import type { EmployeeRecord } from './types.ts';

function remaining(cap: number, ytd: number, requested: number): number {
  return Math.min(requested, Math.max(0, cap - ytd));
}

function requestedCents(value: number | undefined, label: string): number {
  return assertNonNegativeCents(value ?? 0, label);
}

function ytdCents(value: number | undefined): number {
  return value ?? 0;
}

function dcfsaCapCents(emp: EmployeeRecord, taxYear: TaxYear): number {
  const limits = getBenefitLimits(taxYear);
  return emp.filingStatus === 'married_filing_separately'
    ? limits.dependentCareFsaMfsCents
    : limits.dependentCareFsaCents;
}

/** Caps current-period pre-tax deferrals to remaining annual statutory room. */
export function capPeriodBenefits(emp: EmployeeRecord, taxYear: TaxYear): {
  readonly preTax401kCents: number;
  readonly preTaxHsaCents: number;
  readonly preTaxSection125Cents: number;
  readonly preTaxHealthFsaCents: number;
  readonly preTaxDependentCareFsaCents: number;
} {
  const ytd = emp.ytd;
  const limits = getBenefitLimits(taxYear);
  return {
    preTax401kCents: remaining(
      electiveDeferralCapCents(taxYear, emp.ageYears),
      ytdCents(ytd?.electiveDeferralCents),
      requestedCents(emp.preTax401kCents, 'preTax401kCents'),
    ),
    preTaxHsaCents: remaining(
      hsaCapCents(taxYear, emp.hsaCoverage, emp.ageYears),
      ytdCents(ytd?.hsaCents),
      requestedCents(emp.preTaxHsaCents, 'preTaxHsaCents'),
    ),
    preTaxSection125Cents: requestedCents(emp.preTaxSection125Cents, 'preTaxSection125Cents'),
    preTaxHealthFsaCents: remaining(
      limits.healthFsaCents,
      ytdCents(ytd?.healthFsaCents),
      requestedCents(emp.preTaxHealthFsaCents, 'preTaxHealthFsaCents'),
    ),
    preTaxDependentCareFsaCents: remaining(
      dcfsaCapCents(emp, taxYear),
      ytdCents(ytd?.dependentCareFsaCents),
      requestedCents(emp.preTaxDependentCareFsaCents, 'preTaxDependentCareFsaCents'),
    ),
  };
}
