/**
 * SSA EFW2 512-byte fixed-width flat file generator (RA, RE, RW, RT, RF records)
 * for annual W-2 / W-3 electronic upload to SSA Business Services Online (BSO)
 * and conforming state portals.
 */
import { fail } from '../core/errors.ts';
import { assertNonNegativeCents } from '../core/money.ts';
import type { TaxYear } from '../tax-tables/types.ts';

/** Employer submitter details for SSA EFW2 RA/RE records. */
export interface Efw2Employer {
  readonly ein: string;
  readonly legalName: string;
  readonly streetAddress: string;
  readonly city: string;
  readonly stateCode: string;
  readonly zipCode: string;
  readonly contactName: string;
  readonly contactEmail: string;
}

/** Annual W-2 employee wage record for SSA EFW2 RW/RT records. */
export interface Efw2EmployeeWage {
  readonly ssn: string;
  readonly firstName: string;
  readonly lastName: string;
  readonly wagesCents: number;
  readonly fedWithheldCents: number;
  readonly ssWagesCents: number;
  readonly ssTaxCents: number;
  readonly medicareWagesCents: number;
  readonly medicareTaxCents: number;
}

const EFW2_LEN = 512;
const TIN_DIGITS = 9;
const W = {
  pin: 8, res4: 4, res5: 5, res9: 9, name: 57, addr: 44, city: 22, state: 2,
  zip: 9, fillerRa: 141, contact: 27, phone: 20, email: 40, first: 15, last: 20,
  rwFiller: 120, rwCents: 11, rtCount: 7, rtCents: 15, rfCount: 9,
} as const;

function cleanDigits(raw: string, expectedLen: number, label: string): string {
  const digits = raw.replaceAll(/\D/g, '');
  if (digits.length !== expectedLen) fail('INVALID_INPUT', `${label} must have exactly ${expectedLen} digits.`);
  return digits;
}

function padRight(text: string, width: number): string {
  return text.toUpperCase().replaceAll(/[\r\n]/g, ' ').slice(0, width).padEnd(width, ' ');
}

function padCents(cents: number, width: number): string {
  assertNonNegativeCents(cents, 'EFW2 amount');
  return String(cents).padStart(width, '0').slice(-width);
}

function finishRecord(body: string): string {
  return body.slice(0, EFW2_LEN).padEnd(EFW2_LEN, ' ');
}

function buildRaRecord(employer: Efw2Employer): string {
  const ein = cleanDigits(employer.ein, TIN_DIGITS, 'Submitter EIN');
  const body =
    'RA' + ein + padRight('', W.pin) + padRight('', W.res4) + ' ' + padRight('', W.res5) +
    padRight(employer.legalName, W.name) + padRight(employer.streetAddress, W.addr) +
    padRight(employer.city, W.city) + padRight(employer.stateCode, W.state) +
    padRight(employer.zipCode, W.zip) + padRight('', W.fillerRa) +
    padRight(employer.contactName, W.contact) + padRight('', W.phone) +
    padRight(employer.contactEmail, W.email);
  return finishRecord(body);
}

function buildReRecord(employer: Efw2Employer, taxYear: TaxYear): string {
  const ein = cleanDigits(employer.ein, TIN_DIGITS, 'Employer EIN');
  const body =
    'RE' + String(taxYear) + ' ' + ein + padRight('', W.res9) + '0' + padRight('', W.res4) +
    padRight('', W.res9) + padRight(employer.legalName, W.name) +
    padRight(employer.streetAddress, W.addr) + padRight(employer.city, W.city) +
    padRight(employer.stateCode, W.state) + padRight(employer.zipCode, W.zip);
  return finishRecord(body);
}

function buildRwRecord(emp: Efw2EmployeeWage): string {
  const ssn = cleanDigits(emp.ssn, TIN_DIGITS, 'Employee SSN');
  const body =
    'RW' + ssn + padRight(emp.firstName, W.first) + padRight('', W.first) +
    padRight(emp.lastName, W.last) + padRight('', W.res4) + padRight('', W.rwFiller) +
    padCents(emp.wagesCents, W.rwCents) + padCents(emp.fedWithheldCents, W.rwCents) +
    padCents(emp.ssWagesCents, W.rwCents) + padCents(emp.ssTaxCents, W.rwCents) +
    padCents(emp.medicareWagesCents, W.rwCents) + padCents(emp.medicareTaxCents, W.rwCents);
  return finishRecord(body);
}

function buildRtRecord(wages: readonly Efw2EmployeeWage[]): string {
  const count = String(wages.length).padStart(W.rtCount, '0');
  const sum = (fn: (w: Efw2EmployeeWage) => number): number => wages.reduce((a, w) => a + fn(w), 0);
  const body =
    'RT' + count +
    padCents(sum((w) => w.wagesCents), W.rtCents) +
    padCents(sum((w) => w.fedWithheldCents), W.rtCents) +
    padCents(sum((w) => w.ssWagesCents), W.rtCents) +
    padCents(sum((w) => w.ssTaxCents), W.rtCents) +
    padCents(sum((w) => w.medicareWagesCents), W.rtCents) +
    padCents(sum((w) => w.medicareTaxCents), W.rtCents);
  return finishRecord(body);
}

function buildRfRecord(employeeCount: number): string {
  return finishRecord('RF' + padRight('', W.res5) + String(employeeCount).padStart(W.rfCount, '0'));
}

/** Generates a complete SSA EFW2 512-byte fixed-width flat file (CRLF delimited). */
export function generateEfw2File(options: {
  taxYear: TaxYear;
  employer: Efw2Employer;
  employees: readonly Efw2EmployeeWage[];
}): string {
  if (options.employees.length === 0) fail('INVALID_INPUT', 'EFW2 generation requires at least one employee wage record.');
  const lines = [
    buildRaRecord(options.employer),
    buildReRecord(options.employer, options.taxYear),
    ...options.employees.map(buildRwRecord),
    buildRtRecord(options.employees),
    buildRfRecord(options.employees.length),
  ];
  return lines.join('\r\n') + '\r\n';
}
