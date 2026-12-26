/**
 * Lossless additive schema migration for payroll client files and catalogs.
 * Unknown fields survive annual tax-table and form updates.
 */
import { fail } from '../core/errors.ts';
import { asArray, asRecord } from './copy.ts';
import { assertClientTaxYear, optionalSafeClientId } from './ids.ts';
import {
  migrateContractors,
  migrateEmployees,
  migrateFilings,
  migrateObjectList,
  migratePayRuns,
} from './migrate-records.ts';
import type { ClientPayrollFile, ClientPayrollStore } from './types.ts';
import { CLIENT_FILE_SCHEMA } from './types.ts';

function readString(rec: Record<string, unknown>, key: string, fallback: string): string {
  const value = rec[key];
  return typeof value === 'string' && value.trim().length > 0 ? value : fallback;
}

function readTaxYear(rec: Record<string, unknown>): number {
  const value = rec['taxYear'];
  if (typeof value !== 'number') fail('INVALID_INPUT', 'client payroll file taxYear is required.');
  return assertClientTaxYear(value, 'taxYear');
}

function defaultFileId(rec: Record<string, unknown>, taxYear: number): string {
  const clientId = typeof rec['clientId'] === 'string' ? rec['clientId'] : 'unbound';
  return `payroll:${clientId}:${taxYear}`;
}

function bindOptionalIds(rec: Record<string, unknown>): Record<string, unknown> {
  const clientId = typeof rec['clientId'] === 'string' ? optionalSafeClientId(rec['clientId'], 'clientId') : undefined;
  const engagementId = typeof rec['engagementId'] === 'string'
    ? optionalSafeClientId(rec['engagementId'], 'engagementId')
    : undefined;
  const next = { ...rec };
  if (clientId !== undefined) next['clientId'] = clientId;
  else delete next['clientId'];
  if (engagementId !== undefined) next['engagementId'] = engagementId;
  else delete next['engagementId'];
  return next;
}

/** Migrates one stored payroll client file without dropping unknown fields. */
export function migratePayrollClientFile(raw: unknown): ClientPayrollFile {
  const rec = bindOptionalIds(asRecord(raw, 'payroll client file'));
  const taxYear = readTaxYear(rec);
  const fileId = readString(rec, 'fileId', defaultFileId(rec, taxYear));
  return {
    ...rec,
    schemaVersion: readString(rec, 'schemaVersion', CLIENT_FILE_SCHEMA),
    fileId,
    taxYear,
    companyName: readString(rec, 'companyName', 'Standalone Company'),
    employees: migrateEmployees(rec['employees']) as ClientPayrollFile['employees'],
    contractors: migrateContractors(rec['contractors']) as ClientPayrollFile['contractors'],
    payRuns: migratePayRuns(rec['payRuns']) as ClientPayrollFile['payRuns'],
    contractorBatches: migrateObjectList(rec['contractorBatches'], 'contractorBatches') as ClientPayrollFile['contractorBatches'],
    remittances: migrateObjectList(rec['remittances'], 'remittances') as ClientPayrollFile['remittances'],
    lockedPeriods: asArray(rec['lockedPeriods']).filter((item): item is string => typeof item === 'string'),
    filings: migrateFilings(rec['filings']) as ClientPayrollFile['filings'],
  };
}

function migrateRollovers(value: unknown): ClientPayrollStore['rollovers'] {
  return migrateObjectList(value, 'rollovers') as ClientPayrollStore['rollovers'];
}

/** Migrates a catalog or a single client file into a multi-year store. */
export function migratePayrollClientCatalog(raw: unknown): ClientPayrollStore {
  if (Array.isArray(raw)) {
    return { files: raw.map((item) => migratePayrollClientFile(item)), rollovers: [] };
  }
  const rec = asRecord(raw, 'payroll client catalog');
  if (Array.isArray(rec['files'])) {
    return {
      ...rec,
      files: rec['files'].map((item) => migratePayrollClientFile(item)),
      rollovers: migrateRollovers(rec['rollovers']),
    };
  }
  return { files: [migratePayrollClientFile(rec)], rollovers: [] };
}
