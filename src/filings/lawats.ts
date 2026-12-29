/**
 * Louisiana Works (LAWATS) quarterly UI wage upload generator:
 * - 512-byte fixed-width CRLF .TXT (RA/RE/RS/RF per WageUploadInstructions Rev. 12/2025)
 * - LAWATS Excel-template .CSV (full 9-digit SSN, 7-digit LA SID/EAN, whole-dollar wages)
 * CPA REVIEW ITEM.
 */
import { fail } from '../core/errors.ts';
import { assertNonNegativeCents, encodeCsv } from '../core/money.ts';
import type { TaxYear } from '../tax-tables/types.ts';

/** One Louisiana employee's quarterly wage row for LAWATS upload. */
export interface LawatsEmployeeQuarter {
  readonly ssn: string;
  readonly firstName: string;
  readonly middleName?: string;
  readonly lastName: string;
  readonly grossWagesCents: number;
  readonly month1Employed?: boolean;
  readonly month2Employed?: boolean;
  readonly month3Employed?: boolean;
}

/** Input payload for generating a Louisiana Works LAWATS quarterly wage file. */
export interface LawatsPacketInput {
  readonly taxYear: TaxYear;
  readonly quarter: 1 | 2 | 3 | 4;
  readonly employerEin: string;
  /** 7-digit Louisiana UI Employer Account Number (EAN / SID), hyphens stripped. */
  readonly laAccountNumber: string;
  readonly employerName: string;
  readonly submitterName?: string;
  readonly submitterEmail: string;
  readonly multiStateEmployer?: boolean;
  readonly employees: readonly LawatsEmployeeQuarter[];
}

const REC_LEN = 512;
const FEIN_LEN = 9;
const SSN_LEN = 9;
const EAN_LEN = 7;
const LA_FIPS = '22';
const MONTHS_PER_QUARTER = 3;
const CENTS_PER_DOLLAR = 100;
const HALF_DOLLAR = 50;
const POS = {
  id: 1, idW: 2, raName: 217, raNameW: 57, raEmail: 443, raEmailW: 46,
  reYear: 3, reYearW: 4, reFein: 8, reFeinW: 9, reName: 40, reNameW: 57, reMulti: 254,
  rsFips: 3, rsSsn: 10, rsFirst: 19, rsFirstW: 15, rsMid: 34, rsMidW: 15, rsLast: 49, rsLastW: 20,
  rsPeriod: 197, rsPeriodW: 6, rsWages: 203, rsWagesW: 11, rsAcct: 248, rsAcctW: 20,
  rsState2: 274, rsM1: 357, rsM2: 358, rsM3: 359,
} as const;

function digitsOnly(raw: string): string {
  return raw.replaceAll(/\D/g, '');
}

function requireDigits(raw: string, expectedLen: number, label: string): string {
  const d = digitsOnly(raw);
  if (d.length !== expectedLen) {
    fail('INVALID_INPUT', label + ' must be ' + String(expectedLen) + ' digits for LAWATS upload.');
  }
  return d;
}

function blank512(): string[] {
  return Array.from({ length: REC_LEN }, () => ' ');
}

function putText(rec: string[], pos1: number, width: number, text: string): void {
  const clean = text.toUpperCase().replaceAll(/[\r\n]/g, ' ').slice(0, width).padEnd(width, ' ');
  for (let i = 0; i < width; i += 1) rec[pos1 - 1 + i] = clean[i] ?? ' ';
}

function putZeroDigits(rec: string[], pos1: number, width: number, digits: string): void {
  const padded = digits.slice(-width).padStart(width, '0');
  for (let i = 0; i < width; i += 1) rec[pos1 - 1 + i] = padded[i] ?? '0';
}

/** Rounds cents to nearest whole dollar (half up: $1081.49 -> 1081, $1081.50 -> 1082). */
export function roundCentsToWholeDollars(cents: number): number {
  assertNonNegativeCents(cents, 'LAWATS wage');
  return Math.floor((cents + HALF_DOLLAR) / CENTS_PER_DOLLAR);
}

function buildRa(input: LawatsPacketInput): string {
  const rec = blank512();
  putText(rec, POS.id, POS.idW, 'RA');
  putText(rec, POS.raName, POS.raNameW, input.submitterName ?? input.employerName);
  putText(rec, POS.raEmail, POS.raEmailW, input.submitterEmail.trim());
  return rec.join('');
}

function buildRe(input: LawatsPacketInput, fein: string): string {
  const rec = blank512();
  putText(rec, POS.id, POS.idW, 'RE');
  putZeroDigits(rec, POS.reYear, POS.reYearW, String(input.taxYear));
  putZeroDigits(rec, POS.reFein, POS.reFeinW, fein);
  putText(rec, POS.reName, POS.reNameW, input.employerName);
  putText(rec, POS.reMulti, 1, input.multiStateEmployer === true ? 'Y' : 'N');
  return rec.join('');
}

function monthFlag(flag: boolean | undefined): string {
  return flag === false ? '0' : '1';
}

function buildRs(emp: LawatsEmployeeQuarter, reportingPeriod: string, ean: string): string {
  const ssn = requireDigits(emp.ssn, SSN_LEN, 'Employee SSN');
  const wholeDollars = roundCentsToWholeDollars(emp.grossWagesCents);
  const pic9v99 = String(wholeDollars * CENTS_PER_DOLLAR);
  const rec = blank512();
  putText(rec, POS.id, POS.idW, 'RS');
  putText(rec, POS.rsFips, POS.idW, LA_FIPS);
  putZeroDigits(rec, POS.rsSsn, SSN_LEN, ssn);
  putText(rec, POS.rsFirst, POS.rsFirstW, emp.firstName);
  putText(rec, POS.rsMid, POS.rsMidW, emp.middleName ?? '');
  putText(rec, POS.rsLast, POS.rsLastW, emp.lastName);
  putText(rec, POS.rsPeriod, POS.rsPeriodW, reportingPeriod);
  putZeroDigits(rec, POS.rsWages, POS.rsWagesW, pic9v99);
  putText(rec, POS.rsAcct, POS.rsAcctW, ean);
  putText(rec, POS.rsState2, POS.idW, LA_FIPS);
  putText(rec, POS.rsM1, 1, monthFlag(emp.month1Employed));
  putText(rec, POS.rsM2, 1, monthFlag(emp.month2Employed));
  putText(rec, POS.rsM3, 1, monthFlag(emp.month3Employed));
  return rec.join('');
}

function buildRf(): string {
  const rec = blank512();
  putText(rec, POS.id, POS.idW, 'RF');
  return rec.join('');
}

/** Generates a 512-byte CRLF LAWATS .TXT file (RA/RE/RS/RF) for Louisiana Works upload. */
export function generateLawatsTxtFile(input: LawatsPacketInput): string {
  if (input.employees.length === 0) fail('INVALID_INPUT', 'LAWATS wage file requires at least one employee.');
  if (input.submitterEmail.trim().length === 0) fail('INVALID_INPUT', 'LAWATS RA record requires submitterEmail.');
  const fein = requireDigits(input.employerEin, FEIN_LEN, 'Employer FEIN');
  const ean = requireDigits(input.laAccountNumber, EAN_LEN, 'Louisiana UI Employer Account Number (EAN)');
  const endMonth = String(input.quarter * MONTHS_PER_QUARTER).padStart(2, '0');
  const reportingPeriod = endMonth + String(input.taxYear);
  const lines = [buildRa(input), buildRe(input, fein), ...input.employees.map((e) => buildRs(e, reportingPeriod, ean)), buildRf()];
  return lines.join('\r\n') + '\r\n';
}

/** Generates a LAWATS Excel-template .CSV (full 9-digit SSN, 7-digit SID/EAN, whole-dollar wages). */
export function generateLawatsCsvFile(input: LawatsPacketInput): string {
  if (input.employees.length === 0) fail('INVALID_INPUT', 'LAWATS CSV requires at least one employee.');
  const ean = requireDigits(input.laAccountNumber, EAN_LEN, 'Louisiana UI Employer Account Number (EAN)');
  const rows: string[][] = [['SID', 'SSN', 'LastName', 'FirstName', 'MiddleInitial', 'QuarterlyWages', 'Month1', 'Month2', 'Month3']];
  for (const emp of input.employees) {
    const ssn = requireDigits(emp.ssn, SSN_LEN, 'Employee SSN');
    const dollars = roundCentsToWholeDollars(emp.grossWagesCents);
    rows.push([ean, ssn, emp.lastName.trim().toUpperCase(), emp.firstName.trim().toUpperCase(), (emp.middleName ?? '').trim().slice(0, 1).toUpperCase(), String(dollars), monthFlag(emp.month1Employed), monthFlag(emp.month2Employed), monthFlag(emp.month3Employed)]);
  }
  return encodeCsv(rows);
}
