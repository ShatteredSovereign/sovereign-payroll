/**
 * Persist company setup into the payroll store and shared entity-profile.json.
 */
import { fail } from '../core/errors.ts';
import { parseFrequency, parseState } from '../cli/payroll-validate.ts';
import { parseEntityType } from '../profile/entity-type.ts';
import { loadEntityProfile, saveEntityProfile } from '../profile/store.ts';
import { parseEntityProfile } from '../profile/validate.ts';
import { ENTITY_PROFILE_SCHEMA, type EntityProfile } from '../profile/types.ts';
import { loadPayrollStore, savePayrollStore } from '../remittance/store.ts';
import type { PayrollStoreSnapshot } from '../remittance/types.ts';
import type { VaultKeyOptions } from '../storage/vault-key.ts';
import { formField } from './http-util.ts';

const BASES: ReadonlySet<string> = new Set(['cash', 'accrual', 'hybrid']);
const MIN_ACCOUNT_DIGITS = 4;
const MAX_ACCOUNT_DIGITS = 17;
const MAX_LEGAL_NAME = 200;
const UNSAFE_TEXT = /[\p{Cc}\u200b-\u200f\u202a-\u202e\u2066-\u2069]/u;

function parseCompanyName(raw: string): string {
  const value = raw.trim();
  if (value.length === 0 || value.length > MAX_LEGAL_NAME || UNSAFE_TEXT.test(value)) {
    fail('INVALID_INPUT', `Legal name must be 1-${MAX_LEGAL_NAME} printable characters.`);
  }
  return value;
}

function parseBasis(raw: string): 'cash' | 'accrual' | 'hybrid' {
  const token = raw.trim().toLowerCase();
  if (!BASES.has(token)) fail('INVALID_INPUT', 'Accounting method must be cash, accrual, or hybrid.');
  return token as 'cash' | 'accrual' | 'hybrid';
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

function diskAddressRecord(existing: EntityProfile): Record<string, unknown> | null {
  const raw = existing.disk['address'];
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  return raw as Record<string, unknown>;
}

function nextAddress(existing: EntityProfile | null, formAddress: string): unknown {
  if (existing === null || typeof existing.address !== 'object') return formAddress;
  const disk = diskAddressRecord(existing);
  if (formAddress === existing.addressText) return disk ?? existing.address;
  return { ...(disk ?? existing.address), line1: formAddress };
}

function nextEntityType(existing: EntityProfile | null, formType: string): string {
  const parsed = parseEntityType(formType);
  if (existing !== null && parsed === existing.entityType && existing.entityTypeRaw.length > 0) {
    return existing.entityTypeRaw;
  }
  return formType;
}

function buildCompanyProfile(existing: EntityProfile | null, form: ReadonlyMap<string, string>, ein: string): EntityProfile {
  const disk = existing === null ? {} : { ...existing.disk };
  return parseEntityProfile({
    ...disk,
    schemaVersion: ENTITY_PROFILE_SCHEMA,
    legalName: parseCompanyName(formField(form, 'legalName')),
    dbaName: formField(form, 'dba'),
    ein,
    entityType: nextEntityType(existing, formField(form, 'entityType')),
    fiscalYearEnd: formField(form, 'fiscalYearEnd') || '12-31',
    accountingMethod: parseBasis(formField(form, 'accountingBasis') || formField(form, 'accountingMethod') || 'accrual'),
    state: formField(form, 'state').length === 0 ? '' : parseState(formField(form, 'state')),
    parish: formField(form, 'parish'),
    address: nextAddress(existing, formField(form, 'address')),
    industry: formField(form, 'industry'),
    updatedAt: new Date().toISOString(),
  });
}

/** Saves company setup from a UI form into the store and shared profile. */
export function saveCompanySetup(options: {
  payrollDataDir: string;
  workspaceRoot: string;
  form: ReadonlyMap<string, string>;
  vault: VaultKeyOptions;
}): PayrollStoreSnapshot {
  const snap = loadPayrollStore(options.payrollDataDir, options.vault);
  const existing = loadEntityProfile(options.workspaceRoot);
  const ein = optionalEin(formField(options.form, 'ein'), snap.ein ?? existing?.ein);
  const routing = optionalRouting(formField(options.form, 'bankRoutingNumber'), snap.bankRoutingNumber);
  const account = optionalAccount(formField(options.form, 'bankAccountNumber'), snap.bankAccountNumber);
  const nextCheck = parseCheckNumber(formField(options.form, 'nextCheckNumber'), snap.nextCheckNumber);
  const profile = buildCompanyProfile(existing, options.form, ein);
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
    companyName: parseCompanyName(formField(form, 'legalName')),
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
