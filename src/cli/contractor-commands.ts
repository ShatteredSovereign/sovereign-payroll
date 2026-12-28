/**
 * `spay contractor add|list|pay|1099-nec`: 1099-NEC contractor CLI parity with the library API.
 */
import { resolvePayrollDataDir } from '../contract/manifest.ts';
import { fail } from '../core/errors.ts';
import { calculateContractorBatch } from '../engine/calculator.ts';
import type { ContractorPaymentInput, ContractorRecord } from '../engine/types.ts';
import { build1099NecWorkpaper } from '../filings/workpapers.ts';
import { loadPayrollStore, recordContractorBatch, upsertContractor } from '../remittance/store.ts';
import { runGuarded, type PayrollCommandIo } from './cli-io.ts';
import { flagValue, parseFlags, requireFlag, type FlagSpec, type ParsedFlags } from './payroll-flags.ts';
import { parseCents, parseId, parseIsoDate, parseName, parseState } from './payroll-validate.ts';

const ADD_SPEC: FlagSpec = {
  valueFlags: new Set(['--dir', '--id', '--name', '--tin-last4', '--state']),
  repeatableFlags: new Set(),
  booleanFlags: new Set(['--json']),
};
const LIST_SPEC: FlagSpec = {
  valueFlags: new Set(['--dir']),
  repeatableFlags: new Set(),
  booleanFlags: new Set(['--json']),
};
const PAY_SPEC: FlagSpec = {
  valueFlags: new Set(['--dir', '--batch-id', '--pay-date', '--contractor', '--amount-cents', '--description']),
  repeatableFlags: new Set(),
  booleanFlags: new Set(['--json', '--dry-run']),
};
const NEC_SPEC: FlagSpec = {
  valueFlags: new Set(['--dir']),
  repeatableFlags: new Set(),
  booleanFlags: new Set(['--json']),
};

function payrollDirFrom(parsed: ParsedFlags): string {
  return resolvePayrollDataDir(null, flagValue(parsed, '--dir') ?? process.cwd());
}

function parseTinLast4(raw: string): string {
  if (!/^\d{4}$/.test(raw)) fail('INVALID_INPUT', '--tin-last4 must be exactly 4 digits.');
  return raw;
}

function redactContractor(contractor: ContractorRecord): Omit<ContractorRecord, 'tin' | 'routingNumber' | 'accountNumber'> {
  const rest: Record<string, unknown> = { ...contractor };
  delete rest.tin;
  delete rest.routingNumber;
  delete rest.accountNumber;
  return rest as Omit<ContractorRecord, 'tin' | 'routingNumber' | 'accountNumber'>;
}

function handleAdd(argv: readonly string[], io: PayrollCommandIo): number {
  const parsed = parseFlags(argv, ADD_SPEC);
  const contractor: ContractorRecord = {
    id: parseId(requireFlag(parsed, '--id'), '--id'),
    fullName: parseName(requireFlag(parsed, '--name'), '--name'),
    tinLast4: parseTinLast4(requireFlag(parsed, '--tin-last4')),
    stateCode: parseState(requireFlag(parsed, '--state')),
  };
  const payrollDir = payrollDirFrom(parsed);
  if (loadPayrollStore(payrollDir).contractors.some((c) => c.id === contractor.id)) {
    fail('INVALID_INPUT', `Contractor already exists: ${contractor.id}`);
  }
  const after = upsertContractor(payrollDir, contractor);
  io.stdout(JSON.stringify({
    added: true, contractor: redactContractor(contractor), contractors: after.contractors.length,
  }, null, 2));
  return 0;
}

function handleList(argv: readonly string[], io: PayrollCommandIo): number {
  const parsed = parseFlags(argv, LIST_SPEC);
  const snap = loadPayrollStore(payrollDirFrom(parsed));
  const contractors = snap.contractors.map(redactContractor);
  io.stdout(JSON.stringify({
    companyName: snap.companyName, taxYear: snap.taxYear, count: contractors.length, contractors,
  }, null, 2));
  return 0;
}

function paymentFrom(parsed: ParsedFlags): ContractorPaymentInput {
  return {
    contractorId: parseId(requireFlag(parsed, '--contractor'), '--contractor'),
    amountCents: parseCents(requireFlag(parsed, '--amount-cents'), '--amount-cents'),
    description: parseName(flagValue(parsed, '--description') ?? 'Contractor payment', '--description'),
  };
}

function handlePay(argv: readonly string[], io: PayrollCommandIo): number {
  const parsed = parseFlags(argv, PAY_SPEC);
  const payrollDir = payrollDirFrom(parsed);
  const snap = loadPayrollStore(payrollDir);
  const payDate = parseIsoDate(requireFlag(parsed, '--pay-date'), '--pay-date');
  if (Number(payDate.slice(0, 4)) !== snap.taxYear) {
    fail('INVALID_INPUT', `--pay-date year must match the payroll store tax year ${snap.taxYear}.`);
  }
  const batch = calculateContractorBatch({
    batchId: parseId(requireFlag(parsed, '--batch-id'), '--batch-id'),
    taxYear: snap.taxYear,
    payDate,
    contractors: snap.contractors,
    payments: [paymentFrom(parsed)],
  });
  const dryRun = parsed.flags.has('--dry-run');
  if (!dryRun) recordContractorBatch(payrollDir, batch);
  io.stdout(JSON.stringify({ recorded: !dryRun, batch }, null, 2));
  return 0;
}

function handleNec(argv: readonly string[], io: PayrollCommandIo): number {
  const parsed = parseFlags(argv, NEC_SPEC);
  const snap = loadPayrollStore(payrollDirFrom(parsed));
  io.stdout(JSON.stringify(build1099NecWorkpaper(snap.taxYear, snap.contractorBatches), null, 2));
  return 0;
}

const SUBCOMMANDS: ReadonlyMap<string, (argv: readonly string[], io: PayrollCommandIo) => number> = new Map([
  ['add', handleAdd],
  ['list', handleList],
  ['pay', handlePay],
  ['1099-nec', handleNec],
  ['1099', handleNec],
]);

function dispatchContractor(argv: readonly string[], io: PayrollCommandIo): number {
  const sub = argv[0] ?? '';
  const handler = SUBCOMMANDS.get(sub);
  if (!handler) fail('INVALID_INPUT', `Unknown contractor subcommand: ${sub || '(none)'}. Use add, list, pay, or 1099-nec.`);
  return handler(argv.slice(1), io);
}

/** Handles `spay contractor ...` (argv excludes `contractor`). */
export function handleContractorCli(argv: readonly string[], io: PayrollCommandIo): number {
  return runGuarded(() => dispatchContractor(argv, io), io);
}
