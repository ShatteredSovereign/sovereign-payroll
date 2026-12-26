/**
 * Local-only HTTP server for the standalone Sovereign Payroll Web UI (127.0.0.1 only).
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { PAYROLL_MODULE_MANIFEST } from '../contract/manifest.ts';
import { loadPayrollStore } from '../remittance/store.ts';
import { renderPayrollDashboardHtml } from './render.ts';

/** Running local Web UI server handle with bound URL and graceful shutdown. */
export interface PayrollUiServerHandle {
  readonly url: string;
  readonly port: number;
  close(): Promise<void>;
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(body);
}

function handleRequest(payrollDataDir: string, req: IncomingMessage, res: ServerResponse): void {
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
    sendJson(res, HTTP_OK, loadPayrollStore(payrollDataDir));
    return;
  }
  if (path === '/') {
    const html = renderPayrollDashboardHtml(loadPayrollStore(payrollDataDir));
    const HTTP_OK = 200;
    res.writeHead(HTTP_OK, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(html);
    return;
  }
  const HTTP_NOT_FOUND = 404;
  sendJson(res, HTTP_NOT_FOUND, { error: 'Not found' });
}

/** Starts the standalone Sovereign Payroll UI server bound strictly to 127.0.0.1. */
export async function startPayrollUiServer(options: {
  payrollDataDir: string;
  port?: number;
}): Promise<PayrollUiServerHandle> {
  const server: Server = createServer((req, res) => {
    handleRequest(options.payrollDataDir, req, res);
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
