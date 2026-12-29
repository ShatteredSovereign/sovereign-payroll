/**
 * `spay w2` and `spay futa`: annual W-2/W-3 and Form 940 worksheets.
 * Form 940 separates base 0.6% FUTA from Schedule A credit reduction.
 */
import { resolvePayrollDataDir } from '../contract/manifest.ts';
import { fail } from '../core/errors.ts';
import { writeFileSync } from 'node:fs';
import { buildStoreEfw2Packet, buildStoreStateUiPacket } from '../filings/store-exports.ts';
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

const EFW2_SPEC: FlagSpec = {
  valueFlags: new Set(['--dir', '--mode', '--out']),
  repeatableFlags: new Set(),
  booleanFlags: new Set(),
};

const SUTA_SPEC: FlagSpec = {
  valueFlags: new Set(['--dir', '--quarter', '--format', '--state-account', '--out']),
  repeatableFlags: new Set(),
  booleanFlags: new Set(),
};

function emitOutput(body: string, outPath: string | undefined, io: PayrollCommandIo): void {
  if (outPath !== undefined) {
    writeFileSync(outPath, body, 'utf8');
    io.stdout(JSON.stringify({ written: outPath, bytes: Buffer.byteLength(body, 'utf8') }));
    return;
  }
  io.stdout(body);
}

/** Handles `spay efw2` (SSA or Louisiana LDR LaWage 512-byte W-2 upload file). */
export function handleEfw2Cli(argv: readonly string[], io: PayrollCommandIo): number {
  return runGuarded(() => {
    const parsed = parseFlags(argv, EFW2_SPEC);
    const snap = loadPayrollStore(payrollDirFrom(parsed));
    const modeRaw = flagValue(parsed, '--mode') ?? 'ssa';
    if (modeRaw !== 'ssa' && modeRaw !== 'la-ldr' && modeRaw !== 'none') {
      fail('INVALID_INPUT', '--mode must be ssa, la-ldr, or none.');
    }
    const packet = buildStoreEfw2Packet(snap, modeRaw);
    emitOutput(packet.body, flagValue(parsed, '--out'), io);
    return 0;
  }, io);
}

const VALID_QUARTERS: ReadonlySet<string> = new Set(['1', '2', '3', '4']);

function parseQuarterArg(raw: string): 1 | 2 | 3 | 4 {
  if (!VALID_QUARTERS.has(raw)) fail('INVALID_INPUT', '--quarter must be 1, 2, 3, or 4.');
  return Number(raw) as 1 | 2 | 3 | 4;
}

/** Handles `spay suta` (Louisiana LAWATS 512-byte/CSV or ICESA quarterly UI wage file). */
export function handleSutaCli(argv: readonly string[], io: PayrollCommandIo): number {
  return runGuarded(() => {
    const parsed = parseFlags(argv, SUTA_SPEC);
    const snap = loadPayrollStore(payrollDirFrom(parsed));
    const quarter = parseQuarterArg(flagValue(parsed, '--quarter') ?? '1');
    const fmtRaw = flagValue(parsed, '--format') ?? 'txt';
    if (fmtRaw !== 'txt' && fmtRaw !== 'csv') fail('INVALID_INPUT', '--format must be txt or csv.');
    const packet = buildStoreStateUiPacket(snap, quarter, fmtRaw, flagValue(parsed, '--state-account'));
    emitOutput(packet.body, flagValue(parsed, '--out'), io);
    return 0;
  }, io);
}
