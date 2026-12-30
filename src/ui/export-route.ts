/**
 * GET export routes for local UI packets.
 */
import type { ServerResponse } from 'node:http';
import { PayrollError } from '../core/errors.ts';
import type { VaultKeyOptions } from '../storage/vault-key.ts';
import { exportEftpsPacket, exportEfw2, exportForm940, exportForm941, exportGlJournal, exportNacha, exportPayStubs, exportStateUi, exportW2, type ExportPacket } from './exports.ts';
import { sendDownload, sendHtml, sendJson } from './http-util.ts';
import { escapeHtml } from './brand.ts';

const HTTP_OK = 200;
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

function sutaExport(query: URLSearchParams, quarter: 1 | 2 | 3 | 4, payrollDataDir: string, vault: VaultKeyOptions): ExportPacket {
  const format = query.get('format') === 'csv' ? 'csv' : 'txt';
  const acct = query.get('account');
  return exportStateUi(
    payrollDataDir,
    { quarter, format, ...(acct !== null ? { stateAccountNumber: acct } : {}) },
    vault,
  );
}

function quarterExport(path: string, query: URLSearchParams, payrollDataDir: string, vault: VaultKeyOptions): ExportPacket | null {
  const quarter = quarterOf(query.get('quarter'));
  if (quarter === null) return null;
  if (path === '/export/941') return exportForm941(payrollDataDir, quarter, vault, query.get('format') ?? undefined);
  if (path === '/export/suta') return sutaExport(query, quarter, payrollDataDir, vault);
  return null;
}

function annualExport(path: string, query: URLSearchParams, payrollDataDir: string, vault: VaultKeyOptions): ExportPacket | null {
  const format = query.get('format') ?? undefined;
  if (path === '/export/w2') return exportW2(payrollDataDir, vault, format);
  if (path === '/export/940') return exportForm940(payrollDataDir, vault, format);
  if (path === '/export/efw2') {
    const mode = query.get('mode') === 'la-ldr' ? 'la-ldr' : 'ssa';
    return exportEfw2(payrollDataDir, mode, vault);
  }
  return null;
}

function packetFor(path: string, query: URLSearchParams, payrollDataDir: string, vault: VaultKeyOptions): ExportPacket | null {
  const runPacket = runExport(path, query.get('runId') ?? '', payrollDataDir, vault);
  if (runPacket !== null) return runPacket;
  return annualExport(path, query, payrollDataDir, vault) ?? quarterExport(path, query, payrollDataDir, vault);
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
    if (packet.contentType.startsWith('text/html')) {
      sendHtml(res, HTTP_OK, packet.body);
      return true;
    }
    sendDownload(res, packet.filename, packet.contentType, packet.body);
    return true;
  } catch (err) {
    // intentional-fallback: export failures return a 400 JSON error without leaking internals.
    const message = err instanceof PayrollError ? err.message : 'Export failed';
    sendHtml(res, HTTP_BAD_REQUEST, `<!doctype html><html lang="en"><body><h1>Filing cannot be created yet</h1><p>${escapeHtml(message)}</p><p><a href="/">Back to Payroll</a></p></body></html>`);
    return true;
  }
}
