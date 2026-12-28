/**
 * Pay-period date invariants. Monthly payrolls may be paid before period end
 * (for example period 2026-01-01..2026-01-31 with payDate 2026-01-27).
 */
import { fail } from '../core/errors.ts';

const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

function assertIsoDate(value: string, label: string): void {
  const match = ISO_DATE_PATTERN.exec(value);
  if (!match) fail('INVALID_INPUT', `${label} must be a date in YYYY-MM-DD form.`);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  const roundTrips =
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  if (!roundTrips) fail('INVALID_INPUT', `${label} is not a real calendar date: ${value}`);
}

/** Rejects reversed periods and pay dates before the period starts. */
export function assertPayPeriodDates(periodStart: string, periodEnd: string, payDate: string): void {
  assertIsoDate(periodStart, 'periodStart');
  assertIsoDate(periodEnd, 'periodEnd');
  assertIsoDate(payDate, 'payDate');
  if (periodStart > periodEnd) fail('INVALID_INPUT', 'periodStart must be on or before periodEnd.');
  if (payDate < periodStart) fail('INVALID_INPUT', 'payDate must be on or after periodStart.');
}
