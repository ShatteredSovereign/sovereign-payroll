/**
 * Standalone local Web UI HTML renderer for Sovereign Payroll (Flagship Design System).
 */
import { PAYROLL_MODULE_MANIFEST } from '../contract/manifest.ts';
import { sumCents } from '../core/money.ts';
import type { PayrollStoreSnapshot } from '../remittance/types.ts';
import { escapeHtml } from './brand.ts';
import { renderClientScript, THEME_BOOT_SCRIPT } from './client-script.ts';
import { PAYROLL_EXTRA_CSS, PAYROLL_INTERACTIONS_SCRIPT } from './client-script.ts';
import {
  renderFilingsPreviewPanel,
  renderPayrollRunsPanel,
  renderRemittancesPanel,
  renderTaxBreakdownPanel,
  usd,
} from './panels.ts';
import { renderOverlays, renderTopbar, TUTORIAL_STORAGE_KEY } from './shell-chrome.ts';
import { renderStylesheet } from './styles.ts';
import { injectSupportInfoPanel } from './support-info-panel.ts';
import { injectBillingPanel } from './billing-panel.ts';
import { getSupportInfo } from '../support/support-info.ts';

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

/** Renders the standalone Sovereign Payroll dashboard HTML page. */
export function renderPayrollDashboardHtml(snap: PayrollStoreSnapshot): string {
  const badge = snap.companyName + ' · Tax Year ' + String(snap.taxYear) + ' · ' + PAYROLL_MODULE_MANIFEST.moduleContractTag;
  const html = [
    '<!doctype html><html lang="en" data-theme="dark"><head><meta charset="utf-8"/>',
    '<meta name="viewport" content="width=device-width,initial-scale=1"/>',
    '<title>Sovereign Payroll — ' + escapeHtml(snap.companyName) + '</title>',
    '<script>' + THEME_BOOT_SCRIPT + '</script>',
    '<style>' + renderStylesheet() + '\n' + PAYROLL_EXTRA_CSS + '</style></head><body>',
    renderTopbar(badge),
    '<main>',
    renderOverview(snap),
    renderPayrollRunsPanel(snap),
    renderTaxBreakdownPanel(snap),
    renderFilingsPreviewPanel(snap),
    renderRemittancesPanel(snap),
    '</main>',
    renderOverlays(),
    '<script>' + renderClientScript(TUTORIAL_STORAGE_KEY) + '</script>',
    '<script>' + PAYROLL_INTERACTIONS_SCRIPT + '</script>',
    '</body></html>',
  ].join('');
  return injectBillingPanel(injectSupportInfoPanel(html, getSupportInfo({ taxPackVersion: '2026.1' })), 'payroll');
}
