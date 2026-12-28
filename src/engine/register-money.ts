/**
 * Integer-cent parsers for historical payroll register amounts.
 * Dollar strings use integer arithmetic only (no floating-point totals).
 */
import { fail } from '../core/errors.ts';
import { assertNonNegativeCents } from '../core/money.ts';

const CENTS_INT = /^\d{1,15}$/;
const DOLLAR_PATTERN = /^\d{1,12}(\.\d{1,2})?$/;
const CENTS_PER_DOLLAR = 100;

/** Scalar cell from a CSV or JSON historical register row. */
export type RegisterCell = string | number | boolean | null | undefined;

/** Parsed historical register row (CSV object or JSON stub). */
export interface RegisterRow {
  readonly [field: string]: RegisterCell;
}

/** Parses a non-negative integer cent amount. */
function parseRegisterCents(raw: string, label: string): number {
  if (!CENTS_INT.test(raw)) fail('INVALID_INPUT', `${label} must be a non-negative integer number of cents.`);
  return assertNonNegativeCents(Number(raw), label);
}

/** Parses a dollar amount (`10560` or `10560.00`) into integer cents. */
function parseRegisterDollars(raw: string, label: string): number {
  const trimmed = raw.trim();
  if (!DOLLAR_PATTERN.test(trimmed)) fail('INVALID_INPUT', `${label} must be a dollar amount.`);
  const [whole, frac = ''] = trimmed.split('.');
  const cents = Number(whole) * CENTS_PER_DOLLAR + Number((frac + '00').slice(0, 2));
  return assertNonNegativeCents(cents, label);
}

function asText(value: RegisterCell, label: string): string {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) fail('INVALID_INPUT', `${label} must be a finite amount.`);
    return String(value);
  }
  if (typeof value === 'string') return value.trim();
  fail('INVALID_INPUT', `${label} is required.`);
}

/** Reads either `<name>Cents` or a dollar field `<name>` from a register row. */
export function readRegisterAmount(
  row: RegisterRow,
  dollarName: string,
  required: boolean,
): number | undefined {
  const centsKey = `${dollarName}Cents`;
  const hasCents = row[centsKey] !== undefined && row[centsKey] !== '';
  const hasDollars = row[dollarName] !== undefined && row[dollarName] !== '';
  if (hasCents && hasDollars) fail('INVALID_INPUT', `Provide either ${centsKey} or ${dollarName}, not both.`);
  if (hasCents) return parseRegisterCents(asText(row[centsKey], centsKey), centsKey);
  if (hasDollars) return parseRegisterDollars(asText(row[dollarName], dollarName), dollarName);
  if (required) fail('INVALID_INPUT', `Missing required amount: ${centsKey} or ${dollarName}.`);
  return undefined;
}
