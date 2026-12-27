/**
 * Standalone local Web UI HTML renderer for Sovereign Payroll (Flagship Design System).
 */
import { PAYROLL_MODULE_MANIFEST } from '../contract/manifest.ts';
import { sumCents } from '../core/money.ts';
import type { PayRunResult } from '../engine/types.ts';
import type { EntityProfile } from '../profile/types.ts';
import type { PayrollStoreSnapshot } from '../remittance/types.ts';
import { escapeHtml } from './brand.ts';
import { finishDashboardHtml, renderDashboardStart } from './page-chrome.ts';
import {
  renderFilingsPreviewPanel,
  renderPayrollRunsPanel,
  renderRemittancesPanel,
  renderTaxBreakdownPanel,
  usd,
} from './panels.ts';
import { renderRunPayrollForm } from './run-forms.ts';
import {
  renderCompanyForm,
  renderContractorForm,
  renderEmployeeForm,
  renderLicenseForm,
  type ActiveLicenseStatus,
} from './setup-forms.ts';

/** Optional interactive view state for CSRF forms, preview, and flash errors. */
export interface PayrollUiView {
  readonly csrfToken?: string;
  readonly profile?: EntityProfile | null;
  readonly preview?: PayRunResult | null;
  readonly form?: ReadonlyMap<string, string>;
  readonly flash?: string;
  readonly license?: ActiveLicenseStatus;
}

function kpi(label: string, value: string, sub: string, accent = false): string {
  const cls = accent ? 'card kpi-gold' : 'card';
  return '<div class="' + cls + '"><div class="kpi-label">' + escapeHtml(label) + '</div><div class="kpi-val">' + escapeHtml(value) + '</div><div class="kpi-sub">' + escapeHtml(sub) + '</div></div>';
}

function renderOverview(snap: PayrollStoreSnapshot): string {
  const totalGross = sumCents(snap.payRuns.map((r) => r.totals.grossPayCents));
  const totalNet = sumCents(snap.payRuns.map((r) => r.totals.totalNetPayCents));
  const totalRemitted = sumCents(snap.remittances.map((r) => r.paidAmountCents));
  return [
    '<section class="grid" id="overview">',
    kpi('W-2 Employees', String(snap.employees.length), String(snap.payRuns.length) + ' pay runs recorded'),
    kpi('1099-NEC Contractors', String(snap.contractors.length), String(snap.contractorBatches.length) + ' payment batches'),
    kpi('YTD Gross Payroll', usd(totalGross), 'Net pay ' + usd(totalNet), true),
    kpi('Portal Remittances', usd(totalRemitted), String(snap.remittances.length) + ' recorded filings'),
    '</section>',
  ].join('');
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
    ...(view.license === undefined ? [] : [renderLicenseForm(view.license, csrf)]),
  ].join('');
}

/** Renders the standalone Sovereign Payroll dashboard HTML page. */
export function renderPayrollDashboardHtml(snap: PayrollStoreSnapshot, view: PayrollUiView = {}): string {
  const badge = snap.companyName + ' · Tax Year ' + String(snap.taxYear) + ' · ' + PAYROLL_MODULE_MANIFEST.moduleContractTag;
  const html = [
    renderDashboardStart(snap.companyName, badge),
    '<main>',
    renderOverview(snap),
    renderSetup(snap, view),
    renderPayrollRunsPanel(snap),
    renderTaxBreakdownPanel(snap),
    renderFilingsPreviewPanel(snap),
    renderRemittancesPanel(snap),
    '</main>',
  ].join('');
  return finishDashboardHtml(html);
}
