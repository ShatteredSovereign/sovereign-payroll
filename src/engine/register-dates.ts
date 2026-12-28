/**
 * Date normalization for historical payroll register rows.
 * Accepts ISO dates and common US payroll CSV forms, then fills missing period bounds.
 */
import { fail } from '../core/errors.ts';
import type { RegisterCell, RegisterRow } from './register-money.ts';

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_SLASH = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/;
const US_DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/;
const DATE_FIELDS: readonly string[] = ['payDate', 'periodStart', 'periodEnd'];

interface DateParts {
  readonly year: string;
  readonly month: string;
  readonly day: string;
}

function pad2(value: string): string {
  return value.padStart(2, '0');
}

function partsFromMatch(match: RegExpExecArray, order: 'iso' | 'us'): DateParts {
  if (order === 'iso') {
    return { year: match[1] ?? '', month: match[2] ?? '', day: match[3] ?? '' };
  }
  return { year: match[3] ?? '', month: match[1] ?? '', day: match[2] ?? '' };
}

function parseDateParts(raw: string): DateParts | undefined {
  const iso = ISO_DATE.exec(raw) ?? ISO_SLASH.exec(raw);
  if (iso) return partsFromMatch(iso, 'iso');
  const us = US_DATE.exec(raw);
  if (us) return partsFromMatch(us, 'us');
  return undefined;
}

function isoFromParts(parts: DateParts, label: string): string {
  const iso = `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}`;
  const year = Number(parts.year);
  const month = Number(parts.month);
  const day = Number(parts.day);
  const date = new Date(Date.UTC(year, month - 1, day));
  const roundTrips =
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  if (!roundTrips) fail('INVALID_INPUT', `${label} is not a real calendar date: ${iso}`);
  return iso;
}

function textDate(value: RegisterCell, label: string): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string' && typeof value !== 'number') {
    fail('INVALID_INPUT', `${label} must be a date string.`);
  }
  return String(value).trim();
}

function dateText(row: RegisterRow, key: string): string | undefined {
  const value = row[key];
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  return text.length === 0 ? undefined : text;
}

function missingDate(row: RegisterRow, key: string): boolean {
  return dateText(row, key) === undefined;
}

/** Normalizes a register date cell to YYYY-MM-DD. */
export function normalizeRegisterDate(raw: string, label: string): string {
  const parts = parseDateParts(raw);
  if (parts === undefined) fail('INVALID_INPUT', `${label} must be a date in YYYY-MM-DD or MM/DD/YYYY form.`);
  return isoFromParts(parts, label);
}

function withDate(row: Record<string, RegisterCell>, key: string): void {
  const raw = textDate(row[key], key);
  if (raw === undefined) return;
  row[key] = normalizeRegisterDate(raw, key);
}

function fillPayDate(row: Record<string, RegisterCell>): void {
  const periodEnd = dateText(row, 'periodEnd');
  if (missingDate(row, 'payDate') && periodEnd !== undefined) row['payDate'] = periodEnd;
}

function fillPeriodBounds(row: Record<string, RegisterCell>): void {
  const payDate = dateText(row, 'payDate');
  if (payDate === undefined) return;
  if (missingDate(row, 'periodStart')) row['periodStart'] = payDate;
  if (missingDate(row, 'periodEnd')) row['periodEnd'] = payDate;
}

function fillMissingDates(row: Record<string, RegisterCell>): void {
  fillPayDate(row);
  fillPeriodBounds(row);
}

/** Normalizes date fields on a canonical register row to YYYY-MM-DD. */
export function normalizeRegisterDates(row: RegisterRow): RegisterRow {
  const out: Record<string, RegisterCell> = { ...row };
  for (const field of DATE_FIELDS) withDate(out, field);
  return out;
}

/** Fills missing pay/period dates from the dates that are present. */
export function fillRegisterDates(row: RegisterRow): RegisterRow {
  const out: Record<string, RegisterCell> = { ...row };
  fillMissingDates(out);
  return out;
}
