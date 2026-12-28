/**
 * `spay w2` and `spay futa`: annual W-2/W-3 and Form 940 worksheets.
 * Form 940 separates base 0.6% FUTA from Schedule A credit reduction.
 */
import { resolvePayrollDataDir } from '../contract/manifest.ts';
import { fail } from '../core/errors.ts';
import { buildForm940Workpaper, buildW2W3Workpaper } from '../filings/workpapers.ts';
import { loadPayrollStore } from '../remittance/store.ts';
import { runGuarded, type PayrollCommandIo } from './cli-io.ts';
import { flagValue, flagValues, parseFlags, type FlagSpec, type ParsedFlags } from './payroll-flags.ts';
import { parseAssignment, parseRatePpm, parseState } from './payroll-validate.ts';

const W2_SPEC: FlagSpec = {
  valueFlags: new Set(['--dir']),
  repeatableFlags: new Set(),
  booleanFlags: new Set(['--json']),
};

const FUTA_SPEC: FlagSpec = {
  valueFlags: new Set(['--dir', '--credit-reduction-ppm']),
  repeatableFlags: new Set(['--credit-reduction-ppm']),
  booleanFlags: new Set(['--json']),
};

function payrollDirFrom(parsed: ParsedFlags): string {
  return resolvePayrollDataDir(null, flagValue(parsed, '--dir') ?? process.cwd());
}

function emitW2(argv: readonly string[], io: PayrollCommandIo): number {
  const parsed = parseFlags(argv, W2_SPEC);
  const snap = loadPayrollStore(payrollDirFrom(parsed));
  io.stdout(JSON.stringify(buildW2W3Workpaper(snap.taxYear, snap.payRuns), null, 2));
  return 0;
}

function overridesFrom(parsed: ParsedFlags): Readonly<Record<string, number>> | undefined {
  const raw = flagValues(parsed, '--credit-reduction-ppm');
  if (raw.length === 0) return undefined;
  const out: Record<string, number> = {};
  for (const item of raw) {
    const { id, value } = parseAssignment(item, '--credit-reduction-ppm');
    const state = parseState(id);
    if (out[state] !== undefined) fail('INVALID_INPUT', `Duplicate --credit-reduction-ppm for ${state}.`);
    out[state] = parseRatePpm(value, '--credit-reduction-ppm');
  }
  return out;
}

function emitFuta(argv: readonly string[], io: PayrollCommandIo): number {
  const parsed = parseFlags(argv, FUTA_SPEC);
  const snap = loadPayrollStore(payrollDirFrom(parsed));
  const overrides = overridesFrom(parsed);
  const workpaper = buildForm940Workpaper(
    snap.taxYear,
    snap.payRuns,
    overrides !== undefined ? { creditReductionOverridesPpm: overrides } : undefined,
  );
  io.stdout(JSON.stringify(workpaper, null, 2));
  return 0;
}

/** Handles `spay w2`. */
export function handleW2Cli(argv: readonly string[], io: PayrollCommandIo): number {
  return runGuarded(() => emitW2(argv, io), io);
}

/** Handles `spay futa`. */
export function handleFutaCli(argv: readonly string[], io: PayrollCommandIo): number {
  return runGuarded(() => emitFuta(argv, io), io);
}
