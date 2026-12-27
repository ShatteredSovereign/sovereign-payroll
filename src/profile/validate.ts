/**
 * Fail-closed validation for sovereign.entity-profile.v1 documents.
 */
import { fail } from '../core/errors.ts';
import { addressStateOf, addressTextOf, parseProfileAddress } from './address.ts';
import { parseAccountingMethod, parseFiscalYearEnd, parseProfileState, parseUpdatedAt } from './calendar.ts';
import { parseProfileEin } from './ein.ts';
import { parseEntityType } from './entity-type.ts';
import { optionalInt, optionalString, pickAliasedString, readSchemaVersion } from './fields.ts';
import { parseStateRegistrations } from './registrations.ts';
import { asProfileRecord, cloneProfileRecord, walkForbiddenKeys } from './safety.ts';
import { ENTITY_PROFILE_SCHEMA, type EntityProfile } from './types.ts';

const MAX_NAME = 200;
const MAX_ID = 80;
const MAX_SHORT = 80;
const TAX_YEAR_MIN = 1900;
const TAX_YEAR_MAX = 2100;

function optionalId(rec: Record<string, unknown>, key: string): string {
  return optionalString(rec, key, MAX_ID) ?? '';
}

function optionalEin(rec: Record<string, unknown>, key: string): string {
  const raw = optionalString(rec, key, 10);
  if (raw === undefined) return '';
  return parseProfileEin(raw, key);
}

function readLegalName(rec: Record<string, unknown>): string {
  const name = pickAliasedString(rec, 'legalName', 'entityName', MAX_NAME);
  if (name === undefined || name.length === 0) {
    fail('INVALID_INPUT', 'entity-profile.json legalName is required.');
  }
  return name;
}

function readEntityTypeRaw(rec: Record<string, unknown>): string {
  return optionalString(rec, 'entityType', MAX_SHORT) ?? '';
}

/** Validates an unknown JSON value as a sovereign.entity-profile.v1 document. */
export function parseEntityProfile(value: unknown): EntityProfile {
  const rec = asProfileRecord(value);
  walkForbiddenKeys(rec);
  readSchemaVersion(rec, ENTITY_PROFILE_SCHEMA);
  const address = parseProfileAddress(rec['address']);
  const entityTypeRaw = readEntityTypeRaw(rec);
  const dbaName = pickAliasedString(rec, 'dbaName', 'dba', MAX_NAME) ?? '';
  const accountingMethod = parseAccountingMethod(rec);
  return {
    schemaVersion: ENTITY_PROFILE_SCHEMA,
    legalName: readLegalName(rec),
    dbaName,
    dba: dbaName,
    companyId: optionalId(rec, 'companyId'),
    clientId: optionalId(rec, 'clientId'),
    ein: optionalEin(rec, 'ein'),
    tin: optionalEin(rec, 'tin'),
    entityType: parseEntityType(entityTypeRaw),
    entityTypeRaw,
    fiscalYearEnd: parseFiscalYearEnd(rec),
    accountingMethod,
    accountingBasis: accountingMethod,
    state: parseProfileState(rec, addressStateOf(address)),
    parish: optionalString(rec, 'parish', MAX_SHORT) ?? '',
    address,
    addressText: addressTextOf(address),
    industry: optionalString(rec, 'industry', MAX_SHORT) ?? '',
    taxYear: optionalInt(rec, 'taxYear', TAX_YEAR_MIN, TAX_YEAR_MAX),
    stateRegistrations: parseStateRegistrations(rec),
    updatedAt: parseUpdatedAt(rec),
    disk: cloneProfileRecord(rec),
  };
}

/** Builds a validated profile from form fields, stamping updatedAt. */
export function buildEntityProfile(
  input: unknown,
): EntityProfile {
  const rec = asProfileRecord(input);
  return parseEntityProfile({
    ...rec,
    schemaVersion: ENTITY_PROFILE_SCHEMA,
    updatedAt: new Date().toISOString(),
  });
}
