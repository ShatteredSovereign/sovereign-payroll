/**
 * Builds masked client-binder artifacts and per-artifact SHA-256 digests.
 */
import { sha256Canonical } from './canonical.ts';
import { isolateClientPayrollFile } from './archive-isolate.ts';
import { maskArchiveRecord, maskPayrollFile } from './archive-mask.ts';
import { listClientPayrollFiles } from './ids.ts';
import type { ClientArchiveArtifactDigest, ClientPayrollFile, ClientPayrollStore } from './types.ts';

function digest(id: string, kind: string, payload: unknown): ClientArchiveArtifactDigest {
  return { id, kind, sha256: sha256Canonical(payload) };
}

function clientFiles(store: ClientPayrollStore, clientId: string): ClientPayrollFile[] {
  return listClientPayrollFiles(store, clientId).map((file) => isolateClientPayrollFile(file, clientId));
}

function filingsOfKind(file: ClientPayrollFile, kind: '941' | '940' | 'W-2', includeSensitive: boolean): unknown[] {
  return file.filings.filter((row) => row.kind === kind).map((row) => maskArchiveRecord(row, includeSensitive));
}

/** Collects masked payroll files for a client, sorted by tax year. */
export function collectMaskedFiles(
  store: ClientPayrollStore,
  clientId: string,
  includeSensitive = false,
): Record<string, unknown>[] {
  return clientFiles(store, clientId).map((file) => maskPayrollFile(file, includeSensitive));
}

/** Collects masked pay runs across a client's years. */
export function collectMaskedPayRuns(
  store: ClientPayrollStore,
  clientId: string,
  includeSensitive = false,
): unknown[] {
  return clientFiles(store, clientId).flatMap((file) =>
    file.payRuns.map((run) => maskArchiveRecord(run, includeSensitive)));
}

/** Collects masked 941 / 940 / W-2 filing summaries. */
export function collectMaskedFilings(
  store: ClientPayrollStore,
  clientId: string,
  includeSensitive = false,
): {
  quarterly941: unknown[];
  annual940: unknown[];
  w2: unknown[];
} {
  const files = clientFiles(store, clientId);
  return {
    quarterly941: files.flatMap((file) => filingsOfKind(file, '941', includeSensitive)),
    annual940: files.flatMap((file) => filingsOfKind(file, '940', includeSensitive)),
    w2: files.flatMap((file) => filingsOfKind(file, 'W-2', includeSensitive)),
  };
}

/** Builds per-artifact digests for files, pay runs, filings, and rollover links. */
export function buildArtifactDigests(
  files: readonly unknown[],
  payRuns: readonly unknown[],
  filings: { quarterly941: readonly unknown[]; annual940: readonly unknown[]; w2: readonly unknown[] },
  rollovers: readonly unknown[],
): ClientArchiveArtifactDigest[] {
  const fileDigests = files.map((file, idx) => digest(`file:${idx}`, 'payroll-file', file));
  const runDigests = payRuns.map((run, idx) => digest(`pay-run:${idx}`, 'pay-run', run));
  const q941 = filings.quarterly941.map((row, idx) => digest(`941:${idx}`, 'form-941', row));
  const a940 = filings.annual940.map((row, idx) => digest(`940:${idx}`, 'form-940', row));
  const w2 = filings.w2.map((row, idx) => digest(`w2:${idx}`, 'form-w2', row));
  const links = rollovers.map((row, idx) => digest(`rollover:${idx}`, 'rollover-link', row));
  return [...fileDigests, ...runDigests, ...q941, ...a940, ...w2, ...links];
}
