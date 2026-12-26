/**
 * NACHA ACH 94-character fixed-width direct-deposit batch file generator (PPD payroll).
 * Employers upload this file directly to their own bank — Sovereign never holds client funds.
 */
import { fail } from '../core/errors.ts';
import { assertNonNegativeCents } from '../core/money.ts';

/** Bank originator metadata for NACHA ACH File Header (1) and Batch Header (5). */
export interface NachaOriginator {
  readonly immediateDestinationRouting: string;
  readonly immediateOriginId: string;
  readonly immediateDestinationName: string;
  readonly companyName: string;
  readonly companyId: string;
  readonly effectiveDateYymmdd: string;
}

/** Individual employee PPD direct-deposit credit entry (Record Type 6). */
export interface NachaDepositEntry {
  readonly employeeId: string;
  readonly receiverName: string;
  readonly routingNumber: string;
  readonly accountNumber: string;
  readonly accountType: 'checking' | 'savings';
  readonly amountCents: number;
}

const LINE_LEN = 94;
const BLOCK_FACTOR = 10;
const CONTROL_OVERHEAD_RECORDS = 4;
const ROUTING_DIGITS = 9;
const ORIGIN_MIN_DIGITS = 9;
const ORIGIN_MAX_DIGITS = 10;
const HASH_MODULUS = 10_000_000_000;
const W = {
  orig: 10, destName: 23, coName23: 23, coName16: 16, pad8: 8, pad20: 20,
  coId: 10, desc: 10, acct: 17, amt10: 10, empId: 15, recv: 22, trace: 7,
  cnt6: 6, hash10: 10, tot12: 12, pad25: 25, cnt8: 8, pad39: 39, prefix8: 8,
} as const;

function padRight(text: string, width: number): string {
  return text.toUpperCase().replaceAll(/[\r\n]/g, ' ').slice(0, width).padEnd(width, ' ');
}

function padNum(val: number | string, width: number): string {
  return String(val).padStart(width, '0').slice(-width);
}

function requireRouting(routing: string, label: string): string {
  const digits = routing.replaceAll(/\D/g, '');
  if (digits.length !== ROUTING_DIGITS) fail('INVALID_INPUT', `${label} must be a 9-digit ABA routing number.`);
  return digits;
}

function buildHeaders(orig: NachaOriginator, destRouting: string, origDigits: string, mod: string) {
  const d = orig.effectiveDateYymmdd;
  const fileHeader = (
    '101 ' + destRouting + origDigits.padStart(W.orig, ' ') + d + '0800' + mod + '094101' +
    padRight(orig.immediateDestinationName, W.destName) + padRight(orig.companyName, W.coName23) + padRight('', W.pad8)
  ).slice(0, LINE_LEN);
  const batchHeader = (
    '5220' + padRight(orig.companyName, W.coName16) + padRight('', W.pad20) + padRight(orig.companyId, W.coId) +
    'PPD' + padRight('PAYROLL', W.desc) + d + d + '   1' + destRouting.slice(0, W.prefix8) + '0000001'
  ).slice(0, LINE_LEN);
  return { fileHeader, batchHeader };
}

function buildEntryRecord(entry: NachaDepositEntry, originPrefix8: string, traceSeq: number) {
  const routing = requireRouting(entry.routingNumber, `Routing for ${entry.employeeId}`);
  const amount = assertNonNegativeCents(entry.amountCents, 'NACHA amount');
  const txCode = entry.accountType === 'savings' ? '32' : '22';
  const line =
    '6' + txCode + routing + padRight(entry.accountNumber, W.acct) + padNum(amount, W.amt10) +
    padRight(entry.employeeId, W.empId) + padRight(entry.receiverName, W.recv) + '  0' + originPrefix8 + padNum(traceSeq, W.trace);
  return { line: line.slice(0, LINE_LEN).padEnd(LINE_LEN, ' '), routing8: Number(routing.slice(0, W.prefix8)) };
}

function buildControls(opts: {
  companyId: string;
  originPrefix8: string;
  detailCount: number;
  entryHash: number;
  totalCredits: number;
}) {
  const blockCount = Math.ceil((CONTROL_OVERHEAD_RECORDS + opts.detailCount) / BLOCK_FACTOR);
  const batchControl = (
    '8220' + padNum(opts.detailCount, W.cnt6) + padNum(opts.entryHash, W.hash10) + padNum(0, W.tot12) +
    padNum(opts.totalCredits, W.tot12) + padRight(opts.companyId, W.coId) + padRight('', W.pad25) + opts.originPrefix8 + '0000001'
  ).slice(0, LINE_LEN);
  const fileControl = (
    '9' + padNum(1, W.cnt6) + padNum(blockCount, W.cnt6) + padNum(opts.detailCount, W.cnt8) +
    padNum(opts.entryHash, W.hash10) + padNum(0, W.tot12) + padNum(opts.totalCredits, W.tot12) + padRight('', W.pad39)
  ).slice(0, LINE_LEN);
  return { batchControl, fileControl, blockCount };
}

/** Generates a standards-compliant 94-character NACHA ACH PPD batch file (10-line blocked). */
export function generateNachaFile(options: {
  originator: NachaOriginator;
  entries: readonly NachaDepositEntry[];
  fileIdModifier?: string;
}): string {
  if (options.entries.length === 0) fail('INVALID_INPUT', 'NACHA batch requires at least one direct-deposit entry.');
  const destRouting = requireRouting(options.originator.immediateDestinationRouting, 'Immediate destination');
  const origDigits = options.originator.immediateOriginId.replaceAll(/\D/g, '');
  if (origDigits.length < ORIGIN_MIN_DIGITS || origDigits.length > ORIGIN_MAX_DIGITS) {
    fail('INVALID_INPUT', 'Immediate origin ID must be 9 or 10 digits.');
  }
  const mod = (options.fileIdModifier ?? 'A').slice(0, 1).toUpperCase();
  const originPrefix8 = destRouting.slice(0, W.prefix8);
  const { fileHeader, batchHeader } = buildHeaders(options.originator, destRouting, origDigits, mod);

  const detailLines: string[] = [];
  let entryHash = 0;
  let totalCredits = 0;
  options.entries.forEach((e, idx) => {
    const rec = buildEntryRecord(e, originPrefix8, idx + 1);
    detailLines.push(rec.line);
    entryHash = (entryHash + rec.routing8) % HASH_MODULUS;
    totalCredits += e.amountCents;
  });

  const { batchControl, fileControl, blockCount } = buildControls({
    companyId: options.originator.companyId,
    originPrefix8,
    detailCount: detailLines.length,
    entryHash,
    totalCredits,
  });
  const lines = [fileHeader, batchHeader, ...detailLines, batchControl, fileControl];
  const padCount = blockCount * BLOCK_FACTOR - lines.length;
  for (let i = 0; i < padCount; i += 1) lines.push('9'.repeat(LINE_LEN));
  return lines.join('\r\n') + '\r\n';
}
