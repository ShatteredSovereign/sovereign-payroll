import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { runCli } from '../src/cli/index.ts';
import { loadPayrollStore, lockPayrollPeriod, resolvePayrollDataDir, upsertEmployee } from '../src/index.ts';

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
  return mkdtempSync(join(tmpdir(), 'spay-cli-emp-'));
}

const SALARY = ['--id', 'e1', '--name', 'Jane Doe', '--ssn-last4', '1234', '--pay-type', 'salary', '--rate-cents', '10400000', '--frequency', 'biweekly', '--filing-status', 'single', '--state', 'LA'];
const HOURLY = ['--id', 'e2', '--name', 'Hourly Hank', '--ssn-last4', '9876', '--pay-type', 'hourly', '--rate-cents', '2500', '--frequency', 'weekly', '--filing-status', 'married', '--state', 'tx'];
const RUN = ['--run-id', 'PR-1', '--pay-date', '2026-01-16', '--period-start', '2026-01-01', '--period-end', '2026-01-14'];

async function seed(root: string): Promise<void> {
  assert.equal((await cli(['init', '--dir', root, '--company', 'Bayou Co', '--year', '2026'])).code, 0);
  assert.equal((await cli(['employee', 'add', '--dir', root, ...SALARY])).code, 0);
  assert.equal((await cli(['employee', 'add', '--dir', root, ...HOURLY])).code, 0);
}

describe('spay employee add / list and spay run (CLI payroll workflow)', () => {
  it('adds employees, lists them, runs a pay period, and rolls YTD forward', async () => {
    const root = tempRoot();
    try {
      await seed(root);
      const list = await cli(['employee', 'list', '--dir', root, '--json']);
      assert.equal(list.code, 0);
      const parsed = JSON.parse(list.out) as { count: number; employees: { id: string; stateCode: string }[] };
      assert.equal(parsed.count, 2);
      assert.equal(parsed.employees[1]?.stateCode, 'TX');

      const run = await cli(['run', '--dir', root, ...RUN, '--hours', 'e2=40', '--overtime', 'e2=2', '--supplemental-cents', 'e1=10000']);
      assert.equal(run.code, 0, run.err);
      const result = JSON.parse(run.out) as { recorded: boolean; periodKey: string; run: { stubs: { grossPayCents: number }[]; totals: { grossPayCents: number; totalNetPayCents: number } } };
      assert.equal(result.recorded, true);
      assert.equal(result.periodKey, '2026-Q1');
      assert.equal(result.run.stubs.length, 2);
      assert.equal(result.run.stubs[1]?.grossPayCents, 40 * 2500 + 7500);
      assert.ok(result.run.totals.grossPayCents > result.run.totals.totalNetPayCents);

      const snap = loadPayrollStore(resolvePayrollDataDir(null, root));
      assert.equal(snap.payRuns.length, 1);
      assert.equal(snap.employees[0]?.ytd?.grossCents, 410000);
      assert.equal(snap.employees[1]?.ytd?.grossCents, 107500);

      const status = JSON.parse((await cli(['status', '--dir', root])).out) as { payRuns: number };
      assert.equal(status.payRuns, 1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('supports --dry-run, --employee selection, --period-key, and optional deduction flags', async () => {
    const root = tempRoot();
    try {
      await cli(['init', '--dir', root, '--year', '2026']);
      const add = await cli(['employee', 'add', '--dir=' + root, ...SALARY, '--pre-tax-401k-cents', '5000', '--pre-tax-hsa-cents', '1000', '--pre-tax-125-cents', '500', '--post-tax-deduction-cents', '200', '--garnishment-cents', '100', '--extra-federal-cents', '1000', '--extra-state-cents', '500', '--suta-rate-ppm', '27000']);
      assert.equal(add.code, 0, add.err);
      const added = JSON.parse(add.out) as { employee: Record<string, number> };
      assert.equal(added.employee.preTax401kCents, 5000);
      assert.equal(added.employee.employerSutaRatePpm, 27000);
      await cli(['employee', 'add', '--dir', root, ...HOURLY]);

      const dry = await cli(['run', '--dir', root, ...RUN, '--employee', 'e1', '--dry-run', '--period-key', '2026-P01']);
      assert.equal(dry.code, 0, dry.err);
      const dryResult = JSON.parse(dry.out) as { recorded: boolean; periodKey: string; run: { stubs: unknown[] } };
      assert.equal(dryResult.recorded, false);
      assert.equal(dryResult.periodKey, '2026-P01');
      assert.equal(dryResult.run.stubs.length, 1);
      assert.equal(loadPayrollStore(resolvePayrollDataDir(null, root)).payRuns.length, 0);

      const real = await cli(['run', '--dir', root, ...RUN, '--employee', 'e1']);
      assert.equal(real.code, 0, real.err);
      const again = await cli(['run', '--dir', root, '--run-id', 'PR-2', '--pay-date', '2026-04-03', '--period-start', '2026-03-16', '--period-end', '2026-03-29', '--employee', 'e1']);
      assert.equal(again.code, 0, again.err);
      assert.equal((JSON.parse(again.out) as { periodKey: string }).periodKey, '2026-Q2');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('never prints direct-deposit bank details from employee list', async () => {
    const root = tempRoot();
    try {
      const dir = resolvePayrollDataDir(null, root);
      upsertEmployee(dir, { id: 'b1', fullName: 'Bank Person', ssnLast4: '0001', payType: 'salary', rateCents: 5000000, payFrequency: 'monthly', filingStatus: 'single', stateCode: 'LA', routingNumber: '065400137', accountNumber: '9988776655' });
      const list = await cli(['employee', 'list', '--dir', root]);
      assert.equal(list.code, 0);
      assert.ok(!list.out.includes('9988776655') && !list.out.includes('065400137'));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  const badAdds: readonly (readonly [string, readonly string[], string])[] = [
    ['missing id', SALARY.slice(2), 'Missing required flag: --id'],
    ['duplicate id flag', [...SALARY, '--id', 'e9'], 'Duplicate flag: --id'],
    ['unknown flag', [...SALARY, '--salary', '1'], 'Unknown flag: --salary'],
    ['stray positional', [...SALARY, 'extra'], 'Unexpected argument: extra'],
    ['missing value', SALARY.slice(0, -1), 'requires a value'],
    ['bad last4', SALARY.map((v) => (v === '1234' ? '12a4' : v)), '--ssn-last4'],
    ['full ssn rejected', SALARY.map((v) => (v === '1234' ? '123-45-6789' : v)), '--ssn-last4'],
    ['NaN rate', SALARY.map((v) => (v === '10400000' ? 'NaN' : v)), '--rate-cents'],
    ['Infinity rate', SALARY.map((v) => (v === '10400000' ? 'Infinity' : v)), '--rate-cents'],
    ['decimal cents', SALARY.map((v) => (v === '10400000' ? '10.5' : v)), '--rate-cents'],
    ['negative cents', SALARY.map((v) => (v === '10400000' ? '-5' : v)), '--rate-cents'],
    ['zero rate', SALARY.map((v) => (v === '10400000' ? '0' : v)), 'greater than zero'],
    ['bad pay type', SALARY.map((v) => (v === 'salary' ? 'contract' : v)), '--pay-type'],
    ['prototype pay type', SALARY.map((v) => (v === 'salary' ? 'constructor' : v)), '--pay-type'],
    ['bad frequency', SALARY.map((v) => (v === 'biweekly' ? 'daily' : v)), '--frequency'],
    ['bad filing status', SALARY.map((v) => (v === 'single' ? 'widow' : v)), '--filing-status'],
    ['bad state', SALARY.map((v) => (v === 'LA' ? 'ZZ' : v)), 'Unsupported state'],
    ['prototype id', SALARY.map((v) => (v === 'e1' ? '__proto__' : v)), '--id must be'],
    ['control char name', SALARY.map((v) => (v === 'Jane Doe' ? 'Jane\u0007Doe' : v)), '--name'],
    ['bidi name', SALARY.map((v) => (v === 'Jane Doe' ? 'Jane\u202eDoe' : v)), '--name'],
    ['blank name', SALARY.map((v) => (v === 'Jane Doe' ? '   ' : v)), 'Missing required flag: --name'],
    ['bad optional cents', [...SALARY, '--garnishment-cents', '1e3'], '--garnishment-cents'],
    ['suta over 100%', [...SALARY, '--suta-rate-ppm', '1000001'], '--suta-rate-ppm'],
    ['boolean with value', [...SALARY, '--json=1'], '--json does not take a value'],
    ['oversized value', SALARY.map((v) => (v === 'Jane Doe' ? 'x'.repeat(300) : v)), 'exceeds'],
  ];

  it('rejects invalid employee add input fail-closed with a clean error and exit 2', async () => {
    const root = tempRoot();
    try {
      await cli(['init', '--dir', root, '--year', '2026']);
      for (const [label, args, needle] of badAdds) {
        const res = await cli(['employee', 'add', '--dir', root, ...args]);
        assert.equal(res.code, 2, label);
        assert.match(res.err, /^(INVALID_INPUT|UNSUPPORTED_STATE): /, label);
        assert.match(res.err, new RegExp(needle), label);
        assert.ok(!res.err.includes('    at '), `stack leak: ${label}`);
      }
      assert.equal(loadPayrollStore(resolvePayrollDataDir(null, root)).employees.length, 0);
      assert.equal((await cli(['employee', 'add', '--dir', root, ...SALARY])).code, 0);
      const dup = await cli(['employee', 'add', '--dir', root, ...SALARY]);
      assert.equal(dup.code, 2);
      assert.match(dup.err, /Employee already exists: e1/);
      for (const sub of [[], ['remove'], ['constructor']]) {
        const res = await cli(['employee', ...sub]);
        assert.equal(res.code, 2);
        assert.match(res.err, /Unknown employee subcommand/);
      }
      const badList = await cli(['employee', 'list', '--dir', root, '--all']);
      assert.equal(badList.code, 2);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  const badRuns: readonly (readonly [string, readonly string[], string])[] = [
    ['missing run id', RUN.slice(2), 'Missing required flag: --run-id'],
    ['bad pay date', RUN.map((v) => (v === '2026-01-16' ? '2026-02-30' : v)), 'not a real calendar date'],
    ['bad date format', RUN.map((v) => (v === '2026-01-16' ? '01/16/2026' : v)), 'YYYY-MM-DD'],
    ['wrong year', ['--run-id', 'PR-1', '--pay-date', '2025-01-16', '--period-start', '2025-01-01', '--period-end', '2025-01-14'], 'tax year 2026'],
    ['period reversed', ['--run-id', 'PR-1', '--pay-date', '2026-01-16', '--period-start', '2026-01-14', '--period-end', '2026-01-01'], 'on or before'],
    ['paid before end', ['--run-id', 'PR-1', '--pay-date', '2026-01-10', '--period-start', '2026-01-01', '--period-end', '2026-01-14'], 'on or after'],
    ['hourly missing hours', RUN, 'requires --hours'],
    ['hours on salary', [...RUN, '--hours', 'e1=10', '--hours', 'e2=10'], 'only apply to hourly'],
    ['bad hours', [...RUN, '--hours', 'e2=NaN'], '--hours'],
    ['negative hours', [...RUN, '--hours', 'e2=-1'], '--hours'],
    ['huge hours', [...RUN, '--hours', 'e2=5000'], '--hours'],
    ['bad assignment', [...RUN, '--hours', 'e2'], '<employeeId>=<value>'],
    ['unknown employee hours', [...RUN, '--hours', 'e2=10', '--hours', 'zz=1'], 'not in this run'],
    ['duplicate hours', [...RUN, '--hours', 'e2=10', '--hours', 'e2=11'], 'Duplicate --hours'],
    ['unknown employee', [...RUN, '--employee', 'nope'], 'Employee not found: nope'],
    ['duplicate employee', [...RUN, '--employee', 'e1', '--employee', 'e1'], 'Duplicate --employee'],
    ['bad supplemental', [...RUN, '--hours', 'e2=10', '--supplemental-cents', 'e1=Infinity'], '--supplemental-cents'],
    ['bad period key', [...RUN, '--hours', 'e2=10', '--period-key', '../x'], '--period-key'],
    ['unknown flag', [...RUN, '--hours', 'e2=10', '--force'], 'Unknown flag: --force'],
  ];

  it('rejects invalid run input fail-closed and records nothing', async () => {
    const root = tempRoot();
    try {
      await seed(root);
      for (const [label, args, needle] of badRuns) {
        const res = await cli(['run', '--dir', root, ...args]);
        assert.equal(res.code, 2, `${label}: ${res.err}`);
        assert.match(res.err, /^(INVALID_INPUT|NOT_FOUND): /, label);
        assert.match(res.err, new RegExp(needle), label);
        assert.ok(!res.err.includes('    at '), `stack leak: ${label}`);
      }
      const snap = loadPayrollStore(resolvePayrollDataDir(null, root));
      assert.equal(snap.payRuns.length, 0);
      assert.equal(snap.employees[0]?.ytd, undefined);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('fails closed on duplicate run ids, locked periods, empty rosters, and corrupted stored employees', async () => {
    const root = tempRoot();
    try {
      const empty = await cli(['run', '--dir', root, ...RUN]);
      assert.equal(empty.code, 2);
      assert.match(empty.err, /No employees to pay/);

      await seed(root);
      assert.equal((await cli(['run', '--dir', root, ...RUN, '--hours', 'e2=40'])).code, 0);
      const dup = await cli(['run', '--dir', root, ...RUN, '--hours', 'e2=40']);
      assert.equal(dup.code, 2);
      assert.match(dup.err, /already recorded: PR-1/);

      const dir = resolvePayrollDataDir(null, root);
      lockPayrollPeriod(dir, '2026-Q1');
      const locked = await cli(['run', '--dir', root, '--run-id', 'PR-2', '--pay-date', '2026-01-30', '--period-start', '2026-01-15', '--period-end', '2026-01-28', '--hours', 'e2=40']);
      assert.equal(locked.code, 2);
      assert.match(locked.err, /^PERIOD_LOCKED: /);
      const lockedDry = await cli(['run', '--dir', root, '--run-id', 'PR-3', '--pay-date', '2026-01-30', '--period-start', '2026-01-15', '--period-end', '2026-01-28', '--hours', 'e2=40', '--dry-run']);
      assert.equal(lockedDry.code, 2);

      const storePath = join(dir, 'payroll-store.json');
      const store = JSON.parse(readFileSync(storePath, 'utf8')) as { employees: Record<string, unknown>[] };
      store.employees[0]!.rateCents = 'lots';
      writeFileSync(storePath, JSON.stringify(store));
      const corrupt = await cli(['run', '--dir', root, '--run-id', 'PR-4', '--pay-date', '2026-05-01', '--period-start', '2026-04-13', '--period-end', '2026-04-26', '--hours', 'e2=40']);
      assert.equal(corrupt.code, 2);
      assert.match(corrupt.err, /invalid rateCents/);
      store.employees[0]!.rateCents = 1000;
      store.employees[0]!.ytd = { grossCents: -1, ssWagesCents: 0, medicareWagesCents: 0, futaWagesCents: 0, sutaWagesCents: 0 };
      writeFileSync(storePath, JSON.stringify(store));
      const badYtd = await cli(['run', '--dir', root, '--run-id', 'PR-4', '--pay-date', '2026-05-01', '--period-start', '2026-04-13', '--period-end', '2026-04-26', '--hours', 'e2=40']);
      assert.equal(badYtd.code, 2);
      assert.match(badYtd.err, /invalid YTD/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('reports filesystem failures without a stack trace', async () => {
    const root = tempRoot();
    try {
      const file = join(root, 'afile');
      writeFileSync(file, 'x');
      const res = await cli(['employee', 'list', '--dir', file]);
      assert.equal(res.code, 2);
      assert.match(res.err, /^(IO_ERROR|SYMLINK_REJECTED): /);
      assert.ok(!res.err.includes('    at '));
      if (process.platform !== 'win32') {
        const link = join(root, 'link');
        mkdirSync(join(root, 'real'));
        symlinkSync(join(root, 'real'), link);
        const sym = await cli(['employee', 'list', '--dir', link]);
        assert.equal(sym.code, 2);
        assert.match(sym.err, /SYMLINK_REJECTED/);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('built binary exits non-zero with a clean error and documents new commands + spay support-info in --help', () => {
    const root = tempRoot();
    try {
      const bin = resolve('dist/cli/bin.js');
      const help = spawnSync(process.execPath, [bin, '--help'], { encoding: 'utf8' });
      assert.equal(help.status, 0);
      const lines = help.stdout.split('\n');
      assert.ok(lines.includes('  spay support-info [--json] [--license-file <path> --public-key-file <path>]   Print zero-PII Support Info for support email'));
      assert.ok(lines.some((l) => l.startsWith('  spay employee add ')));
      assert.ok(lines.some((l) => l.startsWith('  spay employee list ')));
      assert.ok(lines.some((l) => l.startsWith('  spay run ')));
      const bad = spawnSync(process.execPath, [bin, 'employee', 'add', '--dir', root, '--id', 'x'], { encoding: 'utf8' });
      assert.equal(bad.status, 2);
      assert.match(bad.stderr, /INVALID_INPUT: Missing required flag/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
