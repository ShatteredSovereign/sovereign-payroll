/**
 * Local License & Updates panel. The raw SOV1 key is never echoed back into HTML.
 * Update checks run only when the buyer submits Check for Updates.
 */
import { fail } from '../core/errors.ts';
import type { CheckUpdateResult } from '../support/check-update.ts';
import { EMBEDDED_LICENSE_PUBLIC_KEY, resolveLicensePublicKey } from '../support/license-public-key.ts';
import { activateLicenseKey, type ActiveLicenseStatus } from '../support/license-store.ts';
import { escapeHtml } from './brand.ts';
import { csrfField } from './form-fields.ts';

export type { ActiveLicenseStatus, CheckUpdateResult };
export { EMBEDDED_LICENSE_PUBLIC_KEY };

export const LICENSE_PANEL_ID = 'license-updates';

function row(label: string, value: string): string {
  return `<div class="kpi-sub">${escapeHtml(label)}: ${escapeHtml(value)}</div>`;
}

function display(value: string | null): string {
  return value === null || value.length === 0 ? 'none' : value;
}

function licensedModules(status: ActiveLicenseStatus): string {
  if (status.status === 'community' || status.status === 'tampered') return 'Community payroll (offline)';
  const sku = status.productSku ?? 'sovereign-payroll';
  if (sku.startsWith('sovereign-suite')) return `Sovereign Payroll (Full Scale Bundle, ${sku})`;
  return `Sovereign Payroll (${sku})`;
}

function updatesWindow(status: ActiveLicenseStatus): string {
  if (status.status === 'perpetual-fallback') {
    return `Update window ended (${display(status.entitledThrough)}); perpetual offline fallback active`;
  }
  if (status.entitledThrough === null) return 'Perpetual offline fallback guaranteed';
  return `Updates through ${status.entitledThrough}; perpetual offline fallback guaranteed`;
}

function updateResultHtml(result: CheckUpdateResult | undefined): string {
  if (result === undefined) {
    return '<p class="hint" id="update-out">Check for Updates runs only when you click the button. This app never phones home in the background.</p>';
  }
  const latest = result.latestVersion === null ? 'none' : result.latestVersion;
  const extra = result.error !== undefined ? ` · ${result.error}` : '';
  const upgrade = result.upgradeCommand !== undefined ? ` · ${result.upgradeCommand}` : '';
  return `<p class="hint" id="update-out">${escapeHtml(`sovereign-payroll v${result.currentVersion}: ${result.status} (latest: ${latest})${extra}${upgrade}`)}</p>`;
}

/** Community status used when the dashboard is rendered without a live license read. */
export function communityLicenseStatus(): ActiveLicenseStatus {
  return {
    status: 'community', tier: 'free', licenseType: 'community', entitledThrough: null,
    snapshotBranch: null, productSku: null, keyFingerprint: null, activatedAt: null,
    perpetualFallbackGuaranteed: true,
    notice: 'This app never phones home. After the update window, the perpetual offline fallback stays active.',
  };
}

/** Renders PII-free license status, the verification key, activation, and a manual update check. */
export function renderLicenseForm(
  status: ActiveLicenseStatus,
  csrf: string,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- Retained to preserve the existing function signature for callers.
  _publicKey: string = EMBEDDED_LICENSE_PUBLIC_KEY,
  update?: CheckUpdateResult,
): string {
  return [
    `<section class="panel" id="${LICENSE_PANEL_ID}" data-testid="license-updates"><h2>License &amp; Updates</h2>`,
    '<p class="hint">Activate your license without an internet connection. This screen does not contact our servers.</p>',
    row('Status', status.status),
    row('Tier', status.tier),
    row('Licensed modules', licensedModules(status)),
    row('License type', status.licenseType),
    row('Updates window', updatesWindow(status)),
    row('Key fingerprint', display(status.keyFingerprint)),
    row('License verification', 'Checked on this computer'),
    `<p class="muted">${escapeHtml(status.notice)}</p>`,
    '<form method="post" action="/license/activate" class="setup-form">', csrfField(csrf),
    '<label>SOV1 license key<input name="licenseKey" type="password" autocomplete="off" maxlength="4096" required/></label>',
    '<button type="submit" class="btn-accent">Activate license</button></form>',
    '<form method="post" action="/updates/check" class="setup-form">', csrfField(csrf),
    '<button type="submit" id="check-updates">Check for Updates</button></form>',
    updateResultHtml(update),
    '</section>',
  ].join('');
}

/** Verifies and stores a license key posted from the local UI. */
export function activateUiLicense(dataDir: string, licenseKey: string, publicKey: string | null | undefined): void {
  const resolved = publicKey ?? resolveLicensePublicKey();
  if (resolved === null) fail('INVALID_INPUT', 'Ed25519 license public key is required.');
  activateLicenseKey(dataDir, licenseKey, resolved);
}
