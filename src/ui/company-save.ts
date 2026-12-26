/**
 * Persist company setup into the payroll store and shared entity-profile.json.
 */
import { fail } from '../core/errors.ts';
import { parseFrequency, parseName, parseState } from '../cli/payroll-validate.ts';
import { buildEntityProfile, saveEntityProfile, type EntityType } from '../profile/index.ts';
import { loadPayrollStore, savePayrollStore } from '../remittance/store.ts';
import type { PayrollStoreSnapshot } from '../remittance/types.ts';
import type { VaultKeyOptions } from '../storage/vault-key.ts';
import { formField } from './http-util.ts';

const ENTITY_TYPES: ReadonlySet<string> = new Set([
  'sole_proprietorship', 'partnership', 'llc', 'corporation', 's_corporation', 'nonprofit',
]);
const BASES: ReadonlySet<string> = new Set(['cash', 'accrual']);
const MIN_ACCOUNT_DIGITS = 4;
const MAX_ACCOUNT_DIGITS = 17;

function parseEntityType(raw: string): EntityType {
  if (!ENTITY_TYPES.has(raw)) fail('INVALID_INPUT', 'Entity type is invalid.');
  return raw as EntityType;
}

function parseBasis(raw: string): 'cash' | 'accrual' {
  if (!BASES.has(raw)) fail('INVALID_INPUT', 'Accounting basis must be cash or accrual.');
  return raw as 'cash' | 'accrual';
}

function parsePayMethod(raw: string): 'direct_deposit' | 'check' {
  if (raw === 'direct_deposit' || raw === 'check') return raw;
  fail('INVALID_INPUT', 'Default pay method must be direct_deposit or check.');
}

function optionalRouting(raw: string, existing: string | undefined): string | undefined {
  if (raw.length === 0) return existing;
  const cleaned = raw.replaceAll(/\D/g, '');
  if (cleaned.length !== 9) fail('INVALID_INPUT', 'Routing number must be 9 digits.');
  return cleaned;
}

function optionalAccount(raw: string, existing: string | undefined): string | undefined {
  if (raw.length === 0) return existing;
  const cleaned = raw.replaceAll(/\D/g, '');
  if (cleaned.length < MIN_ACCOUNT_DIGITS || cleaned.length > MAX_ACCOUNT_DIGITS) {
    fail('INVALID_INPUT', 'Account number is invalid.');
  }
  return cleaned;
}

function parseCheckNumber(raw: string, existing: number | undefined): number | undefined {
  if (raw.length === 0) return existing;
  if (!/^\d{1,9}$/.test(raw)) fail('INVALID_INPUT', 'Next check number must be a positive integer.');
  const value = Number(raw);
  if (value < 1) fail('INVALID_INPUT', 'Next check number must be a positive integer.');
  return value;
}

function optionalEin(raw: string, existing: string | undefined): string {
  if (raw.length === 0) return existing ?? '';
  const digits = raw.replaceAll(/\D/g, '');
  if (digits.length !== 9) fail('INVALID_INPUT', 'EIN must be 9 digits.');
  return digits;
}

/** Saves company setup from a UI form into the store and shared profile. */
export function saveCompanySetup(options: {
  payrollDataDir: string;
  workspaceRoot: string;
  form: ReadonlyMap<string, string>;
  vault: VaultKeyOptions;
}): PayrollStoreSnapshot {
  const snap = loadPayrollStore(options.payrollDataDir, options.vault);
  const legalName = parseName(formField(options.form, 'legalName'), 'Legal name');
  const ein = optionalEin(formField(options.form, 'ein'), snap.ein);
  const routing = optionalRouting(formField(options.form, 'bankRoutingNumber'), snap.bankRoutingNumber);
  const account = optionalAccount(formField(options.form, 'bankAccountNumber'), snap.bankAccountNumber);
  const nextCheck = parseCheckNumber(formField(options.form, 'nextCheckNumber'), snap.nextCheckNumber);
  const profile = buildEntityProfile({
    legalName,
    dba: formField(options.form, 'dba'),
    ein,
    entityType: parseEntityType(formField(options.form, 'entityType')),
    fiscalYearEnd: formField(options.form, 'fiscalYearEnd') || '12-31',
    accountingBasis: parseBasis(formField(options.form, 'accountingBasis') || 'cash'),
    state: formField(options.form, 'state').length === 0 ? '' : parseState(formField(options.form, 'state')),
    parish: formField(options.form, 'parish'),
    address: formField(options.form, 'address'),
    industry: formField(options.form, 'industry'),
  });
  saveEntityProfile(options.workspaceRoot, profile);
  const next = mergeCompanySnapshot(snap, profile, options.form, { ein, routing, account, nextCheck });
  savePayrollStore(options.payrollDataDir, next, options.vault);
  return next;
}

function mergeCompanySnapshot(
  snap: PayrollStoreSnapshot,
  profile: { dba: string; entityType: string; state: string },
  form: ReadonlyMap<string, string>,
  bank: { ein: string; routing: string | undefined; account: string | undefined; nextCheck: number | undefined },
): PayrollStoreSnapshot {
  return {
    ...snap,
    companyName: profileLegalName(form),
    dba: profile.dba,
    entityType: profile.entityType,
    ...(profile.state.length > 0 ? { stateCode: parseState(profile.state) } : {}),
    payFrequency: parseFrequency(formField(form, 'payFrequency')),
    defaultPayMethod: parsePayMethod(formField(form, 'defaultPayMethod')),
    ...(bank.ein.length > 0 ? { ein: bank.ein } : {}),
    ...(bank.routing !== undefined ? { bankRoutingNumber: bank.routing } : {}),
    ...(bank.account !== undefined ? { bankAccountNumber: bank.account } : {}),
    bankAccountType: formField(form, 'bankAccountType') === 'savings' ? 'savings' : 'checking',
    ...(bank.nextCheck !== undefined ? { nextCheckNumber: bank.nextCheck } : {}),
  };
}

function profileLegalName(form: ReadonlyMap<string, string>): string {
  return parseName(formField(form, 'legalName'), 'Legal name');
}
