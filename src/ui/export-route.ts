/**
 * GET export routes for local UI packets.
 */
import type { ServerResponse } from 'node:http';
import { PayrollError } from '../core/errors.ts';
import type { VaultKeyOptions } from '../storage/vault-key.ts';
import { exportEftpsPacket, exportEfw2, exportForm941, exportGlJournal, exportNacha, exportPayStubs, exportStateUi, exportW2, type ExportPacket } from './exports.ts';
import { sendDownload, sendJson } from './http-util.ts';

const HTTP_BAD_REQUEST = 400;

function quarterOf(raw: string | null): 1 | 2 | 3 | 4 | null {
  if (raw === '1' || raw === '2' || raw === '3' || raw === '4') return Number(raw) as 1 | 2 | 3 | 4;
  return null;
}

function runExport(path: string, runId: string, payrollDataDir: string, vault: VaultKeyOptions): ExportPacket | null {
  if (path === '/export/stubs') return exportPayStubs(payrollDataDir, runId, vault);
  if (path === '/export/nacha') return exportNacha(payrollDataDir, runId, vault);
  if (path === '/export/gl') return exportGlJournal(payrollDataDir, runId, vault);
  if (path === '/export/eftps') return exportEftpsPacket(payrollDataDir, runId, vault);
  return null;
}

function quarterExport(path: string, query: URLSearchParams, payrollDataDir: string, vault: VaultKeyOptions): ExportPacket | null {
  const quarter = quarterOf(query.get('quarter'));
  if (quarter === null) return null;
  if (path === '/export/941') return exportForm941(payrollDataDir, quarter, vault);
  if (path === '/export/suta') {
    const fmt = query.get('format') === 'csv' ? 'csv' : 'txt';
    const acct = query.get('account') ?? undefined;
    return exportStateUi(payrollDataDir, { quarter, format: fmt, ...(acct !== undefined ? { stateAccountNumber: acct } : {}) }, vault);
  }
  return null;
}

function packetFor(path: string, query: URLSearchParams, payrollDataDir: string, vault: VaultKeyOptions): ExportPacket | null {
  const runPacket = runExport(path, query.get('runId') ?? '', payrollDataDir, vault);
  if (runPacket !== null) return runPacket;
  if (path === '/export/w2') return exportW2(payrollDataDir, vault);
  if (path === '/export/efw2') {
    const mode = query.get('mode') === 'la-ldr' ? 'la-ldr' : 'ssa';
    return exportEfw2(payrollDataDir, mode, vault);
  }
  return quarterExport(path, query, payrollDataDir, vault);
}

/** Export request context for a single GET. */
export interface ExportRequest {
  readonly path: string;
  readonly query: URLSearchParams;
  readonly payrollDataDir: string;
  readonly vault: VaultKeyOptions;
}

/** Serves a download packet or returns false when the path is not an export. */
export function handleExportGet(req: ExportRequest, res: ServerResponse): boolean {
  if (!req.path.startsWith('/export/')) return false;
  try {
    const packet = packetFor(req.path, req.query, req.payrollDataDir, req.vault);
    if (packet === null) {
      sendJson(res, HTTP_BAD_REQUEST, { error: 'Invalid export request' });
      return true;
    }
    sendDownload(res, packet.filename, packet.contentType, packet.body);
    return true;
  } catch (err) {
    // intentional-fallback: export failures return a 400 JSON error without leaking internals.
    const message = err instanceof PayrollError ? err.message : 'Export failed';
    sendJson(res, HTTP_BAD_REQUEST, { error: message });
    return true;
  }
}
