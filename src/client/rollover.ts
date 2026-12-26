/**
 * Idempotent year-over-year client payroll rollover.
 * Prior-year files stay immutable; repeating the same triple returns the existing file.
 */
import { fail } from '../core/errors.ts';
import { sha256Canonical } from './canonical.ts';
import { deepCopySafe } from './copy.ts';
import { assertClientTaxYear, assertSafeClientId, findClientPayrollFile, listClientPayrollFiles } from './ids.ts';
import { buildRolledPayrollFile, carryEmployees, excludedEmployeeIds } from './rollover-carry.ts';
import type {
  ClientPayrollFile,
  ClientPayrollStore,
  PayrollRolloverLink,
  RolloverClientPayrollYearInput,
  RolloverClientPayrollYearResult,
} from './types.ts';

function cloneStore(store: ClientPayrollStore): ClientPayrollStore {
  return deepCopySafe(store) as ClientPayrollStore;
}

function resolveYears(input: RolloverClientPayrollYearInput): { sourceTaxYear: number; targetTaxYear: number } {
  const sourceTaxYear = assertClientTaxYear(input.sourceTaxYear, 'sourceTaxYear');
  const targetTaxYear = assertClientTaxYear(input.targetTaxYear ?? sourceTaxYear + 1, 'targetTaxYear');
  if (targetTaxYear <= sourceTaxYear) {
    fail('INVALID_INPUT', `targetTaxYear ${targetTaxYear} must be after sourceTaxYear ${sourceTaxYear}.`);
  }
  return { sourceTaxYear, targetTaxYear };
}

function requireSourceFile(store: ClientPayrollStore, clientId: string, sourceTaxYear: number): ClientPayrollFile {
  const matches = listClientPayrollFiles(store, clientId).filter((file) => file.taxYear === sourceTaxYear);
  if (matches.length === 0) fail('NOT_FOUND', `No payroll client file for ${clientId} tax year ${sourceTaxYear}.`);
  if (matches.length > 1) fail('INVALID_INPUT', `Ambiguous payroll client files for ${clientId} tax year ${sourceTaxYear}.`);
  const source = matches[0];
  if (source === undefined) fail('NOT_FOUND', `No payroll client file for ${clientId} tax year ${sourceTaxYear}.`);
  return source;
}

function findLink(
  store: ClientPayrollStore,
  clientId: string,
  sourceTaxYear: number,
  targetTaxYear: number,
): PayrollRolloverLink | undefined {
  return store.rollovers.find((link) =>
    link.clientId === clientId && link.sourceTaxYear === sourceTaxYear && link.targetTaxYear === targetTaxYear);
}

function buildLink(
  clientId: string,
  source: ClientPayrollFile,
  target: ClientPayrollFile,
  roster: { carried: readonly string[]; excluded: readonly string[] },
): PayrollRolloverLink {
  const base: Omit<PayrollRolloverLink, 'hash'> = {
    clientId,
    sourceTaxYear: source.taxYear,
    targetTaxYear: target.taxYear,
    sourceFileId: source.fileId,
    targetFileId: target.fileId,
    carriedEmployeeIds: roster.carried,
    excludedEmployeeIds: roster.excluded,
  };
  return { ...base, hash: sha256Canonical(base) };
}

function existingResult(
  store: ClientPayrollStore,
  link: PayrollRolloverLink,
): RolloverClientPayrollYearResult {
  const file = store.files.find((row) => row.fileId === link.targetFileId);
  if (file === undefined) fail('NOT_FOUND', `Rolled-over payroll file missing: ${link.targetFileId}`);
  return {
    alreadyRolledOver: true,
    store,
    file,
    link,
    carriedForwardEmployeeIds: link.carriedEmployeeIds,
    excludedEmployeeIds: link.excludedEmployeeIds,
  };
}

function assertTargetFree(store: ClientPayrollStore, clientId: string, targetTaxYear: number): void {
  if (findClientPayrollFile(store, clientId, targetTaxYear) !== undefined) {
    fail('INVALID_INPUT', `Payroll client file already exists for ${clientId} tax year ${targetTaxYear}.`);
  }
}

/** Rolls a client payroll file into targetTaxYear (default sourceTaxYear + 1). */
export function rolloverClientPayrollYear(
  store: ClientPayrollStore,
  input: RolloverClientPayrollYearInput,
): RolloverClientPayrollYearResult {
  const clientId = assertSafeClientId(input.clientId, 'clientId');
  const { sourceTaxYear, targetTaxYear } = resolveYears(input);
  const existing = findLink(store, clientId, sourceTaxYear, targetTaxYear);
  if (existing !== undefined) return existingResult(cloneStore(store), existing);
  const source = requireSourceFile(store, clientId, sourceTaxYear);
  assertTargetFree(store, clientId, targetTaxYear);
  const file = buildRolledPayrollFile(source, targetTaxYear);
  const carried = carryEmployees(source.employees).map((emp) => emp.id).sort((a, b) => a.localeCompare(b));
  const excluded = excludedEmployeeIds(source.employees);
  const link = buildLink(clientId, source, file, { carried, excluded });
  const next: ClientPayrollStore = {
    files: [...cloneStore(store).files, file],
    rollovers: [...store.rollovers, link],
  };
  return { alreadyRolledOver: false, store: next, file, link, carriedForwardEmployeeIds: carried, excludedEmployeeIds: excluded };
}

/** Alias for rolloverClientPayrollYear. */
export { rolloverClientPayrollYear as rolloverPayrollFile };
