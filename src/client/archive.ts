/**
 * Deterministic masked client-binder archive exporter.
 */
import { sha256Canonical } from './canonical.ts';
import {
  buildArtifactDigests,
  collectMaskedFiles,
  collectMaskedFilings,
  collectMaskedPayRuns,
} from './archive-build.ts';
import { assertSafeClientId, listClientYears } from './ids.ts';
import type { ClientPayrollArchive, ClientPayrollStore, PayrollRolloverLink } from './types.ts';
import { CLIENT_ARCHIVE_SCHEMA } from './types.ts';

function clientRollovers(store: ClientPayrollStore, clientId: string): PayrollRolloverLink[] {
  return store.rollovers
    .filter((link) => link.clientId === clientId)
    .slice()
    .sort((a, b) => a.sourceTaxYear - b.sourceTaxYear || a.targetTaxYear - b.targetTaxYear);
}

/** Exports a portable, SHA-256 sealed, SSN/TIN-masked client-binder archive. */
export function exportClientPayrollArchive(store: ClientPayrollStore, clientId: string): ClientPayrollArchive {
  const id = assertSafeClientId(clientId, 'clientId');
  const payrollFiles = collectMaskedFiles(store, id);
  const payRuns = collectMaskedPayRuns(store, id);
  const filings = collectMaskedFilings(store, id);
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
