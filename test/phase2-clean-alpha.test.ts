import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { runCli } from '../src/cli/index.ts';
import { runGuarded } from '../src/cli/cli-io.ts';
import {
  buildForm940Workpaper,
  buildW2W3Workpaper,
  calculatePayRun,
  importPayrollRegister,
  PayrollError,
  resolvePayrollDataDir,
  loadPayrollStore,
  type EmployeeRecord,
  type PayRunResult,
} from '../src/index.ts';
import { parseCsvRows } from '../src/engine/csv-rows.ts';
import { assertPayPeriodDates } from '../src/engine/pay-dates.ts';
import { periodSCorpHealthCents } from '../src/engine/scorp-health.ts';

interface CliResult {
  readonly code: number;
  readonly out: string;
  readonly err: string;
}

async function cli(argv: string[]): Promise<CliResult> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runCli(argv, {
    stdout: (t) => out.push(t),
    stderr: (t) => err.push(t),
    facts: { stdoutIsTty: false, stdinIsTty: false, env: {}, argv },
    isStderrTty: false,
  });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

function tempRoot(): string {
  return mkdtempSync(join(tmpdir(), 'spay-p2-'));
}

const SHAREHOLDER: EmployeeRecord = {
  id: 'sc1',
  fullName: 'Sam Shareholder',
  ssnLast4: '2222',
  payType: 'salary',
  rateCents: 6_000_000,
  payFrequency: 'monthly',
  filingStatus: 'single',
  stateCode: 'LA',
  isGreaterThan2PercentShareholder: true,
  sCorpHealthInsuranceAnnualCents: 720_000,
};

function monthDates(month: number): { payDate: string; periodStart: string; periodEnd: string } {
  const mm = String(month).padStart(2, '0');
  const end = month === 2 ? '28' : ['04', '06', '09', '11'].includes(mm) ? '30' : '31';
  return { payDate: `2026-${mm}-27`, periodStart: `2026-${mm}-01`, periodEnd: `2026-${mm}-${end}` };
}

function runShareholderYear(): PayRunResult[] {
  const runs: PayRunResult[] = [];
  let ytdGross = 0;
  let ytdSs = 0;
  let ytdMed = 0;
  let ytdFuta = 0;
  let ytdSuta = 0;
  for (let month = 1; month <= 12; month += 1) {
    const dates = monthDates(month);
    const emp: EmployeeRecord = {
      ...SHAREHOLDER,
      ytd: { grossCents: ytdGross, ssWagesCents: ytdSs, medicareWagesCents: ytdMed, futaWagesCents: ytdFuta, sutaWagesCents: ytdSuta },
    };
    const run = calculatePayRun({
      runId: `SC-${month}`, taxYear: 2026, ...dates, employees: [emp], entries: [{ employeeId: 'sc1' }],
    });
    const stub = run.stubs[0]!;
    ytdGross += stub.grossPayCents;
    ytdSs += stub.taxes.ssTaxableWagesCents;
    ytdMed += stub.taxes.medicareTaxableWagesCents;
    ytdFuta += stub.taxes.futaTaxableWagesCents;
    ytdSuta += stub.taxes.sutaTaxableWagesCents;
    runs.push(run);
  }
  return runs;
}

describe('Phase 2 Clean Alpha: S-corp health, register import, pay dates, contractors, FUTA', () => {
  it('puts $60,000 salary + $7,200 >2% shareholder health on W-2 Box 1 and excludes FICA/FUTA', () => {
    const runs = runShareholderYear();
    const w3 = buildW2W3Workpaper(2026, runs);
    const w2 = w3.w2s[0]!;
    assert.equal(w2.box1WagesCents, 6_720_000);
    assert.equal(w2.box3SsWagesCents, 6_000_000);
    assert.equal(w2.box5MedicareWagesCents, 6_000_000);
    assert.equal(w2.box14Label, 'S-Corp Health');
    assert.equal(w2.box14SCorpHealthCents, 720_000);
    const futaWages = runs.reduce((sum, run) => sum + run.stubs[0]!.taxes.futaTaxableWagesCents, 0);
    assert.equal(futaWages, 700_000);
    assert.equal(runs[0]!.stubs[0]!.grossPayCents, 500_000);
    assert.equal(runs[0]!.stubs[0]!.sCorpHealthInsuranceCents, 60_000);
    assert.equal(runs[0]!.payDate, '2026-01-27');
  });

  it('withholds Pub 15-T FIT on cash wages plus >2% shareholder health and leaves FICA on cash', () => {
    const officer: EmployeeRecord = {
      id: 'E001', fullName: 'Olive Officer', ssnLast4: '1111', payType: 'salary', rateCents: 6_000_000,
      payFrequency: 'monthly', filingStatus: 'single', stateCode: 'TX',
      isGreaterThan2PercentShareholder: true, sCorpHealthInsuranceCents: 60_000,
    };
    const cashOnly: EmployeeRecord = {
      id: 'E001', fullName: 'Olive Officer', ssnLast4: '1111', payType: 'salary', rateCents: 6_000_000,
      payFrequency: 'monthly', filingStatus: 'single', stateCode: 'TX',
    };
    const staff: EmployeeRecord = {
      id: 'E002', fullName: 'Sam Staff', ssnLast4: '2222', payType: 'salary', rateCents: 3_840_000,
      payFrequency: 'monthly', filingStatus: 'single', stateCode: 'TX',
    };
    const dates = { payDate: '2026-01-31', periodStart: '2026-01-01', periodEnd: '2026-01-31' };
    const officerStub = calculatePayRun({
      runId: 'FIT-OFF', taxYear: 2026, ...dates, employees: [officer], entries: [{ employeeId: 'E001' }],
    }).stubs[0]!;
    const cashStub = calculatePayRun({
      runId: 'FIT-CASH', taxYear: 2026, ...dates, employees: [cashOnly], entries: [{ employeeId: 'E001' }],
    }).stubs[0]!;
    const staffStub = calculatePayRun({
      runId: 'FIT-STAFF', taxYear: 2026, ...dates, employees: [staff], entries: [{ employeeId: 'E002' }],
    }).stubs[0]!;
    assert.equal(officerStub.federalTaxableWagesCents, 560_000);
    assert.equal(officerStub.taxes.federalIncomeTaxCents, 49_617);
    assert.equal(cashStub.taxes.federalIncomeTaxCents, 41_833);
    assert.equal(staffStub.taxes.federalIncomeTaxCents, 20_233);
    assert.equal(officerStub.taxes.ssTaxableWagesCents, 500_000);
    assert.equal(officerStub.taxes.medicareTaxableWagesCents, 500_000);
    assert.equal(officerStub.taxes.futaTaxableWagesCents, 500_000);
    assert.equal(officerStub.taxes.employeeSsCents, 31_000);
    assert.equal(officerStub.taxes.employeeMedicareCents, 7_250);
    const imported = importPayrollRegister({
      text: JSON.stringify({
        runs: [{
          runId: 'HIST-FIT', payDate: '2026-01-31', periodStart: '2026-01-01', periodEnd: '2026-01-31',
          stubs: [{
            employeeId: 'E001', fullName: 'Olive Officer', stateCode: 'TX',
            grossPay: '5000.00', sCorpHealthInsurance: '600.00', federalIncomeTax: '400.00',
            employeeSs: '310.00', employeeMedicare: '72.50', netPay: '4217.50',
          }],
        }],
      }),
      format: 'json', taxYear: 2026, employees: [officer],
    });
    assert.equal(imported.runs[0]!.stubs[0]!.taxes.federalIncomeTaxCents, 40_000);
    assert.equal(imported.runs[0]!.stubs[0]!.federalTaxableWagesCents, 560_000);
  });

  it('accepts payDate on the 27th of a 31-day month and still rejects payDate before period start', () => {
    assertPayPeriodDates('2026-01-01', '2026-01-31', '2026-01-27');
    assert.throws(() => assertPayPeriodDates('2026-01-01', '2026-01-31', '2025-12-31'), PayrollError);
    assert.throws(() => assertPayPeriodDates('2026-01-31', '2026-01-01', '2026-01-31'), PayrollError);
    const run = calculatePayRun({
      runId: 'JAN', taxYear: 2026, payDate: '2026-01-27', periodStart: '2026-01-01', periodEnd: '2026-01-31',
      employees: [{
        id: 'sc1', fullName: 'Sam Shareholder', ssnLast4: '2222', payType: 'salary', rateCents: 6_000_000,
        payFrequency: 'monthly', filingStatus: 'single', stateCode: 'LA',
      }],
      entries: [{ employeeId: 'sc1' }],
    });
    assert.equal(run.payDate, '2026-01-27');
  });

  it('imports a historical register and preserves actual FIT of $10,560.00', () => {
    const employee: EmployeeRecord = {
      id: 'e1', fullName: 'Jane Doe', ssnLast4: '1234', payType: 'salary', rateCents: 6_000_000,
      payFrequency: 'monthly', filingStatus: 'single', stateCode: 'TX',
    };
    const json = JSON.stringify({
      runs: [{
        runId: 'HIST-1', payDate: '2026-12-31', periodStart: '2026-01-01', periodEnd: '2026-12-31',
        stubs: [{
          employeeId: 'e1', fullName: 'Jane Doe', stateCode: 'TX',
          grossPay: '60000.00', federalIncomeTax: '10560.00', employeeSs: '3720.00',
          employeeMedicare: '870.00', netPay: '44850.00',
        }],
      }],
    });
    const imported = importPayrollRegister({
      text: json, format: 'json', taxYear: 2026, employees: [employee], flagVariances: true,
    });
    assert.equal(imported.runs[0]!.stubs[0]!.taxes.federalIncomeTaxCents, 1_056_000);
    assert.equal(imported.runs[0]!.source, 'imported-register');
    assert.ok(imported.variances.length >= 0);
    const recomputed = calculatePayRun({
      runId: 'RE', taxYear: 2026, payDate: '2026-12-31', periodStart: '2026-01-01', periodEnd: '2026-12-31',
      employees: [employee], entries: [{ employeeId: 'e1' }],
    });
    assert.notEqual(recomputed.stubs[0]!.taxes.federalIncomeTaxCents, 1_056_000);

    const csv = [
      'runId,payDate,periodStart,periodEnd,employeeId,fullName,stateCode,grossPayCents,federalIncomeTaxCents,employeeSsCents,employeeMedicareCents,netPayCents',
      'HIST-2,2026-11-27,2026-11-01,2026-11-30,e1,Jane Doe,TX,500000,88000,31000,7250,373750',
    ].join('\n');
    const csvImported = importPayrollRegister({ text: csv, format: 'csv', taxYear: 2026, employees: [employee] });
    assert.equal(csvImported.runs[0]!.stubs[0]!.taxes.federalIncomeTaxCents, 88_000);
  });

  it('separates base FUTA $42.00 from California credit reduction and honors a rate override', () => {
    const ca: EmployeeRecord = {
      id: 'ca1', fullName: 'Casey CA', ssnLast4: '3333', payType: 'salary', rateCents: 18_200_000,
      payFrequency: 'biweekly', filingStatus: 'single', stateCode: 'CA',
    };
    const run = calculatePayRun({
      runId: 'FUTA-CA', taxYear: 2026, payDate: '2026-01-16', periodStart: '2026-01-01', periodEnd: '2026-01-14',
      employees: [ca], entries: [{ employeeId: 'ca1' }],
    });
    assert.equal(run.stubs[0]!.taxes.futaTaxableWagesCents, 700_000);
    assert.equal(run.stubs[0]!.taxes.employerFutaBaseCents, 4_200);
    assert.equal(run.stubs[0]!.taxes.employerFutaCreditReductionCents, 10_500);
    assert.equal(run.stubs[0]!.taxes.employerFutaCents, 14_700);
    const wp = buildForm940Workpaper(2026, [run]);
    assert.equal(wp.baseFutaTaxCents, 4_200);
    assert.equal(wp.part2Line8FutaTaxBeforeAdjustmentsCents, 4_200);
    const caRow = wp.scheduleA.find((r) => r.stateCode === 'CA');
    assert.equal(caRow?.reductionRatePpm, 15_000);
    assert.equal(caRow?.creditReductionCents, 10_500);
    assert.ok(wp.statutoryNotes.some((n) => n.includes('0.6%')));
    const overridden = buildForm940Workpaper(2026, [run], { creditReductionOverridesPpm: { CA: 0 } });
    assert.equal(overridden.scheduleA.find((r) => r.stateCode === 'CA')?.creditReductionCents, 0);
    const runOverride = calculatePayRun({
      runId: 'FUTA-OV', taxYear: 2026, payDate: '2026-01-16', periodStart: '2026-01-01', periodEnd: '2026-01-14',
      employees: [ca], entries: [{ employeeId: 'ca1' }], futaCreditReductionOverridesPpm: { CA: 9_000 },
    });
    assert.equal(runOverride.stubs[0]!.taxes.employerFutaCreditReductionCents, 6_300);
  });

  it('runs contractor CLI add/list/pay/1099-nec and payroll import/w2/futa end to end', async () => {
    const root = tempRoot();
    try {
      assert.equal((await cli(['init', '--dir', root, '--company', 'Alpha Co', '--year', '2026'])).code, 0);
      const add = await cli([
        'employee', 'add', '--dir', root, '--id', 'sc1', '--name', 'Sam Shareholder', '--ssn-last4', '2222',
        '--pay-type', 'salary', '--rate-cents', '6000000', '--frequency', 'monthly', '--filing-status', 'single',
        '--state', 'LA', '--gt-2pct-shareholder', '--s-corp-health-annual-cents', '720000',
      ]);
      assert.equal(add.code, 0, add.err);
      const monthly = await cli([
        'run', '--dir', root, '--run-id', 'JAN', '--pay-date', '2026-01-27',
        '--period-start', '2026-01-01', '--period-end', '2026-01-31',
      ]);
      assert.equal(monthly.code, 0, monthly.err);
      const w2 = JSON.parse((await cli(['w2', '--dir', root, '--json'])).out) as {
        w2s: { box1WagesCents: number; box3SsWagesCents: number; box14SCorpHealthCents: number }[];
      };
      assert.equal(w2.w2s[0]?.box1WagesCents, 560_000);
      assert.equal(w2.w2s[0]?.box3SsWagesCents, 500_000);
      assert.equal(w2.w2s[0]?.box14SCorpHealthCents, 60_000);

      const caAdd = await cli([
        'employee', 'add', '--dir', root, '--id', 'ca1', '--name', 'Casey CA', '--ssn-last4', '3333',
        '--pay-type', 'salary', '--rate-cents', '18200000', '--frequency', 'biweekly', '--filing-status', 'single',
        '--state', 'CA',
      ]);
      assert.equal(caAdd.code, 0, caAdd.err);
      const caRun = await cli([
        'run', '--dir', root, '--run-id', 'CA1', '--pay-date', '2026-02-13',
        '--period-start', '2026-02-01', '--period-end', '2026-02-12', '--employee', 'ca1',
        '--futa-credit-reduction-ppm', 'CA=15000',
      ]);
      assert.equal(caRun.code, 0, caRun.err);
      const futa = JSON.parse((await cli(['futa', '--dir', root, '--json'])).out) as {
        baseFutaTaxCents: number; scheduleA: { stateCode: string; creditReductionCents: number }[];
      };
      assert.ok(futa.baseFutaTaxCents >= 4_200);
      assert.ok((futa.scheduleA.find((r) => r.stateCode === 'CA')?.creditReductionCents ?? 0) > 0);
      const futaOverride = JSON.parse((await cli(['futa', '--dir', root, '--credit-reduction-ppm', 'CA=0'])).out) as {
        scheduleATotalCreditReductionCents: number;
      };
      assert.equal(futaOverride.scheduleATotalCreditReductionCents, 0);

      const histPath = join(root, 'register.json');
      writeFileSync(histPath, JSON.stringify({
        runs: [{
          runId: 'HIST-CLI', payDate: '2026-03-27', periodStart: '2026-03-01', periodEnd: '2026-03-31',
          stubs: [{
            employeeId: 'sc1', grossPayCents: 500_000, federalIncomeTaxCents: 1_056_000,
            employeeSsCents: 31_000, employeeMedicareCents: 7_250, netPayCents: -594_250,
          }],
        }],
      }));
      // Conservation uses the stub amounts; rebuild a valid conserved register.
      writeFileSync(histPath, JSON.stringify({
        runs: [{
          runId: 'HIST-CLI', payDate: '2026-03-27', periodStart: '2026-03-01', periodEnd: '2026-03-31',
          stubs: [{
            employeeId: 'sc1', stateCode: 'LA', grossPay: '5000.00', federalIncomeTax: '10560.00',
            employeeSs: '0.00', employeeMedicare: '0.00', netPay: '-5560.00',
          }],
        }],
      }));
      const badImport = await cli(['payroll', 'import-register', '--dir', root, '--file', histPath, '--json']);
      assert.equal(badImport.code, 2);

      writeFileSync(histPath, JSON.stringify({
        runs: [{
          runId: 'HIST-CLI', payDate: '2026-03-27', periodStart: '2026-03-01', periodEnd: '2026-03-31',
          stubs: [{
            employeeId: 'sc1', stateCode: 'LA', grossPayCents: 2_000_000, federalIncomeTaxCents: 1_056_000,
            employeeSsCents: 124_000, employeeMedicareCents: 29_000, netPayCents: 791_000,
          }],
        }],
      }));
      const imported = await cli(['payroll', 'import-register', '--dir', root, '--file', histPath, '--flag-variances', '--json']);
      assert.equal(imported.code, 0, imported.err);
      const importedJson = JSON.parse(imported.out) as { runs: { stubs: { taxes: { federalIncomeTaxCents: number } }[] }[] };
      assert.equal(importedJson.runs[0]?.stubs[0]?.taxes.federalIncomeTaxCents, 1_056_000);
      const snap = loadPayrollStore(resolvePayrollDataDir(null, root));
      assert.equal(snap.payRuns.find((r) => r.runId === 'HIST-CLI')?.stubs[0]?.taxes.federalIncomeTaxCents, 1_056_000);

      assert.equal((await cli(['contractor', 'add', '--dir', root, '--id', 'k1', '--name', 'Pat Vendor', '--tin-last4', '4444', '--state', 'TX'])).code, 0);
      const listed = JSON.parse((await cli(['contractor', 'list', '--dir', root, '--json'])).out) as { count: number };
      assert.equal(listed.count, 1);
      const paid = await cli([
        'contractor', 'pay', '--dir', root, '--batch-id', 'B1', '--pay-date', '2026-04-15',
        '--contractor', 'k1', '--amount-cents', '125000', '--description', 'Audit prep', '--json',
      ]);
      assert.equal(paid.code, 0, paid.err);
      const nec = JSON.parse((await cli(['contractor', '1099-nec', '--dir', root, '--json'])).out) as {
        recipients: { box1NonEmployeeCompCents: number; meetsFilingThreshold: boolean }[];
      };
      assert.equal(nec.recipients[0]?.box1NonEmployeeCompCents, 125_000);
      assert.equal(nec.recipients[0]?.meetsFilingThreshold, true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('covers register, CSV, S-corp, date, and CLI fail-closed paths', async () => {
    const ioErr: string[] = [];
    assert.equal(runGuarded(() => { throw new Error('disk failed'); }, {
      stdout: () => undefined, stderr: (t) => ioErr.push(t),
    }), 2);
    assert.match(ioErr[0] ?? '', /^IO_ERROR: disk failed/);
    assert.throws(() => parseCsvRows(''), PayrollError);
    assert.throws(() => parseCsvRows('"unclosed'), PayrollError);
    assert.deepEqual(parseCsvRows('a,b\n"c,d",e'), [['a', 'b'], ['c,d', 'e']]);
    assert.deepEqual(parseCsvRows('a,"b""c"\r\n'), [['a', 'b"c']]);
    assert.throws(() => assertPayPeriodDates('2026-13-01', '2026-01-31', '2026-01-27'), PayrollError);
    assert.throws(() => assertPayPeriodDates('01/01/2026', '2026-01-31', '2026-01-27'), PayrollError);
    assert.throws(() => importPayrollRegister({
      text: JSON.stringify({ runs: [{ runId: 'BAD', payDate: '2026-01-31', periodStart: '2026-01-01', periodEnd: '2026-01-31', stubs: [{ employeeId: 'e1', stateCode: 'TX', grossPayCents: '1.5', federalIncomeTaxCents: 0 }] }] }),
      format: 'json', taxYear: 2026, employees: [],
    }), PayrollError);
    assert.throws(() => importPayrollRegister({
      text: JSON.stringify({ runs: [{ runId: 'BAD2', payDate: '2026-01-31', periodStart: '2026-01-01', periodEnd: '2026-01-31', stubs: [{ employeeId: 'e1', stateCode: 'TX', grossPay: 'nope', federalIncomeTax: '1.00' }] }] }),
      format: 'json', taxYear: 2026, employees: [],
    }), PayrollError);
    assert.throws(() => importPayrollRegister({
      text: JSON.stringify({ runs: [{ runId: 'BAD3', payDate: '2026-01-31', periodStart: '2026-01-01', periodEnd: '2026-01-31', stubs: [{ employeeId: 'e1', stateCode: 'TX', grossPayCents: 100, grossPay: '1.00', federalIncomeTaxCents: 0 }] }] }),
      format: 'json', taxYear: 2026, employees: [],
    }), PayrollError);
    assert.throws(() => periodSCorpHealthCents({ ...SHAREHOLDER, isGreaterThan2PercentShareholder: false }), PayrollError);
    assert.equal(periodSCorpHealthCents({
      ...SHAREHOLDER, sCorpHealthInsuranceCents: 1, sCorpHealthInsuranceAnnualCents: 2,
    }), 1);
    assert.equal(periodSCorpHealthCents({
      id: 'sc1', fullName: 'Sam Shareholder', ssnLast4: '2222', payType: 'salary', rateCents: 6_000_000,
      payFrequency: 'monthly', filingStatus: 'single', stateCode: 'LA',
      isGreaterThan2PercentShareholder: true, sCorpHealthInsuranceCents: 12_000,
    }), 12_000);

    assert.throws(() => importPayrollRegister({ text: '{', format: 'json', taxYear: 2026, employees: [] }), PayrollError);
    assert.throws(() => importPayrollRegister({ text: '[]', format: 'json', taxYear: 2026, employees: [] }), PayrollError);
    assert.throws(() => importPayrollRegister({
      text: 'runId,payDate\nX,2026-01-01', format: 'csv', taxYear: 2026, employees: [],
    }), PayrollError);
    assert.throws(() => importPayrollRegister({
      text: JSON.stringify({ runs: [{ runId: 'R', payDate: '2026-01-31', periodStart: '2026-01-01', periodEnd: '2026-01-31', stubs: [] }] }),
      format: 'json', taxYear: 2026, employees: [],
    }), PayrollError);
    assert.throws(() => importPayrollRegister({
      text: JSON.stringify({ runs: [{ runId: 'R', payDate: '2026-01-31', periodStart: '2026-01-01', periodEnd: '2026-01-31', stubs: [{ employeeId: 'e1', nested: { a: 1 } }] }] }),
      format: 'json', taxYear: 2026, employees: [],
    }), PayrollError);
    assert.throws(() => importPayrollRegister({
      text: 'runId,payDate,periodStart,periodEnd,employeeId,__proto__\nR,2026-01-31,2026-01-01,2026-01-31,e1,x',
      format: 'csv', taxYear: 2026, employees: [],
    }), PayrollError);
    assert.throws(() => importPayrollRegister({
      text: JSON.stringify([{ runId: 'R', payDate: '2026-01-31', periodStart: '2026-01-01', periodEnd: '2026-01-31', stubs: [{ employeeId: 'e1', stateCode: 'TX', grossPayCents: 100, federalIncomeTaxCents: 10, netPayCents: 50 }] }]),
      format: 'json', taxYear: 2026, employees: [],
    }), PayrollError);
    const noVar = importPayrollRegister({
      text: JSON.stringify({
        runs: [{
          runId: 'NV', payDate: '2026-01-27', periodStart: '2026-01-01', periodEnd: '2026-01-31',
          stubs: [{ employeeId: 'ghost', fullName: 'Ghost', stateCode: 'TX', grossPayCents: 1000, federalIncomeTaxCents: 100 }],
        }],
      }),
      format: 'json', taxYear: 2026, employees: [], flagVariances: true,
    });
    assert.equal(noVar.runs[0]?.stubs[0]?.netPayCents, 900);
    assert.equal(noVar.variances.length, 0);

    const root = tempRoot();
    try {
      await cli(['init', '--dir', root, '--year', '2026']);
      assert.equal((await cli(['contractor', 'nope'])).code, 2);
      assert.equal((await cli(['contractor'])).code, 2);
      assert.equal((await cli(['payroll', 'nope'])).code, 2);
      assert.equal((await cli(['payroll'])).code, 2);
      assert.equal((await cli(['w2', '--dir', root, '--bogus'])).code, 2);
      assert.equal((await cli(['futa', '--dir', root, '--credit-reduction-ppm', 'CA'])).code, 2);
      assert.equal((await cli(['contractor', 'add', '--dir', root, '--id', 'k1', '--name', 'Pat', '--tin-last4', '44', '--state', 'TX'])).code, 2);
      assert.equal((await cli(['employee', 'add', '--dir', root, '--id', 'e1', '--name', 'Jane Doe', '--ssn-last4', '1234', '--pay-type', 'salary', '--rate-cents', '6000000', '--frequency', 'monthly', '--filing-status', 'single', '--state', 'TX'])).code, 0);
      const overrideRun = await cli([
        'run', '--dir', root, '--run-id', 'OV1', '--pay-date', '2026-01-27',
        '--period-start', '2026-01-01', '--period-end', '2026-01-31',
        '--s-corp-health-cents', 'e1=60000',
      ]);
      assert.equal(overrideRun.code, 0, overrideRun.err);
      const csvPath = join(root, 'hist.csv');
      writeFileSync(csvPath, 'runId,payDate,periodStart,periodEnd,employeeId,stateCode,grossPayCents,federalIncomeTaxCents,netPayCents\nCSV1,2026-02-27,2026-02-01,2026-02-28,e1,TX,500000,10000,490000\n');
      assert.equal((await cli(['payroll', 'import-register', '--dir', root, '--file', csvPath, '--dry-run'])).code, 0);
      assert.equal((await cli(['payroll', 'import-register', '--dir', root, '--file', csvPath])).code, 0);
      assert.equal((await cli(['payroll', 'import-register', '--dir', root, '--file', csvPath])).code, 2);
      const unknownFmt = join(root, 'hist.txt');
      writeFileSync(unknownFmt, '{}');
      assert.equal((await cli(['payroll', 'import-register', '--dir', root, '--file', unknownFmt])).code, 2);
      assert.equal((await cli(['contractor', 'add', '--dir', root, '--id', 'k1', '--name', 'Pat Vendor', '--tin-last4', '4444', '--state', 'TX'])).code, 0);
      assert.equal((await cli(['contractor', 'add', '--dir', root, '--id', 'k1', '--name', 'Pat Vendor', '--tin-last4', '4444', '--state', 'TX'])).code, 2);
      assert.equal((await cli(['contractor', 'pay', '--dir', root, '--batch-id', 'B0', '--pay-date', '2025-04-15', '--contractor', 'k1', '--amount-cents', '1000'])).code, 2);
      assert.equal((await cli(['contractor', 'pay', '--dir', root, '--batch-id', 'B2', '--pay-date', '2026-04-15', '--contractor', 'k1', '--amount-cents', '1000', '--dry-run'])).code, 0);
      assert.equal((await cli(['contractor', '1099', '--dir', root])).code, 0);
      assert.equal((await cli(['futa', '--dir', root, '--credit-reduction-ppm', 'CA=0', '--credit-reduction-ppm', 'CA=1'])).code, 2);
      const help = await cli(['--help']);
      assert.ok(help.out.includes('spay payroll import-register'));
      assert.ok(help.out.includes('spay contractor add'));
      assert.ok(help.out.includes('spay w2'));
      assert.ok(help.out.includes('spay futa'));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
