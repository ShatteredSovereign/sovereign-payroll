/**
 * Additive read-modify-write serialization for entity-profile.json.
 * Unknown keys stay untouched. entityType spelling is preserved unless edited.
 */
import { addressTextOf, parseProfileAddress } from './address.ts';
import { sameProfileEin } from './ein.ts';
import { sameEntityType } from './entity-type.ts';
import { cloneProfileRecord } from './safety.ts';
import { ENTITY_PROFILE_SCHEMA, type EntityProfile } from './types.ts';

function diskString(disk: Record<string, unknown>, key: string): string {
  const raw = disk[key];
  return typeof raw === 'string' ? raw : '';
}

function putIfChanged(disk: Record<string, unknown>, key: string, next: string, previous: string): void {
  if (disk[key] === undefined && (next.length === 0 || next === previous)) return;
  if (next === previous && disk[key] !== undefined) return;
  if (next.length === 0 && disk[key] === undefined) return;
  disk[key] = next;
}

function writeEin(disk: Record<string, unknown>, profile: EntityProfile, key: 'ein' | 'tin'): void {
  const previous = diskString(disk, key);
  const next = key === 'ein' ? profile.ein : profile.tin;
  if (sameProfileEin(previous, next) && previous.length > 0) return;
  if (next.length === 0 && previous.length === 0) return;
  if (next.length === 0) return;
  disk[key] = next;
}

function writeEntityType(disk: Record<string, unknown>, profile: EntityProfile): void {
  const previous = diskString(disk, 'entityType');
  if (sameEntityType(previous, profile.entityTypeRaw) && previous.length > 0) return;
  if (profile.entityTypeRaw.length === 0 && previous.length === 0) return;
  if (profile.entityTypeRaw.length === 0) return;
  disk['entityType'] = profile.entityType.length > 0 && previous.length === 0
    ? profile.entityType
    : profile.entityTypeRaw;
}

function sameDiskAddress(current: unknown, addressText: string): boolean {
  if (typeof current === 'string') return current.trim() === addressText;
  if (typeof current !== 'object' || current === null) return false;
  return addressTextOf(parseProfileAddress(current)) === addressText;
}

function writeAddress(disk: Record<string, unknown>, profile: EntityProfile): void {
  const current = disk['address'];
  if (current === undefined && profile.addressText.length === 0) return;
  if (sameDiskAddress(current, profile.addressText)) return;
  disk['address'] = profile.disk['address'] ?? profile.address;
}

function writeOptionalIds(disk: Record<string, unknown>, profile: EntityProfile): void {
  putIfChanged(disk, 'companyId', profile.companyId, diskString(disk, 'companyId').trim());
  putIfChanged(disk, 'clientId', profile.clientId, diskString(disk, 'clientId').trim());
}

function writeAliased(disk: Record<string, unknown>, canonical: string, alias: string, next: string): void {
  const previous = diskString(disk, canonical).trim() || diskString(disk, alias).trim();
  if (next === previous) return;
  if (next.length === 0 && previous.length === 0) return;
  disk[canonical] = next;
  if (disk[alias] !== undefined) disk[alias] = next;
}

function writeState(disk: Record<string, unknown>, profile: EntityProfile): void {
  const previous = diskString(disk, 'state').trim().toUpperCase() || diskString(disk, 'filingState').trim().toUpperCase();
  if (disk['state'] === undefined && disk['filingState'] === undefined && profile.disk['state'] === undefined) return;
  putIfChanged(disk, 'state', profile.state, previous);
}

function writeFiscalYearEnd(disk: Record<string, unknown>, profile: EntityProfile): void {
  const missingEnd = disk['fiscalYearEnd'] === undefined;
  if (missingEnd && (disk['fiscalYearStart'] !== undefined || profile.fiscalYearEnd === '12-31')) return;
  putIfChanged(disk, 'fiscalYearEnd', profile.fiscalYearEnd, diskString(disk, 'fiscalYearEnd'));
}

function writeAccounting(disk: Record<string, unknown>, profile: EntityProfile): void {
  if (disk['accountingMethod'] === undefined && disk['accountingBasis'] === undefined && profile.accountingMethod === 'accrual') {
    return;
  }
  writeAliased(disk, 'accountingMethod', 'accountingBasis', profile.accountingMethod);
}

function writePayrollExtras(disk: Record<string, unknown>, profile: EntityProfile): void {
  writeAliased(disk, 'dbaName', 'dba', profile.dbaName);
  putIfChanged(disk, 'parish', profile.parish, diskString(disk, 'parish').trim());
  putIfChanged(disk, 'industry', profile.industry, diskString(disk, 'industry').trim());
  writeState(disk, profile);
  writeFiscalYearEnd(disk, profile);
  writeAccounting(disk, profile);
}

/** Builds the on-disk document, preserving unknown keys and original spellings. */
export function serializeEntityProfile(
  profile: EntityProfile,
  existing: unknown,
): Record<string, unknown> {
  const disk = cloneProfileRecord(existing ?? profile.disk);
  disk['schemaVersion'] = ENTITY_PROFILE_SCHEMA;
  disk['legalName'] = profile.legalName;
  writeOptionalIds(disk, profile);
  writeEin(disk, profile, 'ein');
  writeEin(disk, profile, 'tin');
  writeEntityType(disk, profile);
  writeAddress(disk, profile);
  writePayrollExtras(disk, profile);
  if (profile.taxYear !== undefined) disk['taxYear'] = profile.taxYear;
  if (profile.updatedAt.length > 0) disk['updatedAt'] = profile.updatedAt;
  return disk;
}
