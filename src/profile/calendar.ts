/**
 * Fiscal year, accounting method, and state readers for entity-profile.json.
 */
import { fail } from '../core/errors.ts';
import { parseUsState } from './address.ts';
import { optionalString, pickAliasedString } from './fields.ts';
import { asProfileRecord } from './safety.ts';
import type { AccountingMethod } from './types.ts';

const FISCAL_MD = /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_TS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const METHODS: ReadonlySet<string> = new Set(['cash', 'accrual', 'hybrid']);
const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const;
const LEAP_YEAR_CENTURY = 400;
const LEAP_DAY = 29;

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function daysInMonth(month: number, year: number | undefined): number {
  if (month === 2 && year !== undefined && ((year % 4 === 0 && year % 100 !== 0) || year % LEAP_YEAR_CENTURY === 0)) {
    return LEAP_DAY;
  }
  return MONTH_DAYS[month - 1] ?? 0;
}

function previousMd(month: number, day: number, year: number | undefined): string {
  if (day > 1) return `${pad2(month)}-${pad2(day - 1)}`;
  const prevMonth = month === 1 ? 12 : month - 1;
  const prevYear = month === 1 && year !== undefined ? year - 1 : year;
  return `${pad2(prevMonth)}-${pad2(daysInMonth(prevMonth, prevYear))}`;
}

function fiscalEndFromStart(raw: string): string {
  if (FISCAL_MD.test(raw)) {
    const month = Number(raw.slice(0, 2));
    const day = Number(raw.slice(3, 5));
    return previousMd(month, day, undefined);
  }
  const match = ISO_DATE.exec(raw);
  if (match === null) fail('INVALID_INPUT', 'entity-profile.json fiscalYearStart must be MM-DD or YYYY-MM-DD.');
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (day < 1 || day > daysInMonth(month, year)) {
    fail('INVALID_INPUT', 'entity-profile.json fiscalYearStart must be a real calendar date.');
  }
  return previousMd(month, day, year);
}

function normalizeFiscalEnd(raw: string): string {
  if (FISCAL_MD.test(raw)) return raw;
  const match = ISO_DATE.exec(raw);
  if (match === null) fail('INVALID_INPUT', 'entity-profile.json fiscalYearEnd must be MM-DD or YYYY-MM-DD.');
  return `${match[2]}-${match[3]}`;
}

/** Reads fiscalYearEnd, defaulting to 12-31 and accepting fiscalYearStart. */
export function parseFiscalYearEnd(value: unknown): string {
  const rec = asProfileRecord(value);
  const end = optionalString(rec, 'fiscalYearEnd', 10);
  if (end !== undefined && end.length > 0) return normalizeFiscalEnd(end);
  const start = optionalString(rec, 'fiscalYearStart', 10);
  if (start !== undefined && start.length > 0) return fiscalEndFromStart(start);
  return '12-31';
}

/** Reads accountingMethod / accountingBasis, defaulting to accrual. */
export function parseAccountingMethod(value: unknown): AccountingMethod {
  const rec = asProfileRecord(value);
  const raw = pickAliasedString(rec, 'accountingMethod', 'accountingBasis', 16) ?? '';
  if (raw.length === 0) return 'accrual';
  const token = raw.toLowerCase();
  if (!METHODS.has(token)) {
    fail('INVALID_INPUT', 'entity-profile.json accountingMethod must be cash, accrual, or hybrid.');
  }
  return token as AccountingMethod;
}

/** Reads state, filingState, then address.state. */
export function parseProfileState(value: unknown, addressState: string): string {
  const rec = asProfileRecord(value);
  const raw = pickAliasedString(rec, 'state', 'filingState', 2) ?? '';
  if (raw.length > 0) return parseUsState(raw, 'state');
  return addressState;
}

/** Reads optional updatedAt. Absent values stay empty so round-trips do not invent a timestamp. */
export function parseUpdatedAt(value: unknown): string {
  const rec = asProfileRecord(value);
  const raw = optionalString(rec, 'updatedAt', 40) ?? '';
  if (raw.length === 0) return '';
  if (!ISO_TS.test(raw)) fail('INVALID_INPUT', 'entity-profile.json updatedAt must be an ISO-8601 UTC timestamp.');
  return raw;
}
