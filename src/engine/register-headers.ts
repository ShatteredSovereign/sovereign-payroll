/**
 * Canonical payroll-register header aliases for camelCase, snake_case, and
 * common real-world CSV labels. Lookups are case-insensitive after folding.
 */
import { fail } from '../core/errors.ts';
import type { RegisterCell, RegisterRow } from './register-money.ts';

const BLOCKED_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);
const CENTS_SUFFIX = 'cents';

const FIELD_ALIASES: readonly (readonly [string, readonly string[]])[] = [
  ['runId', ['runid', 'payrollid', 'payrollrunid']],
  ['payDate', ['paydate', 'checkdate', 'paiddate', 'paymentdate']],
  ['periodStart', ['periodstart', 'payperiodstart', 'startdate', 'periodbegin']],
  ['periodEnd', ['periodend', 'payperiodend', 'enddate']],
  ['employeeId', ['employeeid', 'empid', 'employeenumber', 'empno', 'workerid']],
  ['fullName', ['fullname', 'employeename', 'name', 'workername']],
  ['stateCode', ['statecode', 'state', 'workstate', 'taxstate']],
  ['department', ['department', 'dept', 'costcenter']],
  ['grossPay', [
    'grosspay', 'grosswages', 'gross', 'totalgross', 'grosscashwages', 'grosscashpay',
    'cashwages', 'grossearnings',
  ]],
  ['federalIncomeTax', [
    'federalincometax', 'federalwithholding', 'fit', 'fedtax', 'fedwithholding',
    'federalincometaxwithheld', 'federalincometaxwithholding',
  ]],
  ['stateIncomeTax', ['stateincometax', 'statewithholding', 'sit', 'statetax', 'statewithheld']],
  ['employeeSs', [
    'employeess', 'socialsecurity', 'ssemployee', 'oasdiee', 'eess', 'ficaee',
    'employeesocialsecurity', 'employeesocialsecuritytax',
  ]],
  ['employeeMedicare', ['employeemedicare', 'medicare', 'medicareee', 'eimedicare']],
  ['additionalMedicare', ['additionalmedicare', 'addtlmedicare', 'medicareadditional']],
  ['employeeSdiPfml', ['employeesdipfml', 'sdi', 'pfml', 'employeesdi']],
  ['employerSs', ['employerss', 'ssemployer', 'oasdier', 'erss', 'employersocialsecurity']],
  ['employerMedicare', ['employermedicare', 'medicareer', 'ermedicare']],
  ['employerFuta', ['employerfuta', 'futa', 'futaer', 'futatax']],
  ['employerSuta', ['employersuta', 'suta', 'sutaer', 'unemployment']],
  ['employerSdiPfml', ['employersdipfml', 'employersdi', 'sdier']],
  ['ssTaxableWages', ['sstaxablewages', 'sswages', 'socialsecuritywages']],
  ['medicareTaxableWages', ['medicaretaxablewages', 'medicarewages']],
  ['futaTaxableWages', ['futataxablewages', 'futawages']],
  ['sutaTaxableWages', ['sutataxablewages', 'sutawages']],
  ['sdiTaxableWages', ['sditaxablewages', 'sdiwages']],
  ['preTax', ['pretax', 'pretaxdeductions']],
  ['totalPreTax', ['totalpretax']],
  ['postTax', ['posttax', 'otherdeductions', 'posttaxdeductions']],
  ['postTaxDeduction', ['posttaxdeduction']],
  ['garnishment', ['garnishment', 'garnishments']],
  ['netPay', ['netpay', 'net', 'netwages', 'takehome']],
  ['sCorpHealthInsurance', [
    'scorphealthinsurance', 'scorphealth', 'healthinsurance2pctshareholder',
    'shareholderhealthinsurance', 'twopercentshareholderhealth',
  ]],
  ['preTax401k', ['pretax401k', '401k', 'k401']],
  ['preTaxHsa', ['pretaxhsa', 'hsa']],
  ['preTaxSection125', ['pretaxsection125', 'section125']],
];

const AMOUNT_FIELDS: ReadonlySet<string> = new Set([
  'grossPay', 'federalIncomeTax', 'stateIncomeTax', 'employeeSs', 'employeeMedicare',
  'additionalMedicare', 'employeeSdiPfml', 'employerSs', 'employerMedicare', 'employerFuta',
  'employerSuta', 'employerSdiPfml', 'ssTaxableWages', 'medicareTaxableWages', 'futaTaxableWages',
  'sutaTaxableWages', 'sdiTaxableWages', 'preTax', 'totalPreTax', 'postTax', 'postTaxDeduction',
  'garnishment', 'netPay', 'sCorpHealthInsurance', 'preTax401k', 'preTaxHsa', 'preTaxSection125',
]);

const ALIAS_MAP: ReadonlyMap<string, string> = buildAliasMap();

function buildAliasMap(): ReadonlyMap<string, string> {
  const map = new Map<string, string>();
  for (const [canonical, aliases] of FIELD_ALIASES) {
    map.set(foldHeader(canonical), canonical);
    for (const alias of aliases) map.set(alias, canonical);
  }
  return map;
}

/** Lowercases a header and strips BOM, whitespace, `_`, `-`, and spaces. */
export function foldHeader(raw: string): string {
  return raw.replace(/^\uFEFF/, '').trim().toLowerCase().replace(/[\s_-]+/g, '');
}

function centsCanonical(folded: string): string | undefined {
  if (!folded.endsWith(CENTS_SUFFIX) || folded.length <= CENTS_SUFFIX.length) return undefined;
  const base = ALIAS_MAP.get(folded.slice(0, -CENTS_SUFFIX.length));
  if (base === undefined || !AMOUNT_FIELDS.has(base)) return undefined;
  return `${base}Cents`;
}

/** Maps a raw CSV/JSON field name onto the canonical register field, or keeps unknowns. */
export function canonicalRegisterHeader(raw: string): string {
  const trimmed = raw.replace(/^\uFEFF/, '').trim();
  if (trimmed.length === 0) fail('INVALID_INPUT', 'Register header cells must be non-empty.');
  if (BLOCKED_KEYS.has(trimmed) || BLOCKED_KEYS.has(foldHeader(trimmed))) {
    fail('INVALID_INPUT', `Register field ${trimmed} is not allowed.`);
  }
  const folded = foldHeader(trimmed);
  return ALIAS_MAP.get(folded) ?? centsCanonical(folded) ?? trimmed;
}

/** Writes a register cell after rejecting prototype-pollution keys. */
export function writeRegisterCell(out: Record<string, RegisterCell>, key: string, value: RegisterCell): void {
  if (BLOCKED_KEYS.has(key)) fail('INVALID_INPUT', `Register field ${key} is not allowed.`);
  Object.defineProperty(out, key, {
    value, enumerable: true, configurable: true, writable: true,
  });
}

function assignCanonical(
  out: Record<string, RegisterCell>,
  seen: Set<string>,
  rawKey: string,
  value: RegisterCell,
): void {
  const key = canonicalRegisterHeader(rawKey);
  if (seen.has(key)) fail('INVALID_INPUT', `Duplicate register column after alias mapping: ${key}.`);
  seen.add(key);
  writeRegisterCell(out, key, value);
}

/** Rewrites a register row onto canonical camelCase keys and rejects alias collisions. */
export function normalizeRegisterRow(row: RegisterRow): RegisterRow {
  const out: Record<string, RegisterCell> = {};
  const seen = new Set<string>();
  for (const [rawKey, value] of Object.entries(row)) assignCanonical(out, seen, rawKey, value);
  return out;
}

/** Canonicalizes a CSV header row and rejects empty or colliding aliases. */
export function canonicalRegisterHeaders(headers: readonly string[]): readonly string[] {
  const seen = new Set<string>();
  return headers.map((header) => {
    const key = canonicalRegisterHeader(header);
    if (seen.has(key)) fail('INVALID_INPUT', `Duplicate register column after alias mapping: ${key}.`);
    seen.add(key);
    return key;
  });
}
