/**
 * Deterministic masked client-binder archive exporter.
 */
import { fail } from '../core/errors.ts';
import { sha256Canonical } from './canonical.ts';
import {
  buildArtifactDigests,
  collectMaskedFiles,
  collectMaskedFilings,
  collectMaskedPayRuns,
} from './archive-build.ts';
import { assertSafeClientId, listClientPayrollFiles, listClientYears } from './ids.ts';
import type { ClientPayrollArchive, ClientPayrollStore, PayrollRolloverLink } from './types.ts';
import { CLIENT_ARCHIVE_SCHEMA } from './types.ts';

/** Optional binder export flags. Masking stays on unless includeSensitive is true. */
export interface ExportClientPayrollArchiveOptions {
  readonly includeSensitive?: boolean;
}

function clientRollovers(store: ClientPayrollStore, clientId: string): PayrollRolloverLink[] {
  return store.rollovers
    .filter((link) => link.clientId === clientId)
    .slice()
    .sort((a, b) => a.sourceTaxYear - b.sourceTaxYear || a.targetTaxYear - b.targetTaxYear);
}

function requireClientFiles(store: ClientPayrollStore, clientId: string): void {
  if (listClientPayrollFiles(store, clientId).length === 0) {
    fail('NOT_FOUND', `No payroll client file for ${clientId}.`);
  }
}

/** Exports a portable, SHA-256 sealed, SSN/TIN-masked client-binder archive. */
export function exportClientPayrollArchive(
  store: ClientPayrollStore,
  clientId: string,
  options: ExportClientPayrollArchiveOptions = {},
): ClientPayrollArchive {
  const id = assertSafeClientId(clientId, 'clientId');
  requireClientFiles(store, id);
  const includeSensitive = options.includeSensitive === true;
  const payrollFiles = collectMaskedFiles(store, id, includeSensitive);
  const payRuns = collectMaskedPayRuns(store, id, includeSensitive);
  const filings = collectMaskedFilings(store, id, includeSensitive);
  const rolloverLinks = clientRollovers(store, id);
  const body: Omit<ClientPayrollArchive, 'manifestSha256'> = {
    schemaVersion: CLIENT_ARCHIVE_SCHEMA,
    clientId: id,
    years: listClientYears(store, id),
    payrollFiles,
    payRuns,
    filings,
    rolloverLinks,
    artifacts: buildArtifactDigests(payrollFiles, payRuns, filings, rolloverLinks),
  };
  return { ...body, manifestSha256: sha256Canonical(body) };
}
