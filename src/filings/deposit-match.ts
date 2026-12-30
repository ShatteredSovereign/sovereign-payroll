/**
 * Matches recorded portal deposits to Form 941 and Form 940 line 13.
 * Users pick a quarter or year in the UI; stored period keys stay internal.
 */
import { sumCents } from '../core/money.ts';
import type { RemittanceRecord } from '../remittance/types.ts';

function normalized(key: string): string {
  return key.trim().toUpperCase().replaceAll(/\s+/g, '');
}

function quarterOfMonth(month: number): 1 | 2 | 3 | 4 | null {
  if (month < 1 || month > 12) return null;
  return Math.ceil(month / 3) as 1 | 2 | 3 | 4;
}

/** True when a stored period key belongs to the Form 941 quarter. */
export function matches941Period(periodKey: string, taxYear: number, quarter: 1 | 2 | 3 | 4): boolean {
  const key = normalized(periodKey);
  const year = String(taxYear);
  if (key === `${year}-Q${quarter}` || key === `${year}Q${quarter}` || key === `Q${quarter}`) return true;
  const month = /^(\d{4})-(\d{2})$/.exec(key);
  if (month === null || month[1] !== year) return false;
  return quarterOfMonth(Number(month[2])) === quarter;
}

/** True when a stored period key belongs to the Form 940 tax year. */
export function matches940Period(periodKey: string, taxYear: number): boolean {
  const key = normalized(periodKey);
  const year = String(taxYear);
  return key === year || key.startsWith(`${year}-`) || key.startsWith(`${year}Q`);
}

/** Sum of Form 941 deposits recorded for the quarter. */
export function form941DepositsCents(
  rows: readonly RemittanceRecord[],
  taxYear: number,
  quarter: 1 | 2 | 3 | 4,
): number {
  return sumCents(rows.filter((r) => r.kind === 'FEDERAL_941' && matches941Period(r.periodKey, taxYear, quarter))
    .map((r) => r.paidAmountCents));
}

/** Sum of Form 940 deposits recorded for the tax year. */
export function form940DepositsCents(rows: readonly RemittanceRecord[], taxYear: number): number {
  return sumCents(rows.filter((r) => r.kind === 'FEDERAL_940' && matches940Period(r.periodKey, taxYear))
    .map((r) => r.paidAmountCents));
}

/** Internal period key written by the remittance form. */
export function periodKeyForDeposit(kind: RemittanceRecord['kind'], taxYear: number, quarter: 1 | 2 | 3 | 4): string {
  if (kind === 'FEDERAL_941') return `${taxYear}-Q${quarter}`;
  if (kind === 'FEDERAL_940') return String(taxYear);
  return `${taxYear}-Q${quarter}`;
}
