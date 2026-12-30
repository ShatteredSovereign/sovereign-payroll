/**
 * Fail-closed filing identity: never invent employer or employee facts.
 * Missing required fields are listed in plain language for Company Setup / Employee Setup.
 */
import { fail } from '../core/errors.ts';
import type { EmployeeRecord } from '../engine/types.ts';
import type { PayrollStoreSnapshot } from '../remittance/types.ts';
import type { Efw2Employer } from './efw2-types.ts';

function present(value: string | undefined): value is string {
  return value !== undefined && value.trim().length > 0;
}

function missing(fields: readonly string[]): never {
  fail('INVALID_INPUT', `Fill in ${fields.join(', ')} before creating this filing.`);
}

function requireFields(pairs: readonly (readonly [string, string | undefined])[]): void {
  const gaps = pairs.filter(([, value]) => !present(value)).map(([label]) => label);
  if (gaps.length > 0) missing(gaps);
}

function einDigits(snap: PayrollStoreSnapshot): string | undefined {
  const ein = (snap.ein ?? '').replaceAll(/\D/g, '');
  return ein.length === 9 ? ein : undefined;
}

function textOrEmpty(value: string | undefined): string {
  return value ?? '';
}

function employerRecord(snap: PayrollStoreSnapshot, ein: string): Efw2Employer {
  const base: Efw2Employer = {
    ein,
    legalName: snap.companyName,
    streetAddress: textOrEmpty(snap.streetAddress),
    city: textOrEmpty(snap.city),
    stateCode: textOrEmpty(snap.stateCode),
    zipCode: textOrEmpty(snap.zipCode),
    contactName: textOrEmpty(snap.contactName),
    contactEmail: textOrEmpty(snap.contactEmail),
    userId: textOrEmpty(snap.ssaUserId),
  };
  return {
    ...base,
    ...(present(snap.contactPhone) ? { contactPhone: snap.contactPhone } : {}),
    ...(present(snap.stateWithholdingAccountNumber)
      ? { stateEmployerAccountNumber: snap.stateWithholdingAccountNumber }
      : {}),
  };
}

/** Employer identity required for SSA / state EFW2 files. */
export function requireEfw2Employer(snap: PayrollStoreSnapshot): Efw2Employer {
  const ein = einDigits(snap);
  requireFields([
    ['Company Setup: 9-digit EIN', ein],
    ['Company Setup: legal name', snap.companyName],
    ['Company Setup: street address', snap.streetAddress],
    ['Company Setup: city', snap.city],
    ['Company Setup: state', snap.stateCode],
    ['Company Setup: ZIP code', snap.zipCode],
    ['Company Setup: contact name', snap.contactName],
    ['Company Setup: contact email', snap.contactEmail],
    ['Company Setup: SSA user ID', snap.ssaUserId],
  ]);
  return employerRecord(snap, ein ?? '');
}

/** Employee address required on W-2 copies and EFW2 RS records. */
export function requireEmployeeAddress(emp: EmployeeRecord | undefined, name: string): {
  streetAddress: string; city: string; zipCode: string;
} {
  const streetAddress = emp?.streetAddress;
  const city = emp?.city;
  const zipCode = emp?.zipCode;
  requireFields([
    [`Employee Setup for ${name}: street address`, streetAddress],
    [`Employee Setup for ${name}: city`, city],
    [`Employee Setup for ${name}: ZIP code`, zipCode],
  ]);
  return { streetAddress: streetAddress ?? '', city: city ?? '', zipCode: zipCode ?? '' };
}

/** State unemployment account required for ICESA / LAWATS wage files. */
export function requireStateUiAccount(snap: PayrollStoreSnapshot, override: string | undefined): string {
  const account = present(override) ? override.trim() : (snap.stateUiAccountNumber ?? '').trim();
  if (account.length === 0) {
    missing(['Company Setup: state unemployment account number']);
  }
  return account;
}

/** Submitter email required for LAWATS. */
export function requireSubmitterEmail(snap: PayrollStoreSnapshot): string {
  if (!present(snap.contactEmail)) missing(['Company Setup: contact email']);
  return snap.contactEmail;
}

/** Printable federal forms need the employer name, EIN, and address. */
export function requireFormEmployer(snap: PayrollStoreSnapshot): void {
  const ein = (snap.ein ?? '').replaceAll(/\D/g, '');
  requireFields([
    ['Company Setup: 9-digit EIN', ein.length === 9 ? ein : undefined],
    ['Company Setup: legal name', snap.companyName],
    ['Company Setup: street address', snap.streetAddress],
    ['Company Setup: city', snap.city],
    ['Company Setup: state', snap.stateCode],
    ['Company Setup: ZIP code', snap.zipCode],
  ]);
}
