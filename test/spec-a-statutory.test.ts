import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildForm940Workpaper,
  calculatePayRun,
  computeAnnualStateTaxCents,
  computePeriodSdiPfmlCents,
  formatCents,
  formatCentsGrouped,
  getBenefitLimits,
  getFederalTaxTable,
  getStateTaxRule,
  listActiveSdiPfmlPrograms,
  listSdiPfmlPrograms,
  type EmployeeRecord,
} from '../src/index.ts';
import { parseHours } from '../src/cli/payroll-validate.ts';
import { PayrollError } from '../src/core/errors.ts';

function emp(partial: Partial<EmployeeRecord> & Pick<EmployeeRecord, 'id' | 'stateCode'>): EmployeeRecord {
  return {
    fullName: 'Test Employee',
    ssnLast4: '1234',
    payType: 'salary',
    rateCents: 10_400_000,
    payFrequency: 'biweekly',
    filingStatus: 'single',
    ...partial,
  };
}

describe('Spec A/C statutory tables and engine boundaries', () => {
  it('keeps 2025 Pub 15-T deductions and uses 2026 Pub 15-T $16,100/$32,200/$24,150', () => {
    const y2025 = getFederalTaxTable(2025).standardDeductionCents;
    const y2026 = getFederalTaxTable(2026).standardDeductionCents;
    assert.deepEqual([y2025.single, y2025.married, y2025.head_of_household], [1_500_000, 3_000_000, 2_250_000]);
    assert.deepEqual([y2026.single, y2026.married, y2026.head_of_household], [1_610_000, 3_220_000, 2_415_000]);
    assert.notEqual(y2025.single, 1_575_000);
  });

  it('uses Louisiana payroll withholding 3.09% rather than the 3.00% IT-540 rate', () => {
    assert.equal(getStateTaxRule('LA').withholdingRatePpm, 30_900);
    const annual = 10_000_000;
    const tax = computeAnnualStateTaxCents({
      annualTaxableWagesCents: annual, stateCode: 'LA', filingStatus: 'single', taxYear: 2026,
    });
    const taxable = annual - 1_287_500;
    const expected = Number((BigInt(taxable) * 30_900n + 500_000n) / 1_000_000n);
    assert.equal(tax, expected);
    const atThreePercent = Number((BigInt(taxable) * 30_000n + 500_000n) / 1_000_000n);
    assert.ok(tax > atThreePercent);
  });

  it('uses the Ohio August 1, 2026 computer formula for annual withholding', () => {
    // TW $26,050, 0 exemptions: 26,050 × 1.60% = $416.80
    assert.equal(
      computeAnnualStateTaxCents({ annualTaxableWagesCents: 2_605_000, stateCode: 'OH', filingStatus: 'single', taxYear: 2026 }),
      41_680,
    );
    // TW $50,000: $416.80 + ($50,000 − $26,050) × 2.99% = $1,132.91
    assert.equal(
      computeAnnualStateTaxCents({ annualTaxableWagesCents: 5_000_000, stateCode: 'OH', filingStatus: 'single', taxYear: 2026 }),
      113_291,
    );
  });

  it('withholds CA progressive tax and CA SDI, and catalogs 15 active 2026 SDI/PFML programs', () => {
    const ca = computeAnnualStateTaxCents({
      annualTaxableWagesCents: 10_000_000, stateCode: 'CA', filingStatus: 'single', taxYear: 2026,
    });
    assert.ok(ca > 0);
    const active = listActiveSdiPfmlPrograms(2026);
    assert.equal(active.filter((p) => p.program !== 'NY DBL').length, 15);
    assert.equal(new Set(active.map((p) => p.state)).size, 14);
    assert.ok(listSdiPfmlPrograms().some((p) => p.state === 'MD' && p.status.startsWith('PROVISIONAL')));
    assert.equal(computePeriodSdiPfmlCents({
      stateCode: 'MD', taxYear: 2026, currentWagesCents: 400_000, ytdWagesCents: 0, payFrequency: 'biweekly',
    }).employeeCents, 0);
    const caSdi = computePeriodSdiPfmlCents({
      stateCode: 'CA', taxYear: 2026, currentWagesCents: 400_000, ytdWagesCents: 0, payFrequency: 'biweekly',
    });
    assert.equal(caSdi.employeeCents, 5_200);
  });

  it('honors 2020+ W-4 Step 2 checkbox, Step 3 credits, and federal exempt', () => {
    const base = emp({ id: 'w4', stateCode: 'TX' });
    const run = (employee: EmployeeRecord) => calculatePayRun({
      runId: 'W4', taxYear: 2026, payDate: '2026-01-15', periodStart: '2026-01-01', periodEnd: '2026-01-14',
      employees: [employee], entries: [{ employeeId: employee.id }],
    }).stubs[0]!.taxes.federalIncomeTaxCents;
    const plain = run(base);
    const step2 = run({ ...base, w4Step2Checkbox: true });
    const credits = run({ ...base, w4Step3CreditsCents: 200_000 });
    const exempt = run({ ...base, federalExempt: true, extraFederalWithholdingCents: 5_000 });
    assert.ok(step2 > plain);
    assert.ok(credits < plain);
    assert.equal(exempt, 0);
  });

  it('caps 401(k) deferrals and includes SDI in conservation for a CA employee', () => {
    const limits = getBenefitLimits(2026);
    assert.equal(limits.electiveDeferral401kCents, 2_450_000);
    const ca = emp({
      id: 'ca', stateCode: 'CA', preTax401kCents: 200_000,
      ytd: { grossCents: 0, ssWagesCents: 0, medicareWagesCents: 0, futaWagesCents: 0, sutaWagesCents: 0, electiveDeferralCents: 2_400_000 },
    });
    const run = calculatePayRun({
      runId: 'CAP', taxYear: 2026, payDate: '2026-01-15', periodStart: '2026-01-01', periodEnd: '2026-01-14',
      employees: [ca], entries: [{ employeeId: 'ca' }],
    });
    const stub = run.stubs[0]!;
    assert.equal(stub.preTax401kCents, 50_000);
    assert.ok(stub.taxes.employeeSdiPfmlCents > 0);
    assert.equal(
      stub.netPayCents + stub.totalPreTaxCents + stub.totalEmployeeTaxesCents + stub.postTaxDeductionCents + stub.garnishmentCents,
      stub.grossPayCents,
    );
  });

  it('adds Form 940 Schedule A credit reduction for California 2026 wages', () => {
    const ca = emp({ id: 'ca2', stateCode: 'CA' });
    const run = calculatePayRun({
      runId: 'FUTA', taxYear: 2026, payDate: '2026-01-15', periodStart: '2026-01-01', periodEnd: '2026-01-14',
      employees: [ca], entries: [{ employeeId: 'ca2' }],
    });
    const wp = buildForm940Workpaper(2026, [run]);
    const row = wp.scheduleA.find((r) => r.stateCode === 'CA');
    assert.ok(row);
    assert.equal(row.reductionRatePpm, 15_000);
    assert.ok(row.creditReductionCents > 0);
    assert.ok(run.stubs[0]!.taxes.employerFutaCents > 0);
  });

  it('formats portal amounts with thousands separators and keeps ungrouped formatCents', () => {
    assert.equal(formatCents(200_000), '2000.00');
    assert.equal(formatCentsGrouped(200_000), '2,000.00');
    assert.equal(formatCentsGrouped(-200_000), '-2,000.00');
  });

  it('rejects unreasonable hours with the 0-1000 cap message', () => {
    assert.throws(() => parseHours('999999', '--hours'), (err: unknown) => {
      assert.ok(err instanceof PayrollError);
      assert.match(err.message, /between 0 and 1000 hours/);
      return true;
    });
    assert.equal(parseHours('40.25', '--hours'), 40.25);
  });
});
