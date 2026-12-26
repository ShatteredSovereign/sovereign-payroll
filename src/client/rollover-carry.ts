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

function recordClientId(value: unknown): string | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const raw = (value as { clientId?: unknown }).clientId;
  return typeof raw === 'string' && raw.trim().length > 0 ? raw : undefined;
}

/** True when a nested record is unbound or bound to the rollover client. */
export function belongsToClient(value: unknown, clientId: string | undefined): boolean {
  const id = recordClientId(value);
  return id === undefined || id === clientId;
}

function ownedRecords<T>(rows: readonly T[], clientId: string | undefined): T[] {
  return rows.filter((row) => belongsToClient(row, clientId));
}

function stripForeignNested(rec: Record<string, unknown>, clientId: string | undefined): void {
  const deductions = rec['deductions'];
  if (Array.isArray(deductions)) rec['deductions'] = deductions.filter((row) => belongsToClient(row, clientId));
}

function carryOwnedEmployee(emp: EmployeeRecord, clientId: string | undefined): EmployeeRecord {
  const copied = deepCopySafe(emp) as EmployeeRecord & Record<string, unknown>;
  stripForeignNested(copied, clientId);
  return { ...copied, ytd: { ...ZERO_EMPLOYEE_YTD } };
}

/** Active employees carried into the next tax year, with YTD reset to zero. */
export function carryEmployees(employees: readonly EmployeeRecord[], clientId?: string): EmployeeRecord[] {
  return ownedRecords(employees, clientId)
    .filter((emp) => !isTerminated(emp.terminated))
    .map((emp) => carryOwnedEmployee(emp, clientId));
}

/** Employee ids excluded because they are terminated. */
export function excludedEmployeeIds(employees: readonly EmployeeRecord[], clientId?: string): string[] {
  return ownedRecords(employees, clientId)
    .filter((emp) => isTerminated(emp.terminated))
    .map((emp) => emp.id)
    .sort((a, b) => a.localeCompare(b));
}

/** Active contractors carried into the next tax year. */
export function carryContractors(contractors: readonly ContractorRecord[], clientId?: string): ContractorRecord[] {
  return ownedRecords(contractors, clientId)
    .filter((row) => !isTerminated(row.terminated))
    .map((row) => deepCopySafe(row) as ContractorRecord);
}

/** Benefit plans copied forward without mutation. */
export function carryBenefitPlans(
  plans: readonly PayrollBenefitPlan[] | undefined,
  clientId?: string,
): readonly PayrollBenefitPlan[] | undefined {
  if (plans === undefined) return undefined;
  return ownedRecords(plans, clientId).map((plan) => deepCopySafe(plan) as PayrollBenefitPlan);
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

function ownedUnknownList(value: unknown, clientId: string | undefined): unknown[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const rows: unknown[] = value;
  return rows.filter((row) => belongsToClient(row, clientId));
}

/** Builds the next-year client file from a prior-year source without mutating source. */
export function buildRolledPayrollFile(source: ClientPayrollFile, targetTaxYear: number): ClientPayrollFile {
  const copied = deepCopySafe(source) as ClientPayrollFile & Record<string, unknown>;
  const clientId = source.clientId;
  const employees = carryEmployees(source.employees, clientId);
  const benefitPlans = carryBenefitPlans(source.benefitPlans, clientId);
  const deductions = ownedUnknownList(copied['deductions'], clientId);
  return {
    ...copied,
    ...optionalEmployerFields(source),
    fileId: `payroll:${source.clientId ?? 'unbound'}:${targetTaxYear}`,
    taxYear: targetTaxYear,
    employees,
    contractors: carryContractors(source.contractors, clientId),
    payRuns: [],
    contractorBatches: [],
    remittances: [],
    lockedPeriods: [],
    filings: [],
    rolledFromTaxYear: source.taxYear,
    ...(benefitPlans !== undefined ? { benefitPlans } : {}),
    ...(deductions !== undefined ? { deductions } : {}),
  };
}
