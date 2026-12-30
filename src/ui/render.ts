/**
 * Standalone local Web UI HTML renderer for Sovereign Payroll (Flagship Design System).
 */
import { PAYROLL_MODULE_MANIFEST } from '../contract/manifest.ts';
import type { PayRunResult } from '../engine/types.ts';
import type { EntityProfile } from '../profile/types.ts';
import type { PayrollStoreSnapshot } from '../remittance/types.ts';
import { escapeHtml } from './brand.ts';
import { renderEftpsDepositPanel } from './eftps-panel.ts';
import { finishDashboardHtml, renderDashboardStart } from './page-chrome.ts';
import {
  renderFilingsPreviewPanel,
  renderOverviewPanel,
  renderPayrollRunsPanel,
  renderRemittancesPanel,
  renderTaxBreakdownPanel,
} from './panels.ts';
import { renderRunPayrollForm } from './run-forms.ts';
import {
  communityLicenseStatus,
  EMBEDDED_LICENSE_PUBLIC_KEY,
  renderCompanyForm,
  renderContractorForm,
  renderEmployeeForm,
  renderLicenseForm,
  type ActiveLicenseStatus,
  type CheckUpdateResult,
} from './setup-forms.ts';

/** Optional interactive view state for CSRF forms, preview, and flash errors. */
export interface PayrollUiView {
  readonly csrfToken?: string;
  readonly profile?: EntityProfile | null;
  readonly preview?: PayRunResult | null;
  readonly form?: ReadonlyMap<string, string>;
  readonly flash?: string;
  readonly license?: ActiveLicenseStatus;
  readonly licensePublicKey?: string;
  readonly updateResult?: CheckUpdateResult;
}

function renderSetup(snap: PayrollStoreSnapshot, view: PayrollUiView): string {
  const csrf = view.csrfToken ?? '';
  const flash = view.flash !== undefined && view.flash.length > 0
    ? `<p class="flash danger" id="flash">${escapeHtml(view.flash)}</p>`
    : '';
  return [
    flash,
    renderCompanyForm(snap, view.profile ?? null, csrf),
    renderEmployeeForm(snap, csrf),
    renderContractorForm(snap, csrf),
    renderRunPayrollForm(snap, csrf, view.preview ?? null, view.form),
    renderLicenseForm(
      view.license ?? communityLicenseStatus(),
      csrf,
      view.licensePublicKey ?? EMBEDDED_LICENSE_PUBLIC_KEY,
      view.updateResult,
    ),
  ].join('');
}

/** Renders the standalone Sovereign Payroll dashboard HTML page. */
export function renderPayrollDashboardHtml(snap: PayrollStoreSnapshot, view: PayrollUiView = {}): string {
  const badge = snap.companyName + ' · Tax Year ' + String(snap.taxYear);
  const html = [
    renderDashboardStart(snap.companyName, badge),
    '<main data-contract="' + PAYROLL_MODULE_MANIFEST.moduleContractTag + '">',
    renderOverviewPanel(snap),
    renderSetup(snap, view),
    renderPayrollRunsPanel(snap),
    renderTaxBreakdownPanel(snap),
    renderFilingsPreviewPanel(snap),
    renderEftpsDepositPanel(snap),
    renderRemittancesPanel(snap, view.csrfToken ?? ''),
    '</main>',
  ].join('');
  return finishDashboardHtml(html);
}
