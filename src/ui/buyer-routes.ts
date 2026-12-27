/**
 * Buyer-facing local UI routes for license status, EFTPS packets, and manual updates.
 */
import type { ServerResponse } from 'node:http';
import { PayrollError } from '../core/errors.ts';
import { buildEftpsRunDepositPacket } from '../filings/eftps-deposit.ts';
import { loadPayrollStore } from '../remittance/store.ts';
import type { RegistryFetcher } from '../support/check-update.ts';
import { EMBEDDED_LICENSE_PUBLIC_KEY } from '../support/license-public-key.ts';
import { readUiLicenseStatus, renderHome, type HomeRuntime } from './home.ts';
import { sendHtml, sendJson } from './http-util.ts';
import { localUpdatePayload, runUiUpdateCheck } from './updates.ts';

const HTTP_OK = 200;
const HTTP_BAD_REQUEST = 400;

/** Runtime inputs for buyer license, EFTPS, and update routes. */
export interface BuyerRuntime extends HomeRuntime {
  readonly updateFetcher?: RegistryFetcher | undefined;
}

function handleEftpsRead(runtime: BuyerRuntime, res: ServerResponse, url: URL): boolean {
  if (url.pathname !== '/api/eftps') return false;
  const runId = url.searchParams.get('runId') ?? '';
  try {
    const snap = loadPayrollStore(runtime.payrollDataDir, runtime.vault);
    sendJson(res, HTTP_OK, buildEftpsRunDepositPacket(snap.payRuns, runId));
  } catch (err) {
    const message = err instanceof PayrollError ? err.message : 'EFTPS packet failed';
    sendJson(res, HTTP_BAD_REQUEST, { error: message });
  }
  return true;
}

/** Serves license, local update, and EFTPS GET endpoints. Returns false when unmatched. */
export function handleBuyerGet(runtime: BuyerRuntime, res: ServerResponse, url: URL): boolean {
  if (url.pathname === '/api/license') {
    sendJson(res, HTTP_OK, {
      ...readUiLicenseStatus(runtime),
      publicKey: runtime.licensePublicKey ?? EMBEDDED_LICENSE_PUBLIC_KEY,
    });
    return true;
  }
  if (url.pathname === '/api/updates') {
    sendJson(res, HTTP_OK, localUpdatePayload());
    return true;
  }
  return handleEftpsRead(runtime, res, url);
}

/** Runs a user-initiated update check and re-renders the dashboard with the result. */
export async function handleBuyerUpdatePost(runtime: BuyerRuntime, res: ServerResponse): Promise<void> {
  const updateResult = await runUiUpdateCheck(runtime.updateFetcher);
  sendHtml(res, HTTP_OK, renderHome(runtime, { updateResult }));
}
