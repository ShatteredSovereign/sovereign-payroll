/**
 * Payroll engine data structures for W-2 employees and 1099-NEC contractors.
 */
import type { FilingStatus, PayFrequency, StateCode, TaxYear } from '../tax-tables/types.ts';

export type PayType = 'salary' | 'hourly';

/** Year-to-date wage accumulators used for FICA, FUTA, and SUTA caps. */
export interface EmployeeYtd {
  readonly grossCents: number;
  readonly ssWagesCents: number;
  readonly medicareWagesCents: number;
  readonly futaWagesCents: number;
  readonly sutaWagesCents: number;
}

/** W-2 employee master record for payroll calculation and direct deposit. */
export interface EmployeeRecord {
  readonly id: string;
  readonly fullName: string;
  readonly ssnLast4: string;
  readonly payType: PayType;
  /** Annual salary in cents (when salary) or hourly rate in cents (when hourly). */
  readonly rateCents: number;
  readonly payFrequency: PayFrequency;
  readonly filingStatus: FilingStatus;
  readonly stateCode: StateCode;
  readonly employerSutaRatePpm?: number;
  /** Pre-tax deductions per pay period (cents). */
  readonly preTax401kCents?: number;
  readonly preTaxHsaCents?: number;
  readonly preTaxSection125Cents?: number;
  /** Post-tax deductions and garnishments per pay period (cents). */
  readonly postTaxDeductionCents?: number;
  readonly garnishmentCents?: number;
  /** Additional flat withholding requested on W-4 / state form (cents). */
  readonly extraFederalWithholdingCents?: number;
  readonly extraStateWithholdingCents?: number;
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
}

/** Employee and employer tax breakdown for a single pay stub. */
export interface PayStubTaxes {
  readonly federalIncomeTaxCents: number;
  readonly stateIncomeTaxCents: number;
  readonly employeeSsCents: number;
  readonly employeeMedicareCents: number;
  readonly additionalMedicareCents: number;
  readonly employerSsCents: number;
  readonly employerMedicareCents: number;
  readonly employerFutaCents: number;
  readonly employerSutaCents: number;
  readonly ssTaxableWagesCents: number;
  readonly medicareTaxableWagesCents: number;
  readonly futaTaxableWagesCents: number;
  readonly sutaTaxableWagesCents: number;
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
  readonly totalPreTaxCents: number;
  readonly taxes: PayStubTaxes;
  readonly totalEmployeeTaxesCents: number;
  readonly totalEmployerTaxesCents: number;
  readonly postTaxDeductionCents: number;
  readonly garnishmentCents: number;
  readonly netPayCents: number;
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
  readonly payDate: string;
  readonly periodStart: string;
  readonly periodEnd: string;
  readonly stubs: readonly PayStub[];
  readonly totals: PayRunTotals;
}

/** 1099-NEC independent contractor master record. */
export interface ContractorRecord {
  readonly id: string;
  readonly fullName: string;
  readonly tinLast4: string;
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
