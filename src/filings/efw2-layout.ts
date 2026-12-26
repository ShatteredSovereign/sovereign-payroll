/**
 * SSA Pub 42-007 EFW2 512-byte record helpers. Positions are 1-indexed.
 * CPA REVIEW ITEM.
 */
import { fail } from '../core/errors.ts';
import { assertNonNegativeCents } from '../core/money.ts';

export const EFW2_LEN = 512;

/** SSA field widths and delivery-address offsets used by every EFW2 record. */
export const EFW2_W = {
  id: 2, ein: 9, ssn: 9, user: 8, flag: 1, soft: 2, name57: 57, addr: 22, state: 2,
  zip5: 5, zip4: 4, contact: 27, phone: 15, email: 40, first: 15, last: 20,
  money11: 11, money15: 15, year: 4, rtCount: 7, rfCount: 9, period: 6,
  cityOff: 22, stateOff: 44, zipOff: 46, zip4Off: 51,
} as const;

const RW_BLANK_MONEY = new Set([265, 342, 397]);
const RT_BLANK_MONEY = new Set([115, 220]);
const RU_BLANK_MONEY = new Set([130, 340]);
const NO_SKIP = new Set<number>();
const RW_MONEY_FIRST = 188;
const RW_MONEY_LAST = 474;
const RO_MONEY_A_FIRST = 12;
const RO_MONEY_A_LAST = 89;
const RO_MONEY_B_FIRST = 111;
const RO_MONEY_B_LAST = 243;
const RO_MONEY_C_FIRST = 275;
const RO_MONEY_C_LAST = 341;
const RO_TERRITORY_WAGES = 363;
const RO_TERRITORY_TAX = 374;
const RT_MONEY_FIRST = 10;
const RT_MONEY_LAST = 400;
const RU_MONEY_FIRST = 10;
const RU_MONEY_LAST = 475;

function rangeStarts(from: number, to: number, width: number, skip: ReadonlySet<number>): readonly number[] {
  const starts: number[] = [];
  for (let pos = from; pos <= to; pos += width) {
    if (!skip.has(pos)) starts.push(pos);
  }
  return starts;
}

/** 1-indexed money-field starts for RW/RO/RT/RU records, skipping SSA blank slots. */
export function moneyFieldStarts(kind: 'rw' | 'ro' | 'rt' | 'ru'): readonly number[] {
  if (kind === 'rw') return rangeStarts(RW_MONEY_FIRST, RW_MONEY_LAST, EFW2_W.money11, RW_BLANK_MONEY);
  if (kind === 'ro') {
    return [
      ...rangeStarts(RO_MONEY_A_FIRST, RO_MONEY_A_LAST, EFW2_W.money11, NO_SKIP),
      ...rangeStarts(RO_MONEY_B_FIRST, RO_MONEY_B_LAST, EFW2_W.money11, NO_SKIP),
      ...rangeStarts(RO_MONEY_C_FIRST, RO_MONEY_C_LAST, EFW2_W.money11, NO_SKIP),
      RO_TERRITORY_WAGES,
      RO_TERRITORY_TAX,
    ];
  }
  if (kind === 'rt') return rangeStarts(RT_MONEY_FIRST, RT_MONEY_LAST, EFW2_W.money15, RT_BLANK_MONEY);
  return rangeStarts(RU_MONEY_FIRST, RU_MONEY_LAST, EFW2_W.money15, RU_BLANK_MONEY);
}

const FIPS: ReadonlyMap<string, string> = new Map([
  ['AL', '01'], ['AK', '02'], ['AZ', '04'], ['AR', '05'], ['CA', '06'], ['CO', '08'], ['CT', '09'],
  ['DE', '10'], ['DC', '11'], ['FL', '12'], ['GA', '13'], ['HI', '15'], ['ID', '16'], ['IL', '17'],
  ['IN', '18'], ['IA', '19'], ['KS', '20'], ['KY', '21'], ['LA', '22'], ['ME', '23'], ['MD', '24'],
  ['MA', '25'], ['MI', '26'], ['MN', '27'], ['MS', '28'], ['MO', '29'], ['MT', '30'], ['NE', '31'],
  ['NV', '32'], ['NH', '33'], ['NJ', '34'], ['NM', '35'], ['NY', '36'], ['NC', '37'], ['ND', '38'],
  ['OH', '39'], ['OK', '40'], ['OR', '41'], ['PA', '42'], ['RI', '44'], ['SC', '45'], ['SD', '46'],
  ['TN', '47'], ['TX', '48'], ['UT', '49'], ['VT', '50'], ['VA', '51'], ['WA', '53'], ['WV', '54'],
  ['WI', '55'], ['WY', '56'], ['VI', '78'],
]);

/** Blank 512-character EFW2 record. */
export function blankRecord(): string[] {
  return Array.from({ length: EFW2_LEN }, () => ' ');
}

function writeField(rec: string[], start: number, width: number, text: string): void {
  for (let i = 0; i < width; i += 1) rec[start - 1 + i] = text[i] ?? ' ';
}

/** Writes a left-justified blank-filled uppercase field at a 1-indexed start position. */
export function putText(rec: string[], start: number, width: number, value: string): void {
  const cleaned = value.replaceAll(/[\r\n]/g, ' ').toUpperCase();
  writeField(rec, start, width, cleaned.slice(0, width).padEnd(width, ' '));
}

/** Writes a left-justified field that preserves email/internet case. */
export function putEmail(rec: string[], start: number, width: number, value: string): void {
  const cleaned = value.replaceAll(/[\r\n]/g, ' ');
  writeField(rec, start, width, cleaned.slice(0, width).padEnd(width, ' '));
}

/** Writes a left-justified blank-filled numeric phone field. */
export function putPhone(rec: string[], start: number, width: number, value: string): void {
  writeField(rec, start, width, value.replaceAll(/\D/g, '').slice(0, width).padEnd(width, ' '));
}

/** Writes a right-justified zero-filled numeric field. */
export function putDigits(rec: string[], start: number, width: number, value: string): void {
  writeField(rec, start, width, value.replaceAll(/\D/g, '').slice(-width).padStart(width, '0'));
}

/** Writes an integer-cent money field, right-justified and zero-filled. */
export function putCents(rec: string[], start: number, width: number, cents: number): void {
  assertNonNegativeCents(cents, 'EFW2 amount');
  putDigits(rec, start, width, String(cents));
}

/** Zero-fills a money field that SSA requires even when the amount is unused. */
export function zeroMoney(rec: string[], start: number, width: number): void {
  putCents(rec, start, width, 0);
}

/** Joins a character buffer into a 512-byte record. */
export function finishRecord(rec: readonly string[]): string {
  const line = rec.join('');
  if (line.length !== EFW2_LEN) fail('INVALID_INPUT', `EFW2 record length ${line.length} !== 512.`);
  return line;
}

/** Extracts a 1-indexed inclusive slice from a 512-byte record. */
export function slicePos(record: string, start: number, end: number): string {
  return record.slice(start - 1, end);
}

/** Looks up the SSA FIPS numeric state code used on RS records. */
export function fipsNumericCode(stateCode: string): string {
  const code = FIPS.get(stateCode.trim().toUpperCase());
  if (!code) fail('UNSUPPORTED_STATE', `No SSA FIPS numeric code for state ${stateCode}.`);
  return code;
}

const INVALID_EIN_PREFIX: ReadonlySet<string> = new Set([
  '00', '07', '08', '09', '17', '18', '19', '28', '29', '49', '69', '70', '78', '79', '89',
]);

/** Validates a 9-digit EIN and rejects SSA-invalid prefixes. */
export function cleanEin(raw: string, label: string): string {
  const digits = raw.replaceAll(/\D/g, '');
  if (digits.length !== 9) fail('INVALID_INPUT', `${label} must have exactly 9 digits.`);
  if (INVALID_EIN_PREFIX.has(digits.slice(0, 2))) {
    fail('INVALID_INPUT', `${label} has an invalid EIN prefix.`);
  }
  return digits;
}

/** Validates a 9-digit SSN; SSA allows zeros when no SSN is available. */
export function cleanSsn(raw: string): string {
  const digits = raw.replaceAll(/\D/g, '');
  if (digits.length !== 9) fail('INVALID_INPUT', 'Employee SSN must have exactly 9 digits.');
  if (digits !== '000000000' && (digits.startsWith('666') || digits.startsWith('9'))) {
    fail('INVALID_INPUT', 'Employee SSN may not begin with 666 or 9.');
  }
  return digits;
}

/** Splits a ZIP into 5-digit and optional 4-digit extension. */
export function splitZip(zip: string): { zip5: string; ext: string } {
  const digits = zip.replaceAll(/\D/g, '');
  return {
    zip5: digits.slice(0, EFW2_W.zip5).padEnd(EFW2_W.zip5, ' '),
    ext: digits.slice(EFW2_W.zip5, EFW2_W.zip5 + EFW2_W.zip4).padEnd(EFW2_W.zip4, ' '),
  };
}
