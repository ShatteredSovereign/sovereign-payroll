/**
 * Fail-closed parsers for local UI setup and payroll forms.
 */
import { fail } from '../core/errors.ts';
import { parseAbaRouting, parseSsnDigits } from '../core/identifiers.ts';
import type { ContractorRecord, EmployeeRecord } from '../engine/types.ts';
import {
  parseFilingStatus,
  parseFrequency,
  parseHours,
  parseId,
  parseName,
  parsePayType,
  parsePositiveCents,
  parseState,
} from '../cli/payroll-validate.ts';
import { formField } from './http-util.ts';

export { formField };

const ACCOUNT_DIGITS = /^\d{4,17}$/;
const ZIP_DIGITS = /^\d{5}(\d{4})?$/;
const DOLLAR_PATTERN = /^\d{1,8}(\.\d{1,2})?$/;

function digitsOnly(raw: string): string {
  return raw.replaceAll(/\D/g, '');
}

/** Parses a dollar amount into integer cents. */
export function parseDollarsToCents(raw: string, label: string): number {
  if (!DOLLAR_PATTERN.test(raw)) fail('INVALID_INPUT', `${label} must be a dollar amount.`);
  const [whole, frac = ''] = raw.split('.');
  const cents = Number(whole) * 100 + Number((frac + '00').slice(0, 2));
  if (!Number.isSafeInteger(cents) || cents < 0) fail('INVALID_INPUT', `${label} is too large.`);
  return cents;
}

function optionalCents(form: ReadonlyMap<string, string>, name: string): number | undefined {
  const raw = formField(form, name);
  if (raw.length === 0) return undefined;
  return parseDollarsToCents(raw, name);
}

function parseSsn(raw: string, existingLast4: string | undefined): { ssn?: string; ssnLast4: string } {
  if (raw.length === 0) {
    if (existingLast4 !== undefined) return { ssnLast4: existingLast4 };
    fail('INVALID_INPUT', 'SSN is required.');
  }
  const digits = parseSsnDigits(raw, 'SSN');
  return { ssn: digits, ssnLast4: digits.slice(-4) };
}

function parseTin(raw: string, existingLast4: string | undefined): { tin?: string; tinLast4: string } {
  if (raw.length === 0) {
    if (existingLast4 !== undefined) return { tinLast4: existingLast4 };
    fail('INVALID_INPUT', 'TIN is required.');
  }
  const digits = digitsOnly(raw);
  if (!/^\d{9}$/.test(digits)) fail('INVALID_INPUT', 'TIN must be 9 digits.');
  return { tin: digits, tinLast4: digits.slice(-4) };
}

function optionalBank(raw: string, kind: 'routing' | 'account', existing: string | undefined): string | undefined {
  if (raw.length === 0) return existing;
  if (kind === 'routing') return parseAbaRouting(raw, 'Routing number');
  const digits = digitsOnly(raw);
  if (!ACCOUNT_DIGITS.test(digits)) fail('INVALID_INPUT', 'Account number is invalid.');
  return digits;
}

function accountType(raw: string): 'checking' | 'savings' | undefined {
  if (raw.length === 0) return undefined;
  if (raw === 'checking' || raw === 'savings') return raw;
  fail('INVALID_INPUT', 'Account type must be checking or savings.');
}

function parseAllowances(raw: string): number {
  if (!/^\d{1,2}$/.test(raw)) fail('INVALID_INPUT', 'State allowances must be a whole number from 0 to 99.');
  return Number(raw);
}

function firstText(primary: string, fallback: string | undefined): string {
  return primary.length > 0 ? primary : (fallback ?? '');
}

function checkedZip(raw: string): string {
  const zipCode = raw.replaceAll(/\D/g, '');
  if (zipCode.length > 0 && !ZIP_DIGITS.test(zipCode)) fail('INVALID_INPUT', 'ZIP code must be 5 or 9 digits.');
  return zipCode;
}

function optionalAddress(form: ReadonlyMap<string, string>, existing: EmployeeRecord | undefined): Partial<EmployeeRecord> {
  const streetAddress = firstText(formField(form, 'streetAddress'), existing?.streetAddress);
  const city = firstText(formField(form, 'city'), existing?.city);
  const zipCode = checkedZip(firstText(formField(form, 'zipCode'), existing?.zipCode));
  return {
    ...(streetAddress.length > 0 ? { streetAddress } : {}),
    ...(city.length > 0 ? { city } : {}),
    ...(zipCode.length > 0 ? { zipCode } : {}),
  };
}

function optionalSsnField(ssn: string | undefined, existing: string | undefined): { ssn?: string } {
  if (ssn !== undefined) return { ssn };
  if (existing !== undefined) return { ssn: existing };
  return {};
}

function putCentsField(target: Record<string, unknown>, key: string, value: number | undefined): void {
  if (value !== undefined) target[key] = value;
}

function stateElectionFields(form: ReadonlyMap<string, string>): Partial<EmployeeRecord> {
  const allowancesRaw = formField(form, 'stateAllowances');
  const laCode = formField(form, 'laL4Code');
  const stateStatus = formField(form, 'stateFilingStatus');
  return {
    ...(allowancesRaw.length > 0 ? { stateWithholdingAllowances: parseAllowances(allowancesRaw) } : {}),
    ...(laCode === '0' || laCode === '1' || laCode === '2' ? { laStandardDeductionCode: laCode } : {}),
    ...(stateStatus.length > 0 ? { stateFilingStatus: parseFilingStatus(stateStatus) } : {}),
    ...(form.get('sdiExempt') === 'on' ? { sdiExempt: true } : {}),
  };
}

function w4Fields(form: ReadonlyMap<string, string>): Partial<EmployeeRecord> {
  const out: Record<string, unknown> = { ...stateElectionFields(form) };
  if (form.get('w4Step2') === 'on') out['w4Step2Checkbox'] = true;
  putCentsField(out, 'w4Step3CreditsCents', optionalCents(form, 'w4Step3'));
  putCentsField(out, 'w4Step4aOtherIncomeCents', optionalCents(form, 'w4Step4a'));
  putCentsField(out, 'w4Step4bDeductionsCents', optionalCents(form, 'w4Step4b'));
  putCentsField(out, 'extraFederalWithholdingCents', optionalCents(form, 'w4Step4c'));
  putCentsField(out, 'extraStateWithholdingCents', optionalCents(form, 'stateWithholding'));
  putCentsField(out, 'preTax401kCents', optionalCents(form, 'preTax401k'));
  putCentsField(out, 'preTaxHsaCents', optionalCents(form, 'preTaxHsa'));
  const sCorpHealth = optionalCents(form, 'sCorpHealthAnnual');
  if (sCorpHealth !== undefined && sCorpHealth > 0) {
    out['isGreaterThan2PercentShareholder'] = true;
    out['sCorpHealthInsuranceAnnualCents'] = sCorpHealth;
  }
  return out;
}

function bankFields(
  form: ReadonlyMap<string, string>,
  existing: { routingNumber?: string; accountNumber?: string; accountType?: 'checking' | 'savings' } | undefined,
): { routingNumber?: string; accountNumber?: string; accountType?: 'checking' | 'savings' } {
  const routing = optionalBank(formField(form, 'routingNumber'), 'routing', existing?.routingNumber);
  const account = optionalBank(formField(form, 'accountNumber'), 'account', existing?.accountNumber);
  const type = accountType(formField(form, 'accountType')) ?? existing?.accountType;
  return {
    ...(routing !== undefined ? { routingNumber: routing } : {}),
    ...(account !== undefined ? { accountNumber: account } : {}),
    ...(type !== undefined ? { accountType: type } : {}),
  };
}

/** Parses a W-2 employee form, preserving stored secrets when fields are left blank. */
export function parseEmployeeForm(
  form: ReadonlyMap<string, string>,
  existing: EmployeeRecord | undefined,
): EmployeeRecord {
  const ssn = parseSsn(formField(form, 'ssn'), existing?.ssnLast4);
  return {
    id: parseId(formField(form, 'id'), 'Employee id'),
    fullName: parseName(formField(form, 'fullName'), 'Employee name'),
    ssnLast4: ssn.ssnLast4,
    ...optionalSsnField(ssn.ssn, existing?.ssn),
    payType: parsePayType(formField(form, 'payType')),
    rateCents: parsePositiveCents(String(parseDollarsToCents(formField(form, 'rate'), 'Pay rate')), 'Pay rate'),
    payFrequency: parseFrequency(formField(form, 'payFrequency')),
    filingStatus: parseFilingStatus(formField(form, 'filingStatus')),
    stateCode: parseState(formField(form, 'stateCode')),
    ...optionalAddress(form, existing),
    ...w4Fields(form),
    ...bankFields(form, existing),
    ...(existing?.ytd !== undefined ? { ytd: existing.ytd } : {}),
    ...(existing?.employerSutaRatePpm !== undefined ? { employerSutaRatePpm: existing.employerSutaRatePpm } : {}),
  };
}

function optionalTinField(tin: string | undefined, existing: string | undefined): { tin?: string } {
  if (tin !== undefined) return { tin };
  if (existing !== undefined) return { tin: existing };
  return {};
}

/** Parses a 1099-NEC contractor form. */
export function parseContractorForm(
  form: ReadonlyMap<string, string>,
  existing: ContractorRecord | undefined,
): ContractorRecord {
  const tin = parseTin(formField(form, 'tin'), existing?.tinLast4);
  return {
    id: parseId(formField(form, 'id'), 'Contractor id'),
    fullName: parseName(formField(form, 'fullName'), 'Contractor name'),
    tinLast4: tin.tinLast4,
    ...optionalTinField(tin.tin, existing?.tin),
    stateCode: parseState(formField(form, 'stateCode')),
    ...bankFields(form, existing),
  };
}

/** Parses optional hours from a payroll run form field. */
export function parseOptionalHours(raw: string, label: string): number | undefined {
  if (raw.trim().length === 0) return undefined;
  return parseHours(raw.trim(), label);
}

/** Parses an optional bonus dollar field into cents. */
export function parseOptionalBonusCents(raw: string, label: string): number | undefined {
  if (raw.trim().length === 0) return undefined;
  return parseDollarsToCents(raw.trim(), label);
}

