/**
 * Fail-closed client-file identifier, tax-year validators, and catalog queries.
 */
import { fail } from '../core/errors.ts';
import type { ClientPayrollFile, ClientPayrollStore } from './types.ts';

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const RESERVED_IDS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);
const MIN_TAX_YEAR = 2000;
const MAX_TAX_YEAR = 2100;

/** Validates a client, engagement, or file identifier. */
export function assertSafeClientId(raw: string, label: string): string {
  const value = raw.trim();
  if (!ID_PATTERN.test(value) || RESERVED_IDS.has(value)) {
    fail('INVALID_INPUT', `${label} must be 1-64 characters of letters, digits, '.', '_' or '-' and start alphanumeric.`);
  }
  return value;
}

/** Validates an optional identifier; blank values are treated as omitted. */
export function optionalSafeClientId(raw: string | undefined, label: string): string | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return undefined;
  return assertSafeClientId(trimmed, label);
}

/** Validates a client-file tax year independent of the engine's 2024-2026 table pack. */
export function assertClientTaxYear(year: number, label: string): number {
  if (!Number.isInteger(year) || year < MIN_TAX_YEAR || year > MAX_TAX_YEAR) {
    fail('INVALID_INPUT', `${label} must be an integer tax year between ${MIN_TAX_YEAR} and ${MAX_TAX_YEAR}.`);
  }
  return year;
}

function compareFiles(a: ClientPayrollFile, b: ClientPayrollFile): number {
  if (a.taxYear !== b.taxYear) return a.taxYear - b.taxYear;
  return a.fileId.localeCompare(b.fileId);
}

/** Lists payroll client files bound to clientId, sorted by tax year then fileId. */
export function listClientPayrollFiles(store: ClientPayrollStore, clientId: string): ClientPayrollFile[] {
  const id = assertSafeClientId(clientId, 'clientId');
  return store.files.filter((file) => file.clientId === id).slice().sort(compareFiles);
}

/** Distinct tax years present for a client, sorted ascending. */
export function listClientYears(store: ClientPayrollStore, clientId: string): number[] {
  const years = new Set(listClientPayrollFiles(store, clientId).map((file) => file.taxYear));
  return [...years].sort((a, b) => a - b);
}

/** Finds the unique client payroll file for (clientId, taxYear), or undefined. */
export function findClientPayrollFile(
  store: ClientPayrollStore,
  clientId: string,
  taxYear: number,
): ClientPayrollFile | undefined {
  const matches = listClientPayrollFiles(store, clientId).filter((file) => file.taxYear === taxYear);
  return matches[0];
}

