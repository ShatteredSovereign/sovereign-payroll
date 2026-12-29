import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { runCli } from '../src/cli/index.ts';
import {
  buildPayRunAccrualJournal,
  importPayrollRegister,
  loadPayrollStore,
  PayrollError,
  resolvePayrollDataDir,
  type EmployeeRecord,
} from '../src/index.ts';
import { parseCsvRows } from '../src/engine/csv-rows.ts';
import { fillRegisterDates, normalizeRegisterDate, normalizeRegisterDates } from '../src/engine/register-dates.ts';
import { assertRunTieOut, assertStubTieOut } from '../src/engine/register-tieout.ts';
import { canonicalRegisterHeader, foldHeader, normalizeRegisterRow } from '../src/engine/register-headers.ts';
import { readRegisterAmount } from '../src/engine/register-money.ts';
import { csvRegisterGroups } from '../src/engine/register-runs.ts';

const EMPLOYEE: EmployeeRecord = {
  id: 'e1', fullName: 'Jane Doe', ssnLast4: '1234', payType: 'salary', rateCents: 6_000_000,
  payFrequency: 'monthly', filingStatus: 'single', stateCode: 'TX',
};

const EMPLOYEE_TWO: EmployeeRecord = {
  id: 'e2', fullName: 'John Roe', ssnLast4: '5678', payType: 'salary', rateCents: 4_800_000,
  payFrequency: 'monthly', filingStatus: 'single', stateCode: 'TX',
};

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

function snakeCsv(rows: readonly string[]): string {
  return [
    'pay_date,period_start,period_end,employee_id,employee_name,department,state,gross_pay,federal_withholding,state_withholding,social_security,medicare,employer_ss,employer_medicare,futa,suta,other_deductions,net_pay',
    ...rows,
  ].join('\n');
}

describe('native snake_case payroll register CSV import', () => {
  it('folds aliases, strips BOM, and parses currency without NaN coercion', () => {
    assert.equal(foldHeader(' Gross_Pay '), 'grosspay');
    assert.equal(canonicalRegisterHeader('FIT'), 'federalIncomeTax');
    assert.equal(canonicalRegisterHeader('gross_pay_cents'), 'grossPayCents');
    assert.equal(canonicalRegisterHeader('\uFEFFemployee_id'), 'employeeId');
    assert.equal(canonicalRegisterHeader('gross_cash_wages'), 'grossPay');
    assert.equal(canonicalRegisterHeader('gross_cash_pay'), 'grossPay');
    assert.equal(canonicalRegisterHeader('cash_wages'), 'grossPay');
    assert.equal(canonicalRegisterHeader('gross_earnings'), 'grossPay');
    assert.equal(canonicalRegisterHeader('health_insurance_2pct_shareholder'), 'sCorpHealthInsurance');
    assert.equal(canonicalRegisterHeader('federal_income_tax_withheld'), 'federalIncomeTax');
    assert.equal(canonicalRegisterHeader('employee_social_security'), 'employeeSs');
    assert.equal(canonicalRegisterHeader('employer_social_security'), 'employerSs');
    assert.equal(canonicalRegisterHeader('futa_tax'), 'employerFuta');
    assert.equal(canonicalRegisterHeader('Notes'), 'Notes');
    assert.throws(() => canonicalRegisterHeader(''), PayrollError);
    assert.throws(() => canonicalRegisterHeader('__proto__'), PayrollError);
    assert.deepEqual(normalizeRegisterRow({ gross_wages: '10.00', employee_name: 'Jane' }), {
      grossPay: '10.00', fullName: 'Jane',
    });
    assert.throws(() => normalizeRegisterRow({ gross_pay: '1.00', grossPay: '1.00' }), PayrollError);
    assert.equal(readRegisterAmount({ grossPay: '$1,234.56' }, 'grossPay', true), 123_456);
    assert.equal(readRegisterAmount({ grossPay: '+12.5' }, 'grossPay', true), 1_250);
    assert.equal(readRegisterAmount({ grossPay: '1234' }, 'grossPay', true), 123_400);
    assert.throws(() => readRegisterAmount({ grossPay: '(100.00)' }, 'grossPay', true), PayrollError);
    assert.throws(() => readRegisterAmount({ grossPay: '(-100.00)' }, 'grossPay', true), PayrollError);
    assert.throws(() => readRegisterAmount({ grossPay: '$' }, 'grossPay', true), PayrollError);
    assert.throws(() => readRegisterAmount({ grossPay: '12.345' }, 'grossPay', true), PayrollError);
    assert.throws(() => readRegisterAmount({ grossPay: '1,23.45' }, 'grossPay', true), PayrollError);
    assert.throws(() => readRegisterAmount({ grossPay: 'abc' }, 'grossPay', true), PayrollError);
    assert.throws(() => readRegisterAmount({ grossPayCents: '12.5' }, 'grossPay', true), PayrollError);
    assert.equal(normalizeRegisterDate('01/15/2026', 'payDate'), '2026-01-15');
    assert.equal(normalizeRegisterDate('2026/1/5', 'payDate'), '2026-01-05');
    assert.throws(() => normalizeRegisterDate('2026-02-31', 'payDate'), PayrollError);
    assert.throws(() => normalizeRegisterDate('15-01-2026', 'payDate'), PayrollError);
    assert.deepEqual(parseCsvRows('\uFEFFa,b\n1,2'), [['a', 'b'], ['1', '2']]);
    assert.throws(() => parseCsvRows('\uFEFF'), PayrollError);
  });

  it('imports a snake_case CSV without run_id and auto-derives a deterministic runId', () => {
    const csv = snakeCsv([
      '2026-01-15,2026-01-01,2026-01-15,e1,Jane Doe,Ops,TX,"$5,000.00",$880.00,$0.00,$310.00,$72.50,$310.00,$72.50,$30.00,$100.00,$50.00,"$3,687.50"',
    ]);
    const first = importPayrollRegister({ text: csv, format: 'csv', taxYear: 2026, employees: [EMPLOYEE] });
    const second = importPayrollRegister({ text: csv, format: 'csv', taxYear: 2026, employees: [EMPLOYEE] });
    assert.equal(first.runs[0]?.runId, 'run-2026-01-15');
    assert.equal(second.runs[0]?.runId, first.runs[0]?.runId);
    assert.equal(first.runs[0]?.stubs[0]?.grossPayCents, 500_000);
    assert.equal(first.runs[0]?.stubs[0]?.taxes.federalIncomeTaxCents, 88_000);
    assert.equal(first.runs[0]?.stubs[0]?.postTaxDeductionCents, 5_000);
    assert.equal(first.runs[0]?.stubs[0]?.netPayCents, 368_750);
    assert.equal(first.runs[0]?.totals.totalEmployerTaxesCents, 51_250);
    const importedRun = first.runs[0];
    assert.ok(importedRun);
    const journal = buildPayRunAccrualJournal(importedRun);
    assert.equal(journal.totalDebitsCents, journal.totalCreditsCents);
    assert.ok(journal.totalDebitsCents > 0);
  });

  it('groups a multi-pay-date CSV into distinct deterministic runIds', () => {
    const csv = snakeCsv([
      '2026-01-15,2026-01-01,2026-01-15,e1,Jane Doe,Ops,TX,1000.00,100.00,0,62.00,14.50,62.00,14.50,6.00,20.00,0,823.50',
      '2026-01-31,2026-01-16,2026-01-31,e2,John Roe,Ops,TX,800.00,80.00,0,49.60,11.60,49.60,11.60,4.80,16.00,0,658.80',
    ]);
    const imported = importPayrollRegister({
      text: csv, format: 'csv', taxYear: 2026, employees: [EMPLOYEE, EMPLOYEE_TWO],
    });
    assert.deepEqual(imported.runs.map((run) => run.runId), ['run-2026-01-15', 'run-2026-01-31']);
    assert.equal(imported.runs[0]?.stubs[0]?.employeeId, 'e1');
    assert.equal(imported.runs[1]?.stubs[0]?.employeeId, 'e2');
  });

  it('keeps camelCase CSV import backward compatible', () => {
    const csv = [
      'runId,payDate,periodStart,periodEnd,employeeId,fullName,stateCode,grossPayCents,federalIncomeTaxCents,employeeSsCents,employeeMedicareCents,netPayCents',
      'HIST-2,2026-11-27,2026-11-01,2026-11-30,e1,Jane Doe,TX,500000,88000,31000,7250,373750',
    ].join('\n');
    const imported = importPayrollRegister({ text: csv, format: 'csv', taxYear: 2026, employees: [EMPLOYEE] });
    assert.equal(imported.runs[0]?.runId, 'HIST-2');
    assert.equal(imported.runs[0]?.stubs[0]?.taxes.federalIncomeTaxCents, 88_000);
  });

  it('derives a period-range runId when pay_date is absent and uses a content fallback otherwise', () => {
    const periodOnly = [
      'period_start,period_end,employee_id,state,gross_pay,federal_withholding,net_pay',
      '2026-02-01,2026-02-14,e1,TX,1000.00,100.00,900.00',
    ].join('\n');
    const imported = importPayrollRegister({ text: periodOnly, format: 'csv', taxYear: 2026, employees: [EMPLOYEE] });
    assert.equal(imported.runs[0]?.runId, 'run-2026-02-01-to-2026-02-14');
    assert.equal(imported.runs[0]?.payDate, '2026-02-14');
    const undated = 'employee_id,state,gross_pay,federal_withholding\ne1,TX,1000.00,100.00\n';
    const groups = csvRegisterGroups(undated, undefined);
    assert.match(String(groups[0]?.header.runId ?? ''), /^run-import-[0-9a-f]{12}$/);
    assert.equal(csvRegisterGroups(undated, undefined)[0]?.header.runId, groups[0]?.header.runId);
    assert.throws(() => importPayrollRegister({
      text: undated, format: 'csv', taxYear: 2026, employees: [EMPLOYEE],
    }), PayrollError);
    assert.equal(fillRegisterDates({ periodEnd: '2026-02-14' }).payDate, '2026-02-14');
  });

  it('honors an explicit runId and rejects mixed or conflicting identifiers', () => {
    const csv = snakeCsv([
      '01/15/2026,01/01/2026,01/15/2026,e1,Jane Doe,Ops,TX,1000.00,100.00,0,62.00,14.50,0,0,0,0,0,823.50',
    ]);
    const imported = importPayrollRegister({
      text: csv, format: 'csv', taxYear: 2026, employees: [EMPLOYEE], runId: 'PR-EXPLICIT',
    });
    assert.equal(imported.runs[0]?.runId, 'PR-EXPLICIT');
    assert.equal(imported.runs[0]?.payDate, '2026-01-15');
    const withIds = [
      'run_id,pay_date,employee_id,state,gross_pay,federal_withholding,net_pay',
      'KEEP,2026-01-15,e1,TX,1000.00,100.00,900.00',
    ].join('\n');
    assert.equal(importPayrollRegister({
      text: withIds, format: 'csv', taxYear: 2026, employees: [EMPLOYEE],
    }).runs[0]?.runId, 'KEEP');
    assert.throws(() => importPayrollRegister({
      text: withIds, format: 'csv', taxYear: 2026, employees: [EMPLOYEE], runId: 'OTHER',
    }), PayrollError);
    const mixed = [
      'run_id,pay_date,employee_id,state,gross_pay,federal_withholding,net_pay',
      'KEEP,2026-01-15,e1,TX,1000.00,100.00,900.00',
      ',2026-01-15,e1,TX,1000.00,100.00,900.00',
    ].join('\n');
    assert.throws(() => importPayrollRegister({
      text: mixed, format: 'csv', taxYear: 2026, employees: [EMPLOYEE],
    }), PayrollError);
    const twoDates = snakeCsv([
      '2026-01-15,2026-01-01,2026-01-15,e1,Jane Doe,Ops,TX,1000.00,100.00,0,62.00,14.50,0,0,0,0,0,823.50',
      '2026-01-31,2026-01-16,2026-01-31,e1,Jane Doe,Ops,TX,1000.00,100.00,0,62.00,14.50,0,0,0,0,0,823.50',
    ]);
    assert.throws(() => importPayrollRegister({
      text: twoDates, format: 'csv', taxYear: 2026, employees: [EMPLOYEE], runId: 'ONE',
    }), PayrollError);
  });

  it('fails closed on malformed amounts, unbalanced rows, mixed dates, and empty headers', () => {
    assert.throws(() => importPayrollRegister({
      text: snakeCsv(['2026-01-15,2026-01-01,2026-01-15,e1,Jane Doe,Ops,TX,abc,100.00,0,0,0,0,0,0,0,0,900.00']),
      format: 'csv', taxYear: 2026, employees: [EMPLOYEE],
    }), PayrollError);
    assert.throws(() => importPayrollRegister({
      text: snakeCsv(['2026-01-15,2026-01-01,2026-01-15,e1,Jane Doe,Ops,TX,1000.00,100.00,0,0,0,0,0,0,0,0,800.00']),
      format: 'csv', taxYear: 2026, employees: [EMPLOYEE],
    }), (err: unknown) => err instanceof PayrollError && err.message.includes('does not tie out'));
    const mixedPeriod = [
      'run_id,pay_date,period_start,period_end,employee_id,state,gross_pay,federal_withholding,net_pay',
      'R1,2026-01-15,2026-01-01,2026-01-15,e1,TX,1000.00,100.00,900.00',
      'R1,2026-01-15,2026-01-02,2026-01-15,e1,TX,1000.00,100.00,900.00',
    ].join('\n');
    assert.throws(() => importPayrollRegister({
      text: mixedPeriod, format: 'csv', taxYear: 2026, employees: [EMPLOYEE],
    }), PayrollError);
    assert.throws(() => importPayrollRegister({
      text: ',pay_date\n,2026-01-15', format: 'csv', taxYear: 2026, employees: [],
    }), PayrollError);
    assert.throws(() => importPayrollRegister({
      text: 'gross_pay,grossPay,employee_id\n1,1,e1', format: 'csv', taxYear: 2026, employees: [],
    }), PayrollError);
    assert.throws(() => normalizeRegisterDate('', 'payDate'), PayrollError);
    assert.throws(() => normalizeRegisterDates({ payDate: true }), PayrollError);
    const imported = importPayrollRegister({
      text: snakeCsv(['2026-01-15,2026-01-01,2026-01-15,e1,Jane Doe,Ops,TX,1000.00,100.00,0,62.00,14.50,62.00,14.50,6.00,20.00,0,823.50']),
      format: 'csv', taxYear: 2026, employees: [EMPLOYEE],
    });
    const run = imported.runs[0];
    assert.ok(run);
    const stub = run.stubs[0];
    assert.ok(stub);
    assert.throws(() => assertStubTieOut({ ...stub, grossPayCents: stub.grossPayCents + 1 }, run.runId), PayrollError);
    assert.throws(() => assertStubTieOut({ ...stub, totalEmployerTaxesCents: stub.totalEmployerTaxesCents + 1 }, run.runId), PayrollError);
    assert.throws(() => assertRunTieOut({
      ...run, totals: { ...run.totals, grossPayCents: run.totals.grossPayCents + 1 },
    }), PayrollError);
    assert.throws(() => assertRunTieOut({
      ...run, totals: { ...run.totals, totalEmployerTaxesCents: run.totals.totalEmployerTaxesCents + 1 },
    }), PayrollError);
    assert.throws(() => importPayrollRegister({
      text: snakeCsv(['2026-01-15,2026-01-01,2026-01-15,e1,Jane Doe,Ops,TX,100.00,200.00,0,0,0,0,0,0,0,0,0']),
      format: 'csv', taxYear: 2026, employees: [EMPLOYEE],
    }), PayrollError);
  });

  it('imports snake_case JSON aliases and CLI CSV registers through GL export', async () => {
    const json = JSON.stringify({
      runs: [{
        pay_date: '2026-03-15', period_start: '2026-03-01', period_end: '2026-03-15',
        stubs: [{
          employee_id: 'e1', employee_name: 'Jane Doe', state: 'TX',
          gross_pay: '1000.00', fit: '100.00', net_pay: '900.00',
        }],
      }],
    });
    const jsonImported = importPayrollRegister({ text: json, format: 'json', taxYear: 2026, employees: [EMPLOYEE] });
    assert.equal(jsonImported.runs[0]?.runId, 'run-2026-03-15');
    const stubDated = JSON.stringify({
      runs: [{
        stubs: [{
          employee_id: 'e1', state: 'TX', pay_date: '2026-03-31', period_start: '2026-03-16', period_end: '2026-03-31',
          gross_pay: '1000.00', federal_withholding: '100.00', net_pay: '900.00',
        }],
      }],
    });
    assert.equal(importPayrollRegister({
      text: stubDated, format: 'json', taxYear: 2026, employees: [EMPLOYEE],
    }).runs[0]?.runId, 'run-2026-03-31');

    const root = mkdtempSync(join(tmpdir(), 'spay-reg-'));
    try {
      assert.equal((await cli(['init', '--dir', root, '--company', 'Register Co', '--year', '2026'])).code, 0);
      assert.equal((await cli([
        'employee', 'add', '--dir', root, '--id', 'e1', '--name', 'Jane Doe', '--ssn-last4', '1234',
        '--pay-type', 'salary', '--rate-cents', '6000000', '--frequency', 'monthly', '--filing-status', 'single',
        '--state', 'TX',
      ])).code, 0);
      const csvPath = join(root, 'register.csv');
      writeFileSync(csvPath, `\uFEFF${snakeCsv([
        '2026-04-15,2026-04-01,2026-04-15,e1,Jane Doe,Ops,TX,"$1,000.00",$100.00,$0.00,$62.00,$14.50,$62.00,$14.50,$6.00,$20.00,$0.00,$823.50',
      ])}`);
      const imported = await cli(['payroll', 'import-register', '--dir', root, '--file', csvPath, '--json']);
      assert.equal(imported.code, 0, imported.err);
      const body = JSON.parse(imported.out) as { runs: { runId: string }[] };
      assert.equal(body.runs[0]?.runId, 'run-2026-04-15');
      const snap = loadPayrollStore(resolvePayrollDataDir(null, root));
      const run = snap.payRuns.find((item) => item.runId === 'run-2026-04-15');
      assert.ok(run);
      const journal = buildPayRunAccrualJournal(run);
      assert.equal(journal.totalDebitsCents, journal.totalCreditsCents);
      const again = await cli(['payroll', 'import-register', '--dir', root, '--file', csvPath, '--dry-run']);
      assert.equal(again.code, 2);
      const explicitPath = join(root, 'explicit.csv');
      writeFileSync(explicitPath, snakeCsv([
        '2026-05-15,2026-05-01,2026-05-15,e1,Jane Doe,Ops,TX,1000.00,100.00,0,62.00,14.50,62.00,14.50,6.00,20.00,0,823.50',
      ]));
      const explicit = await cli([
        'payroll', 'import-register', '--dir', root, '--file', explicitPath, '--run-id', 'CLI-RUN', '--dry-run', '--json',
      ]);
      assert.equal(explicit.code, 0, explicit.err);
      assert.equal((JSON.parse(explicit.out) as { runs: { runId: string }[] }).runs[0]?.runId, 'CLI-RUN');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('imports the real corpus snake_case headers and preserves annual FIT', async () => {
    const headers = [
      'pay_date', 'employee_id', 'employee_name', 'tin', 'role', 'gross_cash_wages',
      'health_insurance_2pct_shareholder', 'federal_income_tax_withheld', 'employee_social_security',
      'employee_medicare', 'net_pay', 'employer_social_security', 'employer_medicare', 'futa_tax',
    ];
    for (const header of headers) {
      assert.doesNotThrow(() => canonicalRegisterHeader(header));
    }
    const monthEnds = ['31', '28', '31', '30', '31', '30', '31', '31', '30', '31', '30', '31'];
    const officerFit = 49_617;
    const staffFit = 20_233;
    const rows = monthEnds.flatMap((day, idx) => {
      const payDate = `2026-${String(idx + 1).padStart(2, '0')}-${day}`;
      const officerFuta = futaTaxCents(500_000, idx, 500_000);
      const staffFuta = futaTaxCents(320_000, idx, 320_000);
      return [
        corpusRow({
          payDate, employeeId: 'E001', name: 'Olive Officer', tin: '1111', role: 'officer',
          gross: 500_000, health: 60_000, fit: officerFit, ss: 31_000, medicare: 7_250, futa: officerFuta,
        }),
        corpusRow({
          payDate, employeeId: 'E002', name: 'Sam Staff', tin: '2222', role: 'staff',
          gross: 320_000, health: 0, fit: staffFit, ss: 19_840, medicare: 4_640, futa: staffFuta,
        }),
      ];
    });
    const csv = [headers.join(','), ...rows].join('\n');
    const root = mkdtempSync(join(tmpdir(), 'spay-corpus-'));
    try {
      assert.equal((await cli(['init', '--dir', root, '--company', 'Corpus Co', '--year', '2026'])).code, 0);
      assert.equal((await cli([
        'employee', 'add', '--dir', root, '--id', 'E001', '--name', 'Olive Officer', '--ssn-last4', '1111',
        '--pay-type', 'salary', '--rate-cents', '6000000', '--frequency', 'monthly', '--filing-status', 'single',
        '--state', 'TX', '--gt-2pct-shareholder', '--s-corp-health-cents', '60000',
      ])).code, 0);
      assert.equal((await cli([
        'employee', 'add', '--dir', root, '--id', 'E002', '--name', 'Sam Staff', '--ssn-last4', '2222',
        '--pay-type', 'salary', '--rate-cents', '3840000', '--frequency', 'monthly', '--filing-status', 'single',
        '--state', 'TX',
      ])).code, 0);
      const csvPath = join(root, 'corpus-register.csv');
      writeFileSync(csvPath, csv);
      const imported = await cli(['payroll', 'import-register', '--dir', root, '--file', csvPath, '--json']);
      assert.equal(imported.code, 0, imported.err);
      const body = JSON.parse(imported.out) as {
        runs: { runId: string; stubs: { employeeId: string; taxes: { federalIncomeTaxCents: number }; sCorpHealthInsuranceCents?: number }[] }[];
      };
      assert.equal(body.runs.length, 12);
      const annualFit = body.runs.reduce(
        (sum, run) => sum + run.stubs.reduce((inner, stub) => inner + stub.taxes.federalIncomeTaxCents, 0),
        0,
      );
      assert.equal(annualFit, 12 * (officerFit + staffFit));
      assert.equal(body.runs[0]?.stubs.find((stub) => stub.employeeId === 'E001')?.sCorpHealthInsuranceCents, 60_000);
      const snap = loadPayrollStore(resolvePayrollDataDir(null, root));
      assert.equal(snap.payRuns.length, 12);
      assert.equal(
        snap.payRuns.reduce((sum, run) => sum + run.totals.federalIncomeTaxCents, 0),
        838_200,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

function futaTaxCents(monthlyWages: number, monthIndex: number, wageBaseChunk: number): number {
  const ytdBefore = wageBaseChunk * monthIndex;
  const taxable = Math.max(0, Math.min(monthlyWages, 700_000 - ytdBefore));
  return Number((BigInt(taxable) * 6n + 500n) / 1_000n);
}

function corpusRow(row: {
  readonly payDate: string;
  readonly employeeId: string;
  readonly name: string;
  readonly tin: string;
  readonly role: string;
  readonly gross: number;
  readonly health: number;
  readonly fit: number;
  readonly ss: number;
  readonly medicare: number;
  readonly futa: number;
}): string {
  const net = row.gross - row.fit - row.ss - row.medicare;
  const dollars = (cents: number): string => (cents / 100).toFixed(2);
  return [
    row.payDate, row.employeeId, row.name, row.tin, row.role, dollars(row.gross), dollars(row.health),
    dollars(row.fit), dollars(row.ss), dollars(row.medicare), dollars(net), dollars(row.ss),
    dollars(row.medicare), dollars(row.futa),
  ].join(',');
}


describe('register re-import deduplication (FM-024)', () => {
  it('rejects duplicate register content even under a different runId', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'spay-reg-dedupe-'));
    try {
      const exec = async (args: string[]) => {
        const out: string[] = [];
        const err: string[] = [];
        const code = await runCli(args, {
          stdout: (s: string) => out.push(s),
          stderr: (s: string) => err.push(s),
          facts: { stdoutIsTty: false, stdinIsTty: false, env: {}, argv: args },
          isStderrTty: false,
        });
        return { code, out: out.join('\n'), err: err.join('\n') };
      };
      assert.equal((await exec(['init', '--dir', dir, '--company', 'Dedupe Co', '--year', '2026'])).code, 0);
      assert.equal(
        (await exec([
          'employee', 'add', '--dir', dir, '--id', 'E1', '--name', 'Alex Doe',
          '--ssn-last4', '1234', '--pay-type', 'salary', '--rate-cents', '6000000',
          '--frequency', 'monthly', '--filing-status', 'single', '--state', 'LA',
        ])).code,
        0,
      );
      const csv1 = join(dir, 'reg1.csv');
      const csv2 = join(dir, 'reg2.csv');
      const hdr = 'runId,payDate,periodStart,periodEnd,employeeId,grossPay,federalIncomeTax,employeeSs,employeeMedicare,netPay,employerSs,employerMedicare,employerFuta\n';
      writeFileSync(csv1, hdr + 'REG01,2026-01-31,2026-01-01,2026-01-31,E1,5000.00,600.00,310.00,72.50,4017.50,310.00,72.50,30.00\n');
      writeFileSync(csv2, hdr + 'ALT99,2026-01-31,2026-01-01,2026-01-31,E1,5000.00,600.00,310.00,72.50,4017.50,310.00,72.50,30.00\n');

      const first = await exec(['payroll', 'import-register', '--dir', dir, '--file', csv1, '--json']);
      assert.equal(first.code, 0, first.err);

      const dup = await exec(['payroll', 'import-register', '--dir', dir, '--file', csv2, '--json']);
      assert.notEqual(dup.code, 0);
      assert.match(dup.err, /DUPLICATE_IDEMPOTENCY_KEY|Duplicate payroll register import/);

      const w2 = await exec(['w2', '--dir', dir, '--json']);
      assert.equal(w2.code, 0);
      const parsed = JSON.parse(w2.out) as { w2s: Array<{ box1WagesCents: number }> };
      assert.equal(parsed.w2s[0]?.box1WagesCents, 500000);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
