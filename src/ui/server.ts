/**
 * Local-only HTTP server for the standalone Sovereign Payroll Web UI (127.0.0.1 only).
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { PAYROLL_MODULE_MANIFEST } from '../contract/manifest.ts';
import { loadPayrollStore, redactPayrollSnapshot } from '../remittance/store.ts';
import type { VaultKeyOptions } from '../storage/vault-crypto.ts';
import { renderPayrollDashboardHtml } from './render.ts';

/** Running local Web UI server handle with bound URL and graceful shutdown. */
export interface PayrollUiServerHandle {
  readonly url: string;
  readonly port: number;
  close(): Promise<void>;
}

const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'cache-control': 'no-store',
} as const;

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, { ...SECURITY_HEADERS, 'content-type': 'application/json; charset=utf-8' });
  res.end(body);
}

function isReadMethod(method: string | undefined): boolean {
  return method === 'GET' || method === 'HEAD';
}

function handleRequest(
  payrollDataDir: string,
  vaultOptions: VaultKeyOptions,
  req: IncomingMessage,
  res: ServerResponse,
): void {
  if (!isReadMethod(req.method)) {
    const HTTP_METHOD_NOT_ALLOWED = 405;
    sendJson(res, HTTP_METHOD_NOT_ALLOWED, { error: 'Method not allowed' });
    return;
  }
  const path = (req.url ?? '/').split('?')[0] ?? '/';
  if (path === '/api/health') {
    const HTTP_OK = 200;
    sendJson(res, HTTP_OK, { ok: true, contract: PAYROLL_MODULE_MANIFEST.moduleContractTag });
    return;
  }
  if (path === '/api/manifest') {
    const HTTP_OK = 200;
    sendJson(res, HTTP_OK, PAYROLL_MODULE_MANIFEST);
    return;
  }
  if (path === '/api/store') {
    const HTTP_OK = 200;
    sendJson(res, HTTP_OK, redactPayrollSnapshot(loadPayrollStore(payrollDataDir, vaultOptions)));
    return;
  }
  if (path === '/') {
    const html = renderPayrollDashboardHtml(redactPayrollSnapshot(loadPayrollStore(payrollDataDir, vaultOptions)));
    const HTTP_OK = 200;
    res.writeHead(HTTP_OK, { ...SECURITY_HEADERS, 'content-type': 'text/html; charset=utf-8' });
    res.end(html);
    return;
  }
  const HTTP_NOT_FOUND = 404;
  sendJson(res, HTTP_NOT_FOUND, { error: 'Not found' });
}

function pickVaultOptions(options: VaultKeyOptions): VaultKeyOptions {
  return {
    ...(options.vaultKey !== undefined ? { vaultKey: options.vaultKey } : {}),
    ...(options.keyFilePath !== undefined ? { keyFilePath: options.keyFilePath } : {}),
    ...(options.requireExplicitKey !== undefined ? { requireExplicitKey: options.requireExplicitKey } : {}),
    ...(options.env !== undefined ? { env: options.env } : {}),
  };
}

/** Starts the standalone Sovereign Payroll UI server bound strictly to 127.0.0.1. */
export async function startPayrollUiServer(options: {
  payrollDataDir: string;
  port?: number;
} & VaultKeyOptions): Promise<PayrollUiServerHandle> {
  const vaultOptions = pickVaultOptions(options);
  const server: Server = createServer((req, res) => {
    handleRequest(options.payrollDataDir, vaultOptions, req, res);
  });
  await new Promise<void>((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(options.port ?? 0, '127.0.0.1', () => {
      resolveListen();
    });
  });
  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr !== null ? addr.port : 0;
  return {
    url: `http://127.0.0.1:${actualPort}/`,
    port: actualPort,
    close: () =>
      new Promise<void>((resolveClose, rejectClose) => {
        server.close((err) => {
          if (err) rejectClose(err);
          else resolveClose();
        });
      }),
  };
}
