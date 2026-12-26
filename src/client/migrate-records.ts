/**
 * Additive migration of nested payroll client-file records.
 * Unknown fields on older or newer records are preserved.
 */
import { asArray, asRecord } from './copy.ts';
import { optionalSafeClientId } from './ids.ts';

function overlayOptionalId(
  rec: Record<string, unknown>,
  key: 'clientId' | 'engagementId',
): Record<string, unknown> {
  const raw = rec[key];
  if (typeof raw !== 'string') return rec;
  const id = optionalSafeClientId(raw, key);
  if (id === undefined) {
    return Object.fromEntries(Object.entries(rec).filter(([entryKey]) => entryKey !== key));
  }
  return { ...rec, [key]: id };
}

function migrateObject(value: unknown, label: string): Record<string, unknown> {
  const rec = asRecord(value, label);
  return overlayOptionalId(overlayOptionalId(rec, 'clientId'), 'engagementId');
}

/** Migrates employee records while preserving unknown fields. */
export function migrateEmployees(value: unknown): unknown[] {
  return asArray(value).map((item, idx) => migrateObject(item, `employees[${idx}]`));
}

/** Migrates contractor records while preserving unknown fields. */
export function migrateContractors(value: unknown): unknown[] {
  return asArray(value).map((item, idx) => migrateObject(item, `contractors[${idx}]`));
}

/** Migrates pay-run records while preserving unknown fields. */
export function migratePayRuns(value: unknown): unknown[] {
  return asArray(value).map((item, idx) => migrateObject(item, `payRuns[${idx}]`));
}

/** Migrates filing records while preserving unknown fields. */
export function migrateFilings(value: unknown): unknown[] {
  return asArray(value).map((item, idx) => migrateObject(item, `filings[${idx}]`));
}

/** Migrates a generic nested list of objects. */
export function migrateObjectList(value: unknown, label: string): unknown[] {
  return asArray(value).map((item, idx) => asRecord(item, `${label}[${idx}]`));
}
