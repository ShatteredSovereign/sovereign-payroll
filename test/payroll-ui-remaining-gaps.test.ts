import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { calculatePayRun, computeAnnualStateTaxCents, computePeriodStateTaxCents, resolvePayrollDataDir, type EmployeeRecord } from '../src/index.ts';
import { form940DepositsCents, form941DepositsCents, matches940Period, matches941Period, periodKeyForDeposit } from '../src/filings/deposit-match.ts';
import { renderPrintable940, renderPrintable941, renderPrintableW2W3 } from '../src/filings/printable-forms.ts';
import { formatEin } from '../src/filings/printable-w2.ts';
import { buildW2W3Workpaper } from '../src/filings/workpapers.ts';
import { loadPayrollStore, savePayrollStore } from '../src/remittance/store.ts';
import { remittancePeriodLabel, saveRemittanceFromForm } from '../src/ui/remittance-form.ts';
import { startPayrollUiServer } from '../src/ui/server.ts';
import { PayrollError } from '../src/core/errors.ts';

function emp(partial: Partial<EmployeeRecord> & Pick<EmployeeRecord, 'id' | 'fullName'>): EmployeeRecord {
  return {
    ssnLast4: '1234', ssn: '219091234', payType: 'salary', rateCents: 7_800_000,
    payFrequency: 'biweekly', filingStatus: 'single', stateCode: 'OH',
    streetAddress: '12 Oak St', city: 'Columbus', zipCode: '43215',
    ...partial,
  };
}

describe('remaining payroll UI filing gaps', () => {
  it('uses the Ohio computer formula and switches tables on August 1, 2026', () => {
    const january = computePeriodStateTaxCents({
      periodTaxableWagesCents: 192_308, stateCode: 'OH', filingStatus: 'single',
      taxYear: 2026, frequency: 'biweekly', allowances: 0, payDate: '2026-01-16',
    });
    const august = computePeriodStateTaxCents({
      periodTaxableWagesCents: 192_308, stateCode: 'OH', filingStatus: 'single',
      taxYear: 2026, frequency: 'biweekly', allowances: 0, payDate: '2026-08-14',
    });
    assert.ok(january > august);
    assert.ok(august > 0);
  });

  it('puts 401(k), HSA, dependent care, and S-corp health on the W-2 boxes', () => {
    const worker = emp({
      id: 'e1', fullName: 'Elena Vance', stateCode: 'LA', city: 'New Orleans', zipCode: '70112',
      preTax401kCents: 10_000, preTaxHsaCents: 5_000, preTaxDependentCareFsaCents: 4_000,
      isGreaterThan2PercentShareholder: true, sCorpHealthInsuranceAnnualCents: 260_000,
    });
    const run = calculatePayRun({
      runId: '2026-01', taxYear: 2026, payDate: '2026-01-16', periodStart: '2026-01-01', periodEnd: '2026-01-14',
      employees: [worker], entries: [{ employeeId: 'e1' }],
    });
    const w2 = buildW2W3Workpaper(2026, [run], [worker]).w2s[0];
    assert.ok(w2);
    assert.equal(w2.box12CodeDCents, 10_000);
    assert.equal(w2.box12CodeWCents, 5_000);
    assert.equal(w2.box10DependentCareCents, 4_000);
    assert.ok(w2.box14SCorpHealthCents > 0);
    assert.equal(w2.box13RetirementPlan, true);
  });

  it('records a UI deposit onto Form 941 and Form 940 line 13', async () => {
    const root = mkdtempSync(join(tmpdir(), 'spay-dep-'));
    const dir = resolvePayrollDataDir(null, root);
    try {
      const worker = emp({ id: 'e1', fullName: 'Elena Vance', stateCode: 'LA', city: 'New Orleans', zipCode: '70112' });
      const run = calculatePayRun({
        runId: '2026-01', taxYear: 2026, payDate: '2026-01-16', periodStart: '2026-01-01', periodEnd: '2026-01-14',
        employees: [worker], entries: [{ employeeId: 'e1' }],
      });
      savePayrollStore(dir, {
        ...loadPayrollStore(dir, { companyName: 'Bayou Sample LLC', taxYear: 2026 }),
        ein: '728419203', stateCode: 'LA', streetAddress: '12 Oak St', city: 'New Orleans', zipCode: '70112',
        employees: [worker], payRuns: [run],
      });
      saveRemittanceFromForm(dir, new Map([
        ['depositKind', 'FEDERAL_941'], ['depositQuarter', '1'], ['paidAmount', '100.00'],
        ['filingDate', '2026-01-20'], ['portalName', 'EFTPS'], ['confirmationNumber', 'EFTPS-1'],
      ]), {});
      saveRemittanceFromForm(dir, new Map([
        ['depositKind', 'FEDERAL_940'], ['depositQuarter', '1'], ['paidAmount', '42.00'],
        ['filingDate', '2026-01-31'], ['portalName', 'EFTPS'], ['confirmationNumber', 'EFTPS-940'],
      ]), {});
      const snap = loadPayrollStore(dir);
      assert.equal(form941DepositsCents(snap.remittances, 2026, 1), 10_000);
      assert.equal(form940DepositsCents(snap.remittances, 2026), 4_200);
      assert.ok(renderPrintable941(snap, 1).includes('$100.00'));
      assert.ok(renderPrintable940(snap).includes('$42.00'));
      const server = await startPayrollUiServer({ payrollDataDir: dir });
      try {
        const home = await fetch(server.url);
        const html = await home.text();
        const csrf = /name="csrf" value="([^"]+)"/.exec(html)?.[1] ?? '';
        const posted = await fetch(`${server.url}remittance/record`, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded', origin: new URL(server.url).origin },
          body: new URLSearchParams({
            csrf, depositKind: 'FEDERAL_941', depositQuarter: '1', paidAmount: '25.00',
            filingDate: '2026-01-21', portalName: 'EFTPS', confirmationNumber: 'EFTPS-2',
          }),
          redirect: 'manual',
        });
        assert.equal(posted.status, 303);
        assert.equal(home.headers.get('x-frame-options'), 'SAMEORIGIN');
      } finally {
        await server.close();
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('covers deposit period matching, Ohio high wages, and W-2 display branches', () => {
    assert.equal(matches941Period('2026Q1', 2026, 1), true);
    assert.equal(matches941Period('Q2', 2026, 2), true);
    assert.equal(matches941Period('2026-02', 2026, 1), true);
    assert.equal(matches941Period('2026-13', 2026, 1), false);
    assert.equal(matches941Period('2025-02', 2026, 1), false);
    assert.equal(matches941Period('other', 2026, 1), false);
    assert.equal(matches940Period('2026-Q1', 2026), true);
    assert.equal(matches940Period('2025', 2026), false);
    assert.equal(periodKeyForDeposit('STATE_SUTA', 2026, 3), '2026-Q3');
    assert.equal(formatEin(undefined), '');
    assert.equal(formatEin('123'), '123');
    assert.equal(remittancePeriodLabel('2026-Q2', 'FEDERAL_941'), 'Form 941 Quarter 2');
    assert.equal(remittancePeriodLabel('2026', 'FEDERAL_940'), 'Form 940 2026');
    assert.equal(remittancePeriodLabel('custom', 'STATE_SUTA'), 'custom');
    // TW over $100,000 uses the top Ohio computer-formula bracket.
    assert.ok(computeAnnualStateTaxCents({
      annualTaxableWagesCents: 12_000_000, stateCode: 'OH', filingStatus: 'single', taxYear: 2026, allowances: 1,
    }) > 262_791);
    const worker = emp({
      id: 'e1', fullName: 'Elena Vance', stateCode: 'CA', city: 'Oakland', zipCode: '94612',
      isGreaterThan2PercentShareholder: true, sCorpHealthInsuranceAnnualCents: 260_000,
    });
    const run = calculatePayRun({
      runId: '2026-01', taxYear: 2026, payDate: '2026-01-16', periodStart: '2026-01-01', periodEnd: '2026-01-14',
      employees: [worker], entries: [{ employeeId: 'e1' }],
    });
    const bare = buildW2W3Workpaper(2026, [run]);
    assert.equal(bare.w2s[0]?.ssnLast4, undefined);
    const root = mkdtempSync(join(tmpdir(), 'spay-w2-'));
    const dir = resolvePayrollDataDir(null, root);
    try {
      const snap = {
        ...loadPayrollStore(dir, { companyName: 'Bayou Sample LLC', taxYear: 2026 }),
        ein: '728419203', stateCode: 'CA' as const, streetAddress: '12 Oak St', city: 'Oakland', zipCode: '94612',
        contactName: 'Pat Sample', contactEmail: 'payroll@example.com', ssaUserId: 'BSOUSER1',
        stateWithholdingAccountNumber: 'CA-123', employees: [worker], payRuns: [run],
      };
      savePayrollStore(dir, snap);
      const html = renderPrintableW2W3(loadPayrollStore(dir));
      assert.ok(html.includes('SDI/PFML'));
      assert.ok(html.includes('CA-123'));
      assert.throws(() => saveRemittanceFromForm(dir, new Map([['depositKind', 'NOPE']]), {}), PayrollError);
      assert.throws(() => saveRemittanceFromForm(dir, new Map([
        ['depositKind', 'FEDERAL_941'], ['depositQuarter', '9'],
      ]), {}), PayrollError);
      saveRemittanceFromForm(dir, new Map([
        ['depositKind', 'STATE_SUTA'], ['depositQuarter', '2'], ['paidAmount', '10.00'],
        ['filingDate', '2026-04-15'], ['portalName', 'EDD'], ['confirmationNumber', 'CA-1'],
      ]), {});
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
