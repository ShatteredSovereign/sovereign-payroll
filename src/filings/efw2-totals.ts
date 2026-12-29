/**
 * SSA Pub 42-007 TY2026 EFW2 RT/RU/RF/RV total records with exact 1-indexed positions.
 * CPA REVIEW ITEM.
 */
import {
  blankRecord, EFW2_W, finishRecord, moneyFieldStarts, putCents, putDigits, putText, zeroMoney,
} from './efw2-layout.ts';
import type { TaxYear } from '../tax-tables/types.ts';
import type { Efw2EmployeeWage } from './efw2-types.ts';

const RT_COUNT_POS = 3;
const RT_WAGES_POS = 10;
const RT_FIT_POS = 25;
const RT_SS_WAGES_POS = 40;
const RT_SS_TAX_POS = 55;
const RT_MED_WAGES_POS = 70;
const RT_MED_TAX_POS = 85;
const RT_TIPS_POS = 100;
const RT_DEP_POS = 130;
const RT_D_POS = 145;
const RT_W_POS = 250;
const RT_DD_POS = 295;
const RT_AA_POS = 370;
const RT_BB_POS = 385;
const RU_TIPS_POS = 10;
const RU_SIMPLE_POS = 55;
const RU_CASH_POS = 310;
const RV_LABEL_POS = 3;
const RV_LABEL_WIDTH = 40;
const RV_WAGES_POS = 43;
const RV_TAX_POS = 58;
const RF_COUNT_POS = 8;

function sum(wages: readonly Efw2EmployeeWage[], fn: (w: Efw2EmployeeWage) => number): number {
  return wages.reduce((acc, w) => acc + fn(w), 0);
}

function zeroRtMoney(rec: string[]): void {
  for (const start of moneyFieldStarts('rt')) zeroMoney(rec, start, EFW2_W.money15);
}

/** RT Total Record. Positions 115-129 and 220-234 remain blank. */
export function buildRtRecord(wages: readonly Efw2EmployeeWage[]): string {
  const rec = blankRecord();
  zeroRtMoney(rec);
  putText(rec, 1, EFW2_W.id, 'RT');
  putDigits(rec, RT_COUNT_POS, EFW2_W.rtCount, String(wages.length));
  putCents(rec, RT_WAGES_POS, EFW2_W.money15, sum(wages, (w) => w.wagesCents));
  putCents(rec, RT_FIT_POS, EFW2_W.money15, sum(wages, (w) => w.fedWithheldCents));
  putCents(rec, RT_SS_WAGES_POS, EFW2_W.money15, sum(wages, (w) => w.ssWagesCents));
  putCents(rec, RT_SS_TAX_POS, EFW2_W.money15, sum(wages, (w) => w.ssTaxCents));
  putCents(rec, RT_MED_WAGES_POS, EFW2_W.money15, sum(wages, (w) => w.medicareWagesCents));
  putCents(rec, RT_MED_TAX_POS, EFW2_W.money15, sum(wages, (w) => w.medicareTaxCents));
  putCents(rec, RT_TIPS_POS, EFW2_W.money15, sum(wages, (w) => w.ssTipsCents ?? 0));
  putCents(rec, RT_DEP_POS, EFW2_W.money15, sum(wages, (w) => w.dependentCareCents ?? 0));
  putCents(rec, RT_D_POS, EFW2_W.money15, sum(wages, (w) => w.box12CodeDCents ?? 0));
  putCents(rec, RT_W_POS, EFW2_W.money15, sum(wages, (w) => w.box12CodeWCents ?? 0));
  putCents(rec, RT_DD_POS, EFW2_W.money15, sum(wages, (w) => w.box12CodeDdCents ?? 0));
  putCents(rec, RT_AA_POS, EFW2_W.money15, sum(wages, (w) => w.box12CodeAaCents ?? 0));
  putCents(rec, RT_BB_POS, EFW2_W.money15, sum(wages, (w) => w.box12CodeBbCents ?? 0));
  return finishRecord(rec);
}

const TY2026 = 2026;
const RU_TY2025_BLANK_FIRST = 205;
const RU_TY2025_BLANK_LAST = 339;

function skipRuZero(taxYear: TaxYear, start: number): boolean {
  return taxYear < TY2026 && start >= RU_TY2025_BLANK_FIRST && start <= RU_TY2025_BLANK_LAST;
}

function zeroRuMoney(rec: string[], taxYear: TaxYear): void {
  for (const start of moneyFieldStarts('ru')) {
    if (skipRuZero(taxYear, start)) continue;
    zeroMoney(rec, start, EFW2_W.money15);
  }
}

/** RU Total Optional Record. Positions 130-144 and 340-354 remain blank. */
export function buildRuRecord(optional: readonly Efw2EmployeeWage[], taxYear: TaxYear): string {
  const rec = blankRecord();
  zeroRuMoney(rec, taxYear);
  putText(rec, 1, EFW2_W.id, 'RU');
  putDigits(rec, RT_COUNT_POS, EFW2_W.rtCount, String(optional.length));
  putCents(rec, RU_TIPS_POS, EFW2_W.money15, sum(optional, (w) => w.allocatedTipsCents ?? 0));
  putCents(rec, RU_SIMPLE_POS, EFW2_W.money15, sum(optional, (w) => w.simpleIraCents ?? 0));
  if (taxYear >= TY2026) putCents(rec, RU_CASH_POS, EFW2_W.money15, sum(optional, (w) => w.cashTipsCents ?? 0));
  return finishRecord(rec);
}

/** RV State Total Record. */
export function buildRvRecord(stateWageCents: number, stateTaxCents: number): string {
  const rec = blankRecord();
  putText(rec, 1, EFW2_W.id, 'RV');
  putText(rec, RV_LABEL_POS, RV_LABEL_WIDTH, 'STATE TOTAL');
  putCents(rec, RV_WAGES_POS, EFW2_W.money15, stateWageCents);
  putCents(rec, RV_TAX_POS, EFW2_W.money15, stateTaxCents);
  return finishRecord(rec);
}

const LDR_RV_Q_WIDTH = 12;
const LDR_RV_Q_STARTS: readonly number[] = [3, 15, 27, 39];

/** Louisiana LDR LaWage RV Record: Q1-Q4 L-1 withholding in positions 3-50 (12 digits each, zero-filled). */
export function buildLdrRvRecord(quarterlyWithholdingCents: readonly [number, number, number, number]): string {
  const rec = blankRecord();
  putText(rec, 1, EFW2_W.id, 'RV');
  for (let i = 0; i < LDR_RV_Q_STARTS.length; i += 1) {
    putCents(rec, LDR_RV_Q_STARTS[i] ?? 3, LDR_RV_Q_WIDTH, quarterlyWithholdingCents[i] ?? 0);
  }
  return finishRecord(rec);
}
/** RF Final Record. Positions 3-7 and 17-512 remain blank. */
export function buildRfRecord(employeeCount: number): string {
  const rec = blankRecord();
  putText(rec, 1, EFW2_W.id, 'RF');
  putDigits(rec, RF_COUNT_POS, EFW2_W.rfCount, String(employeeCount));
  return finishRecord(rec);
}
