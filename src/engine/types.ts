/**
 * Payroll engine data structures for W-2 employees and 1099-NEC contractors.
 */
import type { FilingStatus, PayFrequency, StateCode, TaxYear } from '../tax-tables/types.ts';

export type PayType = 'salary' | 'hourly';

/** Year-to-date wage accumulators used for FICA, FUTA, SUTA, SDI, and benefit caps. */
export interface EmployeeYtd {
  readonly grossCents: number;
  readonly ssWagesCents: number;
  readonly medicareWagesCents: number;
  readonly futaWagesCents: number;
  readonly sutaWagesCents: number;
  readonly sdiWagesCents?: number;
  readonly electiveDeferralCents?: number;
  readonly hsaCents?: number;
  readonly healthFsaCents?: number;
  readonly dependentCareFsaCents?: number;
  readonly federalIncomeTaxCents?: number;
  readonly stateIncomeTaxCents?: number;
  readonly employeeSsCents?: number;
  readonly employeeMedicareCents?: number;
  readonly additionalMedicareCents?: number;
  readonly employeeSdiPfmlCents?: number;
  readonly preTaxDeductionCents?: number;
  readonly postTaxDeductionCents?: number;
  readonly garnishmentCents?: number;
  readonly sCorpHealthInsuranceCents?: number;
}

/** Local payroll-tax election (rates supplied by the employer; CPA REVIEW ITEM). */
export interface LocalJurisdictionElection {
  readonly code: string;
  readonly kind: 'city' | 'county' | 'school' | 'occupational' | 'lst';
  readonly employeeRatePpm?: number;
  readonly flatPeriodCents?: number;
}

/** W-2 employee master record for payroll calculation and direct deposit. */
export interface EmployeeRecord {
  readonly id: string;
  readonly fullName: string;
  readonly ssnLast4: string;
  /** Optional full SSN; archives mask this by default and never emit it raw. */
  readonly ssn?: string;
  /** When true, YoY rollover excludes this employee from the next tax year. */
  readonly terminated?: boolean;
  readonly payType: PayType;
  /** Annual salary in cents (when salary) or hourly rate in cents (when hourly). */
  readonly rateCents: number;
  readonly payFrequency: PayFrequency;
  readonly filingStatus: FilingStatus;
  /** Optional state withholding filing status; defaults to the federal W-4 status. */
  readonly stateFilingStatus?: FilingStatus;
  readonly stateCode: StateCode;
  readonly streetAddress?: string;
  readonly city?: string;
  readonly zipCode?: string;
  readonly employerSutaRatePpm?: number;
  readonly employerEmployeeCount?: number;
  readonly ageYears?: number;
  readonly hsaCoverage?: 'self' | 'family';
  /** Pre-tax deductions per pay period (cents). */
  readonly preTax401kCents?: number;
  readonly preTaxHsaCents?: number;
  readonly preTaxSection125Cents?: number;
  readonly preTaxHealthFsaCents?: number;
  readonly preTaxDependentCareFsaCents?: number;
  /** Post-tax deductions and garnishments per pay period (cents). */
  readonly postTaxDeductionCents?: number;
  readonly garnishmentCents?: number;
  /** 2020+ Form W-4 elections. */
  readonly w4Step2Checkbox?: boolean;
  readonly w4Step3CreditsCents?: number;
  readonly w4Step4aOtherIncomeCents?: number;
  readonly w4Step4bDeductionsCents?: number;
  readonly extraFederalWithholdingCents?: number;
  readonly extraStateWithholdingCents?: number;
  /** CA DE 4 / NY IT-2104 withholding allowances (default 0). */
  readonly stateWithholdingAllowances?: number;
  /** Louisiana L-4 Block A standard-deduction code: 0, 1, or 2. */
  readonly laStandardDeductionCode?: '0' | '1' | '2';
  readonly federalExempt?: boolean;
  readonly nonresidentAlien?: boolean;
  readonly sdiExempt?: boolean;
  /** IRS Notice 2008-1: >2% S-corporation shareholder-employee. */
  readonly isGreaterThan2PercentShareholder?: boolean;
  /** Per-period >2% shareholder health insurance premiums in cents. */
  readonly sCorpHealthInsuranceCents?: number;
  /** Annual >2% shareholder health insurance premiums in cents (split across pay periods). */
  readonly sCorpHealthInsuranceAnnualCents?: number;
  readonly localJurisdictions?: readonly LocalJurisdictionElection[];
  /** Optional direct-deposit routing/account for NACHA generation. */
  readonly routingNumber?: string;
  readonly accountNumber?: string;
  readonly accountType?: 'checking' | 'savings';
  readonly ytd?: EmployeeYtd;
}

/** Per-period hours and supplemental wage inputs for one employee. */
export interface PayEntryInput {
  readonly employeeId: string;
  /** Regular hours (used for hourly employees). */
  readonly regularHours?: number;
  /** Overtime hours paid at 1.5x (used for hourly employees). */
  readonly overtimeHours?: number;
  /** Supplemental wages (bonus, commission) in cents. */
  readonly supplementalCents?: number;
}

/** Input payload for calculating a complete W-2 payroll run. */
export interface PayRunInput {
  readonly runId: string;
  readonly taxYear: TaxYear;
  readonly payDate: string;
  readonly periodStart: string;
  readonly periodEnd: string;
  readonly employees: readonly EmployeeRecord[];
  readonly entries: readonly PayEntryInput[];
  /** Optional Form 940 Schedule A credit-reduction overrides in ppm, keyed by state code. */
  readonly futaCreditReductionOverridesPpm?: Readonly<Record<string, number>>;
}

/** Employee and employer tax breakdown for a single pay stub. */
export interface PayStubTaxes {
  readonly federalIncomeTaxCents: number;
  readonly stateIncomeTaxCents: number;
  readonly employeeSsCents: number;
  readonly employeeMedicareCents: number;
  readonly additionalMedicareCents: number;
  readonly employeeSdiPfmlCents: number;
  readonly employerSsCents: number;
  readonly employerMedicareCents: number;
  readonly employerFutaCents: number;
  /** Net FUTA at 0.6% before Schedule A credit reduction. */
  readonly employerFutaBaseCents?: number;
  /** State FUTA credit-reduction tax (0 when the state is not a credit-reduction state). */
  readonly employerFutaCreditReductionCents?: number;
  readonly futaCreditReductionRatePpm?: number;
  readonly employerSutaCents: number;
  readonly employerSdiPfmlCents: number;
  readonly ssTaxableWagesCents: number;
  readonly medicareTaxableWagesCents: number;
  readonly futaTaxableWagesCents: number;
  readonly sutaTaxableWagesCents: number;
  readonly sdiTaxableWagesCents: number;
}

/** Calculated earnings, deductions, taxes, and net pay for one employee. */
export interface PayStub {
  readonly employeeId: string;
  readonly fullName: string;
  readonly stateCode: StateCode;
  readonly regularPayCents: number;
  readonly overtimePayCents: number;
  readonly supplementalPayCents: number;
  readonly grossPayCents: number;
  readonly preTax401kCents: number;
  readonly preTaxHsaCents: number;
  readonly preTaxSection125Cents: number;
  readonly preTaxHealthFsaCents: number;
  readonly preTaxDependentCareFsaCents: number;
  readonly totalPreTaxCents: number;
  readonly taxes: PayStubTaxes;
  readonly totalEmployeeTaxesCents: number;
  readonly totalEmployerTaxesCents: number;
  readonly postTaxDeductionCents: number;
  readonly garnishmentCents: number;
  readonly netPayCents: number;
  /** >2% S-corp shareholder health insurance included in W-2 Box 1 / Box 14, excluded from FICA/FUTA. */
  readonly sCorpHealthInsuranceCents?: number;
  /** Federal taxable wages (Box 1): cash FIT wages plus >2% shareholder health insurance. */
  readonly federalTaxableWagesCents?: number;
}

/** Aggregated totals across all pay stubs in a W-2 pay run. */
export interface PayRunTotals {
  readonly grossPayCents: number;
  readonly totalPreTaxCents: number;
  readonly federalIncomeTaxCents: number;
  readonly stateIncomeTaxCents: number;
  readonly employeeFicaCents: number;
  readonly employerFicaCents: number;
  readonly employerFutaCents: number;
  readonly employerSutaCents: number;
  readonly employeeSdiPfmlCents: number;
  readonly employerSdiPfmlCents: number;
  readonly totalEmployeeTaxesCents: number;
  readonly totalEmployerTaxesCents: number;
  readonly totalPostTaxCents: number;
  readonly totalGarnishmentsCents: number;
  readonly totalNetPayCents: number;
}

/** Deterministic W-2 payroll run output with conservation and idempotency key. */
export interface PayRunResult {
  readonly schemaVersion: '1.0.0';
  readonly idempotencyKey: string;
  readonly runId: string;
  readonly taxYear: TaxYear;
  readonly clientId?: string;
  readonly engagementId?: string;
  readonly payDate: string;
  readonly periodStart: string;
  readonly periodEnd: string;
  readonly stubs: readonly PayStub[];
  readonly totals: PayRunTotals;
  /** Present when the run was imported from a historical payroll register. */
  readonly source?: 'calculated' | 'imported-register';
}

/** 1099-NEC independent contractor master record. */
export interface ContractorRecord {
  readonly id: string;
  readonly fullName: string;
  readonly tinLast4: string;
  /** Optional full TIN; archives mask this by default and never emit it raw. */
  readonly tin?: string;
  readonly terminated?: boolean;
  readonly stateCode: StateCode;
  readonly routingNumber?: string;
  readonly accountNumber?: string;
  readonly accountType?: 'checking' | 'savings';
}

/** Single 1099-NEC contractor payment instruction. */
export interface ContractorPaymentInput {
  readonly contractorId: string;
  readonly amountCents: number;
  readonly description: string;
}

/** Deterministic 1099-NEC contractor payment batch result. */
export interface ContractorPaymentResult {
  readonly schemaVersion: '1.0.0';
  readonly idempotencyKey: string;
  readonly batchId: string;
  readonly taxYear: TaxYear;
  readonly clientId?: string;
  readonly engagementId?: string;
  readonly payDate: string;
  readonly items: readonly {
    readonly contractorId: string;
    readonly fullName: string;
    readonly stateCode: StateCode;
    readonly amountCents: number;
    readonly description: string;
  }[];
  readonly totalNonEmployeeCompCents: number;
}
