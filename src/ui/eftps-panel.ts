/**
 * Interactive EFTPS federal tax deposit packet panel for the local payroll UI.
 */
import { PayrollError } from '../core/errors.ts';
import { formatCents } from '../core/money.ts';
import { buildEftpsRunDepositPacket, type EftpsRunDepositPacket } from '../filings/eftps-deposit.ts';
import { isIsoDate } from '../support/license-dates.ts';
import type { PayRunResult } from '../engine/types.ts';
import type { PayrollStoreSnapshot } from '../remittance/types.ts';
import { escapeHtml } from './brand.ts';

/** Dollars with leading $ and thousands commas (e.g. $1,234.56). */
function usd(cents: number): string {
  const raw = formatCents(cents);
  const neg = raw.startsWith('-');
  const unsigned = neg ? raw.slice(1) : raw;
  const [whole = '0', frac = '00'] = unsigned.split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return (neg ? '-$' : '$') + grouped + '.' + frac;
}

function line(label: string, value: string, cls = ''): string {
  return `<tr><td>${escapeHtml(label)}</td><td class="num ${cls}">${escapeHtml(value)}</td></tr>`;
}

function moneyLine(label: string, cents: number, cls = ''): string {
  return line(label, usd(cents), cls);
}

function packetTable(packet: EftpsRunDepositPacket): string {
  return [
    '<div class="table-wrap"><table><tbody>',
    moneyLine('Federal Income Tax Withheld', packet.federalIncomeTaxWithheldCents),
    moneyLine('Employee Social Security', packet.employeeSocialSecurityCents),
    moneyLine('Employer Social Security', packet.employerSocialSecurityCents),
    moneyLine('Employee + Employer Social Security', packet.socialSecurityBothSidesCents),
    moneyLine('Employee Medicare', packet.employeeMedicareCents),
    moneyLine('Employer Medicare', packet.employerMedicareCents),
    moneyLine('Employee + Employer Medicare', packet.medicareBothSidesCents),
    moneyLine('Additional Medicare (employee)', packet.additionalMedicareCents),
    moneyLine('Total EFTPS Deposit Amount', packet.total941DepositCents, 'emerald'),
    line('IRS Tax Type Code', packet.taxType941),
    line('Deposit schedule', packet.depositSchedule941),
    line('Deposit due date', packet.dueDate941),
    moneyLine('Form 940 FUTA this run', packet.futaCents),
    moneyLine('Year-to-date FUTA through this run', packet.ytdFutaCents),
    line('IRS Tax Type Code', packet.taxType940),
    line('FUTA deposit schedule', packet.depositSchedule940),
    line('FUTA deposit due date', packet.dueDate940),
    '</tbody></table></div>',
  ].join('');
}

function runPicker(runs: readonly PayRunResult[]): string {
  return runs
    .map((run, index) => {
      const pressed = index === 0 ? 'true' : 'false';
      return `<button type="button" class="eftps-pick" data-run-index="${index}" aria-pressed="${pressed}">${escapeHtml(run.runId)} · ${escapeHtml(run.payDate)}</button>`;
    })
    .join('');
}

function runDetail(runs: readonly PayRunResult[], run: PayRunResult, index: number): string {
  const hidden = index === 0 ? '' : ' hidden';
  const heading = `<h3>EFTPS Deposit Packet · ${escapeHtml(run.runId)} · Paid ${escapeHtml(run.payDate)}</h3>`;
  if (!isIsoDate(run.payDate)) {
    return `<div class="eftps-detail" data-run-index="${index}"${hidden}>${heading}<p class="muted">Pay date is unparseable; EFTPS deposit due dates are unavailable.</p></div>`;
  }
  try {
    const packet = buildEftpsRunDepositPacket(runs, run.runId);
    const runId = encodeURIComponent(run.runId);
    return [
      `<div class="eftps-detail" data-run-index="${index}"${hidden}>`,
      heading,
      packetTable(packet),
      `<p class="export-row"><button type="button" class="eftps-print">Print EFTPS Deposit Packet</button> · <a href="/export/eftps?runId=${runId}">Download EFTPS Deposit Packet</a></p>`,
      `<p class="hint">${escapeHtml(packet.zeroCustodyNotice)}</p>`,
      '</div>',
    ].join('');
  } catch (err) {
    const message = err instanceof PayrollError ? err.message : 'Unable to build the EFTPS deposit packet.';
    return `<div class="eftps-detail" data-run-index="${index}"${hidden}>${heading}<p class="muted">${escapeHtml(message)}</p></div>`;
  }
}

/** Renders the EFTPS Tax Deposit section with a per-run liability breakdown. */
export function renderEftpsDepositPanel(snap: PayrollStoreSnapshot): string {
  if (snap.payRuns.length === 0) {
    return [
      '<section class="panel" id="eftps-deposit" data-testid="eftps-deposit"><h2>EFTPS Tax Deposit</h2>',
      '<p class="muted">Post a pay run to build the federal tax deposit packet for EFTPS tax types 94105 and 94005.</p>',
      '</section>',
    ].join('');
  }
  return [
    '<section class="panel" id="eftps-deposit" data-testid="eftps-deposit"><h2>EFTPS Tax Deposit</h2>',
    '<p class="hint">Federal tax deposit liability for the selected payroll run. Key these amounts on EFTPS. Sovereign Payroll never holds or transmits deposits.</p>',
    `<div class="picker" role="group" aria-label="Select a pay run for EFTPS">${runPicker(snap.payRuns)}</div>`,
    snap.payRuns.map((run, index) => runDetail(snap.payRuns, run, index)).join(''),
    '</section>',
  ].join('');
}
