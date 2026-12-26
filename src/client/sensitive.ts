/**
 * Sensitive archive key classification and unmasked-secret detection.
 * Last-4 helper fields stay visible; full identifiers and bank numbers do not.
 */

const LAST4_KEY = /last4$/i;
const SSN_KEY = /(?:^|employee|recipient|payer|contractor)?ssn$/i;
const EIN_KEY = /(?:ein|tin|taxid)$/i;
const ROUTING_KEY = /routing(?:number)?$/i;
const ACCOUNT_KEY = /(?:bank|directdeposit)?account(?:number)?$/i;
const STATE_ACCOUNT_KEY = /(?:stateemployer|suta|statewithholding|state)account(?:number)?$/i;

const SSN_KEYS: ReadonlySet<string> = new Set(['ssn', 'employeeSsn']);
const EIN_KEYS: ReadonlySet<string> = new Set([
  'ein', 'tin', 'taxId', 'employerEin', 'contractorTin', 'recipientTin', 'payerTin',
]);
const BANK_KEYS: ReadonlySet<string> = new Set([
  'routingNumber', 'abaRoutingNumber', 'bankRoutingNumber',
  'accountNumber', 'bankAccountNumber', 'directDepositAccount',
]);
const STATE_KEYS: ReadonlySet<string> = new Set([
  'stateEmployerAccountNumber', 'sutaAccountNumber', 'stateWithholdingAccountNumber', 'stateAccountNumber',
]);

const RAW_SSN = /^\d{3}-\d{2}-\d{4}$/;
const RAW_EIN = /^\d{2}-\d{7}$/;
const DASHED_SSN = /\d{3}-\d{2}-\d{4}/;
const DASHED_EIN = /\d{2}-\d{7}/;
const MASKED_SSN = /^\*\*\*-\*\*-(\d{4}|\*{4})$/;
const MASKED_EIN = /^\*\*-\*\*\*(\d{4}|\*{4})$/;
const MASKED_DIGITS = /^\*{4}.{0,4}$/;

/** Kind of secret stored under an archive field name. */
export type SensitiveKind = 'ssn' | 'ein' | 'bank' | 'state';

function matchesNamed(key: string, names: ReadonlySet<string>, pattern: RegExp): boolean {
  return names.has(key) || pattern.test(key);
}

/** Classifies a field name as an SSN, EIN/TIN, bank, or state-account secret. */
export function sensitiveKind(key: string): SensitiveKind | undefined {
  if (LAST4_KEY.test(key)) return undefined;
  if (matchesNamed(key, SSN_KEYS, SSN_KEY)) return 'ssn';
  if (matchesNamed(key, EIN_KEYS, EIN_KEY)) return 'ein';
  if (matchesNamed(key, STATE_KEYS, STATE_ACCOUNT_KEY)) return 'state';
  if (matchesNamed(key, BANK_KEYS, ROUTING_KEY) || matchesNamed(key, BANK_KEYS, ACCOUNT_KEY)) return 'bank';
  return undefined;
}

/** Classifies a dashed raw SSN or EIN string, or undefined when the value is not a raw identifier. */
export function rawIdentifierKind(value: string): 'ssn' | 'ein' | undefined {
  if (RAW_SSN.test(value)) return 'ssn';
  if (RAW_EIN.test(value)) return 'ein';
  return undefined;
}

/** True when text contains a dashed raw SSN or EIN anywhere. */
export function containsDashedRawTin(text: string): boolean {
  return DASHED_SSN.test(text) || DASHED_EIN.test(text);
}

function isMaskedKind(kind: SensitiveKind, value: string): boolean {
  if (kind === 'ssn') return MASKED_SSN.test(value);
  if (kind === 'ein') return MASKED_EIN.test(value);
  return MASKED_DIGITS.test(value);
}

/** True when a sensitive field still holds an unmasked identifier or account number. */
export function isUnmaskedSensitive(key: string, value: string): boolean {
  const kind = sensitiveKind(key);
  if (kind === undefined) return rawIdentifierKind(value) !== undefined;
  if (value.trim().length === 0) return false;
  return !isMaskedKind(kind, value);
}
