/**
 * Fail-closed verifier for sovereign.payroll.client-archive.v1 binder archives.
 */
import { fail } from '../core/errors.ts';
import { sha256Canonical } from './canonical.ts';
import { asRecord } from './copy.ts';
import { containsRawTin } from './mask.ts';
import type { ClientArchiveArtifactDigest, ClientPayrollArchiveVerification } from './types.ts';
import { CLIENT_ARCHIVE_SCHEMA } from './types.ts';

const TIN_KEYS: ReadonlySet<string> = new Set(['ssn', 'ein', 'tin']);

function assertMaskedTin(value: unknown, key: string | undefined): void {
  if (typeof value === 'string' && key !== undefined && TIN_KEYS.has(key) && containsRawTin(value)) {
    fail('INVALID_INPUT', 'Client payroll archive contains an unmasked SSN or TIN.');
  }
}

function walkRawTin(value: unknown, key: string | undefined): void {
  assertMaskedTin(value, key);
  if (Array.isArray(value)) {
    for (const item of value) walkRawTin(item, key);
    return;
  }
  if (typeof value !== 'object' || value === null) return;
  for (const [childKey, child] of Object.entries(value as Record<string, unknown>)) {
    walkRawTin(child, childKey);
  }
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

/** Verifies schema, masked TINs, per-artifact digests, and the manifest checksum. */
export function verifyClientPayrollArchive(raw: unknown): ClientPayrollArchiveVerification {
  const rec = asRecord(raw, 'client payroll archive');
  requireSchema(rec);
  if (typeof rec['clientId'] !== 'string') fail('INVALID_INPUT', 'Client payroll archive clientId is required.');
  walkRawTin(rec, undefined);
  verifyArtifacts(rec);
  const manifestSha256 = verifyManifest(rec);
  return { ok: true, clientId: rec['clientId'], manifestSha256 };
}
