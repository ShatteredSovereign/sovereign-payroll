import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  buildForm940Workpaper,
  buildForm941Workpaper,
  calculatePayRun,
  computeAnnualStateTaxCents,
  isPlausibleSsn,
  isValidAbaRouting,
  resolvePayrollDataDir,
  startPayrollUiServer,
  type EmployeeRecord,
} from '../src/index.ts';
import { form940DueDate, nextIrsBusinessDay } from '../src/filings/irs-calendar.ts';
import { parseEmployeeForm } from '../src/ui/form-parse.ts';
import { renderPayrollDashboardHtml } from '../src/ui/render.ts';
import { loadPayrollStore, savePayrollStore } from '../src/remittance/store.ts';
import { renderStylesheet } from '../src/ui/styles.ts';
import { exportForm940, exportForm941, exportW2 } from '../src/ui/exports.ts';
import { buildStoreStateUiPacket } from '../src/filings/store-exports.ts';
import { renderPrintable940, renderPrintableW2W3 } from '../src/filings/printable-forms.ts';

function emp(partial: Partial<EmployeeRecord> & Pick<EmployeeRecord, 'id' | 'fullName'>): EmployeeRecord {
  return {
    ssnLast4: '1234', ssn: '219091234', payType: 'salary', rateCents: 7_800_000,
    payFrequency: 'biweekly', filingStatus: 'single', stateCode: 'LA',
    streetAddress: '12 Oak St', city: 'New Orleans', zipCode: '70112',
    ...partial,
  };
}

describe('payroll UI filing gaps from the desktop human test', () => {
  it('rejects repeating SSNs and invalid ABA routing numbers', () => {
    assert.equal(isPlausibleSsn('111-11-1111'), false);
    assert.equal(isPlausibleSsn('222-22-2222'), false);
    assert.equal(isPlausibleSsn('219-09-1234'), true);
    assert.equal(isValidAbaRouting('900000001'), false);
    assert.equal(isValidAbaRouting('900000002'), false);
    assert.equal(isValidAbaRouting('065000090'), true);
    const form = new Map([
      ['id', 'e1'], ['fullName', 'Pat'], ['ssn', '111-11-1111'], ['payType', 'salary'],
      ['rate', '1000'], ['payFrequency', 'weekly'], ['filingStatus', 'single'], ['stateCode', 'LA'],
    ]);
    assert.throws(() => parseEmployeeForm(form, undefined), /Social Security/);
    form.set('ssn', '219-09-1234');
    form.set('routingNumber', '900000001');
    assert.throws(() => parseEmployeeForm(form, undefined), /routing number/);
  });

  it('counts Form 941 line 1 from the pay period that includes the 12th, not every employee paid in the quarter', () => {
    const workers = [emp({ id: 'e1', fullName: 'Elena Vance' }), emp({ id: 'e2', fullName: 'Marcus Fontenot', ssn: '219095678' })];
    const january = calculatePayRun({
      runId: '2026-01', taxYear: 2026, payDate: '2026-01-16', periodStart: '2026-01-01', periodEnd: '2026-01-14',
      employees: workers, entries: workers.map((e) => ({ employeeId: e.id })),
    });
    const w941 = buildForm941Workpaper(2026, 1, [january]);
    assert.equal(w941.line1EmployeeCount, 0);
    assert.equal(w941.line2WagesTipsCents, january.totals.grossPayCents);
    assert.equal(w941.line5aTaxableSsWagesCents, january.totals.grossPayCents);
    assert.equal(w941.line5aSsTaxBothSidesCents, Math.round(january.totals.grossPayCents * 0.124));
    assert.equal(w941.line5cMedicareTaxBothSidesCents, Math.round(january.totals.grossPayCents * 0.029));
    assert.equal(w941.line16Month1LiabilityCents, w941.line12TotalAfterCreditsCents);
    assert.equal(w941.line16TotalLiabilityCents, w941.line12TotalAfterCreditsCents);
    assert.equal(w941.line5cMedicareTaxBothSidesCents, Math.round(w941.line5cTaxableMedicareWagesCents * 0.029));
    assert.equal(w941.dueDate, '2026-04-30');
    const march = calculatePayRun({
      runId: '2026-03', taxYear: 2026, payDate: '2026-03-20', periodStart: '2026-03-08', periodEnd: '2026-03-21',
      employees: workers, entries: workers.map((e) => ({ employeeId: e.id })),
    });
    assert.equal(buildForm941Workpaper(2026, 1, [january, march]).line1EmployeeCount, 2);
    const observed = calculatePayRun({
      runId: 'OBS', taxYear: 2026, payDate: '2026-01-16', periodStart: '2026-01-01', periodEnd: '2026-01-14',
      employees: [
        emp({ id: 'e1', fullName: 'Elena Vance', rateCents: 7_800_000 }),
        emp({ id: 'e2', fullName: 'Marcus Fontenot', ssn: '219095678', rateCents: 5_200_000 }),
      ],
      entries: [{ employeeId: 'e1' }, { employeeId: 'e2' }],
    });
    const observed941 = buildForm941Workpaper(2026, 1, [observed]);
    assert.equal(observed.totals.grossPayCents, 500_000);
    assert.equal(observed941.line1EmployeeCount, 0);
    assert.equal(observed941.line5aSsTaxBothSidesCents, 62_000);
    assert.equal(observed941.line5cMedicareTaxBothSidesCents, 14_500);
  });

  it('rolls Form 940 and weekend due dates to the next IRS business day', () => {
    assert.equal(form940DueDate(2026), '2027-02-01');
    assert.equal(nextIrsBusinessDay('2026-10-31'), '2026-11-02');
    const run = calculatePayRun({
      runId: 'Y', taxYear: 2026, payDate: '2026-01-16', periodStart: '2026-01-01', periodEnd: '2026-01-14',
      employees: [emp({ id: 'e1', fullName: 'Elena Vance' })], entries: [{ employeeId: 'e1' }],
    });
    const f940 = buildForm940Workpaper(2026, [run]);
    assert.equal(f940.dueDate, '2027-02-01');
    assert.ok(f940.part2Line5ExcessOverWageBaseCents >= 0);
    assert.equal(f940.part2Line6SubtotalCents, f940.part2Line4ExemptPaymentsCents + f940.part2Line5ExcessOverWageBaseCents);
    assert.equal(f940.part2Line8FutaTaxBeforeAdjustmentsCents, Math.round(f940.part2Line7TotalTaxableFutaWagesCents * 0.006));
    assert.equal(f940.part4Line13DepositedCents, 0);
    assert.equal(f940.part4Line14BalanceDueCents, f940.part2Line12TotalFutaCents);
    assert.equal(f940.part5Required, false);
  });

  it('uses Tax Foundation 2026 Alabama brackets instead of a flattened 5% rate', () => {
    const annual = 5_000_000;
    const tax = computeAnnualStateTaxCents({
      annualTaxableWagesCents: annual, stateCode: 'AL', filingStatus: 'single', taxYear: 2026,
    });
    const taxable = annual - 300_000 - 150_000;
    const expected = 1_000 + 10_000 + Math.round((taxable - 300_000) * 0.05);
    assert.equal(tax, expected);
    const flatFive = Math.round((annual - 300_000) * 0.05);
    assert.notEqual(tax, flatFive);
  });

  it('never invents EFW2 employer facts and lists the missing Company Setup fields', async () => {
    const root = mkdtempSync(join(tmpdir(), 'spay-gaps-'));
    const dir = resolvePayrollDataDir(null, root);
    const worker = emp({ id: 'e1', fullName: 'Elena Vance' });
    const run = calculatePayRun({
      runId: '2026-01', taxYear: 2026, payDate: '2026-01-16', periodStart: '2026-01-01', periodEnd: '2026-01-14',
      employees: [worker], entries: [{ employeeId: 'e1' }],
    });
    savePayrollStore(dir, {
      ...loadPayrollStore(dir, { companyName: 'Bayou Sample LLC', taxYear: 2026 }),
      ein: '728419203', stateCode: 'LA', employees: [worker], payRuns: [run],
    });
    const server = await startPayrollUiServer({ payrollDataDir: dir, workspaceRoot: root });
    try {
      const html = await (await fetch(server.url)).text();
      assert.ok(html.includes('Form 941 Quarter 1 (printable)'));
      assert.ok(html.includes('Form 940 annual FUTA (printable)'));
      assert.ok(html.includes('W-2 and W-3 forms (printable)'));
      assert.ok(html.includes('EFW2 for Social Security'));
      assert.ok(html.includes('EFW2 for Louisiana withholding'));
      assert.ok(html.includes('Louisiana LAWATS unemployment wage file'));
      assert.ok(html.includes('Quarter 1 upload file'));
      assert.ok(html.includes('EFTPS deposit packet'));
      assert.ok(html.includes('W-4 Step 4c extra federal withholding'));
      assert.ok(html.includes('State allowances or exemptions'));
      assert.ok(html.includes('SDI / PFML'));
      assert.ok(!html.includes('Q1 .TXT'));
      const efw2 = await fetch(`${server.url}export/efw2?mode=ssa`);
      assert.equal(efw2.status, 400);
      const body = await efw2.text();
      assert.ok(body.includes('street address'));
      assert.ok(!body.includes('LAKE CHARLES'));
      assert.ok(!body.includes('payroll@localhost'));
      const form941 = await fetch(`${server.url}export/941?quarter=1`);
      assert.equal(form941.status, 400);
    } finally {
      await server.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('prints dollar amounts on Form 941 and keeps table headers from wrapping mid-word', async () => {
    const root = mkdtempSync(join(tmpdir(), 'spay-print-'));
    const dir = resolvePayrollDataDir(null, root);
    const worker = emp({ id: 'e1', fullName: 'Elena Vance' });
    const run = calculatePayRun({
      runId: '2026-01', taxYear: 2026, payDate: '2026-01-16', periodStart: '2026-01-01', periodEnd: '2026-01-14',
      employees: [worker], entries: [{ employeeId: 'e1' }],
    });
    savePayrollStore(dir, {
      ...loadPayrollStore(dir, { companyName: 'Bayou Sample LLC', taxYear: 2026 }),
      ein: '728419203', stateCode: 'LA', streetAddress: '12 Oak St', city: 'New Orleans', zipCode: '70112',
      contactName: 'Pat Sample', contactEmail: 'payroll@example.com', ssaUserId: 'BSOUSER1',
      employees: [worker], payRuns: [run],
    });
    const server = await startPayrollUiServer({ payrollDataDir: dir, workspaceRoot: root });
    try {
      const page = await fetch(`${server.url}export/941?quarter=1`);
      assert.equal(page.status, 200);
      const html = await page.text();
      assert.ok(html.includes('Form 941'));
      assert.ok(html.includes('$3,000.00'));
      assert.ok(html.includes('$372.00'));
      assert.ok(html.includes('Social Security tax (wages × 0.124)'));
      assert.ok(html.includes('Total liability for the quarter'));
      assert.ok(!html.includes('WagesTipsCents'));
      const dash = renderPayrollDashboardHtml(loadPayrollStore(dir));
      assert.ok(dash.includes('th{') || dash.includes('white-space:nowrap'));
      const css = renderStylesheet();
      assert.ok(css.includes('white-space:nowrap'));
      assert.ok(css.includes('tabular-nums'));
      assert.ok(!css.includes('overflow-wrap:anywhere'));
      assert.ok(!css.includes('min-width:640px'));
      assert.ok(css.includes('max-width:1100px'));
      const form940 = await fetch(`${server.url}export/940`);
      assert.equal(form940.status, 200);
      const form940Html = await form940.text();
      assert.ok(form940Html.includes('Form 940'));
      assert.ok(form940Html.includes('FUTA tax deposited for the year'));
      assert.ok(form940Html.includes('2027-02-01'));
      const w2 = await fetch(`${server.url}export/w2`);
      assert.equal(w2.status, 200);
      const w2Html = await w2.text();
      assert.ok(w2Html.includes('Form W-2'));
      assert.ok(w2Html.includes('f Employee address and ZIP'));
      assert.ok(w2Html.includes('12 Oak St'));
      assert.ok(w2Html.includes('72-8419203'));
      assert.ok(w2Html.includes('12a Code D'));
      assert.ok(w2Html.includes('15 Employer state ID'));
      assert.ok(w2Html.includes('Back to Payroll'));
      assert.equal(w2.headers.get('content-disposition'), null);
      assert.ok(dash.includes('Quarter 2 spreadsheet'));
      assert.ok(dash.includes('Quarter 4 spreadsheet'));
      assert.equal(exportForm940(dir, {}, 'json').filename.endsWith('.json'), true);
      assert.equal(exportW2(dir, {}, 'json').filename.endsWith('.json'), true);
      assert.equal(exportForm941(dir, 1, {}, 'json').filename.endsWith('.json'), true);
    } finally {
      await server.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('covers remaining filing identity, ICESA, and validation branches', () => {
    const worker = emp({ id: 'e1', fullName: 'Elena Vance', stateCode: 'TX' });
    const run = calculatePayRun({
      runId: '2026-01', taxYear: 2026, payDate: '2026-01-16', periodStart: '2026-01-01', periodEnd: '2026-01-14',
      employees: [worker], entries: [{ employeeId: 'e1' }],
    });
    const snap = {
      ...loadPayrollStore(mkdtempSync(join(tmpdir(), 'spay-id-')), { companyName: 'Lone Star LLC', taxYear: 2026 }),
      ein: '728419203', stateCode: 'TX' as const, streetAddress: '12 Oak St', city: 'Austin', zipCode: '78701',
      contactName: 'Pat', contactEmail: 'payroll@example.com', contactPhone: '5125550100', ssaUserId: 'BSOUSER1',
      stateUiAccountNumber: 'TX123', stateWithholdingAccountNumber: 'WH123',
      employees: [worker], payRuns: [run], contractors: [], contractorBatches: [], remittances: [], lockedPeriods: [],
    };
    const icesa = buildStoreStateUiPacket(snap, 1, 'txt');
    assert.ok(icesa.body.includes('219091234'));
    const csv = buildStoreStateUiPacket(snap, 1, 'csv');
    assert.ok(csv.filename.endsWith('.csv'));
    const noAcct = { ...snap };
    delete (noAcct as { stateUiAccountNumber?: string }).stateUiAccountNumber;
    const noEin = { ...snap };
    delete (noEin as { ein?: string }).ein;
    const noState = { ...snap };
    delete (noState as { stateCode?: string }).stateCode;
    assert.throws(() => buildStoreStateUiPacket(noAcct, 1, 'txt'), /unemployment account/);
    assert.throws(() => buildStoreStateUiPacket(noEin, 1, 'txt'), /EIN/);
    assert.throws(() => buildStoreStateUiPacket(noState, 1, 'txt'), /state/);
    assert.ok(renderPrintable940(snap).includes('2027-02-01'));
    assert.ok(renderPrintableW2W3(snap).includes('Form W-3'));
    const noAddr = { ...worker };
    delete (noAddr as { streetAddress?: string }).streetAddress;
    assert.throws(() => renderPrintableW2W3({ ...snap, employees: [noAddr] }), /address/);
    const form = new Map([
      ['id', 'e1'], ['fullName', 'Pat'], ['ssn', '219-09-1234'], ['payType', 'salary'],
      ['rate', '1000'], ['payFrequency', 'weekly'], ['filingStatus', 'single'], ['stateCode', 'LA'],
      ['stateAllowances', 'xx'],
    ]);
    assert.throws(() => parseEmployeeForm(form, undefined), /allowances/);
    form.set('stateAllowances', '2');
    form.set('zipCode', '12');
    assert.throws(() => parseEmployeeForm(form, undefined), /ZIP/);
  });
});
