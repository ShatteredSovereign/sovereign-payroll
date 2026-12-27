/**
 * Local license activation form. The raw SOV1 key is never echoed back into HTML.
 */
import { fail } from '../core/errors.ts';
import { resolveLicensePublicKey } from '../support/license-public-key.ts';
import { activateLicenseKey, type ActiveLicenseStatus } from '../support/license-store.ts';
import { escapeHtml } from './brand.ts';
import { csrfField } from './form-fields.ts';

export type { ActiveLicenseStatus };

function row(label: string, value: string): string {
  return `<div class="kpi-sub">${escapeHtml(label)}: ${escapeHtml(value)}</div>`;
}

/** Renders PII-free license status plus a CSRF-protected activation form. */
export function renderLicenseForm(status: ActiveLicenseStatus, csrf: string): string {
  return [
    '<section class="panel" id="license-activation"><h2>License Activation</h2>',
    row('Status', status.status),
    row('Tier', status.tier),
    row('License type', status.licenseType),
    row('Entitled through', status.entitledThrough ?? 'null'),
    row('Key fingerprint', status.keyFingerprint ?? 'null'),
    `<p class="muted">${escapeHtml(status.notice)}</p>`,
    '<form method="post" action="/license/activate" class="setup-form">', csrfField(csrf),
    '<label>SOV1 license key<input name="licenseKey" type="password" autocomplete="off" maxlength="4096" required/></label>',
    '<button type="submit" class="btn-accent">Activate license</button></form></section>',
  ].join('');
}

/** Verifies and stores a license key posted from the local UI. */
export function activateUiLicense(dataDir: string, licenseKey: string, publicKey: string | null | undefined): void {
  const resolved = publicKey ?? resolveLicensePublicKey();
  if (resolved === null) fail('INVALID_INPUT', 'Ed25519 license public key is required.');
  activateLicenseKey(dataDir, licenseKey, resolved);
}
