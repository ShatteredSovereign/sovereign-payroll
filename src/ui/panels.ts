/**
 * Sovereign Payroll Flagship panels: interactive pay-run inspector, withholding / FICA / state tax
 * breakdown, and Form 941 / 940 / W-2 summary previews computed from the stored pay runs.
 */
import { formatCents, sumCents } from '../core/money.ts';
import type { PayRunResult, PayStub } from '../engine/types.ts';
import { buildForm940Workpaper, buildForm941Workpaper, buildW2W3Workpaper } from '../filings/workpapers.ts';
import type { PayrollStoreSnapshot } from '../remittance/types.ts';
import type { TaxYear } from '../tax-tables/types.ts';
import { escapeHtml } from './brand.ts';
import { remittancePeriodLabel, renderRemittanceForm } from './remittance-form.ts';

type Quarter = 1 | 2 | 3 | 4;
const QUARTERS: readonly Quarter[] = [1, 2, 3, 4];
const MONTHS_PER_QUARTER = 3;
const LOUISIANA = 'LA';

/** Dollars with leading $ and thousands commas (e.g. $1,234.56). */
export function usd(cents: number): string {
  const raw = formatCents(cents);
  const neg = raw.startsWith('-');
  const unsigned = neg ? raw.slice(1) : raw;
  const [whole = '0', frac = '00'] = unsigned.split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return (neg ? '-$' : '$') + grouped + '.' + frac;
}

function allStubs(runs: readonly PayRunResult[]): readonly PayStub[] {
  return runs.flatMap((r) => r.stubs);
}

/** Calendar quarter of an ISO pay date, or null when the month is unparseable. */
export function quarterOfPayDate(payDate: string): Quarter | null {
  const month = Number(payDate.slice(5, 7));
  if (!Number.isInteger(month) || month < 1 || month > 12) return null;
  const q = Math.floor((month - 1) / MONTHS_PER_QUARTER) + 1;
  return QUARTERS.find((candidate) => candidate === q) ?? null;
}

function runsInQuarter(runs: readonly PayRunResult[], quarter: Quarter): readonly PayRunResult[] {
  return runs.filter((r) => quarterOfPayDate(r.payDate) === quarter);
}

function stubRows(run: PayRunResult): string {
  if (run.stubs.length === 0) return '<tr><td colspan="9" class="muted">No stubs in this run.</td></tr>';
  return run.stubs
    .map((s) => {
      const fica = s.taxes.employeeSsCents + s.taxes.employeeMedicareCents + s.taxes.additionalMedicareCents;
      const sdi = s.taxes.employeeSdiPfmlCents;
      return `<tr><td>${escapeHtml(s.fullName)}</td><td>${escapeHtml(s.stateCode)}</td><td class="num">${usd(s.grossPayCents)}</td><td class="num">${usd(s.totalPreTaxCents)}</td><td class="num">${usd(s.taxes.federalIncomeTaxCents)}</td><td class="num">${usd(fica)}</td><td class="num">${usd(s.taxes.stateIncomeTaxCents)}</td><td class="num">${usd(sdi)}</td><td class="num emerald">${usd(s.netPayCents)}</td></tr>`;
    })
    .join('');
}

function runDetail(run: PayRunResult, index: number): string {
  const hidden = index === 0 ? '' : ' hidden';
  const t = run.totals;
  return [
    `<div class="run-detail" id="run-detail-${index}" data-run-index="${index}"${hidden}>`,
    `<h3>Run ${escapeHtml(run.runId)} · ${escapeHtml(run.periodStart)} to ${escapeHtml(run.periodEnd)} · Paid ${escapeHtml(run.payDate)}</h3>`,
    '<p class="scroll-hint muted">Scroll sideways to see every column, including Net Pay.</p>',
    '<div class="table-wrap"><table><thead><tr><th>Employee</th><th>State</th><th class="num">Gross</th><th class="num">Pre-Tax</th><th class="num">Fed W/H</th><th class="num">Employee FICA</th><th class="num">State W/H</th><th class="num">SDI / PFML</th><th class="num">Net Pay</th></tr></thead><tbody>',
    stubRows(run), '</tbody></table></div>',
    `<p class="hint">Run totals: gross ${usd(t.grossPayCents)} · employee taxes ${usd(t.totalEmployeeTaxesCents)} · employer taxes ${usd(t.totalEmployerTaxesCents)} · net pay ${usd(t.totalNetPayCents)}</p>`,
    '</div>',
  ].join('');
}

function runPicker(runs: readonly PayRunResult[]): string {
  return runs
    .map((r, i) => {
      const pressed = i === 0 ? 'true' : 'false';
      return `<button type="button" class="run-pick" data-run-index="${i}" aria-pressed="${pressed}">${escapeHtml(r.runId)} · ${escapeHtml(r.payDate)}</button>`;
    })
    .join('');
}

function runRegisterRows(snap: PayrollStoreSnapshot): string {
  if (snap.payRuns.length === 0) return '<tr><td colspan="5" class="muted">No pay runs recorded yet.</td></tr>';
  return snap.payRuns
    .map(
      (r) =>
        `<tr><td>${escapeHtml(r.runId)}</td><td>${escapeHtml(r.payDate)}</td><td class="num">${r.stubs.length}</td><td class="num">${usd(r.totals.grossPayCents)}</td><td class="num emerald">${usd(r.totals.totalNetPayCents)}</td></tr>`,
    )
    .join('');
}

/** Interactive payroll run register with a per-run stub inspector. */
export function renderPayrollRunsPanel(snap: PayrollStoreSnapshot): string {
  const inspector = snap.payRuns.length === 0
    ? '<p class="muted">Record a pay run to see its pay stubs here.</p>'
    : `<div class="picker" role="group" aria-label="Select a pay run">${runPicker(snap.payRuns)}</div>${snap.payRuns.map(runDetail).join('')}`;
  return [
    '<section class="panel" id="payroll-runs"><h2>Payroll Runs</h2>',
    '<div class="table-wrap"><table><thead><tr><th>Run ID</th><th>Pay Date</th><th class="num">Stubs</th><th class="num">Gross</th><th class="num">Net Pay</th></tr></thead><tbody>',
    runRegisterRows(snap),
    '</tbody></table></div>',
    inspector,
    '</section>',
  ].join('');
}

interface StateTaxTotal {
  readonly stateCode: string;
  wagesCents: number;
  taxCents: number;
  stubs: number;
}

function stateTotals(stubs: readonly PayStub[]): readonly StateTaxTotal[] {
  const byState = new Map<string, StateTaxTotal>();
  for (const s of stubs) {
    const prev = byState.get(s.stateCode) ?? { stateCode: s.stateCode, wagesCents: 0, taxCents: 0, stubs: 0 };
    prev.wagesCents += s.grossPayCents - s.totalPreTaxCents;
    prev.taxCents += s.taxes.stateIncomeTaxCents;
    prev.stubs += 1;
    byState.set(s.stateCode, prev);
  }
  return [...byState.values()].sort((a, b) => a.stateCode.localeCompare(b.stateCode));
}

function taxLine(label: string, cents: number, cls = ''): string {
  return `<tr><td>${escapeHtml(label)}</td><td class="num ${cls}">${usd(cents)}</td></tr>`;
}

function federalTaxTable(stubs: readonly PayStub[]): string {
  const eeSs = sumCents(stubs.map((s) => s.taxes.employeeSsCents));
  const erSs = sumCents(stubs.map((s) => s.taxes.employerSsCents));
  const eeMed = sumCents(stubs.map((s) => s.taxes.employeeMedicareCents));
  const erMed = sumCents(stubs.map((s) => s.taxes.employerMedicareCents));
  return [
    '<table><thead><tr><th>Federal Component</th><th class="num">YTD</th></tr></thead><tbody>',
    taxLine('Federal income tax withheld', sumCents(stubs.map((s) => s.taxes.federalIncomeTaxCents))),
    taxLine('Social Security, employee', eeSs),
    taxLine('Social Security, employer', erSs),
    taxLine('Medicare, employee', eeMed),
    taxLine('Medicare, employer', erMed),
    taxLine('Additional Medicare (employee)', sumCents(stubs.map((s) => s.taxes.additionalMedicareCents))),
    taxLine('FUTA, employer', sumCents(stubs.map((s) => s.taxes.employerFutaCents))),
    taxLine('Total FICA (both sides)', eeSs + erSs + eeMed + erMed, 'emerald'),
    '</tbody></table>',
  ].join('');
}

function stateTaxTable(stubs: readonly PayStub[]): string {
  const rows = stateTotals(stubs);
  const body = rows.length === 0
    ? '<tr><td colspan="4" class="muted">No state wages recorded yet.</td></tr>'
    : rows
      .map((r) => `<tr><td>${escapeHtml(r.stateCode)}</td><td class="num">${r.stubs}</td><td class="num">${usd(r.wagesCents)}</td><td class="num">${usd(r.taxCents)}</td></tr>`)
      .join('');
  const la = rows.find((r) => r.stateCode === LOUISIANA);
  const laNote = la === undefined
    ? 'No Louisiana wages recorded yet.'
    : `Louisiana state withholding (LaTAP): ${usd(la.taxCents)} on ${usd(la.wagesCents)} of wages.`;
  return [
    '<table><thead><tr><th>State</th><th class="num">Stubs</th><th class="num">State Wages</th><th class="num">State Income Tax</th></tr></thead><tbody>',
    body,
    '</tbody></table>',
    `<p class="hint">${escapeHtml(laNote)} SUTA (employer): ${usd(sumCents(stubs.map((s) => s.taxes.employerSutaCents)))}</p>`,
  ].join('');
}

/** Federal withholding / FICA and state-by-state (incl. Louisiana) tax breakdown. */
export function renderTaxBreakdownPanel(snap: PayrollStoreSnapshot): string {
  const stubs = allStubs(snap.payRuns);
  return [
    '<section class="panel" id="tax-breakdown"><h2>Withholding, FICA &amp; State Tax Breakdown</h2><div class="split"><div class="table-wrap">',
    federalTaxTable(stubs),
    '</div><div class="table-wrap">',
    stateTaxTable(stubs),
    '</div></div></section>',
  ].join('');
}

function form941Block(taxYear: TaxYear, quarter: Quarter, runs: readonly PayRunResult[]): string {
  const f = buildForm941Workpaper(taxYear, quarter, runsInQuarter(runs, quarter));
  const hidden = quarter === 1 ? '' : ' hidden';
  const lines: readonly [string, string][] = [
    ['Line 1 · Employees paid for the period including the 12th', String(f.line1EmployeeCount)],
    ['Line 2 · Wages, tips, other compensation', usd(f.line2WagesTipsCents)],
    ['Line 3 · Federal income tax withheld', usd(f.line3FederalIncomeTaxWithheldCents)],
    ['Line 5a · Taxable Social Security wages', usd(f.line5aTaxableSsWagesCents)],
    ['Line 5a · Social Security tax (wages × 0.124)', usd(f.line5aSsTaxBothSidesCents)],
    ['Line 5b · Taxable Social Security tips', usd(f.line5bTaxableSsTipsCents)],
    ['Line 5c · Taxable Medicare wages', usd(f.line5cTaxableMedicareWagesCents)],
    ['Line 5c · Medicare tax (wages × 0.029)', usd(f.line5cMedicareTaxBothSidesCents)],
    ['Line 5d · Additional Medicare tax', usd(f.line5dAdditionalMedicareTaxCents)],
    ['Line 5e · Total Social Security and Medicare taxes', usd(f.line5eTotalSsMedicareCents)],
    ['Line 6 · Total taxes before adjustments', usd(f.line6TotalTaxesCents)],
    ['Line 7 · Fractions of cents', usd(f.line7FractionsOfCentsCents)],
    ['Line 10 · Total taxes after adjustments', usd(f.line10TotalTaxesAfterAdjustmentsCents)],
    ['Due date', f.dueDate],
  ];
  const rows = lines.map(([l, v]) => `<tr><td>${l}</td><td class="num">${v}</td></tr>`).join('');
  return `<div class="quarter-detail" data-quarter="${quarter}"${hidden}><h3>Form 941 · ${taxYear} Q${quarter}</h3><div class="table-wrap"><table><tbody>${rows}</tbody></table></div></div>`;
}

function form940AndW2(snap: PayrollStoreSnapshot): string {
  const f940 = buildForm940Workpaper(snap.taxYear, snap.payRuns);
  const w3 = buildW2W3Workpaper(snap.taxYear, snap.payRuns);
  const w2Rows = w3.w2s.length === 0
    ? '<tr><td colspan="6" class="muted">No W-2 employees paid yet.</td></tr>'
    : w3.w2s
      .map((w) => `<tr><td>${escapeHtml(w.fullName)}</td><td>${escapeHtml(w.stateCode)}</td><td class="num">${usd(w.box1WagesCents)}</td><td class="num">${usd(w.box2FedWithheldCents)}</td><td class="num">${usd(w.box4SsTaxCents)}</td><td class="num">${usd(w.box6MedicareTaxCents)}</td><td class="num">${usd(w.box17StateTaxCents)}</td></tr>`)
      .join('');
  return [
    '<div class="split"><div class="table-wrap"><h3>Form 940 · Annual FUTA</h3><table><tbody>',
    taxLine('Part 2 Line 3 · Total payments', f940.part2Line3TotalPaymentsCents),
    taxLine('Part 2 Line 4 · Exempt payments', f940.part2Line4ExemptPaymentsCents),
    taxLine('Part 2 Line 5 · Wages over $7,000', f940.part2Line5ExcessOverWageBaseCents),
    taxLine('Part 2 Line 7 · Taxable FUTA wages', f940.part2Line7TotalTaxableFutaWagesCents),
    taxLine('Part 2 Line 8 · Base FUTA 0.6% before adjustments', f940.part2Line8FutaTaxBeforeAdjustmentsCents),
    taxLine('Line 11 · Schedule A credit reduction', f940.part2Line11CreditReductionCents),
    taxLine('Line 12 · Total FUTA tax', f940.part2Line12TotalFutaCents),
    `<tr><td>Form 940 due date</td><td class="num">${escapeHtml(f940.dueDate)}</td></tr>`,
    '</tbody></table></div><div>',
    `<h3>W-2 / W-3 Summary · ${w3.employeeCount} W-2s</h3>`,
    `<p class="hint">W-3 Box 1 wages ${usd(w3.w3Box1TotalWagesCents)} · Box 2 federal withheld ${usd(w3.w3Box2TotalFedWithheldCents)} · Box 4 SS tax ${usd(w3.w3Box4TotalSsTaxCents)} · Box 6 Medicare tax ${usd(w3.w3Box6TotalMedicareTaxCents)}</p>`,
    '</div></div>',
    '<div class="table-wrap"><table><thead><tr><th>Employee</th><th>State</th><th class="num">Box 1</th><th class="num">Box 2</th><th class="num">Box 4</th><th class="num">Box 6</th><th class="num">Box 17</th></tr></thead><tbody>',
    w2Rows,
    '</tbody></table></div>',
  ].join('');
}

/** Quarterly Form 941 preview (quarter switcher) plus annual Form 940 and W-2/W-3 summary. */
export function renderFilingsPreviewPanel(snap: PayrollStoreSnapshot): string {
  const picker = QUARTERS
    .map((q) => `<button type="button" class="quarter-pick" data-quarter="${q}" aria-pressed="${q === 1 ? 'true' : 'false'}">Q${q}</button>`)
    .join('');
  return [
    '<section class="panel" id="filings-preview"><h2>Form 941 / 940 / W-2 Summary Preview</h2>',
    `<div class="picker" role="group" aria-label="Select Form 941 quarter">${picker}</div>`,
    QUARTERS.map((q) => form941Block(snap.taxYear, q, snap.payRuns)).join(''),
    form940AndW2(snap),
    '<p class="hint">Preview only: workpapers for keying into EFTPS, SSA BSO, and state portals. Not an e-file transmission.</p>',
    '</section>',
  ].join('');
}

function kpi(label: string, value: string, sub: string, accent = false): string {
  const cls = accent ? 'card kpi-gold' : 'card';
  return '<div class="' + cls + '"><div class="kpi-label">' + escapeHtml(label) + '</div><div class="kpi-val">' + escapeHtml(value) + '</div><div class="kpi-sub">' + escapeHtml(sub) + '</div></div>';
}

/** Overview KPI cards for employees, contractors, YTD gross, and remittances. */
export function renderOverviewPanel(snap: PayrollStoreSnapshot): string {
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

/** Remittance tracker rows (direct employer portal filing, zero fund custody). */
export function renderRemittancesPanel(snap: PayrollStoreSnapshot, csrf = ''): string {
  const rows = snap.remittances.length === 0
    ? '<tr><td colspan="5" class="muted">No portal remittances recorded yet.</td></tr>'
    : snap.remittances
      .map((m) => {
        const status = m.reconciledAt ? 'Reconciled' : 'Pending ACH';
        return `<tr><td>${remittancePeriodLabel(m.periodKey, m.kind)}</td><td>${escapeHtml(m.portalName)}</td><td>${escapeHtml(m.confirmationNumber)}</td><td class="num">${usd(m.paidAmountCents)}</td><td class="emerald">${status}</td></tr>`;
      })
      .join('');
  return [
    '<section class="panel" id="remittances"><h2>Remittance Tracker (Direct Employer Portal Filing · Zero Fund Custody)</h2>',
    renderRemittanceForm(csrf),
    '<div class="table-wrap"><table><thead><tr><th>Period</th><th>Portal</th><th>Confirmation #</th><th class="num">Paid</th><th>Status</th></tr></thead><tbody>',
    rows,
    '</tbody></table></div></section>',
  ].join('');
}
