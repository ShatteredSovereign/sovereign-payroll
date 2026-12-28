/**
 * Clean YTD accumulator reset for a rolled-over tax year.
 */
import type { EmployeeYtd } from '../engine/types.ts';


/** Zero wage, tax, and deduction YTD accumulators for a new tax year. */
export const ZERO_EMPLOYEE_YTD: EmployeeYtd = {
  grossCents: 0,
  ssWagesCents: 0,
  medicareWagesCents: 0,
  futaWagesCents: 0,
  sutaWagesCents: 0,
  sdiWagesCents: 0,
  electiveDeferralCents: 0,
  hsaCents: 0,
  healthFsaCents: 0,
  dependentCareFsaCents: 0,
  federalIncomeTaxCents: 0,
  stateIncomeTaxCents: 0,
  employeeSsCents: 0,
  employeeMedicareCents: 0,
  additionalMedicareCents: 0,
  employeeSdiPfmlCents: 0,
  preTaxDeductionCents: 0,
  postTaxDeductionCents: 0,
  garnishmentCents: 0,
  sCorpHealthInsuranceCents: 0,
};
