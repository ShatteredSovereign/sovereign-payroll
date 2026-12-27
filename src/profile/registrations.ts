/**
 * State registration rows and payrollAccountIds / stateTaxIds map aliases.
 */
import { fail } from '../core/errors.ts';
import { parseUsState } from './address.ts';
import { optionalString, requiredString } from './fields.ts';
import { asProfileRecord, isRecord, walkForbiddenKeys } from './safety.ts';
import type { StateRegistration } from './types.ts';

const MAX_ROWS = 64;
const MAX_ACCOUNT = 64;
const MAX_TYPE = 40;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function accountNumberOf(rec: Record<string, unknown>, index: number): string {
  const primary = optionalString(rec, 'accountNumber', MAX_ACCOUNT);
  const alias = optionalString(rec, 'registrationId', MAX_ACCOUNT);
  if (primary !== undefined && alias !== undefined && primary !== alias) {
    fail('INVALID_INPUT', `entity-profile.json stateRegistrations[${index}] accountNumber and registrationId must match.`);
  }
  const value = primary ?? alias ?? '';
  if (value.length === 0) {
    fail('INVALID_INPUT', `entity-profile.json stateRegistrations[${index}].accountNumber is required.`);
  }
  return value;
}

function parseRow(value: unknown, index: number): StateRegistration {
  if (!isRecord(value)) fail('INVALID_INPUT', `entity-profile.json stateRegistrations[${index}] must be an object.`);
  walkForbiddenKeys(value);
  const state = parseUsState(requiredString(value, 'state', 2), `stateRegistrations[${index}].state`);
  const accountType = optionalString(value, 'accountType', MAX_TYPE) ?? 'state';
  const effectiveDate = optionalString(value, 'effectiveDate', 10);
  if (effectiveDate !== undefined && effectiveDate.length > 0 && !ISO_DATE.test(effectiveDate)) {
    fail('INVALID_INPUT', `entity-profile.json stateRegistrations[${index}].effectiveDate must be YYYY-MM-DD.`);
  }
  return {
    state,
    accountType,
    accountNumber: accountNumberOf(value, index),
    ...(effectiveDate !== undefined && effectiveDate.length > 0 ? { effectiveDate } : {}),
  };
}

function parseArray(raw: unknown): StateRegistration[] {
  if (!Array.isArray(raw)) fail('INVALID_INPUT', 'entity-profile.json stateRegistrations must be an array.');
  if (raw.length > MAX_ROWS) fail('INVALID_INPUT', 'entity-profile.json stateRegistrations exceeds 64 entries.');
  return raw.map((item, index) => parseRow(item, index));
}

function parseMap(raw: unknown, label: string, accountType: string): StateRegistration[] {
  if (raw === undefined || raw === null) return [];
  if (!isRecord(raw)) fail('INVALID_INPUT', `entity-profile.json ${label} must be an object.`);
  walkForbiddenKeys(raw);
  const rows: StateRegistration[] = [];
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value !== 'string') fail('INVALID_INPUT', `entity-profile.json ${label}.${key} must be a string.`);
    const state = parseUsState(key.slice(0, 2), `${label}.${key}`);
    rows.push({ state, accountType, accountNumber: value.trim() });
  }
  return rows;
}

/** Reads stateRegistrations, falling back to stateTaxIds / payrollAccountIds maps. */
export function parseStateRegistrations(value: unknown): readonly StateRegistration[] {
  const rec = asProfileRecord(value);
  if (rec['stateRegistrations'] !== undefined && rec['stateRegistrations'] !== null) {
    return parseArray(rec['stateRegistrations']);
  }
  return [
    ...parseMap(rec['stateTaxIds'], 'stateTaxIds', 'stateTax'),
    ...parseMap(rec['payrollAccountIds'], 'payrollAccountIds', 'payroll'),
  ];
}

const BLOCKED_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);

function writeMaskedAccount(out: Record<string, string>, key: string, value: string): void {
  if (BLOCKED_KEYS.has(key)) return;
  Object.defineProperty(out, key, {
    value,
    enumerable: true,
    configurable: true,
    writable: true,
  });
}

/** Masks every string value in a state-id map. */
export function maskAccountMap(raw: unknown, mask: (value: string) => string): Record<string, string> {
  if (!isRecord(raw)) return {};
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === 'string') writeMaskedAccount(out, key, mask(value));
  }
  return out;
}
