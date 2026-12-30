/**
 * Printable W-2 and W-3 worksheets arranged by official box number.
 * Amounts are dollars. These are keying worksheets, not e-file copies.
 */
import { fail } from '../core/errors.ts';
import type { PayrollStoreSnapshot } from '../remittance/types.ts';
import { requireFormEmployer } from './filing-identity.ts';
import { buildW2W3Workpaper, type W2SummaryBox, type W3SummaryWorkpaper } from './workpapers.ts';

function usd(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  const whole = Math.floor(abs / 100).toLocaleString('en-US');
  return `${sign}$${whole}.${String(abs % 100).padStart(2, '0')}`;
}

function esc(raw: string): string {
  return raw.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

/** Formats a 9-digit EIN as 72-8419203. */
export function formatEin(ein: string | undefined): string {
  const digits = (ein ?? '').replaceAll(/\D/g, '');
  if (digits.length !== 9) return ein ?? '';
  return `${digits.slice(0, 2)}-${digits.slice(2)}`;
}

function cell(label: string, value: string): string {
  return `<div><strong>${esc(label)}</strong><br/>${value}</div>`;
}

function box14Text(w: W2SummaryBox): string {
  const parts: string[] = [];
  if (w.box14SCorpHealthCents > 0) parts.push(`${esc(w.box14Label)} ${usd(w.box14SCorpHealthCents)}`);
  if (w.box14SdiPfmlCents > 0) parts.push(`SDI/PFML ${usd(w.box14SdiPfmlCents)}`);
  return parts.length > 0 ? parts.join('<br/>') : usd(0);
}

function employeeAddress(w: W2SummaryBox): string {
  return [w.streetAddress, w.city, w.stateCode, w.zipCode].filter((part) => (part ?? '').length > 0).join(', ');
}

function w2Block(snap: PayrollStoreSnapshot, w: W2SummaryBox): string {
  const addr = employeeAddress(w);
  const stateId = snap.stateWithholdingAccountNumber ?? '';
  return [
    '<div class="box"><h2>Form W-2 Wage and Tax Statement · ', String(snap.taxYear), '</h2><div class="w2">',
    cell('a Employee SSN', `***-**-${esc(w.ssnLast4 ?? '****')}`),
    cell('b Employer EIN', esc(formatEin(snap.ein))),
    cell('c Employer name, address, ZIP', `${esc(snap.companyName)}<br/>${esc(snap.streetAddress ?? '')}<br/>${esc(snap.city ?? '')}, ${esc(snap.stateCode ?? '')} ${esc(snap.zipCode ?? '')}`),
    cell('e Employee name', esc(w.fullName)),
    cell('f Employee address and ZIP', esc(addr)),
    cell('1 Wages, tips, other compensation', usd(w.box1WagesCents)),
    cell('2 Federal income tax withheld', usd(w.box2FedWithheldCents)),
    cell('3 Social Security wages', usd(w.box3SsWagesCents)),
    cell('4 Social Security tax withheld', usd(w.box4SsTaxCents)),
    cell('5 Medicare wages and tips', usd(w.box5MedicareWagesCents)),
    cell('6 Medicare tax withheld', usd(w.box6MedicareTaxCents)),
    cell('7 Social Security tips', usd(w.box7SsTipsCents)),
    cell('8 Allocated tips', usd(w.box8AllocatedTipsCents)),
    cell('10 Dependent care benefits', usd(w.box10DependentCareCents)),
    cell('11 Nonqualified plans', usd(w.box11NonqualifiedCents)),
    cell('12a Code D', usd(w.box12CodeDCents)),
    cell('12b Code W', usd(w.box12CodeWCents)),
    cell('12c Code DD', usd(w.box12CodeDdCents)),
    cell('13 Retirement plan', w.box13RetirementPlan ? 'Yes' : 'No'),
    cell('14 Other', box14Text(w)),
    cell('15 State', esc(w.stateCode)),
    cell('15 Employer state ID', esc(stateId)),
    cell('16 State wages', usd(w.box16StateWagesCents)),
    cell('17 State income tax', usd(w.box17StateTaxCents)),
    cell('18 Local wages', usd(w.box18LocalWagesCents)),
    cell('19 Local income tax', usd(w.box19LocalTaxCents)),
    cell('20 Locality name', ''),
    '</div></div>',
  ].join('');
}

function w3Rows(snap: PayrollStoreSnapshot, w3: W3SummaryWorkpaper): string {
  const row = (box: string, label: string, value: string): string =>
    `<tr><td>${esc(box)}</td><td>${esc(label)}</td><td class="num">${value}</td></tr>`;
  return [
    row('c', 'Total number of Forms W-2', String(w3.employeeCount)),
    row('e', 'Employer EIN', esc(formatEin(snap.ein))),
    row('1', 'Wages, tips, other compensation', usd(w3.w3Box1TotalWagesCents)),
    row('2', 'Federal income tax withheld', usd(w3.w3Box2TotalFedWithheldCents)),
    row('3', 'Social Security wages', usd(w3.w3Box3TotalSsWagesCents)),
    row('4', 'Social Security tax withheld', usd(w3.w3Box4TotalSsTaxCents)),
    row('5', 'Medicare wages and tips', usd(w3.w3Box5TotalMedicareWagesCents)),
    row('6', 'Medicare tax withheld', usd(w3.w3Box6TotalMedicareTaxCents)),
    row('7', 'Social Security tips', usd(w3.w3Box7TotalSsTipsCents)),
    row('8', 'Allocated tips', usd(w3.w3Box8TotalAllocatedTipsCents)),
    row('10', 'Dependent care benefits', usd(w3.w3Box10TotalDependentCareCents)),
    row('11', 'Nonqualified plans', usd(w3.w3Box11TotalNonqualifiedCents)),
    row('12a', 'Deferred compensation', usd(w3.w3Box12TotalDeferredCents)),
    row('14', 'Other', usd(w3.w3Box14TotalOtherCents)),
    row('15', 'State / employer state ID', `${esc(snap.stateCode ?? '')} ${esc(snap.stateWithholdingAccountNumber ?? '')}`),
    row('16', 'State wages', usd(w3.w3Box16TotalStateWagesCents)),
    row('17', 'State income tax', usd(w3.w3Box17TotalStateTaxCents)),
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
  return `${w3.w2s.map((w) => w2Block(snap, w)).join('')}
    <h2>Form W-3 Transmittal of Wage and Tax Statements</h2>
    <table><thead><tr><th>Box</th><th>Description</th><th class="num">Amount</th></tr></thead><tbody>${w3Rows(snap, w3)}</tbody></table>`;
}
