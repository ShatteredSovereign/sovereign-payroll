/**
 * Builds a conserved pay stub from historical register amounts without recomputing withholdings.
 */
import { fail } from '../core/errors.ts';
import { assertNonNegativeCents, sumCents } from '../core/money.ts';
import { getStateTaxRule } from '../tax-tables/states.ts';
import { cashFitWagesCents } from './scorp-health.ts';
import { readRegisterAmount, type RegisterRow } from './register-money.ts';
import type { EmployeeRecord, PayStub, PayStubTaxes } from './types.ts';

function textField(row: RegisterRow, key: string): string | undefined {
  const value = row[key];
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string' && typeof value !== 'number') fail('INVALID_INPUT', `${key} must be text.`);
  return String(value).trim();
}

function amountOrZero(row: RegisterRow, name: string): number {
  return readRegisterAmount(row, name, false) ?? 0;
}

function employeeTaxes(taxes: PayStubTaxes): number {
  return sumCents([
    taxes.federalIncomeTaxCents, taxes.stateIncomeTaxCents, taxes.employeeSsCents,
    taxes.employeeMedicareCents, taxes.additionalMedicareCents, taxes.employeeSdiPfmlCents,
  ]);
}

function employerTaxes(taxes: PayStubTaxes): number {
  return sumCents([
    taxes.employerSsCents, taxes.employerMedicareCents, taxes.employerFutaCents,
    taxes.employerSutaCents, taxes.employerSdiPfmlCents,
  ]);
}

function buildTaxes(row: RegisterRow, cashWages: number): PayStubTaxes {
  const ssWages = readRegisterAmount(row, 'ssTaxableWages', false) ?? cashWages;
  const medicareWages = readRegisterAmount(row, 'medicareTaxableWages', false) ?? cashWages;
  const futaWages = readRegisterAmount(row, 'futaTaxableWages', false) ?? cashWages;
  return {
    federalIncomeTaxCents: readRegisterAmount(row, 'federalIncomeTax', true) ?? 0,
    stateIncomeTaxCents: amountOrZero(row, 'stateIncomeTax'),
    employeeSsCents: amountOrZero(row, 'employeeSs'),
    employeeMedicareCents: amountOrZero(row, 'employeeMedicare'),
    additionalMedicareCents: amountOrZero(row, 'additionalMedicare'),
    employeeSdiPfmlCents: amountOrZero(row, 'employeeSdiPfml'),
    employerSsCents: amountOrZero(row, 'employerSs'),
    employerMedicareCents: amountOrZero(row, 'employerMedicare'),
    employerFutaCents: amountOrZero(row, 'employerFuta'),
    employerSutaCents: amountOrZero(row, 'employerSuta'),
    employerSdiPfmlCents: amountOrZero(row, 'employerSdiPfml'),
    ssTaxableWagesCents: ssWages,
    medicareTaxableWagesCents: medicareWages,
    futaTaxableWagesCents: futaWages,
    sutaTaxableWagesCents: readRegisterAmount(row, 'sutaTaxableWages', false) ?? cashWages,
    sdiTaxableWagesCents: readRegisterAmount(row, 'sdiTaxableWages', false) ?? cashWages,
  };
}

function resolveNetPay(row: RegisterRow, computed: number): number {
  const provided = readRegisterAmount(row, 'netPay', false);
  if (provided === undefined) return computed;
  if (provided !== computed) {
    fail('CONSERVATION_VIOLATION', `Register row does not tie out: ${JSON.stringify({
      employeeId: textField(row, 'employeeId') ?? '',
      importedNetPayCents: provided, expectedNetPayCents: computed, deltaCents: provided - computed,
    })}`);
  }
  return provided;
}

function requireEmployeeId(row: RegisterRow): string {
  const employeeId = textField(row, 'employeeId');
  if (!employeeId) fail('INVALID_INPUT', 'Register row is missing employeeId.');
  return employeeId;
}

function resolveState(row: RegisterRow, employee: EmployeeRecord | undefined, employeeId: string) {
  const stateRaw = textField(row, 'stateCode') ?? employee?.stateCode;
  if (!stateRaw) fail('INVALID_INPUT', `Register row ${employeeId} is missing stateCode.`);
  return getStateTaxRule(stateRaw).code;
}

function conservedNet(options: {
  employeeId: string;
  grossPayCents: number;
  preTax: number;
  totalEmployeeTaxesCents: number;
  postTax: number;
  garnishmentCents: number;
}): number {
  const computedNet = options.grossPayCents - options.preTax - options.totalEmployeeTaxesCents
    - options.postTax - options.garnishmentCents;
  if (computedNet < 0) {
    fail('CONSERVATION_VIOLATION', `Register row does not tie out: ${JSON.stringify({
      employeeId: options.employeeId, expectedNetPayCents: computedNet, reason: 'negative-net',
    })}`);
  }
  return computedNet;
}

/** Builds one imported pay stub, preserving actual withholdings from the register. */
export function stubFromRegisterRow(
  row: RegisterRow,
  employee: EmployeeRecord | undefined,
): PayStub {
  const employeeId = requireEmployeeId(row);
  const grossPayCents = readRegisterAmount(row, 'grossPay', true) ?? 0;
  const preTax = amountOrZero(row, 'preTax') || amountOrZero(row, 'totalPreTax');
  const postTax = amountOrZero(row, 'postTax') || amountOrZero(row, 'postTaxDeduction');
  const garnishmentCents = amountOrZero(row, 'garnishment');
  const sCorp = amountOrZero(row, 'sCorpHealthInsurance');
  const taxes = buildTaxes(row, Math.max(0, grossPayCents - preTax));
  const totalEmployeeTaxesCents = employeeTaxes(taxes);
  const computedNet = conservedNet({ employeeId, grossPayCents, preTax, totalEmployeeTaxesCents, postTax, garnishmentCents });
  return {
    employeeId,
    fullName: textField(row, 'fullName') ?? employee?.fullName ?? employeeId,
    stateCode: resolveState(row, employee, employeeId),
    regularPayCents: grossPayCents, overtimePayCents: 0, supplementalPayCents: 0, grossPayCents,
    preTax401kCents: amountOrZero(row, 'preTax401k'),
    preTaxHsaCents: amountOrZero(row, 'preTaxHsa'),
    preTaxSection125Cents: amountOrZero(row, 'preTaxSection125'),
    preTaxHealthFsaCents: 0, preTaxDependentCareFsaCents: 0,
    totalPreTaxCents: assertNonNegativeCents(preTax, 'preTax'),
    taxes, totalEmployeeTaxesCents, totalEmployerTaxesCents: employerTaxes(taxes),
    postTaxDeductionCents: postTax, garnishmentCents,
    netPayCents: resolveNetPay(row, computedNet),
    sCorpHealthInsuranceCents: sCorp,
    federalTaxableWagesCents: cashFitWagesCents({ grossPayCents, totalPreTaxCents: preTax }) + sCorp,
  };
}
