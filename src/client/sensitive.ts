/**
 * Sensitive archive key classification and unmasked-secret detection.
 * Last-4 helper fields stay visible; full identifiers and bank numbers do not.
 */

const LAST4_KEY = /last4$/;
const SSN_KEY = /(?:ssn|socialsecurity(?:number)?)$/;
const EIN_KEY = /(?:ein|tin|taxid)$/;
const ROUTING_KEY = /(?:aba|routing(?:number)?)$/;
const ACCOUNT_KEY = /(?:bank|directdeposit)?accounts?(?:numbers?|no)?$/;
const ACCT_KEY = /acct(?:numbers?|no)?$/;
const STATE_ACCOUNT_KEY = /(?:stateemployer|suta|statewithholding|state)accounts?(?:numbers?)?$/;

const SSN_KEYS: ReadonlySet<string> = new Set([
  'ssn', 'employeessn', 'socialsecuritynumber', 'socialsecurity', 'ssnnumber',
]);
const EIN_KEYS: ReadonlySet<string> = new Set([
  'ein', 'tin', 'taxid', 'employerein', 'contractortin', 'recipienttin', 'payertin',
]);
const BANK_KEYS: ReadonlySet<string> = new Set([
  'aba', 'routing', 'routingnumber', 'abaroutingnumber', 'bankroutingnumber',
  'account', 'accountnumber', 'accountnumbers', 'accountno', 'bankaccountnumber', 'bankaccountnumbers',
  'directdepositaccount', 'acct', 'acctnumber', 'acctnumbers', 'acctno',
]);
const STATE_KEYS: ReadonlySet<string> = new Set([
  'stateemployeraccountnumber', 'sutaaccountnumber', 'statewithholdingaccountnumber', 'stateaccountnumber',
  'registrationid',
]);
const ACCOUNT_MAP_KEYS: ReadonlySet<string> = new Set(['payrollaccountids', 'statetaxids']);

/** True when a field is a map of state account numbers that must be masked. */
export function isAccountMapKey(key: string): boolean {
  return ACCOUNT_MAP_KEYS.has(normalizeSensitiveKey(key));
}

const RAW_SSN = /^\d{3}-\d{2}-\d{4}$/;
const RAW_SSN_UNDASHED = /^\d{9}$/;
const RAW_EIN = /^\d{2}-\d{7}$/;
const DASHED_SSN = /\d{3}-\d{2}-\d{4}/;
const DASHED_EIN = /\d{2}-\d{7}/;
const RAW_NINE = /\b\d{9}\b/;
const MASKED_SSN = /^\*\*\*-\*\*-(\d{4}|\*{4})$/;
const MASKED_EIN = /^\*\*-\*\*\*(\d{4}|\*{4})$/;
const MASKED_DIGITS = /^\*{4}.{0,4}$/;

/** Kind of secret stored under an archive field name. */
export type SensitiveKind = 'ssn' | 'ein' | 'bank' | 'state';

/** Lowercases a field name and strips `_` / `-` so snake_case aliases still match. */
export function normalizeSensitiveKey(key: string): string {
  return key.trim().toLowerCase().replace(/[_-]/g, '');
}

function matchesNamed(key: string, names: ReadonlySet<string>, pattern: RegExp): boolean {
  return names.has(key) || pattern.test(key);
}

function isBankKey(key: string): boolean {
  return matchesNamed(key, BANK_KEYS, ROUTING_KEY)
    || matchesNamed(key, BANK_KEYS, ACCOUNT_KEY)
    || ACCT_KEY.test(key);
}

/** Classifies a field name as an SSN, EIN/TIN, bank, or state-account secret. */
export function sensitiveKind(key: string): SensitiveKind | undefined {
  const normalized = normalizeSensitiveKey(key);
  if (LAST4_KEY.test(normalized)) return undefined;
  if (matchesNamed(normalized, SSN_KEYS, SSN_KEY)) return 'ssn';
  if (matchesNamed(normalized, EIN_KEYS, EIN_KEY)) return 'ein';
  if (matchesNamed(normalized, STATE_KEYS, STATE_ACCOUNT_KEY)) return 'state';
  if (isBankKey(normalized)) return 'bank';
  return undefined;
}

/** Classifies a dashed/undashed raw SSN or dashed EIN string. */
export function rawIdentifierKind(value: string): 'ssn' | 'ein' | undefined {
  const trimmed = value.trim();
  if (RAW_SSN.test(trimmed) || RAW_SSN_UNDASHED.test(trimmed)) return 'ssn';
  if (RAW_EIN.test(trimmed)) return 'ein';
  return undefined;
}

/** True when text contains a dashed raw SSN or EIN anywhere. */
export function containsDashedRawTin(text: string): boolean {
  return DASHED_SSN.test(text) || DASHED_EIN.test(text);
}

/** True when text contains a dashed SSN/EIN or an undashed 9-digit SSN-like token. */
export function containsRawIdentifier(text: string): boolean {
  return containsDashedRawTin(text) || RAW_NINE.test(text);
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

/** Converts a string or finite number identifier to text for masking checks. */
export function identifierText(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return undefined;
}

/** True when a numeric leaf is an unmasked secret for the given field name. */
export function isUnmaskedNumericSecret(key: string | undefined, value: number): boolean {
  if (!Number.isFinite(value)) return false;
  if (key !== undefined && sensitiveKind(key) !== undefined) return String(value).trim().length > 0;
  return key === undefined && RAW_SSN_UNDASHED.test(String(value));
}
