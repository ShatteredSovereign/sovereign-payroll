/**
 * Integer-cent money primitives and FM-016-safe RFC-4180 CSV formatting (FM-023, FM-029).
 * Every monetary amount is an integer number of US cents.
 */
import { fail } from './errors.ts';

/** Parts-per-million rate scale: 1_000_000 = 100.000%. */
export const RATE_SCALE_PPM = 1_000_000;
const CENTS_PER_DOLLAR = 100;
const CENTS_PAD_WIDTH = 2;
const HALF_DIVISOR = 2n;
const DANGEROUS_CSV_START = /^[\s]*[=+\-@\t\r]/;

/** Validates that a value is a safe integer cent amount. */
export function assertSafeCents(value: number, label: string): number {
  if (!Number.isSafeInteger(value)) {
    fail('INVALID_AMOUNT', `${label} must be a safe integer cent amount.`);
  }
  return value;
}

/** Validates that a cent amount is a non-negative safe integer. */
export function assertNonNegativeCents(value: number, label: string): number {
  assertSafeCents(value, label);
  if (value < 0) fail('INVALID_AMOUNT', `${label} must be non-negative.`);
  return value;
}

/** Validates a parts-per-million rate (0 to 1_000_000). */
export function assertRatePpm(ratePpm: number, label: string): number {
  if (!Number.isSafeInteger(ratePpm) || ratePpm < 0 || ratePpm > RATE_SCALE_PPM) {
    fail('INVALID_INPUT', `${label} must be an integer rate in [0, 1000000] ppm.`);
  }
  return ratePpm;
}

/** Computes round(cents * ratePpm / 1_000_000) using BigInt half-up rounding. */
export function applyRatePpm(cents: number, ratePpm: number): number {
  assertNonNegativeCents(cents, 'cents');
  assertRatePpm(ratePpm, 'ratePpm');
  const scale = BigInt(RATE_SCALE_PPM);
  const rounded = (BigInt(cents) * BigInt(ratePpm) + scale / HALF_DIVISOR) / scale;
  return assertSafeCents(Number(rounded), 'rate result');
}

/** Sums an array of safe integer cent values. */
export function sumCents(values: readonly number[]): number {
  let total = 0;
  for (const v of values) {
    assertSafeCents(v, 'sum element');
    total += v;
    assertSafeCents(total, 'running sum');
  }
  return total;
}

/** Formats integer cents as a fixed 2-decimal dollar string (e.g. 12345 -> "123.45"). */
export function formatCents(cents: number): string {
  assertSafeCents(cents, 'formatCents');
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  const dollars = Math.floor(abs / CENTS_PER_DOLLAR);
  const rem = String(abs % CENTS_PER_DOLLAR).padStart(CENTS_PAD_WIDTH, '0');
  return `${sign}${dollars}.${rem}`;
}

/** Formats integer cents with thousands separators (e.g. 200000 -> "2,000.00"). */
export function formatCentsGrouped(cents: number): string {
  const raw = formatCents(cents);
  const sign = raw.startsWith('-') ? '-' : '';
  const unsigned = sign === '-' ? raw.slice(1) : raw;
  const [dollars, frac] = unsigned.split('.');
  const grouped = (dollars ?? '0').replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${sign}${grouped}.${frac ?? '00'}`;
}

/** Computes capped taxable portion of current wages given YTD wages and cap. */
export function computeCappedWages(
  ytdBeforeCents: number,
  currentCents: number,
  capCents: number,
): number {
  assertNonNegativeCents(ytdBeforeCents, 'ytdBeforeCents');
  assertNonNegativeCents(currentCents, 'currentCents');
  assertNonNegativeCents(capCents, 'capCents');
  if (ytdBeforeCents >= capCents) return 0;
  return Math.min(currentCents, capCents - ytdBeforeCents);
}

/** Neutralizes spreadsheet formula-injection prefixes (FM-016) and escapes RFC-4180 CSV fields. */
export function escapeCsvCell(raw: string): string {
  const safe = DANGEROUS_CSV_START.test(raw) ? `'${raw}` : raw;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/** Encodes rows into a CRLF-delimited RFC-4180 CSV string with trailing newline. */
export function encodeCsv(rows: readonly (readonly string[])[]): string {
  return rows.map((row) => row.map(escapeCsvCell).join(',')).join('\r\n') + '\r\n';
}
