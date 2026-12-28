/**
 * `spay run`: calculate and record a W-2 pay period from the CLI.
 * Uses the stored employees, the deterministic pay-run engine, and the store's
 * idempotency + period-lock enforcement; rolls each paid employee's YTD forward.
 */
import { resolvePayrollDataDir } from '../contract/manifest.ts';
import { fail } from '../core/errors.ts';
import { calculatePayRun } from '../engine/calculator.ts';
import type { EmployeeRecord, EmployeeYtd, PayEntryInput, PayRunResult, PayStub } from '../engine/types.ts';
import { loadPayrollStore, savePayrollStore } from '../remittance/store.ts';
import { flagValue, flagValues, parseFlags, requireFlag, type FlagSpec, type ParsedFlags } from './payroll-flags.ts';
import { parseAssignment, parseCents, parseHours, parseId, parseIsoDate, parseRatePpm, parseState } from './payroll-validate.ts';

const RUN_SPEC: FlagSpec = {
  valueFlags: new Set([
    '--dir', '--run-id', '--pay-date', '--period-start', '--period-end', '--period-key',
    '--employee', '--hours', '--overtime', '--supplemental-cents', '--s-corp-health-cents',
    '--futa-credit-reduction-ppm',
  ]),
  repeatableFlags: new Set([
    '--employee', '--hours', '--overtime', '--supplemental-cents', '--s-corp-health-cents',
    '--futa-credit-reduction-ppm',
  ]),
  booleanFlags: new Set(['--json', '--dry-run']),
};

const ZERO_YTD: EmployeeYtd = { grossCents: 0, ssWagesCents: 0, medicareWagesCents: 0, futaWagesCents: 0, sutaWagesCents: 0 };
const MONTHS_PER_QUARTER = 3;

interface RunDates {
  readonly payDate: string;
  readonly periodStart: string;
  readonly periodEnd: string;
}

function parseRunDates(parsed: ParsedFlags, taxYear: number): RunDates {
  const dates: RunDates = {
    payDate: parseIsoDate(requireFlag(parsed, '--pay-date'), '--pay-date'),
    periodStart: parseIsoDate(requireFlag(parsed, '--period-start'), '--period-start'),
    periodEnd: parseIsoDate(requireFlag(parsed, '--period-end'), '--period-end'),
  };
  if (dates.periodStart > dates.periodEnd) fail('INVALID_INPUT', '--period-start must be on or before --period-end.');
  if (dates.payDate < dates.periodStart) fail('INVALID_INPUT', '--pay-date must be on or after --period-start.');
  if (Number(dates.payDate.slice(0, 4)) !== taxYear) {
    fail('INVALID_INPUT', `--pay-date year must match the payroll store tax year ${taxYear}.`);
  }
  return dates;
}

function defaultPeriodKey(payDate: string): string {
  const quarter = Math.ceil(Number(payDate.slice(5, 7)) / MONTHS_PER_QUARTER);
  return `${payDate.slice(0, 4)}-Q${quarter}`;
}

const YTD_FIELDS: readonly (keyof EmployeeYtd)[] = ['grossCents', 'ssWagesCents', 'medicareWagesCents', 'futaWagesCents', 'sutaWagesCents'];

function isBadCents(value: unknown): boolean {
  return typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0;
}

/** Fails closed when a stored employee record was hand-edited or corrupted (FM-029). */
function assertStoredEmployee(emp: EmployeeRecord): void {
  if (isBadCents(emp.rateCents) || emp.rateCents === 0) {
    fail('INVALID_INPUT', `Stored employee ${emp.id} has an invalid rateCents.`);
  }
  if (emp.ytd === undefined) return;
  if (YTD_FIELDS.some((field) => isBadCents(emp.ytd?.[field]))) {
    fail('INVALID_INPUT', `Stored employee ${emp.id} has invalid YTD accumulators.`);
  }
}

function selectEmployees(parsed: ParsedFlags, all: readonly EmployeeRecord[]): readonly EmployeeRecord[] {
  const requested = flagValues(parsed, '--employee').map((id) => parseId(id, '--employee'));
  if (new Set(requested).size !== requested.length) fail('INVALID_INPUT', 'Duplicate --employee id.');
  const byId = new Map(all.map((e) => [e.id, e]));
  const selected = requested.length === 0 ? all : requested.map((id) => {
    const emp = byId.get(id);
    if (!emp) fail('NOT_FOUND', `Employee not found: ${id}`);
    return emp;
  });
  if (selected.length === 0) fail('INVALID_INPUT', 'No employees to pay. Add one with "spay employee add".');
  for (const emp of selected) assertStoredEmployee(emp);
  return selected;
}

function collectAssignments(
  parsed: ParsedFlags,
  flag: string,
  selected: ReadonlySet<string>,
  parse: (raw: string, label: string) => number,
): ReadonlyMap<string, number> {
  const out = new Map<string, number>();
  for (const raw of flagValues(parsed, flag)) {
    const { id, value } = parseAssignment(raw, flag);
    if (!selected.has(id)) fail('INVALID_INPUT', `${flag} references employee not in this run: ${id}`);
    if (out.has(id)) fail('INVALID_INPUT', `Duplicate ${flag} for employee ${id}.`);
    out.set(id, parse(value, flag));
  }
  return out;
}

interface EntryInputs {
  readonly hours: ReadonlyMap<string, number>;
  readonly overtime: ReadonlyMap<string, number>;
  readonly supplemental: ReadonlyMap<string, number>;
}

function assertHoursUsage(emp: EmployeeRecord, anyHours: boolean, hasRegular: boolean): void {
  if (emp.payType === 'salary' && anyHours) {
    fail('INVALID_INPUT', `--hours/--overtime only apply to hourly employees: ${emp.id}`);
  }
  if (emp.payType === 'hourly' && !hasRegular) {
    fail('INVALID_INPUT', `Hourly employee ${emp.id} requires --hours ${emp.id}=<hours>.`);
  }
}

function buildEntry(emp: EmployeeRecord, inputs: EntryInputs): PayEntryInput {
  const { hours, overtime, supplemental } = inputs;
  assertHoursUsage(emp, hours.has(emp.id) || overtime.has(emp.id), hours.has(emp.id));
  const regular = hours.get(emp.id);
  const ot = overtime.get(emp.id);
  const supp = supplemental.get(emp.id);
  return {
    employeeId: emp.id,
    ...(regular !== undefined ? { regularHours: regular } : {}),
    ...(ot !== undefined ? { overtimeHours: ot } : {}),
    ...(supp !== undefined ? { supplementalCents: supp } : {}),
  };
}

function buildEntries(parsed: ParsedFlags, selected: readonly EmployeeRecord[]): readonly PayEntryInput[] {
  const ids = new Set(selected.map((e) => e.id));
  const inputs: EntryInputs = {
    hours: collectAssignments(parsed, '--hours', ids, parseHours),
    overtime: collectAssignments(parsed, '--overtime', ids, parseHours),
    supplemental: collectAssignments(parsed, '--supplemental-cents', ids, parseCents),
  };
  return selected.map((emp) => buildEntry(emp, inputs));
}

function addYtd(before: EmployeeYtd, stub: PayStub): EmployeeYtd {
  return {
    grossCents: before.grossCents + stub.grossPayCents,
    ssWagesCents: before.ssWagesCents + stub.taxes.ssTaxableWagesCents,
    medicareWagesCents: before.medicareWagesCents + stub.taxes.medicareTaxableWagesCents,
    futaWagesCents: before.futaWagesCents + stub.taxes.futaTaxableWagesCents,
    sutaWagesCents: before.sutaWagesCents + stub.taxes.sutaTaxableWagesCents,
    sdiWagesCents: (before.sdiWagesCents ?? before.grossCents) + stub.taxes.sdiTaxableWagesCents,
    electiveDeferralCents: (before.electiveDeferralCents ?? 0) + stub.preTax401kCents,
    hsaCents: (before.hsaCents ?? 0) + stub.preTaxHsaCents,
    healthFsaCents: (before.healthFsaCents ?? 0) + stub.preTaxHealthFsaCents,
    dependentCareFsaCents: (before.dependentCareFsaCents ?? 0) + stub.preTaxDependentCareFsaCents,
    sCorpHealthInsuranceCents: (before.sCorpHealthInsuranceCents ?? 0) + (stub.sCorpHealthInsuranceCents ?? 0),
  };
}

function applyPeriodHealth(emp: EmployeeRecord, amount: number): EmployeeRecord {
  return {
    ...emp,
    isGreaterThan2PercentShareholder: true,
    sCorpHealthInsuranceCents: amount,
  };
}

function applySCorpOverrides(
  parsed: ParsedFlags,
  employees: readonly EmployeeRecord[],
): readonly EmployeeRecord[] {
  const ids = new Set(employees.map((e) => e.id));
  const overrides = collectAssignments(parsed, '--s-corp-health-cents', ids, parseCents);
  if (overrides.size === 0) return employees;
  return employees.map((emp) => {
    const amount = overrides.get(emp.id);
    if (amount === undefined) return emp;
    return applyPeriodHealth(emp, amount);
  });
}

function futaOverrides(parsed: ParsedFlags): Readonly<Record<string, number>> | undefined {
  const raw = flagValues(parsed, '--futa-credit-reduction-ppm');
  if (raw.length === 0) return undefined;
  const out: Record<string, number> = {};
  for (const item of raw) {
    const { id, value } = parseAssignment(item, '--futa-credit-reduction-ppm');
    const state = parseState(id);
    if (out[state] !== undefined) fail('INVALID_INPUT', `Duplicate --futa-credit-reduction-ppm for ${state}.`);
    out[state] = parseRatePpm(value, '--futa-credit-reduction-ppm');
  }
  return out;
}

/** Rolls YTD accumulators forward for every employee paid in the run. */
export function rollForwardYtd(employees: readonly EmployeeRecord[], run: PayRunResult): readonly EmployeeRecord[] {
  const stubs = new Map(run.stubs.map((s) => [s.employeeId, s]));
  return employees.map((emp) => {
    const stub = stubs.get(emp.id);
    return stub ? { ...emp, ytd: addYtd(emp.ytd ?? ZERO_YTD, stub) } : emp;
  });
}

/** Executes `spay run` (argv excludes the `run` token). */
export function runPayPeriodCommand(argv: readonly string[], out: { readonly stdout: (text: string) => void }): number {
  const parsed = parseFlags(argv, RUN_SPEC);
  const payrollDir = resolvePayrollDataDir(null, flagValue(parsed, '--dir') ?? process.cwd());
  const snap = loadPayrollStore(payrollDir);
  const runId = parseId(requireFlag(parsed, '--run-id'), '--run-id');
  const dates = parseRunDates(parsed, snap.taxYear);
  const periodKey = parseId(flagValue(parsed, '--period-key') ?? defaultPeriodKey(dates.payDate), '--period-key');
  if (snap.payRuns.some((r) => r.runId === runId)) fail('INVALID_INPUT', `Pay run already recorded: ${runId}`);
  const selected = applySCorpOverrides(parsed, selectEmployees(parsed, snap.employees));
  const overrides = futaOverrides(parsed);
  const run = calculatePayRun({
    runId, taxYear: snap.taxYear, ...dates, employees: selected, entries: buildEntries(parsed, selected),
    ...(overrides !== undefined ? { futaCreditReductionOverridesPpm: overrides } : {}),
  });
  const dryRun = parsed.flags.has('--dry-run');
  if (snap.lockedPeriods.includes(periodKey)) fail('PERIOD_LOCKED', `Cannot record pay run in locked period: ${periodKey}`);
  if (!dryRun) {
    // Single atomic write records the run and rolls YTD forward together (FM-006).
    savePayrollStore(payrollDir, {
      ...snap,
      payRuns: [...snap.payRuns, run],
      employees: rollForwardYtd(snap.employees, run),
    });
  }
  out.stdout(JSON.stringify({ recorded: !dryRun, periodKey, run }, null, 2));
  return 0;
}
