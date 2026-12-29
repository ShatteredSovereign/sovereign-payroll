/**
 * SSA AccuWage Online structural & cross-foot validator for EFW2 512-byte flat files.
 */
import { slicePos } from './efw2-layout.ts';

const EFW2_RECORD_LENGTH = 512;
const MIN_RECORD_COUNT = 4;
const RE_EIN_POS = { start: 8, end: 16 } as const;
const RW_SSN_POS = { start: 3, end: 11 } as const;
const RW_WAGES_POS = { start: 188, end: 198 } as const;
const RW_FIT_POS = { start: 199, end: 209 } as const;
const RT_COUNT_POS = { start: 3, end: 9 } as const;
const RT_WAGES_POS = { start: 10, end: 24 } as const;
const RT_FIT_POS = { start: 25, end: 39 } as const;
const RF_COUNT_POS = { start: 8, end: 16 } as const;
const VALID_IDS = new Set(['RA', 'RE', 'RW', 'RO', 'RS', 'RT', 'RU', 'RV', 'RF']);
const DIGITS_9 = /^\d{9}$/;
const INVALID_SSN_AREAS = new Set(['000', '666']);

/** Result of validating an EFW2 file against SSA AccuWage rules. */
export interface AccuWageResult {
  readonly ok: boolean;
  readonly recordCount: number;
  readonly employeeCount: number;
  readonly errors: readonly string[];
}

function isValidSsn(ssn: string): boolean {
  if (!DIGITS_9.test(ssn)) return false;
  const area = ssn.slice(0, 3);
  if (INVALID_SSN_AREAS.has(area) || area.startsWith('9')) return false;
  return ssn.slice(3, 5) !== '00' && ssn.slice(5, 9) !== '0000';
}

function splitRecords(content: string, errors: string[]): string[] {
  if (!content.endsWith('\r\n')) errors.push('EFW2 file must terminate records with CRLF.');
  const raw = content.endsWith('\r\n') ? content.slice(0, -2) : content;
  if (raw.length === 0) {
    errors.push('EFW2 file is empty.');
    return [];
  }
  return raw.split('\r\n');
}

function checkLine(line: string, index: number, errors: string[]): void {
  const id = line.slice(0, 2);
  if (line.length !== EFW2_RECORD_LENGTH) {
    errors.push('Record ' + String(index + 1) + ' (' + id + ') length is ' + String(line.length) + ', expected 512.');
  }
  if (!VALID_IDS.has(id)) errors.push('Record ' + String(index + 1) + ' has unknown identifier: ' + id + '.');
}

function checkStructure(records: readonly string[], errors: string[]): void {
  if (records.length < MIN_RECORD_COUNT) errors.push('EFW2 file must contain at least RA, RE, RW, RT, and RF records.');
  if (records[0]?.slice(0, 2) !== 'RA') errors.push('First record must be RA (Submitter).');
  if (records.at(-1)?.slice(0, 2) !== 'RF') errors.push('Last record must be RF (Final).');
  for (let i = 0; i < records.length; i += 1) checkLine(records[i] ?? '', i, errors);
}

interface TotalsAcc { rwCount: number; rwWages: number; rwFit: number; rtCount: number; rtWages: number; rtFit: number; }

function accumulateLine(line: string, acc: TotalsAcc, errors: string[]): void {
  const id = line.slice(0, 2);
  if (id === 'RE' && !DIGITS_9.test(slicePos(line, RE_EIN_POS.start, RE_EIN_POS.end))) errors.push('RE record EIN must be 9 digits.');
  if (id === 'RW') {
    acc.rwCount += 1;
    if (!isValidSsn(slicePos(line, RW_SSN_POS.start, RW_SSN_POS.end))) errors.push('RW record #' + String(acc.rwCount) + ' has invalid SSN.');
    acc.rwWages += Number(slicePos(line, RW_WAGES_POS.start, RW_WAGES_POS.end));
    acc.rwFit += Number(slicePos(line, RW_FIT_POS.start, RW_FIT_POS.end));
  }
  if (id === 'RT') {
    acc.rtCount += Number(slicePos(line, RT_COUNT_POS.start, RT_COUNT_POS.end));
    acc.rtWages += Number(slicePos(line, RT_WAGES_POS.start, RT_WAGES_POS.end));
    acc.rtFit += Number(slicePos(line, RT_FIT_POS.start, RT_FIT_POS.end));
  }
}

function checkTotals(records: readonly string[], errors: string[]): number {
  const acc: TotalsAcc = { rwCount: 0, rwWages: 0, rwFit: 0, rtCount: 0, rtWages: 0, rtFit: 0 };
  for (const line of records) accumulateLine(line, acc, errors);
  const rf = records.find((r) => r.slice(0, 2) === 'RF');
  if (rf !== undefined && Number(slicePos(rf, RF_COUNT_POS.start, RF_COUNT_POS.end)) !== acc.rwCount) {
    errors.push('RF employee count does not match RW count.');
  }
  if (acc.rtCount !== acc.rwCount) errors.push('RT employee count does not match RW count.');
  if (acc.rtWages !== acc.rwWages || acc.rtFit !== acc.rwFit) errors.push('RT wage/FIT totals do not cross-foot RW records.');
  return acc.rwCount;
}

/** Validates an EFW2 file against SSA AccuWage structural, SSN/EIN, and cross-foot rules. */
export function validateEfw2AccuWage(content: string): AccuWageResult {
  const errors: string[] = [];
  const records = splitRecords(content, errors);
  if (records.length > 0) checkStructure(records, errors);
  const employeeCount = records.length > 0 ? checkTotals(records, errors) : 0;
  return { ok: errors.length === 0, recordCount: records.length, employeeCount, errors };
}
