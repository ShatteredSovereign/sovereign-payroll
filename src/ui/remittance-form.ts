/**
 * Records a portal deposit from plain-language quarter and year choices.
 */
import { fail } from '../core/errors.ts';
import { parseIsoDate } from '../cli/payroll-validate.ts';
import { periodKeyForDeposit } from '../filings/deposit-match.ts';
import { loadPayrollStore, recordRemittance } from '../remittance/store.ts';
import type { RemittanceKind } from '../remittance/types.ts';
import type { VaultKeyOptions } from '../storage/vault-key.ts';
import { escapeHtml } from './brand.ts';
import { csrfField, selectInput, textInput } from './form-fields.ts';
import { parseDollarsToCents } from './form-parse.ts';
import { formField } from './http-util.ts';

const KINDS: readonly (readonly [string, string])[] = [
  ['FEDERAL_941', 'Form 941 federal deposit'],
  ['FEDERAL_940', 'Form 940 FUTA deposit'],
  ['STATE_WITHHOLDING', 'State withholding payment'],
  ['STATE_SUTA', 'State unemployment payment'],
];

function parseKind(raw: string): RemittanceKind {
  if (raw === 'FEDERAL_941' || raw === 'FEDERAL_940' || raw === 'STATE_WITHHOLDING' || raw === 'STATE_SUTA') return raw;
  fail('INVALID_INPUT', 'Choose which tax payment you are recording.');
}

function parseQuarter(raw: string): 1 | 2 | 3 | 4 {
  if (raw === '1' || raw === '2' || raw === '3' || raw === '4') return Number(raw) as 1 | 2 | 3 | 4;
  fail('INVALID_INPUT', 'Choose the quarter for this payment.');
}

/** Records one remittance from the dashboard form. */
export function saveRemittanceFromForm(
  payrollDataDir: string,
  form: ReadonlyMap<string, string>,
  vault: VaultKeyOptions,
): void {
  const snap = loadPayrollStore(payrollDataDir, vault);
  const kind = parseKind(formField(form, 'depositKind'));
  const quarter = kind === 'FEDERAL_940' ? 1 : parseQuarter(formField(form, 'depositQuarter'));
  const confirmation = formField(form, 'confirmationNumber').trim();
  recordRemittance(payrollDataDir, {
    id: `rem-${Date.now()}`,
    kind,
    jurisdiction: kind === 'FEDERAL_941' || kind === 'FEDERAL_940' ? 'FEDERAL' : (snap.stateCode ?? 'LA'),
    periodKey: periodKeyForDeposit(kind, snap.taxYear, quarter),
    portalName: formField(form, 'portalName').trim() || 'Employer portal',
    confirmationNumber: confirmation,
    filingDate: parseIsoDate(formField(form, 'filingDate'), 'Payment date'),
    paidAmountCents: parseDollarsToCents(formField(form, 'paidAmount'), 'Amount paid'),
  }, vault);
}

/** Remittance entry form. The stored period key is filled in from the quarter choice. */
export function renderRemittanceForm(csrf: string): string {
  return [
    '<form method="post" action="/remittance/record" class="setup-form">', csrfField(csrf),
    selectInput('depositKind', 'What did you pay', 'FEDERAL_941', KINDS),
    selectInput('depositQuarter', 'Quarter', '1', [['1', 'Quarter 1'], ['2', 'Quarter 2'], ['3', 'Quarter 3'], ['4', 'Quarter 4']]),
    textInput('paidAmount', 'Amount paid (dollars)', '', 'placeholder="0.00" required'),
    textInput('filingDate', 'Payment date', '', 'placeholder="YYYY-MM-DD" required'),
    textInput('portalName', 'Portal', 'EFTPS', 'maxlength="40"'),
    textInput('confirmationNumber', 'Confirmation number', '', 'maxlength="40" required'),
    '<button type="submit" class="btn-accent">Record payment</button></form>',
    '<p class="hint">Form 941 payments are applied to the quarter you choose. Form 940 payments are applied to the tax year. You do not need a period code.</p>',
  ].join('');
}

/** Plain-language label for a stored remittance period. */
export function remittancePeriodLabel(periodKey: string, kind: string): string {
  const quarter = /Q([1-4])$/.exec(periodKey);
  if (kind === 'FEDERAL_941' && quarter !== null) return `Form 941 Quarter ${quarter[1]}`;
  if (kind === 'FEDERAL_940') return `Form 940 ${escapeHtml(periodKey.slice(0, 4))}`;
  return escapeHtml(periodKey);
}
