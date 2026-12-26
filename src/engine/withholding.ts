/**
 * Deterministic per-period Federal, FICA, FUTA, State, SDI/PFML, and SUTA tax calculations.
 * CPA REVIEW ITEM.
 */
import { fail } from '../core/errors.ts';
import { applyRatePpm, computeCappedWages } from '../core/money.ts';
import { getFederalTaxTable } from '../tax-tables/federal.ts';
import { effectiveFutaRatePpm } from '../tax-tables/federal-limits.ts';
import { computePeriodSutaCents } from '../tax-tables/states.ts';
import { computePeriodStateTaxCents } from '../tax-tables/states-period.ts';
import { computePeriodSdiPfmlCents } from '../tax-tables/states-sdi.ts';
import { PAY_PERIODS_PER_YEAR, type FederalTaxTable, type TaxYear } from '../tax-tables/types.ts';
import { computePeriodFederalWithholdingCents, resolveW4Election } from '../tax-tables/w4-withholding.ts';
import type { EmployeeRecord, EmployeeYtd, PayStubTaxes } from './types.ts';

const ZERO_YTD: EmployeeYtd = {
  grossCents: 0, ssWagesCents: 0, medicareWagesCents: 0, futaWagesCents: 0, sutaWagesCents: 0,
};

const SUPPLEMENTAL_FED_RATE_PPM = 220_000;

function computeAdditionalMedicare(
  ytdMedBeforeCents: number,
  currentMedWagesCents: number,
  table: FederalTaxTable,
): number {
  const after = ytdMedBeforeCents + currentMedWagesCents;
  if (after <= table.additionalMedicareThresholdCents) return 0;
  const excess = after - Math.max(ytdMedBeforeCents, table.additionalMedicareThresholdCents);
  return applyRatePpm(excess, table.additionalMedicareRatePpm);
}

function w4FromEmployee(employee: EmployeeRecord) {
  return resolveW4Election(employee.filingStatus, {
    step2Checkbox: employee.w4Step2Checkbox === true,
    step3CreditsCents: employee.w4Step3CreditsCents ?? 0,
    step4aOtherIncomeCents: employee.w4Step4aOtherIncomeCents ?? 0,
    step4bDeductionsCents: employee.w4Step4bDeductionsCents ?? 0,
    step4cExtraCents: employee.extraFederalWithholdingCents ?? 0,
    exempt: employee.federalExempt === true,
    nonresidentAlien: employee.nonresidentAlien === true,
  });
}

function computeIncomeTaxes(options: {
  employee: EmployeeRecord;
  taxYear: TaxYear;
  periods: number;
  regularPlusOtCents: number;
  supplementalCents: number;
  fitPreTaxCents: number;
  fedTable: FederalTaxTable;
}): { federalIncomeTaxCents: number; stateIncomeTaxCents: number } {
  const { employee, periods, fedTable } = options;
  const regularFitWages = Math.max(0, options.regularPlusOtCents - options.fitPreTaxCents);
  const federalIncomeTaxCents = employee.federalExempt === true
    ? 0
    : computePeriodFederalWithholdingCents({
      periodTaxableWagesCents: regularFitWages,
      periods,
      frequency: employee.payFrequency,
      taxYear: options.taxYear,
      table: fedTable,
      election: w4FromEmployee(employee),
    }) + applyRatePpm(options.supplementalCents, SUPPLEMENTAL_FED_RATE_PPM);

  const stateTaxable = Math.max(0, options.regularPlusOtCents + options.supplementalCents - options.fitPreTaxCents);
  const stateIncomeTaxCents = computePeriodStateTaxCents({
    periodTaxableWagesCents: stateTaxable,
    stateCode: employee.stateCode,
    filingStatus: employee.filingStatus,
    taxYear: options.taxYear,
    frequency: employee.payFrequency,
    allowances: employee.stateWithholdingAllowances ?? 0,
    ...(employee.laStandardDeductionCode !== undefined
      ? { laStandardDeductionCode: employee.laStandardDeductionCode }
      : {}),
  }) + (employee.extraStateWithholdingCents ?? 0);
  return { federalIncomeTaxCents, stateIncomeTaxCents };
}

function computeFicaAndUnemployment(
  employee: EmployeeRecord,
  ficaWages: number,
  ytd: EmployeeYtd,
  fedTable: FederalTaxTable,
) {
  const ssTaxableWagesCents = computeCappedWages(ytd.ssWagesCents, ficaWages, fedTable.ssWageBaseCents);
  const employeeSsCents = applyRatePpm(ssTaxableWagesCents, fedTable.ssRatePpm);
  const employeeMedicareCents = applyRatePpm(ficaWages, fedTable.medicareRatePpm);
  const additionalMedicareCents = computeAdditionalMedicare(ytd.medicareWagesCents, ficaWages, fedTable);
  const futaTaxableWagesCents = computeCappedWages(ytd.futaWagesCents, ficaWages, fedTable.futaWageBaseCents);
  const futaRate = effectiveFutaRatePpm(fedTable.taxYear, employee.stateCode, fedTable.futaNetRatePpm);
  const employerFutaCents = applyRatePpm(futaTaxableWagesCents, futaRate);
  const suta = computePeriodSutaCents({
    stateCode: employee.stateCode,
    ytdSutaWagesBeforeCents: ytd.sutaWagesCents,
    currentTaxableWagesCents: ficaWages,
    ...(employee.employerSutaRatePpm !== undefined ? { employerSutaRatePpm: employee.employerSutaRatePpm } : {}),
  });
  const sdi = computePeriodSdiPfmlCents({
    stateCode: employee.stateCode,
    taxYear: fedTable.taxYear,
    currentWagesCents: ficaWages,
    ytdWagesCents: ytd.sdiWagesCents ?? ytd.grossCents,
    payFrequency: employee.payFrequency,
    ...(employee.employerEmployeeCount !== undefined ? { employerEmployeeCount: employee.employerEmployeeCount } : {}),
    ...(employee.sdiExempt === true ? { exempt: true } : {}),
  });
  return {
    employeeSsCents, employeeMedicareCents, additionalMedicareCents,
    employeeSdiPfmlCents: sdi.employeeCents,
    employerSsCents: employeeSsCents, employerMedicareCents: employeeMedicareCents,
    employerFutaCents, employerSutaCents: suta.taxCents, employerSdiPfmlCents: sdi.employerCents,
    ssTaxableWagesCents, medicareTaxableWagesCents: ficaWages,
    futaTaxableWagesCents, sutaTaxableWagesCents: suta.taxableCents, sdiTaxableWagesCents: sdi.taxableCents,
  };
}

/** Computes all employee and employer taxes for a single W-2 pay stub. */
export function computeEmployeeTaxes(options: {
  employee: EmployeeRecord;
  taxYear: TaxYear;
  regularPlusOtCents: number;
  supplementalCents: number;
  preTax401kCents: number;
  preTaxHsaCents: number;
  preTaxSection125Cents: number;
  preTaxHealthFsaCents?: number;
  preTaxDependentCareFsaCents?: number;
}): PayStubTaxes {
  const fedTable = getFederalTaxTable(options.taxYear);
  const periods = PAY_PERIODS_PER_YEAR.get(options.employee.payFrequency);
  if (!periods) fail('INVALID_INPUT', `Unsupported pay frequency: ${options.employee.payFrequency}`);

  const fsa = (options.preTaxHealthFsaCents ?? 0) + (options.preTaxDependentCareFsaCents ?? 0);
  const fitPreTaxCents = options.preTax401kCents + options.preTaxHsaCents + options.preTaxSection125Cents + fsa;
  const ficaWages = Math.max(
    0,
    options.regularPlusOtCents + options.supplementalCents - (options.preTaxHsaCents + options.preTaxSection125Cents + fsa),
  );
  const income = computeIncomeTaxes({
    employee: options.employee, taxYear: options.taxYear, periods,
    regularPlusOtCents: options.regularPlusOtCents, supplementalCents: options.supplementalCents,
    fitPreTaxCents, fedTable,
  });
  const payroll = computeFicaAndUnemployment(options.employee, ficaWages, options.employee.ytd ?? ZERO_YTD, fedTable);
  return { ...income, ...payroll };
}
