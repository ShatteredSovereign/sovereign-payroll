/**
 * Run Payroll form, gross-to-net preview, and export links.
 */
import type { PayRunResult } from '../engine/types.ts';
import type { PayrollStoreSnapshot } from '../remittance/types.ts';
import { escapeHtml } from './brand.ts';
import { csrfField, textInput } from './form-fields.ts';
import { formField } from './http-util.ts';
import { usd } from './panels.ts';

function formValue(form: ReadonlyMap<string, string> | undefined, key: string): string {
  return form === undefined ? '' : formField(form, key);
}

function hourlyInputs(id: string, name: string, form: ReadonlyMap<string, string> | undefined): string {
  return textInput(`hours_${id}`, `${name} hours`, formValue(form, `hours_${id}`), '')
    + textInput(`overtime_${id}`, `${name} overtime`, formValue(form, `overtime_${id}`), '');
}

function employeeRunRow(
  emp: PayrollStoreSnapshot['employees'][number],
  form: ReadonlyMap<string, string> | undefined,
): string {
  const hours = emp.payType === 'hourly' ? hourlyInputs(emp.id, emp.fullName, form) : '';
  const bonus = textInput(`bonus_${emp.id}`, 'Bonus dollars', formValue(form, `bonus_${emp.id}`), '');
  return `<div class="run-emp"><strong>${escapeHtml(emp.fullName)}</strong> (${escapeHtml(emp.payType)})${hours}${bonus}</div>`;
}

function hourFields(snap: PayrollStoreSnapshot, form: ReadonlyMap<string, string> | undefined): string {
  if (snap.employees.length === 0) return '<p class="muted">Add employees before running payroll.</p>';
  return snap.employees.map((e) => employeeRunRow(e, form)).join('');
}

function previewTable(run: PayRunResult): string {
  const rows = run.stubs.map((s) => `<tr><td>${escapeHtml(s.fullName)}</td><td class="num">${usd(s.grossPayCents)}</td><td class="num">${usd(s.totalEmployeeTaxesCents)}</td><td class="num">${usd(s.totalEmployerTaxesCents)}</td><td class="num emerald">${usd(s.netPayCents)}</td></tr>`).join('');
  const t = run.totals;
  return [
    '<div id="payroll-preview"><h3>Gross-to-net preview</h3>',
    '<div class="table-wrap"><table><thead><tr><th>Employee</th><th class="num">Gross</th><th class="num">Employee taxes</th><th class="num">Employer taxes</th><th class="num">Net</th></tr></thead><tbody>',
    rows, '</tbody></table></div>',
    `<p class="hint">Totals: gross ${usd(t.grossPayCents)} · employee taxes ${usd(t.totalEmployeeTaxesCents)} · employer taxes ${usd(t.totalEmployerTaxesCents)} · net ${usd(t.totalNetPayCents)}</p></div>`,
  ].join('');
}

function hiddenCopy(form: ReadonlyMap<string, string>): string {
  return [...form.entries()]
    .filter(([key]) => key !== 'csrf')
    .map(([key, value]) => `<input type="hidden" name="${escapeHtml(key)}" value="${escapeHtml(value)}"/>`)
    .join('');
}

function exportLinks(snap: PayrollStoreSnapshot): string {
  if (snap.payRuns.length === 0) return '<p class="muted">Post a pay run to export stubs, filings, NACHA, and the GL journal.</p>';
  const runs = snap.payRuns.map((r) => {
    const id = encodeURIComponent(r.runId);
    return `<p class="export-row">${escapeHtml(r.runId)}: <a href="/export/stubs?runId=${id}">Pay stubs</a> · <a href="/export/nacha?runId=${id}">NACHA direct deposit file</a> · <a href="/export/eftps?runId=${id}">EFTPS deposit packet</a> · <a href="/export/gl?runId=${id}">GL journal</a></p>`;
  }).join('');
  const unemployment = snap.stateCode === 'LA' ? 'Louisiana LAWATS' : 'ICESA';
  const stateWage = snap.stateCode === 'LA'
    ? '<a href="/export/efw2?mode=la-ldr">EFW2 for Louisiana withholding</a>'
    : '<a href="/export/efw2?mode=ssa">EFW2 for state withholding</a>';
  return runs
    + '<p class="export-row">Federal forms: <a href="/export/941?quarter=1">Form 941 Quarter 1 (printable)</a> · <a href="/export/941?quarter=2">Form 941 Quarter 2 (printable)</a> · <a href="/export/941?quarter=3">Form 941 Quarter 3 (printable)</a> · <a href="/export/941?quarter=4">Form 941 Quarter 4 (printable)</a> · <a href="/export/940">Form 940 annual FUTA (printable)</a> · <a href="/export/w2">W-2 and W-3 forms (printable)</a></p>'
    + `<p class="export-row">Wage files: <a href="/export/efw2?mode=ssa">EFW2 for Social Security</a> · ${stateWage}</p>`
    + `<p class="export-row">${unemployment} unemployment wage file: <a href="/export/suta?quarter=1&amp;format=txt">Quarter 1 upload file</a> · <a href="/export/suta?quarter=1&amp;format=csv">Quarter 1 spreadsheet</a> · <a href="/export/suta?quarter=2&amp;format=txt">Quarter 2 upload file</a> · <a href="/export/suta?quarter=3&amp;format=txt">Quarter 3 upload file</a> · <a href="/export/suta?quarter=4&amp;format=txt">Quarter 4 upload file</a></p>`;
}

/** Run payroll form with optional preview and export links. */
export function renderRunPayrollForm(
  snap: PayrollStoreSnapshot,
  csrf: string,
  preview: PayRunResult | null,
  form?: ReadonlyMap<string, string>,
): string {
  const postForm = preview !== null && form !== undefined
    ? `<form method="post" action="/payroll/post" class="setup-form">${csrfField(csrf)}${hiddenCopy(form)}<button type="submit" class="btn-accent">Post pay run</button></form>`
    : '';
  return [
    '<section class="panel" id="run-payroll"><h2>Run Payroll</h2>',
    '<form method="post" action="/payroll/preview" class="setup-form">', csrfField(csrf),
    textInput('runId', 'Run ID', form ? formField(form, 'runId') : '', 'maxlength="64"'),
    textInput('periodStart', 'Period start', form ? formField(form, 'periodStart') : '', 'placeholder="YYYY-MM-DD" required'),
    textInput('periodEnd', 'Period end', form ? formField(form, 'periodEnd') : '', 'placeholder="YYYY-MM-DD" required'),
    textInput('payDate', 'Pay date', form ? formField(form, 'payDate') : '', 'placeholder="YYYY-MM-DD" required'),
    hourFields(snap, form),
    '<button type="submit">Preview gross-to-net</button></form>',
    preview === null ? '' : previewTable(preview),
    postForm,
    '<h3>Exports</h3>', exportLinks(snap),
    '</section>',
  ].join('');
}
