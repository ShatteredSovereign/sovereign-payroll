/**
 * File-backed non-destructive payroll store under <dataDir>/payroll/.
 * Enforces AES-256-GCM encryption at rest, atomic writes (FM-006), path containment (FM-008),
 * idempotency (FM-024), and period locks.
 */
import { join } from 'node:path';
import { fail } from '../core/errors.ts';
import {
  decryptVaultPayload,
  encryptVaultPayload,
  ensureSafeDir,
  isVaultEnvelope,
  maskSensitiveDigits,
  readJsonOrNull,
  resolveContainedPath,
  resolveVaultKey,
  sha256RegularFile,
  writeJsonAtomic,
  type VaultKeyOptions,
} from '../storage/index.ts';
import { assertNonNegativeCents } from '../core/money.ts';
import type { ContractorPaymentResult, ContractorRecord, EmployeeRecord, PayRunResult } from '../engine/types.ts';
import type { TaxYear } from '../tax-tables/types.ts';
import type { PayrollStoreSnapshot, RemittanceRecord } from './types.ts';

const STORE_FILENAME = 'payroll-store.json';
export const PAYROLL_STORE_AAD = 'sovereign-payroll:payroll-store:v1';
const DEFAULT_TAX_YEAR: TaxYear = 2026;

/** Options for loading or mutating the encrypted payroll store. */
export interface PayrollStoreOptions extends VaultKeyOptions {
  readonly companyName?: string;
  readonly taxYear?: TaxYear;
}

function emptySnapshot(companyName: string, taxYear: TaxYear): PayrollStoreSnapshot {
  return {
    schemaVersion: '1.0.0',
    taxYear,
    companyName,
    employees: [],
    contractors: [],
    payRuns: [],
    contractorBatches: [],
    remittances: [],
    lockedPeriods: [],
  };
}

function isSnapshotShape(value: unknown): value is PayrollStoreSnapshot {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as { schemaVersion?: unknown }).schemaVersion === '1.0.0'
  );
}

function parseDecryptedSnapshot(rawJson: string): PayrollStoreSnapshot {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson) as unknown;
  } catch {
    fail('VAULT_DECRYPT_FAILED', 'Decrypted payroll store payload is not valid JSON.');
  }
  if (!isSnapshotShape(parsed)) {
    fail('IO_ERROR', 'Unsupported or corrupted payroll store schema.');
  }
  return parsed;
}

function redactBankFields<T extends { readonly routingNumber?: string; readonly accountNumber?: string; readonly ssn?: string; readonly tin?: string }>(rec: T): T {
  const copy: Record<string, unknown> = { ...rec };
  delete copy['ssn'];
  delete copy['tin'];
  delete copy['routingNumber'];
  delete copy['accountNumber'];
  const maskedRouting = maskSensitiveDigits(rec.routingNumber);
  const maskedAccount = maskSensitiveDigits(rec.accountNumber);
  return {
    ...copy,
    ...(maskedRouting !== undefined ? { routingNumber: maskedRouting } : {}),
    ...(maskedAccount !== undefined ? { accountNumber: maskedAccount } : {}),
  } as T;
}

function redactCompanyBank(snapshot: PayrollStoreSnapshot): PayrollStoreSnapshot {
  const { bankRoutingNumber, bankAccountNumber, ...rest } = snapshot;
  const maskedRouting = maskSensitiveDigits(bankRoutingNumber);
  const maskedAccount = maskSensitiveDigits(bankAccountNumber);
  return {
    ...rest,
    ...(maskedRouting !== undefined ? { bankRoutingNumber: maskedRouting } : {}),
    ...(maskedAccount !== undefined ? { bankAccountNumber: maskedAccount } : {}),
  };
}

/** Redacts raw banking routing and account numbers to last-4 only for safe API/UI display. */
export function redactPayrollSnapshot(snapshot: PayrollStoreSnapshot): PayrollStoreSnapshot {
  return {
    ...redactCompanyBank(snapshot),
    employees: snapshot.employees.map(redactBankFields),
    contractors: snapshot.contractors.map(redactBankFields),
  };
}

/** Loads the payroll store snapshot from <payrollDataDir>/payroll-store.json (auto-migrating legacy plaintext). */
export function loadPayrollStore(
  payrollDataDir: string,
  defaults?: PayrollStoreOptions,
): PayrollStoreSnapshot {
  const safeDir = ensureSafeDir(payrollDataDir);
  const raw = readJsonOrNull(join(safeDir, STORE_FILENAME));
  if (raw === null) {
    return emptySnapshot(defaults?.companyName ?? 'Standalone Company', defaults?.taxYear ?? DEFAULT_TAX_YEAR);
  }
  if (isVaultEnvelope(raw)) {
    const key = resolveVaultKey(safeDir, defaults, 'read');
    const plaintext = decryptVaultPayload(raw, key, PAYROLL_STORE_AAD);
    return parseDecryptedSnapshot(plaintext);
  }
  if (isSnapshotShape(raw)) {
    // Auto-migrate legacy plaintext snapshot atomically to AES-256-GCM on load.
    savePayrollStore(safeDir, raw, defaults);
    return raw;
  }
  fail('IO_ERROR', 'Unsupported or corrupted payroll store file.');
}

/** Atomically encrypts (AES-256-GCM) and saves the payroll store snapshot with 0600 permissions. */
export function savePayrollStore(
  payrollDataDir: string,
  snapshot: PayrollStoreSnapshot,
  options?: VaultKeyOptions,
): void {
  const safeDir = ensureSafeDir(payrollDataDir);
  const key = resolveVaultKey(safeDir, options, 'write');
  const envelope = encryptVaultPayload(JSON.stringify(snapshot), key, PAYROLL_STORE_AAD);
  writeJsonAtomic(join(safeDir, STORE_FILENAME), envelope);
}

/** Explicitly migrates a legacy plaintext payroll-store.json to AES-256-GCM encryption at rest. */
export function migratePayrollStoreToEncrypted(
  payrollDataDir: string,
  options?: VaultKeyOptions,
): { readonly migrated: boolean } {
  const safeDir = ensureSafeDir(payrollDataDir);
  const raw = readJsonOrNull(join(safeDir, STORE_FILENAME));
  if (raw === null || isVaultEnvelope(raw)) return { migrated: false };
  if (!isSnapshotShape(raw)) {
    fail('IO_ERROR', 'Cannot migrate unrecognized or corrupted payroll store file.');
  }
  savePayrollStore(safeDir, raw, options);
  return { migrated: true };
}

/** Upserts a W-2 employee into the encrypted store. */
export function upsertEmployee(
  payrollDataDir: string,
  employee: EmployeeRecord,
  defaults?: PayrollStoreOptions,
): PayrollStoreSnapshot {
  const snap = loadPayrollStore(payrollDataDir, defaults);
  const filtered = snap.employees.filter((e) => e.id !== employee.id);
  const next: PayrollStoreSnapshot = { ...snap, employees: [...filtered, employee] };
  savePayrollStore(payrollDataDir, next, defaults);
  return next;
}

/** Upserts a 1099-NEC contractor into the encrypted store. */
export function upsertContractor(
  payrollDataDir: string,
  contractor: ContractorRecord,
  defaults?: PayrollStoreOptions,
): PayrollStoreSnapshot {
  const snap = loadPayrollStore(payrollDataDir, defaults);
  const filtered = snap.contractors.filter((c) => c.id !== contractor.id);
  const next: PayrollStoreSnapshot = { ...snap, contractors: [...filtered, contractor] };
  savePayrollStore(payrollDataDir, next, defaults);
  return next;
}

/** Records a calculated W-2 pay run with idempotency and period-lock enforcement. */
export function recordPayRun(
  payrollDataDir: string,
  run: PayRunResult,
  periodKey: string,
  options?: VaultKeyOptions,
): PayrollStoreSnapshot {
  const snap = loadPayrollStore(payrollDataDir, options);
  if (snap.lockedPeriods.includes(periodKey)) {
    fail('PERIOD_LOCKED', `Cannot record pay run in locked period: ${periodKey}`);
  }
  if (snap.payRuns.some((r) => r.idempotencyKey === run.idempotencyKey)) {
    fail('DUPLICATE_IDEMPOTENCY_KEY', `Duplicate pay run idempotency key: ${run.idempotencyKey}`);
  }
  const next: PayrollStoreSnapshot = { ...snap, payRuns: [...snap.payRuns, run] };
  savePayrollStore(payrollDataDir, next, options);
  return next;
}

/** Records a calculated 1099-NEC contractor payment batch with idempotency enforcement. */
export function recordContractorBatch(
  payrollDataDir: string,
  batch: ContractorPaymentResult,
  options?: VaultKeyOptions,
): PayrollStoreSnapshot {
  const snap = loadPayrollStore(payrollDataDir, options);
  if (snap.contractorBatches.some((b) => b.idempotencyKey === batch.idempotencyKey)) {
    fail('DUPLICATE_IDEMPOTENCY_KEY', `Duplicate contractor batch key: ${batch.idempotencyKey}`);
  }
  const next: PayrollStoreSnapshot = {
    ...snap,
    contractorBatches: [...snap.contractorBatches, batch],
  };
  savePayrollStore(payrollDataDir, next, options);
  return next;
}

/** Records a government portal remittance with optional confirmation receipt PDF hash. */
export function recordRemittance(
  payrollDataDir: string,
  input: Omit<RemittanceRecord, 'receiptPdfSha256'>,
  options?: VaultKeyOptions,
): { readonly snapshot: PayrollStoreSnapshot; readonly record: RemittanceRecord } {
  const snap = loadPayrollStore(payrollDataDir, options);
  if (snap.lockedPeriods.includes(input.periodKey)) {
    fail('PERIOD_LOCKED', `Cannot add remittance to locked period: ${input.periodKey}`);
  }
  assertNonNegativeCents(input.paidAmountCents, 'paidAmountCents');
  if (input.confirmationNumber.trim().length === 0) {
    fail('INVALID_INPUT', 'Portal confirmationNumber is required.');
  }
  let receiptPdfSha256: string | undefined;
  if (input.receiptPdfRelPath !== undefined) {
    const absReceipt = resolveContainedPath(payrollDataDir, input.receiptPdfRelPath);
    receiptPdfSha256 = sha256RegularFile(absReceipt);
  }
  const record: RemittanceRecord = {
    ...input,
    ...(receiptPdfSha256 !== undefined ? { receiptPdfSha256 } : {}),
  };
  const next: PayrollStoreSnapshot = { ...snap, remittances: [...snap.remittances, record] };
  savePayrollStore(payrollDataDir, next, options);
  return { snapshot: next, record };
}

/** Locks a reconciled payroll period so subsequent mutations fail closed. */
export function lockPayrollPeriod(
  payrollDataDir: string,
  periodKey: string,
  options?: VaultKeyOptions,
): PayrollStoreSnapshot {
  const snap = loadPayrollStore(payrollDataDir, options);
  if (snap.lockedPeriods.includes(periodKey)) return snap;
  const next: PayrollStoreSnapshot = {
    ...snap,
    lockedPeriods: [...snap.lockedPeriods, periodKey],
  };
  savePayrollStore(payrollDataDir, next, options);
  return next;
}
