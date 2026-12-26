/**
 * Strict fail-closed input validators for the spay employee / run CLI commands (FM-026, FM-029).
 */
import { fail } from '../core/errors.ts';
import { getStateTaxRule } from '../tax-tables/states.ts';
import type { FilingStatus, PayFrequency, StateCode } from '../tax-tables/types.ts';
import type { PayType } from '../engine/types.ts';

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const LAST4_PATTERN = /^\d{4}$/;
const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const NON_NEGATIVE_INT_PATTERN = /^\d{1,15}$/;
const DECIMAL_PATTERN = /^\d{1,4}(\.\d{1,2})?$/;
const UNSAFE_TEXT = /[\p{Cc}\u200b-\u200f\u202a-\u202e\u2066-\u2069]/u;
const MAX_NAME_LENGTH = 120;
const MAX_HOURS = 1000;
const RESERVED_IDS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);

const PAY_TYPES: ReadonlySet<string> = new Set<PayType>(['salary', 'hourly']);
const FREQUENCIES: ReadonlySet<string> = new Set<PayFrequency>(['weekly', 'biweekly', 'semimonthly', 'monthly']);
const FILING_STATUSES: ReadonlySet<string> = new Set<FilingStatus>([
  'single', 'married', 'head_of_household', 'married_filing_separately',
]);

/** Validates a record identifier (employee id, run id, period key). */
export function parseId(raw: string, label: string): string {
  const value = raw.trim();
  if (!ID_PATTERN.test(value) || RESERVED_IDS.has(value)) {
    fail('INVALID_INPUT', `${label} must be 1-64 characters of letters, digits, '.', '_' or '-' and start alphanumeric.`);
  }
  return value;
}

/** Validates a human-readable name with no control or bidi characters (FM-012). */
export function parseName(raw: string, label: string): string {
  const value = raw.trim();
  if (value.length === 0 || value.length > MAX_NAME_LENGTH || UNSAFE_TEXT.test(value)) {
    fail('INVALID_INPUT', `${label} must be 1-${MAX_NAME_LENGTH} printable characters.`);
  }
  return value;
}

/** Validates the last four SSN digits. */
export function parseLast4(raw: string): string {
  if (!LAST4_PATTERN.test(raw)) fail('INVALID_INPUT', '--ssn-last4 must be exactly 4 digits.');
  return raw;
}

function parseEnum(raw: string, allowed: ReadonlySet<string>, label: string): string {
  if (!allowed.has(raw)) fail('INVALID_INPUT', `${label} must be one of: ${[...allowed].join('|')}.`);
  return raw;
}

/** Validates --pay-type. */
export function parsePayType(raw: string): PayType {
  return parseEnum(raw, PAY_TYPES, '--pay-type') as PayType;
}

/** Validates --frequency. */
export function parseFrequency(raw: string): PayFrequency {
  return parseEnum(raw, FREQUENCIES, '--frequency') as PayFrequency;
}

/** Validates --filing-status. */
export function parseFilingStatus(raw: string): FilingStatus {
  return parseEnum(raw, FILING_STATUSES, '--filing-status') as FilingStatus;
}

const LA_L4_CODES: ReadonlySet<string> = new Set(['0', '1', '2']);

/** Validates --state-allowances as a non-negative integer. */
export function parseStateAllowances(raw: string): number {
  return parseCents(raw, '--state-allowances');
}

/** Validates Louisiana L-4 Block A standard-deduction code 0, 1, or 2. */
export function parseLaL4Code(raw: string): '0' | '1' | '2' {
  const value = raw.trim();
  if (!LA_L4_CODES.has(value)) fail('INVALID_INPUT', '--la-l4-code must be 0, 1, or 2.');
  return value as '0' | '1' | '2';
}

/** Validates --state against the 50 states + DC + VI registry. */
export function parseState(raw: string): StateCode {
  return getStateTaxRule(raw).code;
}

/** Validates a non-negative safe-integer cent amount given as decimal digits. */
export function parseCents(raw: string, label: string): number {
  if (!NON_NEGATIVE_INT_PATTERN.test(raw)) {
    fail('INVALID_INPUT', `${label} must be a non-negative integer number of cents.`);
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value)) fail('INVALID_INPUT', `${label} is too large.`);
  return value;
}

/** Validates a positive cent amount (pay rates must be > 0). */
export function parsePositiveCents(raw: string, label: string): number {
  const value = parseCents(raw, label);
  if (value === 0) fail('INVALID_INPUT', `${label} must be greater than zero.`);
  return value;
}

/** Validates an SUTA rate in parts-per-million (0..1_000_000). */
export function parseRatePpm(raw: string, label: string): number {
  const value = parseCents(raw, label);
  const MAX_PPM = 1_000_000;
  if (value > MAX_PPM) fail('INVALID_INPUT', `${label} must be between 0 and ${MAX_PPM}.`);
  return value;
}

/** Validates decimal hours in [0, 1000] with at most 2 decimals. */
export function parseHours(raw: string, label: string): number {
  if (!/^\d+(\.\d{1,2})?$/.test(raw)) {
    fail('INVALID_INPUT', `${label} must be a non-negative number of hours.`);
  }
  const value = Number(raw);
  if (!DECIMAL_PATTERN.test(raw) || !Number.isFinite(value) || value > MAX_HOURS) {
    fail('INVALID_INPUT', `${label} must be between 0 and ${MAX_HOURS} hours.`);
  }
  return value;
}

/** Validates a real calendar date in YYYY-MM-DD form and returns it unchanged. */
export function parseIsoDate(raw: string, label: string): string {
  const match = ISO_DATE_PATTERN.exec(raw);
  if (!match) fail('INVALID_INPUT', `${label} must be a date in YYYY-MM-DD form.`);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  const roundTrips =
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  if (!roundTrips) fail('INVALID_INPUT', `${label} is not a real calendar date: ${raw}`);
  return raw;
}

/** Splits a repeatable `<employeeId>=<value>` flag value. */
export function parseAssignment(raw: string, label: string): { readonly id: string; readonly value: string } {
  const eq = raw.indexOf('=');
  if (eq <= 0 || eq === raw.length - 1) fail('INVALID_INPUT', `${label} must be <employeeId>=<value>.`);
  return { id: parseId(raw.slice(0, eq), `${label} employee id`), value: raw.slice(eq + 1) };
}
