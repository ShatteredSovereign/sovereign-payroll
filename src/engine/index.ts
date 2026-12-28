/** W-2 payroll run and 1099-NEC contractor batch calculation engine. */
export {
  type ContractorPaymentInput,
  type ContractorPaymentResult,
  type ContractorRecord,
  type EmployeeRecord,
  type EmployeeYtd,
  type PayEntryInput,
  type PayRunInput,
  type PayRunResult,
  type PayRunTotals,
  type PayStub,
  type PayStubTaxes,
  type PayType,
} from './types.ts';
export { computeEmployeeTaxes } from './withholding.ts';
export { calculateContractorBatch, calculatePayRun } from './calculator.ts';
export { assertPayPeriodDates } from './pay-dates.ts';
export { federalTaxableWagesCents, periodSCorpHealthCents, SCORP_HEALTH_BOX14_LABEL } from './scorp-health.ts';
export {
  importPayrollRegister,
  type RegisterImportOptions,
  type RegisterImportResult,
  type RegisterVariance,
} from './register-import.ts';
