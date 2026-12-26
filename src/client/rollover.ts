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

function findOwnedTarget(store: ClientPayrollStore, fileId: string, clientId: string): ClientPayrollFile {
  const matches = store.files.filter((row) => row.fileId === fileId);
  if (matches.length === 0) fail('NOT_FOUND', `Rolled-over payroll file missing: ${fileId}`);
  const owned = matches.filter((row) => row.clientId === clientId);
  if (owned.length === 0) {
    fail('INVALID_INPUT', `Rolled-over payroll file ${fileId} belongs to a different client.`);
  }
  const file = owned[0];
  if (file === undefined) fail('NOT_FOUND', `Rolled-over payroll file missing: ${fileId}`);
  return file;
}

function linkHashPayload(link: PayrollRolloverLink): Omit<PayrollRolloverLink, 'hash'> {
  return {
    clientId: link.clientId,
    sourceTaxYear: link.sourceTaxYear,
    targetTaxYear: link.targetTaxYear,
    sourceFileId: link.sourceFileId,
    targetFileId: link.targetFileId,
    carriedEmployeeIds: link.carriedEmployeeIds,
    excludedEmployeeIds: link.excludedEmployeeIds,
  };
}

function assertLinkHash(link: PayrollRolloverLink): void {
  if (sha256Canonical(linkHashPayload(link)) !== link.hash) {
    fail('INVALID_INPUT', `Rollover link hash mismatch for ${link.targetFileId}.`);
  }
}

function assertTargetTaxYear(file: ClientPayrollFile, targetTaxYear: number): void {
  if (file.taxYear !== targetTaxYear) {
    fail(
      'INVALID_INPUT',
      `Rolled-over payroll file tax year ${file.taxYear} does not match target tax year ${targetTaxYear}.`,
    );
  }
}

function existingResult(
  store: ClientPayrollStore,
  link: PayrollRolloverLink,
  clientId: string,
  targetTaxYear: number,
): RolloverClientPayrollYearResult {
  if (link.clientId !== clientId) {
    fail('INVALID_INPUT', `Rollover link for ${link.targetFileId} belongs to a different client.`);
  }
  const file = findOwnedTarget(store, link.targetFileId, clientId);
  assertLinkHash(link);
  assertTargetTaxYear(file, targetTaxYear);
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

function assertNoForeignFileId(store: ClientPayrollStore, fileId: string, clientId: string): void {
  if (store.files.some((row) => row.fileId === fileId && row.clientId !== clientId)) {
    fail('INVALID_INPUT', `Payroll fileId ${fileId} belongs to a different client.`);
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
  if (existing !== undefined) return existingResult(cloneStore(store), existing, clientId, targetTaxYear);
  const source = requireSourceFile(store, clientId, sourceTaxYear);
  assertTargetFree(store, clientId, targetTaxYear);
  const file = buildRolledPayrollFile(source, targetTaxYear);
  assertNoForeignFileId(store, file.fileId, clientId);
  const carried = carryEmployees(source.employees, clientId).map((emp) => emp.id).sort((a, b) => a.localeCompare(b));
  const excluded = excludedEmployeeIds(source.employees, clientId);
  const link = buildLink(clientId, source, file, { carried, excluded });
  const next: ClientPayrollStore = {
    files: [...cloneStore(store).files, file],
    rollovers: [...store.rollovers, link],
  };
  return { alreadyRolledOver: false, store: next, file, link, carriedForwardEmployeeIds: carried, excludedEmployeeIds: excluded };
}

/** Alias for rolloverClientPayrollYear. */
export { rolloverClientPayrollYear as rolloverPayrollFile };
