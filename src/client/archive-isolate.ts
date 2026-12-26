/**
 * Drops nested payroll records whose clientId belongs to a different client
 * before binder archive export.
 */
import { belongsToClient } from './rollover-carry.ts';
import type { ClientPayrollFile } from './types.ts';

function ownedRows<T>(rows: readonly T[], clientId: string): T[] {
  return rows.filter((row) => belongsToClient(row, clientId));
}

function isolateEmployee(value: ClientPayrollFile['employees'][number], clientId: string): ClientPayrollFile['employees'][number] {
  const rec = { ...value } as ClientPayrollFile['employees'][number] & Record<string, unknown>;
  if (Array.isArray(rec['deductions'])) {
    rec['deductions'] = rec['deductions'].filter((row) => belongsToClient(row, clientId));
  }
  return rec;
}

function ownedDeductions(file: ClientPayrollFile, clientId: string): Record<string, unknown> {
  const extra = file as ClientPayrollFile & { deductions?: unknown };
  if (!Array.isArray(extra.deductions)) return {};
  return { deductions: extra.deductions.filter((row) => belongsToClient(row, clientId)) };
}

/** Returns a copy of a client file with foreign-client inner records removed. */
export function isolateClientPayrollFile(file: ClientPayrollFile, clientId: string): ClientPayrollFile {
  return {
    ...file,
    employees: ownedRows(file.employees, clientId).map((emp) => isolateEmployee(emp, clientId)),
    contractors: ownedRows(file.contractors, clientId),
    payRuns: ownedRows(file.payRuns, clientId),
    contractorBatches: ownedRows(file.contractorBatches, clientId),
    remittances: ownedRows(file.remittances, clientId),
    filings: ownedRows(file.filings, clientId),
    ...(file.benefitPlans !== undefined ? { benefitPlans: ownedRows(file.benefitPlans, clientId) } : {}),
    ...ownedDeductions(file, clientId),
  };
}
