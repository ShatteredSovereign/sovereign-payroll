/**
 * Printable HTML layouts for Form 941, Form 940, Form W-2, and Form W-3.
 * Amounts are shown in dollars. These are worksheets for keying or printing, not e-file.
 */
import { fail } from '../core/errors.ts';
import { formatCentsGrouped } from '../core/money.ts';
import type { PayrollStoreSnapshot } from '../remittance/types.ts';
import { requireFormEmployer } from './filing-identity.ts';
import { buildForm940Workpaper } from './futa-workpaper.ts';
import { buildForm941Workpaper } from './form-941.ts';
import { buildW2W3Workpaper, type W2SummaryBox } from './workpapers.ts';

function usd(cents: number): string {
  const grouped = formatCentsGrouped(cents);
  return grouped.startsWith('-') ? `-$${grouped.slice(1)}` : `$${grouped}`;
}

function esc(raw: string): string {
  return raw.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

function page(title: string, body: string): string {
  return [
    '<!doctype html><html lang="en"><head><meta charset="utf-8"/>',
    `<title>${esc(title)}</title>`,
    '<style>body{font-family:Georgia,serif;margin:24px;color:#111;} h1{font-size:1.3rem;} table{border-collapse:collapse;width:100%;margin:12px 0;} td,th{border:1px solid #444;padding:6px 8px;text-align:left;} td.num,th.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap;} .box{border:1px solid #444;padding:8px;margin:8px 0;} @media print{button{display:none;}}</style>',
    '</head><body>',
    '<p><button type="button" onclick="window.print()">Print</button></p>',
    body,
    '</body></html>',
  ].join('');
}

function employerHead(snap: PayrollStoreSnapshot, formTitle: string): string {
  requireFormEmployer(snap);
  const ein = snap.ein ?? '';
  return [
    `<h1>${esc(formTitle)}</h1>`,
    `<p><strong>${esc(snap.companyName)}</strong><br/>EIN ${esc(ein)}<br/>`,
    `${esc(snap.streetAddress ?? '')}<br/>${esc(snap.city ?? '')}, ${esc(snap.stateCode ?? '')} ${esc(snap.zipCode ?? '')}</p>`,
  ].join('');
}

function moneyRow(line: string, label: string, cents: number): string {
  return `<tr><td>${esc(line)}</td><td>${esc(label)}</td><td class="num">${usd(cents)}</td></tr>`;
}

/** Printable Form 941 for one quarter. */
export function renderPrintable941(snap: PayrollStoreSnapshot, quarter: 1 | 2 | 3 | 4): string {
  const runs = snap.payRuns.filter((r) => Math.ceil(Number(r.payDate.slice(5, 7)) / 3) === quarter);
  const f = buildForm941Workpaper(snap.taxYear, quarter, runs);
  const rows = [
    `<tr><td>1</td><td>Number of employees paid for the period including the 12th</td><td class="num">${f.line1EmployeeCount}</td></tr>`,
    moneyRow('2', 'Wages, tips, and other compensation', f.line2WagesTipsCents),
    moneyRow('3', 'Federal income tax withheld', f.line3FederalIncomeTaxWithheldCents),
    `<tr><td>4</td><td>No wages subject to Social Security or Medicare tax</td><td class="num">${f.line4NoSsMedicareWages ? 'Yes' : 'No'}</td></tr>`,
    moneyRow('5a', 'Taxable Social Security wages', f.line5aTaxableSsWagesCents),
    moneyRow('5a col 2', 'Social Security tax (wages × 0.124)', f.line5aSsTaxBothSidesCents),
    moneyRow('5b', 'Taxable Social Security tips', f.line5bTaxableSsTipsCents),
    moneyRow('5c', 'Taxable Medicare wages and tips', f.line5cTaxableMedicareWagesCents),
    moneyRow('5c col 2', 'Medicare tax (wages × 0.029)', f.line5cMedicareTaxBothSidesCents),
    moneyRow('5d', 'Wages subject to Additional Medicare Tax', f.line5dAdditionalMedicareWagesCents),
    moneyRow('5d col 2', 'Additional Medicare tax (wages × 0.009)', f.line5dAdditionalMedicareTaxCents),
    moneyRow('5e', 'Total Social Security and Medicare taxes', f.line5eTotalSsMedicareCents),
    moneyRow('5f', 'Section 3121(q) unreported tips tax', f.line5fUnreportedTipsTaxCents),
    moneyRow('6', 'Total taxes before adjustments', f.line6TotalTaxesCents),
    moneyRow('7', 'Current quarter adjustment for fractions of cents', f.line7FractionsOfCentsCents),
    moneyRow('8', 'Current quarter adjustment for sick pay', f.line8SickPayCents),
    moneyRow('9', 'Current quarter adjustments for tips and group-term life insurance', f.line9TipsAndGroupTermCents),
    moneyRow('10', 'Total taxes after adjustments', f.line10TotalTaxesAfterAdjustmentsCents),
    moneyRow('11', 'Qualified small business payroll tax credit for increasing research', f.line11ResearchCreditCents),
    moneyRow('12', 'Total taxes after adjustments and credits', f.line12TotalAfterCreditsCents),
    moneyRow('13', 'Total deposits for this quarter', f.line13TotalDepositsCents),
    moneyRow('14', 'Balance due', f.line14BalanceDueCents),
    moneyRow('15', 'Overpayment', f.line15OverpaymentCents),
  ].join('');
  return page(
    `Form 941 ${snap.taxYear} Q${quarter}`,
    `${employerHead(snap, `Form 941 Employer's Quarterly Federal Tax Return · ${snap.taxYear} Quarter ${quarter}`)}
     <p>Due date: ${esc(f.dueDate)}</p>
     <table><thead><tr><th>Line</th><th>Description</th><th class="num">Amount</th></tr></thead><tbody>${rows}</tbody></table>
     <p>Worksheet for keying the official IRS Form 941. Not an e-file transmission.</p>`,
  );
}

/** Printable Form 940 for the tax year. */
export function renderPrintable940(snap: PayrollStoreSnapshot): string {
  const f = buildForm940Workpaper(snap.taxYear, snap.payRuns);
  const rows = [
    `<tr><td>1a</td><td>State</td><td class="num">${esc(f.line1aState)}</td></tr>`,
    moneyRow('3', 'Total payments to all employees', f.part2Line3TotalPaymentsCents),
    moneyRow('4', 'Payments exempt from FUTA tax', f.part2Line4ExemptPaymentsCents),
    moneyRow('5', 'Payments to each employee over $7,000', f.part2Line5ExcessOverWageBaseCents),
    moneyRow('6', 'Subtotal (line 4 + line 5)', f.part2Line6SubtotalCents),
    moneyRow('7', 'Total taxable FUTA wages (line 3 − line 6)', f.part2Line7TotalTaxableFutaWagesCents),
    moneyRow('8', 'FUTA tax before adjustments', f.part2Line8FutaTaxBeforeAdjustmentsCents),
    moneyRow('9', 'All FUTA wages excluded from state unemployment tax', f.part2Line9AllExcludedCents),
    moneyRow('10', 'Some FUTA wages excluded or state tax paid late', f.part2Line10SomeExcludedCents),
    moneyRow('11', 'Credit reduction', f.part2Line11CreditReductionCents),
    moneyRow('12', 'Total FUTA tax after adjustments', f.part2Line12TotalFutaCents),
  ].join('');
  return page(
    `Form 940 ${snap.taxYear}`,
    `${employerHead(snap, `Form 940 Employer's Annual Federal Unemployment (FUTA) Tax Return · ${snap.taxYear}`)}
     <p>Due date: ${esc(f.dueDate)}</p>
     <table><thead><tr><th>Line</th><th>Description</th><th class="num">Amount</th></tr></thead><tbody>${rows}</tbody></table>
     <p>Worksheet for keying the official IRS Form 940. Not an e-file transmission.</p>`,
  );
}

function w2Block(snap: PayrollStoreSnapshot, w: W2SummaryBox): string {
  const addr = [w.streetAddress, w.city, w.stateCode, w.zipCode].filter((p) => p !== undefined && p.length > 0).join(', ');
  return [
    '<div class="box">',
    `<h2>Form W-2 Wage and Tax Statement · ${snap.taxYear}</h2>`,
    `<p>Employee: ${esc(w.fullName)} · SSN ***-**-${esc(w.ssnLast4 ?? '****')}<br/>${esc(addr || 'Address missing')}</p>`,
    '<table><tbody>',
    moneyRow('1', 'Wages, tips, other compensation', w.box1WagesCents),
    moneyRow('2', 'Federal income tax withheld', w.box2FedWithheldCents),
    moneyRow('3', 'Social Security wages', w.box3SsWagesCents),
    moneyRow('4', 'Social Security tax withheld', w.box4SsTaxCents),
    moneyRow('5', 'Medicare wages and tips', w.box5MedicareWagesCents),
    moneyRow('6', 'Medicare tax withheld', w.box6MedicareTaxCents),
    moneyRow('16', 'State wages', w.box16StateWagesCents),
    moneyRow('17', 'State income tax', w.box17StateTaxCents),
    '</tbody></table></div>',
  ].join('');
}

/** Printable W-2 copies plus the W-3 transmittal. */
export function renderPrintableW2W3(snap: PayrollStoreSnapshot): string {
  requireFormEmployer(snap);
  const missing = snap.employees.filter((e) => snap.payRuns.some((r) => r.stubs.some((s) => s.employeeId === e.id)))
    .filter((e) => !e.streetAddress || !e.city || !e.zipCode)
    .map((e) => e.fullName);
  if (missing.length > 0) {
    fail('INVALID_INPUT', `Fill in Employee Setup address for ${missing.join(', ')} before printing W-2 forms.`);
  }
  const w3 = buildW2W3Workpaper(snap.taxYear, snap.payRuns, snap.employees);
  const w3Rows = [
    `<tr><td>c</td><td>Total number of Forms W-2</td><td class="num">${w3.employeeCount}</td></tr>`,
    moneyRow('1', 'Wages, tips, other compensation', w3.w3Box1TotalWagesCents),
    moneyRow('2', 'Federal income tax withheld', w3.w3Box2TotalFedWithheldCents),
    moneyRow('3', 'Social Security wages', w3.w3Box3TotalSsWagesCents),
    moneyRow('4', 'Social Security tax withheld', w3.w3Box4TotalSsTaxCents),
    moneyRow('5', 'Medicare wages and tips', w3.w3Box5TotalMedicareWagesCents),
    moneyRow('6', 'Medicare tax withheld', w3.w3Box6TotalMedicareTaxCents),
  ].join('');
  return page(
    `W-2 / W-3 ${snap.taxYear}`,
    `${employerHead(snap, `Forms W-2 and W-3 · ${snap.taxYear}`)}
     ${w3.w2s.map((w) => w2Block(snap, w)).join('')}
     <h2>Form W-3 Transmittal of Wage and Tax Statements</h2>
     <table><thead><tr><th>Box</th><th>Description</th><th class="num">Amount</th></tr></thead><tbody>${w3Rows}</tbody></table>`,
  );
}
