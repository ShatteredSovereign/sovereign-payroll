/**
 * Local-only HTTP server for the standalone Sovereign Payroll Web UI (loopback only).
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { PAYROLL_MODULE_MANIFEST } from '../contract/manifest.ts';
import { resolveWorkspaceRoot } from '../profile/store.ts';
import { loadPayrollStore, redactPayrollSnapshot } from '../remittance/store.ts';
import type { VaultKeyOptions } from '../storage/vault-key.ts';
import { handleBuyerGet, handleBuyerUpdatePost, type BuyerRuntime } from './buyer-routes.ts';
import {
  csrfTokensMatch,
  createCsrfToken,
  isSameOriginRequest,
  loopbackOrigin,
  normalizeLoopbackHost,
} from './csrf.ts';
import { handleExportGet } from './export-route.ts';
import { readUiEntityProfile, renderHome, resolveUiLicensePublicKey } from './home.ts';
import { formField, parseFormBody, readRequestBody, sendHtml, sendJson, sendRedirect } from './http-util.ts';
import { handleUiPost } from './post-handlers.ts';

const HTTP_OK = 200;
const HTTP_BAD_REQUEST = 400;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const HTTP_METHOD_NOT_ALLOWED = 405;

/** Running local Web UI server handle with bound URL and graceful shutdown. */
export interface PayrollUiServerHandle {
  readonly url: string;
  readonly port: number;
  readonly host: string;
  close(): Promise<void>;
}

interface UiRuntime {
  readonly payrollDataDir: string;
  readonly workspaceRoot: string;
  readonly vault: VaultKeyOptions;
  readonly csrfToken: string;
  readonly licensePublicKey: string | null;
  readonly updateFetcher?: BuyerRuntime['updateFetcher'];
  origin: string;
}

function pickVaultOptions(options: VaultKeyOptions): VaultKeyOptions {
  return {
    ...(options.vaultKey !== undefined ? { vaultKey: options.vaultKey } : {}),
    ...(options.keyFilePath !== undefined ? { keyFilePath: options.keyFilePath } : {}),
    ...(options.requireExplicitKey !== undefined ? { requireExplicitKey: options.requireExplicitKey } : {}),
    ...(options.env !== undefined ? { env: options.env } : {}),
  };
}

function isReadMethod(method: string | undefined): boolean {
  return method === 'GET' || method === 'HEAD';
}

async function handlePost(runtime: UiRuntime, req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
  if (!isSameOriginRequest(req, runtime.origin)) {
    sendJson(res, HTTP_FORBIDDEN, { error: 'Cross-origin request blocked' });
    return;
  }
  const raw = await readRequestBody(req);
  const form = parseFormBody(raw);
  if (!csrfTokensMatch(runtime.csrfToken, formField(form, 'csrf'))) {
    sendJson(res, HTTP_FORBIDDEN, { error: 'Invalid CSRF token' });
    return;
  }
  if (path === '/updates/check') {
    await handleBuyerUpdatePost(runtime, res);
    return;
  }
  const result = handleUiPost({
    path, payrollDataDir: runtime.payrollDataDir, workspaceRoot: runtime.workspaceRoot, form, vault: runtime.vault,
    licensePublicKey: runtime.licensePublicKey,
  });
  if (result.redirect !== undefined) {
    sendRedirect(res, result.redirect);
    return;
  }
  if (result.preview !== undefined) {
    sendHtml(res, HTTP_OK, renderHome(runtime, { preview: result.preview, ...(result.form ? { form: result.form } : {}) }));
    return;
  }
  sendHtml(res, result.status, renderHome(runtime, { flash: result.error ?? 'Request failed.' }));
}

function handleApiRead(runtime: UiRuntime, res: ServerResponse, path: string): boolean {
  if (path === '/api/health') {
    sendJson(res, HTTP_OK, { ok: true, contract: PAYROLL_MODULE_MANIFEST.moduleContractTag });
    return true;
  }
  if (path === '/api/manifest') {
    sendJson(res, HTTP_OK, PAYROLL_MODULE_MANIFEST);
    return true;
  }
  if (path === '/api/store') {
    const redacted = redactPayrollSnapshot(loadPayrollStore(runtime.payrollDataDir, runtime.vault));
    sendJson(res, HTTP_OK, { ...redacted, ...(redacted.ein !== undefined ? { ein: `**-***${redacted.ein.slice(-4)}` } : {}) });
    return true;
  }
  if (path === '/api/entity-profile') {
    sendJson(res, HTTP_OK, readUiEntityProfile(runtime.workspaceRoot));
    return true;
  }
  return false;
}

function handleRead(runtime: UiRuntime, res: ServerResponse, url: URL): void {
  const path = url.pathname;
  if (handleApiRead(runtime, res, path)) return;
  if (handleBuyerGet(runtime, res, url)) return;
  if (handleExportGet({ path, query: url.searchParams, payrollDataDir: runtime.payrollDataDir, vault: runtime.vault }, res)) return;
  if (path === '/') {
    sendHtml(res, HTTP_OK, renderHome(runtime));
    return;
  }
  sendJson(res, HTTP_NOT_FOUND, { error: 'Not found' });
}

const WRITE_PATHS: ReadonlySet<string> = new Set([
  '/setup/company', '/setup/employee', '/setup/employee/import', '/setup/contractor',
  '/payroll/preview', '/payroll/post', '/license/activate', '/updates/check', '/remittance/record',
]);

async function handleRequest(runtime: UiRuntime, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', runtime.origin);
  if (req.method === 'POST') {
    if (!WRITE_PATHS.has(url.pathname)) {
      sendJson(res, HTTP_METHOD_NOT_ALLOWED, { error: 'Method not allowed' });
      return;
    }
    await handlePost(runtime, req, res, url.pathname);
    return;
  }
  if (!isReadMethod(req.method)) {
    sendJson(res, HTTP_METHOD_NOT_ALLOWED, { error: 'Method not allowed' });
    return;
  }
  handleRead(runtime, res, url);
}

function createUiRuntime(options: {
  payrollDataDir: string;
  workspaceRoot?: string;
  licensePublicKey?: string;
  updateFetcher?: BuyerRuntime['updateFetcher'];
} & VaultKeyOptions): UiRuntime {
  return {
    payrollDataDir: options.payrollDataDir,
    workspaceRoot: options.workspaceRoot ?? resolveWorkspaceRoot(options.payrollDataDir),
    vault: pickVaultOptions(options),
    csrfToken: createCsrfToken(),
    licensePublicKey: resolveUiLicensePublicKey(options.licensePublicKey),
    ...(options.updateFetcher !== undefined ? { updateFetcher: options.updateFetcher } : {}),
    origin: 'http://127.0.0.1',
  };
}

function createUiHttpServer(runtime: UiRuntime): Server {
  return createServer((req, res) => {
    void handleRequest(runtime, req, res).catch(() => {
      if (!res.headersSent) sendJson(res, HTTP_BAD_REQUEST, { error: 'Bad request' });
    });
  });
}

function listenLoopback(server: Server, port: number, host: string): Promise<void> {
  return new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(port, host, () => { resolveListen(); });
  });
}

function boundPort(server: Server): number {
  const addr = server.address();
  return typeof addr === 'object' && addr !== null ? addr.port : 0;
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolveClose, rejectClose) => {
    server.close((err) => { if (err) rejectClose(err); else resolveClose(); });
  });
}

/** Starts the standalone Sovereign Payroll UI server bound to a loopback host. */
export async function startPayrollUiServer(options: {
  payrollDataDir: string;
  workspaceRoot?: string;
  host?: string;
  port?: number;
  licensePublicKey?: string;
  updateFetcher?: BuyerRuntime['updateFetcher'];
} & VaultKeyOptions): Promise<PayrollUiServerHandle> {
  const host = normalizeLoopbackHost(options.host ?? '127.0.0.1');
  const runtime = createUiRuntime(options);
  const server = createUiHttpServer(runtime);
  await listenLoopback(server, options.port ?? 0, host);
  const actualPort = boundPort(server);
  runtime.origin = loopbackOrigin(host, actualPort);
  return {
    url: `${runtime.origin}/`,
    port: actualPort,
    host,
    close: () => closeServer(server),
  };
}
