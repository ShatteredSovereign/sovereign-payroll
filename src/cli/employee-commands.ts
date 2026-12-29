/**
 * `spay employee add` and `spay employee list`: manage W-2 employees from the CLI
 * using the same payroll store (<dir>/payroll/payroll-store.json) as the local Web UI.
 */
import { resolvePayrollDataDir } from '../contract/manifest.ts';
import { fail, PayrollError } from '../core/errors.ts';
import { runPayPeriodCommand } from './run-command.ts';

import { loadPayrollStore, upsertEmployee, type PayrollStoreSnapshot } from '../remittance/index.ts';
import { flagValue, parseFlags, requireFlag, type FlagSpec, type ParsedFlags } from './payroll-flags.ts';
import {
  parseCents,
  parseFilingStatus,
  parseFrequency,
  parseId,
  parseLast4,
  parseLaL4Code,
  parseName,
  parsePayType,
  parsePositiveCents,
  parseRatePpm,
  parseState,
  parseStateAllowances,
} from './payroll-validate.ts';

type EmployeeRecord = PayrollStoreSnapshot['employees'][number];

const OPTIONAL_CENTS_FLAGS: ReadonlyMap<string, keyof EmployeeRecord> = new Map<string, keyof EmployeeRecord>([
  ['--pre-tax-401k-cents', 'preTax401kCents'],
  ['--pre-tax-hsa-cents', 'preTaxHsaCents'],
  ['--pre-tax-125-cents', 'preTaxSection125Cents'],
  ['--post-tax-deduction-cents', 'postTaxDeductionCents'],
  ['--garnishment-cents', 'garnishmentCents'],
  ['--extra-federal-cents', 'extraFederalWithholdingCents'],
  ['--extra-state-cents', 'extraStateWithholdingCents'],
  ['--pre-tax-fsa-cents', 'preTaxHealthFsaCents'],
  ['--pre-tax-dcfsa-cents', 'preTaxDependentCareFsaCents'],
  ['--w4-step3-cents', 'w4Step3CreditsCents'],
  ['--w4-step4a-cents', 'w4Step4aOtherIncomeCents'],
  ['--w4-step4b-cents', 'w4Step4bDeductionsCents'],
  ['--s-corp-health-cents', 'sCorpHealthInsuranceCents'],
  ['--s-corp-health-annual-cents', 'sCorpHealthInsuranceAnnualCents'],
]);

const ADD_SPEC: FlagSpec = {
  valueFlags: new Set([
    '--dir', '--id', '--name', '--ssn', '--ssn-last4', '--pay-type', '--rate-cents', '--frequency',
    '--filing-status', '--state', '--suta-rate-ppm', '--age', '--hsa-coverage', '--employee-count',
    '--state-allowances', '--la-l4-code',
    ...OPTIONAL_CENTS_FLAGS.keys(),
  ]),
  repeatableFlags: new Set(),
  booleanFlags: new Set(['--json', '--w4-step2', '--federal-exempt', '--nra', '--sdi-exempt', '--gt-2pct-shareholder']),
};

const LIST_SPEC: FlagSpec = {
  valueFlags: new Set(['--dir']),
  repeatableFlags: new Set(),
  booleanFlags: new Set(['--json']),
};

/** Output sink used by the employee commands. */
export interface CommandOutput {
  readonly stdout: (text: string) => void;
}

function payrollDirFrom(parsed: ParsedFlags): string {
  return resolvePayrollDataDir(null, flagValue(parsed, '--dir') ?? process.cwd());
}

function optionalAmounts(parsed: ParsedFlags): Partial<EmployeeRecord> {
  const out: Record<string, number> = {};
  for (const [flag, field] of OPTIONAL_CENTS_FLAGS) {
    const raw = flagValue(parsed, flag);
    if (raw !== undefined) out[field] = parseCents(raw, flag);
  }
  const suta = flagValue(parsed, '--suta-rate-ppm');
  if (suta !== undefined) out.employerSutaRatePpm = parseRatePpm(suta, '--suta-rate-ppm');
  const age = flagValue(parsed, '--age');
  if (age !== undefined) out.ageYears = parseCents(age, '--age');
  const count = flagValue(parsed, '--employee-count');
  if (count !== undefined) out.employerEmployeeCount = parseCents(count, '--employee-count');
  return out;
}

function parseHsaCoverage(raw: string | undefined): 'self' | 'family' | undefined {
  if (raw === undefined) return undefined;
  if (raw === 'self' || raw === 'family') return raw;
  fail('INVALID_INPUT', '--hsa-coverage must be self or family.');
}

function shareholderElection(parsed: ParsedFlags): Partial<EmployeeRecord> {
  return parsed.flags.has('--gt-2pct-shareholder') ? { isGreaterThan2PercentShareholder: true } : {};
}

function optionalElections(parsed: ParsedFlags): Partial<EmployeeRecord> {
  const coverage = parseHsaCoverage(flagValue(parsed, '--hsa-coverage'));
  const allowances = flagValue(parsed, '--state-allowances');
  const laCode = flagValue(parsed, '--la-l4-code');
  return {
    ...(parsed.flags.has('--w4-step2') ? { w4Step2Checkbox: true } : {}),
    ...(parsed.flags.has('--federal-exempt') ? { federalExempt: true } : {}),
    ...(parsed.flags.has('--nra') ? { nonresidentAlien: true } : {}),
    ...(parsed.flags.has('--sdi-exempt') ? { sdiExempt: true } : {}),
    ...shareholderElection(parsed),
    ...(coverage !== undefined ? { hsaCoverage: coverage } : {}),
    ...(allowances !== undefined ? { stateWithholdingAllowances: parseStateAllowances(allowances) } : {}),
    ...(laCode !== undefined ? { laStandardDeductionCode: parseLaL4Code(laCode) } : {}),
  };
}

function buildEmployee(parsed: ParsedFlags): EmployeeRecord {
  return {
    id: parseId(requireFlag(parsed, '--id'), '--id'),
    fullName: parseName(requireFlag(parsed, '--name'), '--name'),
    ssnLast4: parseLast4(requireFlag(parsed, '--ssn-last4')),
    payType: parsePayType(requireFlag(parsed, '--pay-type')),
    rateCents: parsePositiveCents(requireFlag(parsed, '--rate-cents'), '--rate-cents'),
    payFrequency: parseFrequency(requireFlag(parsed, '--frequency')),
    filingStatus: parseFilingStatus(requireFlag(parsed, '--filing-status')),
    stateCode: parseState(requireFlag(parsed, '--state')),
    ...optionalAmounts(parsed),
    ...optionalElections(parsed),
  };
}

/** Returns a copy of the employee without direct-deposit bank details. */
export function redactEmployee(employee: EmployeeRecord): Omit<EmployeeRecord, 'routingNumber' | 'accountNumber'> {
  const rest: Record<string, unknown> = { ...employee };
  delete rest.routingNumber;
  delete rest.accountNumber;
  return rest as Omit<EmployeeRecord, 'routingNumber' | 'accountNumber'>;
}

function handleAdd(argv: readonly string[], out: CommandOutput): number {
  const parsed = parseFlags(argv, ADD_SPEC);
  const employee = buildEmployee(parsed);
  const payrollDir = payrollDirFrom(parsed);
  const before = loadPayrollStore(payrollDir);
  if (before.employees.some((e) => e.id === employee.id)) {
    fail('INVALID_INPUT', `Employee already exists: ${employee.id}`);
  }
  const after = upsertEmployee(payrollDir, employee);
  out.stdout(JSON.stringify({ added: true, employee: redactEmployee(employee), employees: after.employees.length }, null, 2));
  return 0;
}

function handleList(argv: readonly string[], out: CommandOutput): number {
  const parsed = parseFlags(argv, LIST_SPEC);
  const snap = loadPayrollStore(payrollDirFrom(parsed));
  const employees = snap.employees.map(redactEmployee);
  out.stdout(JSON.stringify({ companyName: snap.companyName, taxYear: snap.taxYear, count: employees.length, employees }, null, 2));
  return 0;
}

const EMPLOYEE_SUBCOMMANDS: ReadonlyMap<string, (argv: readonly string[], out: CommandOutput) => number> = new Map([
  ['add', handleAdd],
  ['list', handleList],
]);

/** Dispatches `spay employee <add|list>` (argv starts at the subcommand). */
export function runEmployeeCommand(argv: readonly string[], out: CommandOutput): number {
  const sub = argv[0] ?? '';
  const handler = EMPLOYEE_SUBCOMMANDS.get(sub);
  if (!handler) fail('INVALID_INPUT', `Unknown employee subcommand: ${sub || '(none)'}. Use "spay employee add" or "spay employee list".`);
  return handler(argv.slice(1), out);
}

const EXIT_USAGE = 2;

/** Output streams needed by the payroll CLI commands. */
export interface PayrollCommandIo {
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
}

function describeUnknown(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function runGuarded(action: () => number, io: PayrollCommandIo): number {
  try {
    return action();
  } catch (err) {
    if (err instanceof PayrollError) {
      io.stderr(`${err.code}: ${err.message}`);
    } else {
      io.stderr(`IO_ERROR: ${describeUnknown(err)}`);
    }
    return EXIT_USAGE;
  }
}

/** Handles `spay employee <add|list> ...` (argv excludes `employee`). */
export function handleEmployeeCli(argv: readonly string[], io: PayrollCommandIo): number {
  return runGuarded(() => runEmployeeCommand(argv, io), io);
}

/** Handles `spay run ...` (argv excludes `run`). */
export function handleRunCli(argv: readonly string[], io: PayrollCommandIo): number {
  return runGuarded(() => runPayPeriodCommand(argv, io), io);
}

/** Handles `spay profile` with fail-closed identifier masking. */
export { handleProfileCli } from './profile-command.ts';
export { handleContractorCli } from './contractor-commands.ts';
export { handleEfw2Cli, handleFutaCli, handleSutaCli, handleW2Cli } from './filing-commands.ts';
export { handlePayrollCli } from './import-register-command.ts';
