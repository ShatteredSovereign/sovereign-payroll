/**
 * Carry-forward helpers for YoY payroll client-file rollover.
 */
import type { ContractorRecord, EmployeeRecord } from '../engine/types.ts';
import { deepCopySafe } from './copy.ts';
import type { ClientPayrollFile, PayrollBenefitPlan } from './types.ts';
import { ZERO_EMPLOYEE_YTD } from './ytd.ts';

function isTerminated(flag: boolean | undefined): boolean {
  return flag === true;
}

/** Active employees carried into the next tax year, with YTD reset to zero. */
export function carryEmployees(employees: readonly EmployeeRecord[]): EmployeeRecord[] {
  return employees
    .filter((emp) => !isTerminated(emp.terminated))
    .map((emp) => ({ ...(deepCopySafe(emp) as EmployeeRecord), ytd: { ...ZERO_EMPLOYEE_YTD } }));
}

/** Employee ids excluded because they are terminated. */
export function excludedEmployeeIds(employees: readonly EmployeeRecord[]): string[] {
  return employees.filter((emp) => isTerminated(emp.terminated)).map((emp) => emp.id).sort((a, b) => a.localeCompare(b));
}

/** Active contractors carried into the next tax year. */
export function carryContractors(contractors: readonly ContractorRecord[]): ContractorRecord[] {
  return contractors
    .filter((row) => !isTerminated(row.terminated))
    .map((row) => deepCopySafe(row) as ContractorRecord);
}

/** Benefit plans copied forward without mutation. */
export function carryBenefitPlans(plans: readonly PayrollBenefitPlan[] | undefined): readonly PayrollBenefitPlan[] | undefined {
  if (plans === undefined) return undefined;
  return plans.map((plan) => deepCopySafe(plan) as PayrollBenefitPlan);
}

function optionalEmployerFields(source: ClientPayrollFile): Partial<ClientPayrollFile> {
  return {
    ...(source.clientId !== undefined ? { clientId: source.clientId } : {}),
    ...(source.engagementId !== undefined ? { engagementId: source.engagementId } : {}),
    ...(source.ein !== undefined ? { ein: source.ein } : {}),
    ...(source.stateEmployerAccountNumber !== undefined
      ? { stateEmployerAccountNumber: source.stateEmployerAccountNumber }
      : {}),
    ...(source.employerSutaRatePpm !== undefined ? { employerSutaRatePpm: source.employerSutaRatePpm } : {}),
  };
}

/** Builds the next-year client file from a prior-year source without mutating source. */
export function buildRolledPayrollFile(source: ClientPayrollFile, targetTaxYear: number): ClientPayrollFile {
  const copied = deepCopySafe(source) as ClientPayrollFile & Record<string, unknown>;
  const employees = carryEmployees(source.employees);
  const benefitPlans = carryBenefitPlans(source.benefitPlans);
  return {
    ...copied,
    ...optionalEmployerFields(source),
    fileId: `payroll:${source.clientId ?? 'unbound'}:${targetTaxYear}`,
    taxYear: targetTaxYear,
    employees,
    contractors: carryContractors(source.contractors),
    payRuns: [],
    contractorBatches: [],
    remittances: [],
    lockedPeriods: [],
    filings: [],
    rolledFromTaxYear: source.taxYear,
    ...(benefitPlans !== undefined ? { benefitPlans } : {}),
  };
}
