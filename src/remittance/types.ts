/**
 * Remittance tracker, bank ACH matching, and double-entry GL reconciliation types.
 */
import type { ContractorPaymentResult, ContractorRecord, EmployeeRecord, PayRunResult } from '../engine/types.ts';
import type { StateCode, TaxYear } from '../tax-tables/types.ts';

export type RemittanceKind =
  | 'FEDERAL_941'
  | 'FEDERAL_940'
  | 'STATE_WITHHOLDING'
  | 'STATE_SUTA';

/** Recorded direct government portal filing and tax remittance. */
export interface RemittanceRecord {
  readonly id: string;
  readonly kind: RemittanceKind;
  readonly jurisdiction: 'FEDERAL' | StateCode;
  readonly periodKey: string;
  readonly portalName: string;
  readonly confirmationNumber: string;
  readonly filingDate: string;
  readonly paidAmountCents: number;
  readonly receiptPdfRelPath?: string;
  readonly receiptPdfSha256?: string;
  readonly matchedAchDebitId?: string;
  readonly reconciledAt?: string;
}

/** Bank statement ACH debit entry matched against a portal remittance. */
export interface BankAchDebit {
  readonly id: string;
  readonly date: string;
  readonly amountCents: number;
  readonly description: string;
}

/** Single debit or credit line inside a double-entry GL journal payload. */
export interface GlJournalLine {
  readonly accountCode: string;
  readonly accountName: string;
  readonly debitCents: number;
  readonly creditCents: number;
}

/** Balanced double-entry GL payload compatible with sovereign-accounting ingestion. */
export interface GlJournalPayload {
  readonly schemaVersion: 'sovereign.gl-journal.v1';
  readonly idempotencyKey: string;
  readonly entryDate: string;
  readonly memo: string;
  readonly lines: readonly GlJournalLine[];
  readonly totalDebitsCents: number;
  readonly totalCreditsCents: number;
}

/** Persisted non-destructive payroll store snapshot under <dataDir>/payroll/. */
export interface PayrollStoreSnapshot {
  readonly schemaVersion: '1.0.0';
  readonly taxYear: TaxYear;
  readonly companyName: string;
  readonly employees: readonly EmployeeRecord[];
  readonly contractors: readonly ContractorRecord[];
  readonly payRuns: readonly PayRunResult[];
  readonly contractorBatches: readonly ContractorPaymentResult[];
  readonly remittances: readonly RemittanceRecord[];
  readonly lockedPeriods: readonly string[];
}
