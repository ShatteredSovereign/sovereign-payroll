import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildForm940Workpaper,
  calculatePayRun,
  computeAnnualStateTaxCents,
  computePeriodSdiPfmlCents,
  computePeriodStateTaxCents,
  generateEfw2File,
  getStateTaxRule,
  listActiveSdiPfmlPrograms,
  listFutaCreditReductionStates,
  listSupportedStates,
  type EmployeeRecord,
  type Efw2EmployeeWage,
  type Efw2Employer,
} from '../src/index.ts';
import { runCli } from '../src/cli/index.ts';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function periodTax(options: {
  stateCode: EmployeeRecord['stateCode'];
  taxYear: 2025 | 2026;
  filingStatus: EmployeeRecord['filingStatus'];
  wages: number;
  frequency: EmployeeRecord['payFrequency'];
  allowances?: number;
  laCode?: '0' | '1' | '2';
}): number {
  return computePeriodStateTaxCents({
    periodTaxableWagesCents: options.wages,
    stateCode: options.stateCode,
    filingStatus: options.filingStatus,
    taxYear: options.taxYear,
    frequency: options.frequency,
    allowances: options.allowances ?? 0,
    ...(options.laCode !== undefined ? { laStandardDeductionCode: options.laCode } : {}),
  });
}

function emp(partial: Partial<EmployeeRecord> & Pick<EmployeeRecord, 'id' | 'stateCode'>): EmployeeRecord {
  return {
    fullName: 'Golden Employee', ssnLast4: '1234', payType: 'salary', rateCents: 7_800_000,
    payFrequency: 'biweekly', filingStatus: 'single', ...partial,
  };
}

function runYear(taxYear: 2025 | 2026, employee: EmployeeRecord) {
  return calculatePayRun({
    runId: `P1-${taxYear}`, taxYear, payDate: `${taxYear}-01-15`,
    periodStart: `${taxYear}-01-01`, periodEnd: `${taxYear}-01-14`,
    employees: [employee], entries: [{ employeeId: employee.id }],
  });
}

const employer: Efw2Employer = {
  ein: '12-3456789', legalName: 'Audit Co', streetAddress: '1 Main', city: 'Charlotte Amalie',
  stateCode: 'VI', zipCode: '00802', contactName: 'Pat', contactEmail: 'pat@example.com',
};

const wage: Efw2EmployeeWage = {
  ssn: '123-45-6789', firstName: 'Ann', lastName: 'Bee', wagesCents: 400_000,
  fedWithheldCents: 10_000, ssWagesCents: 400_000, ssTaxCents: 24_800,
  medicareWagesCents: 400_000, medicareTaxCents: 5_800, allocatedTipsCents: 1_500,
  simpleIraCents: 2_000, cashTipsCents: 3_000, tippedOccupationCode: '000', stateCode: 'LA',
};

describe('CPA audit P1 statutory goldens', () => {
  it('S3-LA-02 Head of Household uses the married-like LA deduction', () => {
    assert.equal(periodTax({ stateCode: 'LA', taxYear: 2025, filingStatus: 'head_of_household', wages: 300_000, frequency: 'biweekly' }), 6_299);
    assert.equal(periodTax({ stateCode: 'LA', taxYear: 2026, filingStatus: 'head_of_household', wages: 300_000, frequency: 'biweekly' }), 6_210);
    assert.equal(periodTax({ stateCode: 'LA', taxYear: 2025, filingStatus: 'married', wages: 300_000, frequency: 'biweekly' }), 6_299);
    assert.equal(periodTax({ stateCode: 'LA', taxYear: 2025, filingStatus: 'single', wages: 300_000, frequency: 'biweekly' }), 7_784);
    const ho = runYear(2025, emp({ id: 'la-hoh', stateCode: 'LA', filingStatus: 'head_of_household' }));
    assert.equal(ho.stubs[0]!.taxes.stateIncomeTaxCents, 6_299);
  });

  it('S3-LA-05 L-4 code 0 withholds Formula A with no standard deduction', () => {
    assert.equal(periodTax({ stateCode: 'LA', taxYear: 2025, filingStatus: 'single', wages: 300_000, frequency: 'biweekly', laCode: '0' }), 9_270);
    assert.equal(periodTax({ stateCode: 'LA', taxYear: 2026, filingStatus: 'head_of_household', wages: 300_000, frequency: 'biweekly', laCode: '0' }), 9_270);
    assert.equal(periodTax({ stateCode: 'LA', taxYear: 2025, filingStatus: 'married', wages: 300_000, frequency: 'biweekly', laCode: '1' }), 7_784);
    assert.equal(periodTax({ stateCode: 'LA', taxYear: 2026, filingStatus: 'single', wages: 300_000, frequency: 'biweekly', laCode: '2' }), 6_210);
    const coded = runYear(2026, emp({
      id: 'la0', stateCode: 'LA', filingStatus: 'married', laStandardDeductionCode: '0',
    }));
    assert.equal(coded.stubs[0]!.taxes.stateIncomeTaxCents, 9_270);
  });

  it('S2-13/S2-15 USVI FUTA credit reduction and registry lookup', () => {
    assert.equal(getStateTaxRule('VI').code, 'VI');
    assert.equal(getStateTaxRule('vi').hasIncomeTax, false);
    assert.equal(listSupportedStates().length, 52);
    assert.equal(computeAnnualStateTaxCents({
      annualTaxableWagesCents: 10_000_000, stateCode: 'VI', filingStatus: 'single', taxYear: 2025,
    }), 0);
    const vi = emp({ id: 'vi', stateCode: 'VI', rateCents: 18_200_000 });
    const y2025 = runYear(2025, vi);
    const y2026 = runYear(2026, vi);
    assert.equal(y2025.stubs[0]!.taxes.futaTaxableWagesCents, 700_000);
    assert.equal(y2025.stubs[0]!.taxes.employerFutaCents, 35_700);
    assert.equal(y2026.stubs[0]!.taxes.employerFutaCents, 4_200);
    const wp2025 = buildForm940Workpaper(2025, [y2025]);
    const wp2026 = buildForm940Workpaper(2026, [y2026]);
    assert.equal(wp2025.scheduleA.find((r) => r.stateCode === 'VI')?.reductionRatePpm, 45_000);
    assert.equal(wp2026.scheduleA.find((r) => r.stateCode === 'VI')?.reductionRatePpm, 0);
    assert.ok(listFutaCreditReductionStates(2025).some((r) => r.code === 'VI'));
    assert.ok(listFutaCreditReductionStates(2026).some((r) => r.code === 'VI'));
  });

  it('S3-SDI/WA/MA TY2025 and TY2026 SDI and PFML goldens', () => {
    const ca = (year: 2025 | 2026, wages: number) => computePeriodSdiPfmlCents({
      stateCode: 'CA', taxYear: year, currentWagesCents: wages, ytdWagesCents: 0, payFrequency: 'biweekly',
    }).employeeCents;
    assert.equal(ca(2025, 1_000_000), 12_000);
    assert.equal(ca(2025, 2_500_000), 30_000);
    assert.equal(ca(2025, 25_000_000), 300_000);
    assert.equal(ca(2026, 1_000_000), 13_000);
    assert.equal(ca(2026, 2_500_000), 32_500);
    assert.equal(ca(2026, 25_000_000), 325_000);
    const wa = (year: 2025 | 2026, wages: number, count?: number) => computePeriodSdiPfmlCents({
      stateCode: 'WA', taxYear: year, currentWagesCents: wages, ytdWagesCents: 0, payFrequency: 'biweekly',
      ...(count !== undefined ? { employerEmployeeCount: count } : {}),
    });
    const cares = (wages: number) => Math.round(wages * 0.0058);
    assert.equal(wa(2025, 300_000).employeeCents - cares(300_000), 1_974);
    assert.equal(wa(2025, 300_000).employerCents, 786);
    assert.equal(wa(2025, 300_000, 49).employerCents, 0);
    assert.equal(wa(2025, 1_000_000).employeeCents - cares(1_000_000), 6_580);
    assert.equal(wa(2025, 1_000_000).employerCents, 2_620);
    assert.equal(wa(2026, 300_000).employeeCents - cares(300_000), 2_421);
    assert.equal(wa(2026, 300_000).employerCents, 969);
    assert.equal(wa(2026, 1_000_000).employeeCents - cares(1_000_000), 8_072);
    assert.equal(wa(2026, 1_000_000).employerCents, 3_228);
    const ma = (wages: number) => computePeriodSdiPfmlCents({
      stateCode: 'MA', taxYear: 2026, currentWagesCents: wages, ytdWagesCents: 0, payFrequency: 'biweekly',
    });
    assert.equal(ma(300_000).employeeCents, 1_380);
    assert.equal(ma(300_000).employerCents, 1_260);
    assert.equal(ma(1_000_000).employeeCents, 4_600);
    assert.equal(ma(1_000_000).employerCents, 4_200);
    assert.equal(listActiveSdiPfmlPrograms(2026).filter((p) => p.program !== 'NY DBL').length, 15);
    assert.ok(listActiveSdiPfmlPrograms(2025).some((p) => p.state === 'CA' && p.employeeRatePpm === 12_000));
  });

  it('S3-CA Method B goldens match to the cent for TY2025 and TY2026', () => {
    const rows: Array<[EmployeeRecord['filingStatus'], number, EmployeeRecord['payFrequency'], number, number, number]> = [
      ['single', 300_000, 'biweekly', 0, 13_882, 13_401],
      ['single', 120_000, 'biweekly', 0, 1_730, 1_688],
      ['married', 400_000, 'biweekly', 2, 10_291, 9_811],
      ['single', 2_500_000, 'monthly', 1, 217_966, 216_837],
      ['head_of_household', 350_000, 'semimonthly', 1, 7_682, 7_222],
    ];
    for (const [status, wages, freq, allow, y2025, y2026] of rows) {
      assert.equal(periodTax({ stateCode: 'CA', taxYear: 2025, filingStatus: status, wages, frequency: freq, allowances: allow }), y2025);
      assert.equal(periodTax({ stateCode: 'CA', taxYear: 2026, filingStatus: status, wages, frequency: freq, allowances: allow }), y2026);
    }
    const ca = runYear(2026, emp({
      id: 'ca', stateCode: 'CA', rateCents: 7_800_000, stateWithholdingAllowances: 0,
    }));
    assert.equal(ca.stubs[0]!.taxes.stateIncomeTaxCents, 13_401);
  });

  it('S3-NY Method II goldens match within a nickel for TY2025 and TY2026', () => {
    const rows: Array<[number, number, number, number]> = [
      [300_000, 0, 15_063, 14_028],
      [300_000, 2, 14_613, 13_612],
      [120_000, 0, 4_533, 4_308],
      [900_000, 1, 58_191, 55_902],
    ];
    for (const [wages, ex, y2025, y2026] of rows) {
      assert.equal(periodTax({ stateCode: 'NY', taxYear: 2025, filingStatus: 'single', wages, frequency: 'biweekly', allowances: ex }), y2025);
      assert.equal(periodTax({ stateCode: 'NY', taxYear: 2026, filingStatus: 'single', wages, frequency: 'biweekly', allowances: ex }), y2026);
    }
    const ny = runYear(2025, emp({ id: 'ny', stateCode: 'NY', stateWithholdingAllowances: 2 }));
    assert.equal(ny.stubs[0]!.taxes.stateIncomeTaxCents, 14_613);
  });

  it('TY2025 EFW2 RO/RU reserved fields stay blank and RS carries the employer account', () => {
    const file2025 = generateEfw2File({
      taxYear: 2025, employer: { ...employer, stateEmployerAccountNumber: 'vi-acct-99' }, employees: [wage],
    });
    const lines2025 = file2025.slice(0, -2).split('\r\n');
    const ro = lines2025.find((l) => l.startsWith('RO'))!;
    const ru = lines2025.find((l) => l.startsWith('RU'))!;
    const rs = lines2025.find((l) => l.startsWith('RS'))!;
    assert.equal(ro.slice(154, 253), ' '.repeat(99));
    assert.equal(ro.slice(22, 33), '00000000000');
    assert.equal(ru.slice(204, 339), ' '.repeat(135));
    assert.equal(rs.slice(247, 267), 'VI-ACCT-99'.padEnd(20, ' '));
    const file2026 = generateEfw2File({ taxYear: 2026, employer, employees: [wage] });
    const lines2026 = file2026.slice(0, -2).split('\r\n');
    const ro2026 = lines2026.find((l) => l.startsWith('RO'))!;
    const rs2026 = lines2026.find((l) => l.startsWith('RS'))!;
    assert.equal(ro2026.slice(22, 33), ' '.repeat(11));
    assert.equal(ro2026.slice(231, 242), '00000003000');
    assert.equal(rs2026.slice(247, 267), ' '.repeat(20));
    const rw = lines2026.find((l) => l.startsWith('RW'))!;
    assert.equal(rw.slice(264, 275), ' '.repeat(11));
    assert.equal(rw.slice(341, 352), ' '.repeat(11));
    assert.equal(rw.slice(396, 407), ' '.repeat(11));
  });

  it('CLI accepts VI, state allowances, and LA L-4 code 0', async () => {
    const root = mkdtempSync(join(tmpdir(), 'spay-p1-'));
    const out: string[] = [];
    const err: string[] = [];
    const io = {
      stdout: (t: string) => { out.push(t); },
      stderr: (t: string) => { err.push(t); },
      facts: { stdoutIsTty: false, stdinIsTty: false, env: {}, argv: [] as string[] },
      isStderrTty: false,
    };
    assert.equal(await runCli(['init', '--dir', root, '--year', '2025'], io), 0);
    const add = await runCli([
      'employee', 'add', '--dir', root, '--id', 'e1', '--name', 'Pat', '--ssn-last4', '1234',
      '--pay-type', 'salary', '--rate-cents', '7800000', '--frequency', 'biweekly',
      '--filing-status', 'head_of_household', '--state', 'LA', '--la-l4-code', '0', '--state-allowances', '2',
    ], io);
    assert.equal(add, 0, err.join('\n'));
    const vi = await runCli([
      'employee', 'add', '--dir', root, '--id', 'e2', '--name', 'Vic', '--ssn-last4', '9876',
      '--pay-type', 'salary', '--rate-cents', '7800000', '--frequency', 'biweekly',
      '--filing-status', 'single', '--state', 'VI',
    ], io);
    assert.equal(vi, 0, err.join('\n'));
  });
});
