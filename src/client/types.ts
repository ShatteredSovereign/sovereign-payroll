/**
 * Multi-year client payroll file catalog, YoY rollover links, and binder archive types.
 */
import type { ContractorPaymentResult, ContractorRecord, EmployeeRecord, PayRunResult } from '../engine/types.ts';
import type { PayrollFilingRecord, RemittanceRecord } from '../remittance/types.ts';

export const CLIENT_ARCHIVE_SCHEMA = 'sovereign.payroll.client-archive.v1' as const;
export const CLIENT_FILE_SCHEMA = '1.0.0' as const;

/** Recurring employer benefit plan carried forward on YoY rollover. */
export interface PayrollBenefitPlan {
  readonly id: string;
  readonly kind: string;
  readonly employeeElectionCents?: number;
}

/** One tax-year payroll client file. Unknown fields are preserved by additive migration. */
export interface ClientPayrollFile {
  readonly schemaVersion: string;
  readonly fileId: string;
  readonly taxYear: number;
  readonly companyName: string;
  readonly clientId?: string;
  readonly engagementId?: string;
  readonly ein?: string;
  readonly stateEmployerAccountNumber?: string;
  readonly employerSutaRatePpm?: number;
  readonly employees: readonly EmployeeRecord[];
  readonly contractors: readonly ContractorRecord[];
  readonly payRuns: readonly PayRunResult[];
  readonly contractorBatches: readonly ContractorPaymentResult[];
  readonly remittances: readonly RemittanceRecord[];
  readonly lockedPeriods: readonly string[];
  readonly filings: readonly PayrollFilingRecord[];
  readonly benefitPlans?: readonly PayrollBenefitPlan[];
  readonly rolledFromTaxYear?: number;
}

/** In-memory multi-year catalog queried by clientId. */
export interface ClientPayrollStore {
  readonly files: readonly ClientPayrollFile[];
  readonly rollovers: readonly PayrollRolloverLink[];
  readonly [unknownField: string]: unknown;
}

/** Immutable link recording one idempotent YoY rollover. */
export interface PayrollRolloverLink {
  readonly clientId: string;
  readonly sourceTaxYear: number;
  readonly targetTaxYear: number;
  readonly sourceFileId: string;
  readonly targetFileId: string;
  readonly carriedEmployeeIds: readonly string[];
  readonly excludedEmployeeIds: readonly string[];
  readonly hash: string;
}

/** Input for rolling a client payroll file into a later tax year. */
export interface RolloverClientPayrollYearInput {
  readonly clientId: string;
  readonly sourceTaxYear: number;
  readonly targetTaxYear?: number;
}

/** Result of an idempotent YoY client payroll rollover. */
export interface RolloverClientPayrollYearResult {
  readonly alreadyRolledOver: boolean;
  readonly store: ClientPayrollStore;
  readonly file: ClientPayrollFile;
  readonly link: PayrollRolloverLink;
  readonly carriedForwardEmployeeIds: readonly string[];
  readonly excludedEmployeeIds: readonly string[];
}

/** Per-artifact SHA-256 digest recorded on a client-binder archive. */
export interface ClientArchiveArtifactDigest {
  readonly id: string;
  readonly kind: string;
  readonly sha256: string;
}

/** Portable masked client-binder archive with canonical SHA-256 integrity. */
export interface ClientPayrollArchive {
  readonly schemaVersion: typeof CLIENT_ARCHIVE_SCHEMA;
  readonly clientId: string;
  readonly years: readonly number[];
  readonly payrollFiles: readonly unknown[];
  readonly payRuns: readonly unknown[];
  readonly filings: {
    readonly quarterly941: readonly unknown[];
    readonly annual940: readonly unknown[];
    readonly w2: readonly unknown[];
  };
  readonly rolloverLinks: readonly PayrollRolloverLink[];
  readonly artifacts: readonly ClientArchiveArtifactDigest[];
  readonly manifestSha256: string;
}

/** Fail-closed archive verification outcome. */
export interface ClientPayrollArchiveVerification {
  readonly ok: true;
  readonly clientId: string;
  readonly manifestSha256: string;
}
