/**
 * IRS due-date calendar: Saturday, Sunday, and District of Columbia legal holidays
 * roll forward to the next business day (IRC §7503; Pub 15 deposit rules).
 */
import { fail } from '../core/errors.ts';

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;
const JUNETEENTH_DAY = 19;
const CHRISTMAS_DAY = 25;

function utcDay(iso: string): Date {
  return new Date(`${iso}T00:00:00.000Z`);
}

function isoFromUtc(dt: Date): string {
  const month = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const day = String(dt.getUTCDate()).padStart(2, '0');
  return `${String(dt.getUTCFullYear())}-${month}-${day}`;
}

function nthWeekday(year: number, month: number, weekday: number, n: number): string {
  const first = new Date(Date.UTC(year, month - 1, 1));
  const offset = (weekday - first.getUTCDay() + 7) % 7;
  return isoFromUtc(new Date(Date.UTC(year, month - 1, 1 + offset + (n - 1) * 7)));
}

function lastWeekday(year: number, month: number, weekday: number): string {
  const last = new Date(Date.UTC(year, month, 0));
  const offset = (last.getUTCDay() - weekday + 7) % 7;
  return isoFromUtc(new Date(Date.UTC(year, month - 1, last.getUTCDate() - offset)));
}

function observedFixed(year: number, month: number, day: number): string {
  const dt = new Date(Date.UTC(year, month - 1, day));
  const dow = dt.getUTCDay();
  if (dow === 6) return isoFromUtc(new Date(dt.getTime() - MS_PER_DAY));
  if (dow === 0) return isoFromUtc(new Date(dt.getTime() + MS_PER_DAY));
  return isoFromUtc(dt);
}

function dcHolidays(year: number): ReadonlySet<string> {
  return new Set([
    observedFixed(year, 1, 1),
    nthWeekday(year, 1, 1, 3),
    nthWeekday(year, 2, 1, 3),
    lastWeekday(year, 5, 1),
    observedFixed(year, 6, JUNETEENTH_DAY),
    observedFixed(year, 7, 4),
    nthWeekday(year, 9, 1, 1),
    nthWeekday(year, 10, 1, 2),
    observedFixed(year, 11, 11),
    nthWeekday(year, 11, 4, 4),
    observedFixed(year, 12, CHRISTMAS_DAY),
  ]);
}

function requireIso(iso: string): string {
  if (!ISO_DATE.test(iso)) fail('INVALID_INPUT', 'Date must be YYYY-MM-DD.');
  return iso;
}

/** True when the ISO date is a Saturday, Sunday, or DC legal holiday. */
export function isIrsNonBusinessDay(iso: string): boolean {
  requireIso(iso);
  const dt = utcDay(iso);
  const dow = dt.getUTCDay();
  if (dow === 0 || dow === 6) return true;
  return dcHolidays(dt.getUTCFullYear()).has(iso);
}

/** Next IRS business day on or after the given date. */
export function nextIrsBusinessDay(iso: string): string {
  let cursor = requireIso(iso);
  for (let i = 0; i < 10; i += 1) {
    if (!isIrsNonBusinessDay(cursor)) return cursor;
    cursor = isoFromUtc(new Date(utcDay(cursor).getTime() + MS_PER_DAY));
  }
  fail('INVALID_INPUT', `Unable to find a business day after ${iso}.`);
}

/** Form 941 filing due date: last day of the month after the quarter, rolled forward. */
export function form941DueDate(taxYear: number, quarter: 1 | 2 | 3 | 4): string {
  const map: Record<1 | 2 | 3 | 4, string> = {
    1: `${taxYear}-04-30`,
    2: `${taxYear}-07-31`,
    3: `${taxYear}-10-31`,
    4: `${taxYear + 1}-01-31`,
  };
  return nextIrsBusinessDay(map[quarter]);
}

/** Form 940 filing due date: January 31 of the following year, rolled forward. */
export function form940DueDate(taxYear: number): string {
  return nextIrsBusinessDay(`${taxYear + 1}-01-31`);
}

