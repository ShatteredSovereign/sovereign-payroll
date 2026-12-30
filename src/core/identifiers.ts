/**
 * SSA SSN and ABA routing-number checks used by setup forms and filing exports.
 * CPA REVIEW ITEM.
 */
import { fail } from './errors.ts';

const NINE_DIGITS = /^\d{9}$/;
const ABA_PREFIX = /^(0[0-9]|1[0-2]|2[1-9]|3[0-2]|6[1-9]|7[0-2]|80)$/;

function digitsOnly(raw: string): string {
  return raw.replaceAll(/\D/g, '');
}

function allSameDigit(digits: string): boolean {
  return digits.length > 0 && digits.split('').every((ch) => ch === digits[0]);
}

/** True when the 9-digit value is an SSA-issuable SSN and not an obviously fake repeating number. */
export function isPlausibleSsn(raw: string): boolean {
  const digits = digitsOnly(raw);
  if (!NINE_DIGITS.test(digits) || allSameDigit(digits)) return false;
  const area = digits.slice(0, 3);
  const group = digits.slice(3, 5);
  const serial = digits.slice(5);
  if (area === '000' || area === '666' || area.startsWith('9')) return false;
  return group !== '00' && serial !== '0000';
}

/** Fail-closed SSN parse used by employee setup. */
export function parseSsnDigits(raw: string, label = 'SSN'): string {
  const digits = digitsOnly(raw);
  if (!NINE_DIGITS.test(digits)) fail('INVALID_INPUT', `${label} must be 9 digits.`);
  if (!isPlausibleSsn(digits)) {
    fail('INVALID_INPUT', `${label} is not a valid Social Security number. Check the digits and try again.`);
  }
  return digits;
}

function digitAt(digits: string, index: number): number {
  return digits.charCodeAt(index) - 48;
}

function abaChecksumOk(digits: string): boolean {
  const sum = 3 * (digitAt(digits, 0) + digitAt(digits, 3) + digitAt(digits, 6))
    + 7 * (digitAt(digits, 1) + digitAt(digits, 4) + digitAt(digits, 7))
    + (digitAt(digits, 2) + digitAt(digits, 5) + digitAt(digits, 8));
  return sum % 10 === 0;
}

/** True when the value is a 9-digit ABA routing number with a valid prefix and checksum. */
export function isValidAbaRouting(raw: string): boolean {
  const digits = digitsOnly(raw);
  if (!NINE_DIGITS.test(digits) || !ABA_PREFIX.test(digits.slice(0, 2))) return false;
  return abaChecksumOk(digits);
}

/** Fail-closed ABA routing parse used by company and employee bank fields. */
export function parseAbaRouting(raw: string, label = 'Routing number'): string {
  const digits = digitsOnly(raw);
  if (!NINE_DIGITS.test(digits)) fail('INVALID_INPUT', `${label} must be 9 digits.`);
  if (!isValidAbaRouting(digits)) {
    fail('INVALID_INPUT', `${label} is not a valid bank routing number. Check the 9 digits and try again.`);
  }
  return digits;
}
