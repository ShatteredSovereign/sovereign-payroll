/**
 * SUTA ICESA 275-byte fixed-width + FM-016-safe CSV quarterly wage upload generator
 * for state workforce portals (Louisiana LWC HiRE and all 50 states + DC).
 */
import { fail } from '../core/errors.ts';
import { assertNonNegativeCents, encodeCsv, formatCents } from '../core/money.ts';
import type { StateCode, TaxYear } from '../tax-tables/types.ts';

/** Quarterly employee wage row for state SUTA ICESA/CSV reporting. */
export interface IcesaEmployeeQuarter {
  readonly ssn: string;
  readonly lastName: string;
  readonly firstName: string;
  readonly grossWagesCents: number;
  readonly taxableWagesCents: number;
}

/** Input payload for generating a quarterly state SUTA wage packet. */
export interface IcesaPacketInput {
  readonly taxYear: TaxYear;
  readonly quarter: 1 | 2 | 3 | 4;
  readonly stateCode: StateCode;
  readonly employerEin: string;
  readonly stateAccountNumber: string;
  readonly employerName: string;
  readonly employees: readonly IcesaEmployeeQuarter[];
}

const ICESA_LEN = 275;
const TIN_DIGITS = 9;
const MONTHS_PER_QUARTER = 3;
const W = { month: 2, empName: 50, stateAcct: 15, last: 20, first: 12, cents: 14, tCount: 7, fCount: 10, ssnLast: 4 } as const;

function padRight(text: string, width: number): string {
  return text.toUpperCase().replaceAll(/[\r\n]/g, ' ').slice(0, width).padEnd(width, ' ');
}

function padCents(cents: number): string {
  assertNonNegativeCents(cents, 'ICESA amount');
  return String(cents).padStart(W.cents, '0').slice(-W.cents);
}

function finish(body: string): string {
  return body.slice(0, ICESA_LEN).padEnd(ICESA_LEN, ' ');
}

/** Generates a 275-byte ICESA fixed-width quarterly SUTA wage file. */
export function generateIcesaFile(input: IcesaPacketInput): string {
  if (input.employees.length === 0) fail('INVALID_INPUT', 'ICESA wage file requires at least one employee.');
  const ein = input.employerEin.replaceAll(/\D/g, '');
  if (ein.length !== TIN_DIGITS) fail('INVALID_INPUT', 'Employer EIN must have 9 digits.');
  const qtrEndMonth = String(input.quarter * MONTHS_PER_QUARTER).padStart(W.month, '0');
  const lines: string[] = [
    finish(`A${input.taxYear}${ein}${padRight(input.employerName, W.empName)}${input.stateCode}`),
    finish(`E${input.taxYear}${ein}${padRight(input.employerName, W.empName)}${padRight(input.stateAccountNumber, W.stateAcct)}${qtrEndMonth}`),
  ];

  let totalGross = 0;
  let totalTaxable = 0;
  for (const emp of input.employees) {
    const ssn = emp.ssn.replaceAll(/\D/g, '');
    if (ssn.length !== TIN_DIGITS) fail('INVALID_INPUT', `Employee SSN must have 9 digits for ${emp.lastName}.`);
    totalGross += assertNonNegativeCents(emp.grossWagesCents, 'grossWagesCents');
    totalTaxable += assertNonNegativeCents(emp.taxableWagesCents, 'taxableWagesCents');
    lines.push(
      finish(
        'S' + ssn + padRight(emp.lastName, W.last) + padRight(emp.firstName, W.first) +
          input.stateCode + padCents(emp.grossWagesCents) + padCents(emp.taxableWagesCents) +
          `${qtrEndMonth}${input.taxYear}`,
      ),
    );
  }
  lines.push(
    finish(`T${String(input.employees.length).padStart(W.tCount, '0')}${padCents(totalGross)}${padCents(totalTaxable)}`),
    finish(`F${String(input.employees.length).padStart(W.fCount, '0')}${padCents(totalGross)}`),
  );
  return lines.join('\r\n') + '\r\n';
}

/** Generates an FM-016-safe CSV quarterly SUTA wage file for state portal CSV upload. */
export function generateSutaCsv(input: IcesaPacketInput): string {
  const rows: string[][] = [
    ['State', 'TaxYear', 'Quarter', 'SSN_Last4', 'LastName', 'FirstName', 'GrossWages', 'TaxableWages'],
  ];
  for (const emp of input.employees) {
    const digits = emp.ssn.replaceAll(/\D/g, '');
    rows.push([
      input.stateCode,
      String(input.taxYear),
      `Q${input.quarter}`,
      digits.slice(-W.ssnLast),
      emp.lastName,
      emp.firstName,
      formatCents(emp.grossWagesCents),
      formatCents(emp.taxableWagesCents),
    ]);
  }
  return encodeCsv(rows);
}
