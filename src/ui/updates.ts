/**
 * Manual, user-initiated update check for the local payroll UI.
 * Never runs on page load, startup, or a timer.
 */
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkForUpdate, type CheckUpdateResult, type RegistryFetcher } from '../support/check-update.ts';
import { findPackageFacts } from '../support/package-facts.ts';

/** Local installed version payload. Does not contact the network. */
export function localUpdatePayload(): { readonly package: string; readonly version: string; readonly phoneHome: false } {
  const facts = findPackageFacts(dirname(fileURLToPath(import.meta.url)));
  return { package: facts.name, version: facts.version, phoneHome: false };
}

/** Runs the npm registry check only when the buyer explicitly asks. */
export async function runUiUpdateCheck(fetcher?: RegistryFetcher): Promise<CheckUpdateResult> {
  const facts = findPackageFacts(dirname(fileURLToPath(import.meta.url)));
  return checkForUpdate({
    packageName: facts.name === 'unknown' ? 'sovereign-payroll' : facts.name,
    currentVersion: facts.version === 'unknown' ? '0.1.0' : facts.version,
    ...(fetcher !== undefined ? { fetcher } : {}),
  });
}
