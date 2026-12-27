/**
 * Recursively masks SSNs, TINs, EINs, bank fields, and state account numbers
 * on client-binder archive payloads.
 */
import { maskSensitiveDigits } from '../storage/vault-crypto.ts';
import { deepCopySafe } from './copy.ts';
import { maskEin, maskSsn } from './mask.ts';
import { isAccountMapKey, rawIdentifierKind, sensitiveKind, type SensitiveKind } from './sensitive.ts';

const BLOCKED_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);

function maskKnownKind(kind: SensitiveKind, value: string): string {
  if (kind === 'ssn') return maskSsn(value) ?? '***-**-****';
  if (kind === 'ein') return maskEin(value) ?? '**-******';
  return maskSensitiveDigits(value) ?? '****';
}

function maskEmbeddedIdentifiers(value: string): string {
  const dashedSsn = value.replace(/\b\d{3}-\d{2}-\d{4}\b/g, (match) => maskSsn(match) ?? '***-**-****');
  const dashedEin = dashedSsn.replace(/\b\d{2}-\d{7}\b/g, (match) => maskEin(match) ?? '**-******');
  return dashedEin.replace(/\b\d{9}\b/g, (match) => maskSsn(match) ?? '***-**-****');
}

function maskUnknownLeaf(value: string): string {
  const raw = rawIdentifierKind(value);
  if (raw === 'ssn') return maskSsn(value) ?? value;
  if (raw === 'ein') return maskEin(value) ?? value;
  return maskEmbeddedIdentifiers(value);
}

function maskLeaf(key: string | undefined, value: string): string {
  if (key === undefined) return maskUnknownLeaf(value);
  const kind = sensitiveKind(key);
  if (kind === undefined) return maskUnknownLeaf(value);
  return maskKnownKind(kind, value);
}

function maskNumericLeaf(key: string | undefined, value: number): unknown {
  if (!Number.isFinite(value)) return value;
  if (key !== undefined && sensitiveKind(key) !== undefined) return maskLeaf(key, String(value));
  return value;
}

function applyTinFallbacks(rec: Record<string, unknown>): void {
  if (typeof rec['ssnLast4'] === 'string' && typeof rec['ssn'] !== 'string') {
    rec['ssn'] = maskSsn(undefined, rec['ssnLast4']);
  }
  if (typeof rec['tinLast4'] === 'string' && typeof rec['tin'] !== 'string') {
    rec['tin'] = maskEin(undefined, rec['tinLast4']);
  }
}

function maskAccountMap(value: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value)) {
    if (!Object.hasOwn(value, key) || BLOCKED_KEYS.has(key)) continue;
    const item = value[key];
    out[key] = typeof item === 'string' ? (maskSensitiveDigits(item) ?? '****') : deepMaskValue(item, key, false);
  }
  return out;
}

function maskChild(key: string, child: unknown, includeSensitive: boolean): unknown {
  if (isAccountMapKey(key) && typeof child === 'object' && child !== null && !Array.isArray(child)) {
    return maskAccountMap(child as Record<string, unknown>);
  }
  return deepMaskValue(child, key, includeSensitive);
}

function maskObject(value: Record<string, unknown>, includeSensitive: boolean): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value)) {
    if (!Object.hasOwn(value, key) || BLOCKED_KEYS.has(key)) continue;
    out[key] = maskChild(key, value[key], includeSensitive);
  }
  if (!includeSensitive) applyTinFallbacks(out);
  return out;
}

/** Deep-masks one archive node unless an unmasked export was requested. */
export function deepMaskValue(value: unknown, key: string | undefined, includeSensitive: boolean): unknown {
  if (includeSensitive) return deepCopySafe(value);
  if (Array.isArray(value)) return value.map((item) => deepMaskValue(item, key, false));
  if (typeof value === 'object' && value !== null) return maskObject(value as Record<string, unknown>, false);
  if (typeof value === 'string') return maskLeaf(key, value);
  if (typeof value === 'number') return maskNumericLeaf(key, value);
  return value;
}

function asMaskedRecord(value: unknown): Record<string, unknown> {
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

/** Masks a payroll client file for binder export. */
export function maskPayrollFile(file: unknown, includeSensitive = false): Record<string, unknown> {
  const rec = asMaskedRecord(deepMaskValue(file, undefined, includeSensitive));
  if (!Array.isArray(rec['employees'])) rec['employees'] = [];
  if (!Array.isArray(rec['contractors'])) rec['contractors'] = [];
  return rec;
}

/** Masks a filing, pay-run, remittance, or nested bank artifact without leaking secrets. */
export function maskArchiveRecord(value: unknown, includeSensitive = false): unknown {
  return deepMaskValue(value, undefined, includeSensitive);
}
