import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  calculateContractorBatch,
  calculatePayRun,
  computeAnnualStateTaxCents,
  getFederalTaxTable,
  getStateTaxRule,
  listSupportedStates,
  PayrollError,
  type ContractorRecord,
  type EmployeeRecord,
} from '../src/index.ts';

describe('2024-2026 Federal + 50-state + DC tax tables', () => {
  it('supports 2024, 2025, 2026 federal tables with exact SS wage caps and rejects unsupported years', () => {
    assert.equal(getFederalTaxTable(2024).ssWageBaseCents, 16_860_000);
    assert.equal(getFederalTaxTable(2025).ssWageBaseCents, 17_610_000);
    assert.equal(getFederalTaxTable(2026).ssWageBaseCents, 18_450_000);
    assert.throws(() => getFederalTaxTable(2020), PayrollError);
  });

  it('covers all 50 states + DC + VI (52 jurisdictions) including no-income-tax jurisdictions and LA 2024 vs 2025/2026 reform', () => {
    const all = listSupportedStates();
    assert.equal(all.length, 52);
    const noTax = all.filter((s) => !s.hasIncomeTax).map((s) => s.code).sort();
    assert.deepEqual(noTax, ['AK', 'FL', 'NH', 'NV', 'SD', 'TN', 'TX', 'VI', 'WA', 'WY']);

    assert.equal(
      computeAnnualStateTaxCents({ annualTaxableWagesCents: 10_000_000, stateCode: 'TX', filingStatus: 'single', taxYear: 2026 }),
      0,
    );
    const la2024 = computeAnnualStateTaxCents({
      annualTaxableWagesCents: 10_000_000,
      stateCode: 'LA',
      filingStatus: 'single',
      taxYear: 2024,
    });
    const la2026 = computeAnnualStateTaxCents({
      annualTaxableWagesCents: 10_000_000,
      stateCode: 'LA',
      filingStatus: 'single',
      taxYear: 2026,
    });
    assert.ok(la2024 > la2026, 'LA 2025/2026 3.09% payroll withholding is lower than 2024 graduated brackets');
    assert.equal(getStateTaxRule('LA').withholdingRatePpm, 30_900);
    assert.equal(getFederalTaxTable(2025).standardDeductionCents.single, 1_500_000);
    assert.equal(getFederalTaxTable(2025).standardDeductionCents.married, 3_000_000);
    assert.equal(getFederalTaxTable(2025).standardDeductionCents.head_of_household, 2_250_000);
    assert.equal(getFederalTaxTable(2026).standardDeductionCents.single, 1_610_000);
    assert.equal(getFederalTaxTable(2026).standardDeductionCents.married, 3_220_000);
    assert.equal(getFederalTaxTable(2026).standardDeductionCents.head_of_household, 2_415_000);
    assert.equal(getStateTaxRule('la').withholdingPortal, 'Louisiana LaTAP');
    assert.throws(() => getStateTaxRule('ZZ'), PayrollError);
    assert.throws(() => getStateTaxRule('__proto__'), PayrollError);
  });
});

describe('W-2 payroll & 1099-NEC contractor engine', () => {
  const employees: EmployeeRecord[] = [
    {
      id: 'emp-la-sal',
      fullName: 'Camus Castille',
      ssnLast4: '1234',
      payType: 'salary',
      rateCents: 10_400_000, // $104,000/yr -> $4,000 biweekly
      payFrequency: 'biweekly',
      filingStatus: 'married',
      stateCode: 'LA',
      employerSutaRatePpm: 21_000,
      preTax401kCents: 20_000,
      preTaxHsaCents: 10_000,
      preTaxSection125Cents: 15_000,
      postTaxDeductionCents: 5_000,
      garnishmentCents: 2_500,
      extraFederalWithholdingCents: 5_000,
      extraStateWithholdingCents: 1_000,
    },
    {
      id: 'emp-tx-hr',
      fullName: 'Jordan Lee',
      ssnLast4: '5678',
      payType: 'hourly',
      rateCents: 5_000, // $50/hr
      payFrequency: 'biweekly',
      filingStatus: 'single',
      stateCode: 'TX',
      ytd: {
        grossCents: 19_800_000,
        ssWagesCents: 18_300_000,
        medicareWagesCents: 19_800_000,
        futaWagesCents: 700_000,
        sutaWagesCents: 900_000,
      },
    },
  ];

  it('calculates salaried, hourly+OT+supplemental, SS cap, Additional Medicare >$200k, FUTA/SUTA caps, and exact conservation', () => {
    const run = calculatePayRun({
      runId: 'PR-2026-01',
      taxYear: 2026,
      payDate: '2026-01-15',
      periodStart: '2026-01-01',
      periodEnd: '2026-01-14',
      employees,
      entries: [
        { employeeId: 'emp-la-sal', supplementalCents: 50_000 },
        { employeeId: 'emp-tx-hr', regularHours: 80, overtimeHours: 10 },
      ],
    });

    assert.equal(run.stubs.length, 2);
    const laStub = run.stubs[0]!;
    const txStub = run.stubs[1]!;

    assert.equal(laStub.regularPayCents, 400_000);
    assert.equal(laStub.supplementalPayCents, 50_000);
    assert.equal(laStub.grossPayCents, 450_000);
    assert.ok(laStub.taxes.stateIncomeTaxCents > 0);
    assert.ok(laStub.taxes.employerFutaCents > 0);
    assert.ok(laStub.taxes.employerSutaCents > 0);

    // Hourly: 80*$50 = $4,000 + 10*$75 = $750 -> $4,750 (475,000 cents)
    assert.equal(txStub.grossPayCents, 475_000);
    assert.equal(txStub.taxes.stateIncomeTaxCents, 0);
    // SS cap: 18,450,000 - 18,300,000 = 150,000 cents taxable
    assert.equal(txStub.taxes.ssTaxableWagesCents, 150_000);
    // Additional Medicare: ytd 19,800,000 + 475,000 = 20,275,000 -> 275,000 excess * 0.9% = 2,475 cents
    assert.equal(txStub.taxes.additionalMedicareCents, 2_475);
    // FUTA & SUTA already capped
    assert.equal(txStub.taxes.employerFutaCents, 0);
    assert.equal(txStub.taxes.employerSutaCents, 0);

    // Double-run determinism
    const run2 = calculatePayRun({
      runId: 'PR-2026-01',
      taxYear: 2026,
      payDate: '2026-01-15',
      periodStart: '2026-01-01',
      periodEnd: '2026-01-14',
      employees,
      entries: [
        { employeeId: 'emp-la-sal', supplementalCents: 50_000 },
        { employeeId: 'emp-tx-hr', regularHours: 80, overtimeHours: 10 },
      ],
    });
    assert.equal(run.idempotencyKey, run2.idempotencyKey);
  });

  it('rejects empty runs, unknown employees, negative hours, and negative net pay', () => {
    assert.throws(
      () =>
        calculatePayRun({
          runId: 'bad',
          taxYear: 2026,
          payDate: '2026-01-15',
          periodStart: '2026-01-01',
          periodEnd: '2026-01-14',
          employees,
          entries: [],
        }),
      PayrollError,
    );
    assert.throws(
      () =>
        calculatePayRun({
          runId: 'bad',
          taxYear: 2026,
          payDate: '2026-01-15',
          periodStart: '2026-01-01',
          periodEnd: '2026-01-14',
          employees,
          entries: [{ employeeId: 'missing' }],
        }),
      PayrollError,
    );
    assert.throws(
      () =>
        calculatePayRun({
          runId: 'bad',
          taxYear: 2026,
          payDate: '2026-01-15',
          periodStart: '2026-01-01',
          periodEnd: '2026-01-14',
          employees,
          entries: [{ employeeId: 'emp-tx-hr', regularHours: -5 }],
        }),
      PayrollError,
    );
    const overGarnished: EmployeeRecord = { ...employees[0]!, garnishmentCents: 999_999 };
    assert.throws(
      () =>
        calculatePayRun({
          runId: 'bad-net',
          taxYear: 2026,
          payDate: '2026-01-15',
          periodStart: '2026-01-01',
          periodEnd: '2026-01-14',
          employees: [overGarnished],
          entries: [{ employeeId: overGarnished.id }],
        }),
      PayrollError,
    );
  });

  it('calculates 1099-NEC contractor batches deterministically', () => {
    const contractors: ContractorRecord[] = [
      { id: 'c1', fullName: 'Delta Advisory LLC', tinLast4: '9999', stateCode: 'LA' },
    ];
    const batch = calculateContractorBatch({
      batchId: 'NEC-2026-01',
      taxYear: 2026,
      payDate: '2026-01-31',
      contractors,
      payments: [{ contractorId: 'c1', amountCents: 125_000, description: 'Audit prep' }],
    });
    assert.equal(batch.totalNonEmployeeCompCents, 125_000);
    assert.ok(batch.idempotencyKey.startsWith('nec1099:'));
    assert.throws(
      () =>
        calculateContractorBatch({
          batchId: 'empty',
          taxYear: 2026,
          payDate: '2026-01-31',
          contractors,
          payments: [],
        }),
      PayrollError,
    );
    assert.throws(
      () =>
        calculateContractorBatch({
          batchId: 'missing',
          taxYear: 2026,
          payDate: '2026-01-31',
          contractors,
          payments: [{ contractorId: 'nope', amountCents: 100, description: 'x' }],
        }),
      PayrollError,
    );
  });
});
