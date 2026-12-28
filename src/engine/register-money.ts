/**
 * Integer-cent parsers for historical payroll register amounts.
 * Dollar strings use integer arithmetic only (no floating-point totals).
 */
import { fail } from '../core/errors.ts';
import { assertNonNegativeCents } from '../core/money.ts';

const CENTS_INT = /^\d{1,15}$/;
const PLAIN_DOLLARS = /^\d{1,12}(\.\d{1,2})?$/;
const GROUPED_DOLLARS = /^\d{1,3}(,\d{3})+(\.\d{1,2})?$/;
const CENTS_PER_DOLLAR = 100;

/** Scalar cell from a CSV or JSON historical register row. */
export type RegisterCell = string | number | boolean | null | undefined;

/** Parsed historical register row (CSV object or JSON stub). */
export interface RegisterRow {
  readonly [field: string]: RegisterCell;
}

interface SignedMoneyText {
  readonly negative: boolean;
  readonly unsigned: string;
}

/** Parses a non-negative integer cent amount. */
function parseRegisterCents(raw: string, label: string): number {
  if (!CENTS_INT.test(raw)) {
    fail('INVALID_INPUT', `Malformed amount: ${JSON.stringify({ field: label, value: raw, reason: 'cents' })}`);
  }
  return assertNonNegativeCents(Number(raw), label);
}

function stripCurrencyDecorators(raw: string, label: string): SignedMoneyText {
  let text = raw.trim();
  let negative = false;
  if (text.startsWith('(') && text.endsWith(')')) {
    negative = true;
    text = text.slice(1, -1).trim();
  }
  if (text.startsWith('-')) {
    if (negative) fail('INVALID_INPUT', `Malformed amount: ${JSON.stringify({ field: label, value: raw })}`);
    negative = true;
    text = text.slice(1).trim();
  } else if (text.startsWith('+')) {
    text = text.slice(1).trim();
  }
  if (text.startsWith('$')) text = text.slice(1).trim();
  if (text.length === 0) fail('INVALID_INPUT', `Malformed amount: ${JSON.stringify({ field: label, value: raw })}`);
  return { negative, unsigned: text };
}

function dollarsToCents(unsigned: string, label: string, original: string): number {
  const grouped = GROUPED_DOLLARS.test(unsigned);
  const plain = PLAIN_DOLLARS.test(unsigned);
  if (!grouped && !plain) {
    fail('INVALID_INPUT', `Malformed amount: ${JSON.stringify({ field: label, value: original, reason: 'dollars' })}`);
  }
  const cleaned = unsigned.replaceAll(',', '');
  const [whole, frac = ''] = cleaned.split('.');
  const cents = Number(whole) * CENTS_PER_DOLLAR + Number((frac + '00').slice(0, 2));
  return assertNonNegativeCents(cents, label);
}

/** Parses a dollar amount, including `$1,234.56` and parenthesized negatives. */
function parseRegisterDollars(raw: string, label: string): number {
  const signed = stripCurrencyDecorators(raw, label);
  const cents = dollarsToCents(signed.unsigned, label, raw);
  if (signed.negative) {
    fail('INVALID_AMOUNT', `Malformed amount: ${JSON.stringify({ field: label, value: raw, reason: 'negative' })}`);
  }
  return cents;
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
