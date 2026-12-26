/**
 * Standalone local Web UI HTML renderer for Sovereign Payroll.
 */
import { PAYROLL_MODULE_MANIFEST } from '../contract/manifest.ts';
import { formatCents, sumCents } from '../core/money.ts';
import type { PayrollStoreSnapshot } from '../remittance/types.ts';
import { escapeHtml, renderSovereignCrownSvg, SOVEREIGN_PALETTE } from './brand.ts';

function renderStyles(): string {
  const p = SOVEREIGN_PALETTE;
  return [
    `body{margin:0;font-family:system-ui,sans-serif;background:${p.obsidianBg};color:${p.textPrimary}}`,
    `header{display:flex;align-items:center;justify-content:space-between;padding:16px 24px;background:${p.surface};border-bottom:1px solid ${p.deepPurple}}`,
    `.brand{display:flex;align-items:center;gap:10px;font-weight:700;color:${p.goldBright}}`,
    `.badge{font-size:12px;padding:4px 10px;border-radius:999px;background:${p.deepPurple};color:${p.textPrimary}}`,
    'main{max-width:1040px;margin:24px auto;padding:0 20px;display:grid;gap:20px}',
    '.kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:12px}',
    `.card{background:${p.surface};border:1px solid ${p.deepPurple};border-radius:10px;padding:16px}`,
    `.kpi-val{font-size:22px;font-weight:700;color:${p.gold};margin-top:6px}`,
    `.emerald{color:${p.emerald};font-weight:600}.muted{color:${p.textMuted};font-size:13px}`,
    `table{width:100%;border-collapse:collapse;font-size:14px}th,td{text-align:left;padding:8px 10px;border-bottom:1px solid #232334}th{color:${p.gold}}`,
  ].join('');
}

function renderRunRows(snap: PayrollStoreSnapshot): string {
  if (snap.payRuns.length === 0) return '<tr><td colspan="5" class="muted">No pay runs recorded yet.</td></tr>';
  return snap.payRuns
    .map(
      (r) =>
        `<tr><td>${escapeHtml(r.runId)}</td><td>${escapeHtml(r.payDate)}</td><td>${r.stubs.length}</td><td>$${formatCents(r.totals.grossPayCents)}</td><td class="emerald">$${formatCents(r.totals.totalNetPayCents)}</td></tr>`,
    )
    .join('');
}

function renderRemittanceRows(snap: PayrollStoreSnapshot): string {
  if (snap.remittances.length === 0) {
    return '<tr><td colspan="5" class="muted">No portal remittances recorded yet.</td></tr>';
  }
  return snap.remittances
    .map((m) => {
      const status = m.reconciledAt ? 'Reconciled' : 'Pending ACH';
      return `<tr><td>${escapeHtml(m.periodKey)}</td><td>${escapeHtml(m.portalName)}</td><td>${escapeHtml(m.confirmationNumber)}</td><td>$${formatCents(m.paidAmountCents)}</td><td class="emerald">${status}</td></tr>`;
    })
    .join('');
}

/** Renders the standalone Sovereign Payroll dashboard HTML page. */
export function renderPayrollDashboardHtml(snap: PayrollStoreSnapshot): string {
  const totalGross = sumCents(snap.payRuns.map((r) => r.totals.grossPayCents));
  const totalRemitted = sumCents(snap.remittances.map((r) => r.paidAmountCents));
  return [
    '<!doctype html><html lang="en"><head><meta charset="utf-8"/>',
    `<title>Sovereign Payroll — ${escapeHtml(snap.companyName)}</title><style>${renderStyles()}</style></head><body>`,
    `<header><div class="brand">${renderSovereignCrownSvg()}<span>Sovereign Payroll</span></div>`,
    `<div class="badge">${escapeHtml(snap.companyName)} · Tax Year ${snap.taxYear} · ${PAYROLL_MODULE_MANIFEST.moduleContractTag}</div></header>`,
    '<main><section class="kpis">',
    `<div class="card"><div class="muted">W-2 Employees</div><div class="kpi-val">${snap.employees.length}</div></div>`,
    `<div class="card"><div class="muted">1099-NEC Contractors</div><div class="kpi-val">${snap.contractors.length}</div></div>`,
    `<div class="card"><div class="muted">YTD Gross Payroll</div><div class="kpi-val">$${formatCents(totalGross)}</div></div>`,
    `<div class="card"><div class="muted">Portal Remittances</div><div class="kpi-val emerald">$${formatCents(totalRemitted)}</div></div>`,
    '</section><section class="card"><h3>Pay Runs</h3><table><thead><tr><th>Run ID</th><th>Pay Date</th><th>Stubs</th><th>Gross</th><th>Net Pay</th></tr></thead><tbody>',
    renderRunRows(snap),
    '</tbody></table></section><section class="card"><h3>Remittance Tracker (Direct Employer Portal Filing · Zero Fund Custody)</h3>',
    '<table><thead><tr><th>Period</th><th>Portal</th><th>Confirmation #</th><th>Paid</th><th>Status</th></tr></thead><tbody>',
    renderRemittanceRows(snap),
    '</tbody></table></section></main></body></html>',
  ].join('');
}
