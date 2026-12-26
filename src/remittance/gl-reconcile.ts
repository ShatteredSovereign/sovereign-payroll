/**
 * Balanced double-entry GL journal generation and bank ACH remittance matching
 * for seamless reconciliation back into sovereign-accounting.
 */
import { createHash } from 'node:crypto';
import { fail } from '../core/errors.ts';
import { sumCents } from '../core/money.ts';
import type { PayRunResult } from '../engine/types.ts';
import { loadPayrollStore, savePayrollStore } from './store.ts';
import type {
  BankAchDebit,
  GlJournalLine,
  GlJournalPayload,
  RemittanceKind,
  RemittanceRecord,
} from './types.ts';

const LIABILITY_ACCOUNTS: ReadonlyMap<RemittanceKind, { code: string; name: string }> = new Map([
  ['FEDERAL_941', { code: '2110', name: 'Federal 941 Payroll Tax Payable' }],
  ['FEDERAL_940', { code: '2120', name: 'FUTA Payroll Tax Payable' }],
  ['STATE_WITHHOLDING', { code: '2130', name: 'State Income Tax Withholding Payable' }],
  ['STATE_SUTA', { code: '2140', name: 'State SUTA Unemployment Tax Payable' }],
]);

const JOURNAL_KEY_HEX_LEN = 24;

function buildBalancedJournal(options: {
  keyPrefix: string;
  keyPayload: unknown;
  entryDate: string;
  memo: string;
  lines: readonly GlJournalLine[];
}): GlJournalPayload {
  const activeLines = options.lines.filter((l) => l.debitCents > 0 || l.creditCents > 0);
  const totalDebitsCents = sumCents(activeLines.map((l) => l.debitCents));
  const totalCreditsCents = sumCents(activeLines.map((l) => l.creditCents));
  if (totalDebitsCents !== totalCreditsCents || totalDebitsCents === 0) {
    fail(
      'CONSERVATION_VIOLATION',
      `Unbalanced GL journal: debits=${totalDebitsCents}, credits=${totalCreditsCents}`,
    );
  }
  const digest = createHash('sha256')
    .update(JSON.stringify(options.keyPayload))
    .digest('hex')
    .slice(0, JOURNAL_KEY_HEX_LEN);
  return {
    schemaVersion: 'sovereign.gl-journal.v1',
    idempotencyKey: `${options.keyPrefix}:${digest}`,
    entryDate: options.entryDate,
    memo: options.memo,
    lines: activeLines,
    totalDebitsCents,
    totalCreditsCents,
  };
}

/**
 * Generates the balanced payroll accrual journal entry for a W-2 pay run.
 * DR Wages Expense + DR Employer Payroll Tax Expense
 *   = CR Cash (Net Pay) + CR Payroll Tax Liabilities + CR Benefit/Deduction Liabilities.
 */
export function buildPayRunAccrualJournal(run: PayRunResult): GlJournalPayload {
  const t = run.totals;
  const fed941Liability = t.federalIncomeTaxCents + t.employeeFicaCents + t.employerFicaCents;
  const deductionsLiability = t.totalPreTaxCents + t.totalPostTaxCents + t.totalGarnishmentsCents;

  return buildBalancedJournal({
    keyPrefix: 'gl-payrun',
    keyPayload: { runId: run.runId, idempotencyKey: run.idempotencyKey },
    entryDate: run.payDate,
    memo: `Payroll run ${run.runId} (${run.periodStart} to ${run.periodEnd})`,
    lines: [
      { accountCode: '6100', accountName: 'Wages & Salaries Expense', debitCents: t.grossPayCents, creditCents: 0 },
      { accountCode: '6110', accountName: 'Employer Payroll Tax Expense', debitCents: t.totalEmployerTaxesCents, creditCents: 0 },
      { accountCode: '1010', accountName: 'Operating Cash', debitCents: 0, creditCents: t.totalNetPayCents },
      { accountCode: '2110', accountName: 'Federal 941 Payroll Tax Payable', debitCents: 0, creditCents: fed941Liability },
      { accountCode: '2120', accountName: 'FUTA Payroll Tax Payable', debitCents: 0, creditCents: t.employerFutaCents },
      { accountCode: '2130', accountName: 'State Income Tax Withholding Payable', debitCents: 0, creditCents: t.stateIncomeTaxCents },
      { accountCode: '2140', accountName: 'State SUTA Unemployment Tax Payable', debitCents: 0, creditCents: t.employerSutaCents },
      { accountCode: '2160', accountName: 'State SDI/PFML Payable', debitCents: 0, creditCents: t.employeeSdiPfmlCents + t.employerSdiPfmlCents },
      { accountCode: '2150', accountName: 'Employee Benefits & Deductions Payable', debitCents: 0, creditCents: deductionsLiability },
    ],
  });
}

/**
 * Generates the balanced remittance clearing journal entry (DR Payroll Tax Payable / CR Cash).
 */
export function buildRemittanceClearingJournal(remittance: RemittanceRecord): GlJournalPayload {
  const acct = LIABILITY_ACCOUNTS.get(remittance.kind);
  if (!acct) {
    fail('INVALID_INPUT', `Unknown remittance kind: ${remittance.kind}`);
  }
  return buildBalancedJournal({
    keyPrefix: 'gl-remit',
    keyPayload: { id: remittance.id, confirmationNumber: remittance.confirmationNumber },
    entryDate: remittance.filingDate,
    memo: `${remittance.portalName} remittance (${remittance.periodKey}) Conf#${remittance.confirmationNumber}`,
    lines: [
      { accountCode: acct.code, accountName: acct.name, debitCents: remittance.paidAmountCents, creditCents: 0 },
      { accountCode: '1010', accountName: 'Operating Cash', debitCents: 0, creditCents: remittance.paidAmountCents },
    ],
  });
}

/**
 * Matches a recorded portal remittance against a bank ACH debit and persists reconciliation state.
 */
export function reconcileRemittanceWithBankAch(options: {
  payrollDataDir: string;
  remittanceId: string;
  bankDebits: readonly BankAchDebit[];
}): { readonly remittance: RemittanceRecord; readonly journal: GlJournalPayload } {
  const snap = loadPayrollStore(options.payrollDataDir);
  const idx = snap.remittances.findIndex((r) => r.id === options.remittanceId);
  if (idx < 0) {
    fail('NOT_FOUND', `Remittance not found: ${options.remittanceId}`);
  }
  const existing = snap.remittances[idx];
  if (!existing) {
    fail('NOT_FOUND', `Remittance not found: ${options.remittanceId}`);
  }
  const matched = options.bankDebits.find((d) => d.amountCents === existing.paidAmountCents);
  if (!matched) {
    fail(
      'NOT_FOUND',
      `No bank ACH debit matching ${existing.paidAmountCents} cents for remittance ${existing.id}.`,
    );
  }
  const updated: RemittanceRecord = {
    ...existing,
    matchedAchDebitId: matched.id,
    reconciledAt: new Date().toISOString(),
  };
  const nextRemittances = [...snap.remittances];
  nextRemittances[idx] = updated;
  savePayrollStore(options.payrollDataDir, { ...snap, remittances: nextRemittances });
  return { remittance: updated, journal: buildRemittanceClearingJournal(updated) };
}
