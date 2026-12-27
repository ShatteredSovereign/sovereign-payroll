/**
 * Dashboard chrome: theme boot, stylesheet, topbar, overlays, scripts, and support panels.
 */
import { renderClientScript, PAYROLL_EXTRA_CSS, PAYROLL_INTERACTIONS_SCRIPT, THEME_BOOT_SCRIPT } from './client-script.ts';
import { escapeHtml } from './brand.ts';
import { renderOverlays, renderTopbar, TUTORIAL_STORAGE_KEY } from './shell-chrome.ts';
import { renderStylesheet } from './styles.ts';
import { injectBillingPanel, injectSupportInfoPanel } from './support-info-panel.ts';
import { getSupportInfo } from '../support/support-info.ts';

const SUPPORT_TAX_PACK = '2026.1';
const PAYROLL_APP_SLUG = 'payroll';

/** Opens the HTML document with theme boot, title, stylesheet, and top bar. */
export function renderDashboardStart(companyName: string, badge: string): string {
  return [
    '<!doctype html><html lang="en" data-theme="dark"><head><meta charset="utf-8"/>',
    '<meta name="viewport" content="width=device-width,initial-scale=1"/>',
    '<title>Sovereign Payroll: ' + escapeHtml(companyName) + '</title>',
    '<script>' + THEME_BOOT_SCRIPT + '</script>',
    '<style>' + renderStylesheet() + '\n' + PAYROLL_EXTRA_CSS + '</style></head><body>',
    renderTopbar(badge),
  ].join('');
}

/** Closes the page with overlays, client scripts, and support/billing panels. */
export function finishDashboardHtml(html: string): string {
  const closed = html + [
    renderOverlays(),
    '<script>' + renderClientScript(TUTORIAL_STORAGE_KEY) + '</script>',
    '<script>' + PAYROLL_INTERACTIONS_SCRIPT + '</script>',
    '</body></html>',
  ].join('');
  return injectBillingPanel(injectSupportInfoPanel(closed, getSupportInfo({ taxPackVersion: SUPPORT_TAX_PACK })), PAYROLL_APP_SLUG);
}
