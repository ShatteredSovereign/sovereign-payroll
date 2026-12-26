/**
 * Masks SSNs, TINs, EINs, and bank fields on client-binder archive payloads.
 */
import { maskSensitiveDigits } from '../storage/vault-crypto.ts';
import { deepCopySafe } from './copy.ts';
import { maskEin, maskSsn } from './mask.ts';

function maskBank(rec: Record<string, unknown>): void {
  if (typeof rec['routingNumber'] === 'string') rec['routingNumber'] = maskSensitiveDigits(rec['routingNumber']);
  if (typeof rec['accountNumber'] === 'string') rec['accountNumber'] = maskSensitiveDigits(rec['accountNumber']);
}

function maskEmployee(value: unknown): unknown {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return value;
  const rec = deepCopySafe(value) as Record<string, unknown>;
  const last4 = typeof rec['ssnLast4'] === 'string' ? rec['ssnLast4'] : undefined;
  const ssn = typeof rec['ssn'] === 'string' ? rec['ssn'] : undefined;
  const masked = maskSsn(ssn, last4);
  if (masked !== undefined) rec['ssn'] = masked;
  if (last4 !== undefined) rec['ssnLast4'] = last4;
  maskBank(rec);
  return rec;
}

function maskContractor(value: unknown): unknown {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return value;
  const rec = deepCopySafe(value) as Record<string, unknown>;
  const last4 = typeof rec['tinLast4'] === 'string' ? rec['tinLast4'] : undefined;
  const tin = typeof rec['tin'] === 'string' ? rec['tin'] : undefined;
  const masked = maskEin(tin, last4);
  if (masked !== undefined) rec['tin'] = masked;
  maskBank(rec);
  return rec;
}

function maskList(value: unknown, maskItem: (item: unknown) => unknown): unknown[] {
  return Array.isArray(value) ? value.map((item) => maskItem(item)) : [];
}

/** Masks a payroll client file for binder export. */
export function maskPayrollFile(file: unknown): Record<string, unknown> {
  const rec = deepCopySafe(file) as Record<string, unknown>;
  if (typeof rec['ein'] === 'string') rec['ein'] = maskEin(rec['ein']);
  rec['employees'] = maskList(rec['employees'], maskEmployee);
  rec['contractors'] = maskList(rec['contractors'], maskContractor);
  return rec;
}

/** Masks a filing or pay-run artifact without leaking TINs. */
export function maskArchiveRecord(value: unknown): unknown {
  if (typeof value !== 'object' || value === null) return value;
  const rec = deepCopySafe(value) as Record<string, unknown>;
  if (typeof rec['ein'] === 'string') rec['ein'] = maskEin(rec['ein']);
  if (typeof rec['ssn'] === 'string') rec['ssn'] = maskSsn(rec['ssn']);
  if (typeof rec['tin'] === 'string') rec['tin'] = maskEin(rec['tin']);
  return rec;
}
