/**
 * Loads payroll, entity-profile, and license state for the local dashboard.
 */
import { loadEntityProfile, maskEntityProfile, redactProfileText } from '../profile/index.ts';
import { loadPayrollStore, redactPayrollSnapshot } from '../remittance/store.ts';
import { resolveLicensePublicKey } from '../support/license-public-key.ts';
import { getActiveLicenseStatus, type ActiveLicenseStatus } from '../support/license-store.ts';
import type { VaultKeyOptions } from '../storage/vault-key.ts';
import { PayrollError } from '../core/errors.ts';
import { renderPayrollDashboardHtml, type PayrollUiView } from './render.ts';

/** Runtime inputs needed to render the local dashboard. */
export interface HomeRuntime {
  readonly payrollDataDir: string;
  readonly workspaceRoot: string;
  readonly vault: VaultKeyOptions;
  readonly csrfToken: string;
  readonly licensePublicKey: string | null;
}

/** Resolves the UI verification key from an explicit override or the embedded production key. */
export function resolveUiLicensePublicKey(explicit: string | undefined): string | null {
  return explicit ?? resolveLicensePublicKey();
}

/** Returns PII-free license status for the local UI and `/api/license`. */
export function readUiLicenseStatus(runtime: HomeRuntime): ActiveLicenseStatus {
  return getActiveLicenseStatus(runtime.payrollDataDir, runtime.licensePublicKey);
}

/** Masked entity profile payload for `/api/entity-profile`. */
export function readUiEntityProfile(workspaceRoot: string): unknown {
  const profile = loadEntityProfile(workspaceRoot);
  return profile === null ? { loaded: false } : { loaded: true, profile: maskEntityProfile(profile) };
}

/** Renders the dashboard, falling back to a flash when the entity profile cannot be read. */
export function renderHome(runtime: HomeRuntime, view: PayrollUiView = {}): string {
  const snap = redactPayrollSnapshot(loadPayrollStore(runtime.payrollDataDir, runtime.vault));
  const license = readUiLicenseStatus(runtime);
  try {
    const profile = loadEntityProfile(runtime.workspaceRoot);
    return renderPayrollDashboardHtml(snap, {
      csrfToken: runtime.csrfToken, profile, license,
      ...(runtime.licensePublicKey === null ? {} : { licensePublicKey: runtime.licensePublicKey }),
      ...view,
    });
  } catch (err) {
    const flash = err instanceof PayrollError ? redactProfileText(err.message) : 'Unable to read entity-profile.json.';
    return renderPayrollDashboardHtml(snap, {
      csrfToken: runtime.csrfToken, profile: null, license, flash,
      ...(runtime.licensePublicKey === null ? {} : { licensePublicKey: runtime.licensePublicKey }),
      ...view,
    });
  }
}
