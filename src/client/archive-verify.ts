/**
 * Fail-closed verifier for sovereign.payroll.client-archive.v1 binder archives.
 */
import { fail } from '../core/errors.ts';
import { sha256Canonical } from './canonical.ts';
import { asRecord } from './copy.ts';
import { containsRawTin } from './mask.ts';
import {
  containsRawIdentifier,
  isUnmaskedNumericSecret,
  isAccountMapKey,
  isUnmaskedSensitive,
  sensitiveKind,
} from './sensitive.ts';
import type { ClientArchiveArtifactDigest, ClientPayrollArchiveVerification } from './types.ts';
import { CLIENT_ARCHIVE_SCHEMA } from './types.ts';

function leakMessage(): never {
  fail('INVALID_INPUT', 'Client payroll archive contains an unmasked SSN, TIN, routing, or account number.');
}

function assertMaskedString(value: string, key: string | undefined): void {
  if (containsRawIdentifier(value)) leakMessage();
  if (key === undefined) return;
  if (sensitiveKind(key) !== undefined && containsRawTin(value) && !value.includes('*')) leakMessage();
  if (isUnmaskedSensitive(key, value)) leakMessage();
}

function walkLeafSecret(value: unknown, key: string | undefined): boolean {
  if (typeof value === 'string') {
    assertMaskedString(value, key);
    return true;
  }
  if (typeof value === 'number' && isUnmaskedNumericSecret(key, value)) leakMessage();
  return typeof value === 'number';
}

function walkAccountMap(value: unknown): boolean {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  for (const mapped of Object.values(value as Record<string, unknown>)) {
    if (typeof mapped === 'string' && mapped.length > 0 && !mapped.includes('*')) leakMessage();
  }
  return true;
}

function walkArchiveObject(value: Record<string, unknown>): void {
  for (const [childKey, child] of Object.entries(value)) {
    if (isAccountMapKey(childKey) && walkAccountMap(child)) continue;
    walkArchiveSecrets(child, childKey);
  }
}

function walkArchiveSecrets(value: unknown, key: string | undefined): void {
  if (walkLeafSecret(value, key)) return;
  if (Array.isArray(value)) {
    for (const item of value) walkArchiveSecrets(item, key);
    return;
  }
  if (typeof value !== 'object' || value === null) return;
  walkArchiveObject(value as Record<string, unknown>);
}

function requireSchema(rec: Record<string, unknown>): void {
  if (rec['schemaVersion'] !== CLIENT_ARCHIVE_SCHEMA) {
    fail('INVALID_INPUT', 'Client payroll archive schemaVersion mismatch.');
  }
}

function asUnknownArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function labeled(prefix: string, items: readonly unknown[]): { id: string; payload: unknown }[] {
  return items.map((payload, idx) => ({ id: `${prefix}:${idx}`, payload }));
}

function artifactPayloads(rec: Record<string, unknown>): { id: string; payload: unknown }[] {
  const filings = asRecord(rec['filings'] ?? {}, 'filings');
  return [
    ...labeled('file', asUnknownArray(rec['payrollFiles'])),
    ...labeled('pay-run', asUnknownArray(rec['payRuns'])),
    ...labeled('941', asUnknownArray(filings['quarterly941'])),
    ...labeled('940', asUnknownArray(filings['annual940'])),
    ...labeled('w2', asUnknownArray(filings['w2'])),
    ...labeled('rollover', asUnknownArray(rec['rolloverLinks'])),
  ];
}

function assertArtifactMatch(
  expected: { id: string; payload: unknown } | undefined,
  actual: ClientArchiveArtifactDigest | undefined,
): void {
  if (expected === undefined || actual === undefined) fail('INVALID_INPUT', 'Client payroll archive artifact missing.');
  if (actual.id !== expected.id || actual.sha256 !== sha256Canonical(expected.payload)) {
    fail('INVALID_INPUT', `Client payroll archive artifact digest mismatch: ${expected.id}`);
  }
}

function verifyArtifacts(rec: Record<string, unknown>): void {
  const listed = Array.isArray(rec['artifacts']) ? rec['artifacts'] as ClientArchiveArtifactDigest[] : [];
  const payloads = artifactPayloads(rec);
  if (listed.length !== payloads.length) fail('INVALID_INPUT', 'Client payroll archive artifact count mismatch.');
  for (let i = 0; i < payloads.length; i += 1) assertArtifactMatch(payloads[i], listed[i]);
}

const SHA256_HEX_LENGTH = 64;

function verifyManifest(rec: Record<string, unknown>): string {
  const claimed = rec['manifestSha256'];
  if (typeof claimed !== 'string' || claimed.length !== SHA256_HEX_LENGTH) {
    fail('INVALID_INPUT', 'Client payroll archive manifestSha256 is missing or malformed.');
  }
  const body = { ...rec };
  delete body['manifestSha256'];
  const actual = sha256Canonical(body);
  if (actual !== claimed) fail('INVALID_INPUT', 'Client payroll archive manifest checksum mismatch.');
  return claimed;
}

/** Verifies schema, recursively masked secrets, per-artifact digests, and the manifest checksum. */
export function verifyClientPayrollArchive(raw: unknown): ClientPayrollArchiveVerification {
  const rec = asRecord(raw, 'client payroll archive');
  requireSchema(rec);
  if (typeof rec['clientId'] !== 'string') fail('INVALID_INPUT', 'Client payroll archive clientId is required.');
  walkArchiveSecrets(rec, undefined);
  verifyArtifacts(rec);
  const manifestSha256 = verifyManifest(rec);
  return { ok: true, clientId: rec['clientId'], manifestSha256 };
}
