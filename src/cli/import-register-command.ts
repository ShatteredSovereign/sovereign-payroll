/**
 * `spay payroll import-register`: import historical CSV/JSON payroll registers
 * while preserving actual withholdings.
 */
import { resolve } from 'node:path';
import { resolvePayrollDataDir } from '../contract/manifest.ts';
import { fail } from '../core/errors.ts';
import { importPayrollRegister } from '../engine/register-import.ts';
import { loadPayrollStore, savePayrollStore } from '../remittance/store.ts';
import { readRegularFileUtf8Bounded } from '../storage/fs-atomic.ts';
import { runGuarded, type PayrollCommandIo } from './cli-io.ts';
import { flagValue, parseFlags, requireFlag, type FlagSpec } from './payroll-flags.ts';
import { parseId } from './payroll-validate.ts';
import { rollForwardYtd } from './run-command.ts';

const MAX_REGISTER_BYTES = 1_000_000;

const SPEC: FlagSpec = {
  valueFlags: new Set(['--dir', '--file', '--format', '--run-id']),
  repeatableFlags: new Set(),
  booleanFlags: new Set(['--json', '--flag-variances', '--dry-run']),
};

function detectFormat(filePath: string, explicit: string | undefined): 'csv' | 'json' {
  if (explicit === 'csv' || explicit === 'json') return explicit;
  if (explicit !== undefined) fail('INVALID_INPUT', '--format must be csv or json.');
  if (filePath.toLowerCase().endsWith('.json')) return 'json';
  if (filePath.toLowerCase().endsWith('.csv')) return 'csv';
  fail('INVALID_INPUT', 'Cannot detect register format; pass --format csv|json.');
}

function assertNoDuplicateRuns(
  existing: readonly { readonly runId: string; readonly idempotencyKey: string }[],
  incoming: readonly { readonly runId: string; readonly idempotencyKey: string; readonly payDate: string }[],
): void {
  for (const run of incoming) {
    if (existing.some((r) => r.runId === run.runId)) fail('INVALID_INPUT', `Pay run already recorded: ${run.runId}`);
    if (existing.some((r) => r.idempotencyKey === run.idempotencyKey)) {
      fail('DUPLICATE_IDEMPOTENCY_KEY', `Duplicate payroll register import: ${run.idempotencyKey} (${run.payDate})`);
    }
  }
}

function importRegister(argv: readonly string[], io: PayrollCommandIo): number {
  const parsed = parseFlags(argv, SPEC);
  const payrollDir = resolvePayrollDataDir(null, flagValue(parsed, '--dir') ?? process.cwd());
  const filePath = resolve(requireFlag(parsed, '--file'));
  const format = detectFormat(filePath, flagValue(parsed, '--format'));
  const snap = loadPayrollStore(payrollDir);
  const explicitRunId = flagValue(parsed, '--run-id');
  const imported = importPayrollRegister({
    text: readRegularFileUtf8Bounded(filePath, MAX_REGISTER_BYTES),
    format,
    taxYear: snap.taxYear,
    employees: snap.employees,
    flagVariances: parsed.flags.has('--flag-variances'),
    ...(explicitRunId !== undefined ? { runId: parseId(explicitRunId, '--run-id') } : {}),
  });
  assertNoDuplicateRuns(snap.payRuns, imported.runs);
  const dryRun = parsed.flags.has('--dry-run');
  if (!dryRun) {
    let employees = snap.employees;
    for (const run of imported.runs) employees = rollForwardYtd(employees, run);
    savePayrollStore(payrollDir, { ...snap, payRuns: [...snap.payRuns, ...imported.runs], employees });
  }
  io.stdout(JSON.stringify({
    imported: !dryRun, runs: imported.runs, variances: imported.variances,
  }, null, 2));
  return 0;
}

function dispatchPayroll(argv: readonly string[], io: PayrollCommandIo): number {
  const sub = argv[0] ?? '';
  if (sub !== 'import-register') {
    fail('INVALID_INPUT', `Unknown payroll subcommand: ${sub || '(none)'}. Use "spay payroll import-register".`);
  }
  return importRegister(argv.slice(1), io);
}

/** Handles `spay payroll import-register`. */
export function handlePayrollCli(argv: readonly string[], io: PayrollCommandIo): number {
  return runGuarded(() => dispatchPayroll(argv, io), io);
}
