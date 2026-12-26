/**
 * File-backed non-destructive payroll store under <dataDir>/payroll/.
 * Enforces atomic writes (FM-006), path containment (FM-008), idempotency (FM-024), and period locks.
 */
import { join } from 'node:path';
import { fail } from '../core/errors.ts';
import {
  ensureSafeDir,
  readJsonOrNull,
  resolveContainedPath,
  sha256RegularFile,
  writeJsonAtomic,
} from '../storage/fs-atomic.ts';
import { assertNonNegativeCents } from '../core/money.ts';
import type { ContractorPaymentResult, ContractorRecord, EmployeeRecord, PayRunResult } from '../engine/types.ts';
import type { TaxYear } from '../tax-tables/types.ts';
import type { PayrollStoreSnapshot, RemittanceRecord } from './types.ts';

const STORE_FILENAME = 'payroll-store.json';
const DEFAULT_TAX_YEAR: TaxYear = 2026;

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

/** Loads the payroll store snapshot from <payrollDataDir>/payroll-store.json. */
export function loadPayrollStore(
  payrollDataDir: string,
  defaults?: { companyName: string; taxYear: TaxYear },
): PayrollStoreSnapshot {
  const safeDir = ensureSafeDir(payrollDataDir);
  const existing = readJsonOrNull(join(safeDir, STORE_FILENAME)) as PayrollStoreSnapshot | null;
  if (existing) return existing;
  return emptySnapshot(defaults?.companyName ?? 'Standalone Company', defaults?.taxYear ?? DEFAULT_TAX_YEAR);
}

/** Atomically saves the payroll store snapshot. */
export function savePayrollStore(payrollDataDir: string, snapshot: PayrollStoreSnapshot): void {
  const safeDir = ensureSafeDir(payrollDataDir);
  writeJsonAtomic(join(safeDir, STORE_FILENAME), snapshot);
}

/** Upserts a W-2 employee into the store. */
export function upsertEmployee(
  payrollDataDir: string,
  employee: EmployeeRecord,
  defaults?: { companyName: string; taxYear: TaxYear },
): PayrollStoreSnapshot {
  const snap = loadPayrollStore(payrollDataDir, defaults);
  const filtered = snap.employees.filter((e) => e.id !== employee.id);
  const next: PayrollStoreSnapshot = { ...snap, employees: [...filtered, employee] };
  savePayrollStore(payrollDataDir, next);
  return next;
}

/** Upserts a 1099-NEC contractor into the store. */
export function upsertContractor(
  payrollDataDir: string,
  contractor: ContractorRecord,
  defaults?: { companyName: string; taxYear: TaxYear },
): PayrollStoreSnapshot {
  const snap = loadPayrollStore(payrollDataDir, defaults);
  const filtered = snap.contractors.filter((c) => c.id !== contractor.id);
  const next: PayrollStoreSnapshot = { ...snap, contractors: [...filtered, contractor] };
  savePayrollStore(payrollDataDir, next);
  return next;
}

/** Records a calculated W-2 pay run with idempotency and period-lock enforcement. */
export function recordPayRun(
  payrollDataDir: string,
  run: PayRunResult,
  periodKey: string,
): PayrollStoreSnapshot {
  const snap = loadPayrollStore(payrollDataDir);
  if (snap.lockedPeriods.includes(periodKey)) {
    fail('PERIOD_LOCKED', `Cannot record pay run in locked period: ${periodKey}`);
  }
  if (snap.payRuns.some((r) => r.idempotencyKey === run.idempotencyKey)) {
    fail('DUPLICATE_IDEMPOTENCY_KEY', `Duplicate pay run idempotency key: ${run.idempotencyKey}`);
  }
  const next: PayrollStoreSnapshot = { ...snap, payRuns: [...snap.payRuns, run] };
  savePayrollStore(payrollDataDir, next);
  return next;
}

/** Records a calculated 1099-NEC contractor payment batch with idempotency enforcement. */
export function recordContractorBatch(
  payrollDataDir: string,
  batch: ContractorPaymentResult,
): PayrollStoreSnapshot {
  const snap = loadPayrollStore(payrollDataDir);
  if (snap.contractorBatches.some((b) => b.idempotencyKey === batch.idempotencyKey)) {
    fail('DUPLICATE_IDEMPOTENCY_KEY', `Duplicate contractor batch key: ${batch.idempotencyKey}`);
  }
  const next: PayrollStoreSnapshot = {
    ...snap,
    contractorBatches: [...snap.contractorBatches, batch],
  };
  savePayrollStore(payrollDataDir, next);
  return next;
}

/** Records a government portal remittance with optional confirmation receipt PDF hash. */
export function recordRemittance(
  payrollDataDir: string,
  input: Omit<RemittanceRecord, 'receiptPdfSha256'>,
): { readonly snapshot: PayrollStoreSnapshot; readonly record: RemittanceRecord } {
  const snap = loadPayrollStore(payrollDataDir);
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
  savePayrollStore(payrollDataDir, next);
  return { snapshot: next, record };
}

/** Locks a reconciled payroll period so subsequent mutations fail closed. */
export function lockPayrollPeriod(payrollDataDir: string, periodKey: string): PayrollStoreSnapshot {
  const snap = loadPayrollStore(payrollDataDir);
  if (snap.lockedPeriods.includes(periodKey)) return snap;
  const next: PayrollStoreSnapshot = {
    ...snap,
    lockedPeriods: [...snap.lockedPeriods, periodKey],
  };
  savePayrollStore(payrollDataDir, next);
  return next;
}
