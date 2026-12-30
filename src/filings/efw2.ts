/**
 * SSA EFW2 512-byte fixed-width flat file generator (RA, RE, RW, RO, RS, RT, RU, RV, RF)
 * for annual W-2 / W-3 electronic upload to SSA Business Services Online (BSO)
 * and conforming state portals. CPA REVIEW ITEM.
 */
import { fail } from '../core/errors.ts';
import type { TaxYear } from '../tax-tables/types.ts';
import { slicePos } from './efw2-layout.ts';
import {
  buildRaRecord, buildReRecord, buildRoRecord, buildRsRecord, buildRwRecord, needsRoRecord,
} from './efw2-records.ts';
import { buildLdrRvRecord, buildRfRecord, buildRtRecord, buildRuRecord, buildRvRecord } from './efw2-totals.ts';
import type { Efw2EmployeeWage, Efw2Employer } from './efw2-types.ts';

export type { Efw2EmployeeWage, Efw2Employer };

function withEmployerAccount(emp: Efw2EmployeeWage, employer: Efw2Employer): Efw2EmployeeWage {
  const withState = emp.stateCode === undefined || emp.stateCode.length === 0
    ? { ...emp, stateCode: employer.stateCode }
    : emp;
  if (withState.stateEmployerAccountNumber !== undefined) return withState;
  if (employer.stateEmployerAccountNumber === undefined) return withState;
  return { ...withState, stateEmployerAccountNumber: employer.stateEmployerAccountNumber };
}

function employeeBlock(emp: Efw2EmployeeWage, taxYear: TaxYear): string[] {
  const lines = [buildRwRecord(emp)];
  if (needsRoRecord(emp, taxYear)) lines.push(buildRoRecord(emp, taxYear));
  lines.push(buildRsRecord(emp, taxYear));
  return lines;
}

const RT_WAGES_START = 10;
const RT_WAGES_END = 24;
const RT_FIT_START = 25;
const RT_FIT_END = 39;
const RT_SS_START = 40;
const RT_SS_END = 54;
const RT_MED_START = 70;
const RT_MED_END = 84;
const RU_TIPS_START = 10;
const RU_TIPS_END = 24;
const RU_SIMPLE_START = 55;
const RU_SIMPLE_END = 69;
const RU_CASH_START = 310;
const RU_CASH_END = 324;

function sumField(rows: readonly Efw2EmployeeWage[], pick: (row: Efw2EmployeeWage) => number): number {
  return rows.reduce((acc, row) => acc + pick(row), 0);
}

function assertRtCrossFoot(rt: string, rw: readonly Efw2EmployeeWage[]): void {
  const wages = sumField(rw, (w) => w.wagesCents);
  const fit = sumField(rw, (w) => w.fedWithheldCents);
  const ss = sumField(rw, (w) => w.ssWagesCents);
  const med = sumField(rw, (w) => w.medicareWagesCents);
  if (Number(slicePos(rt, RT_WAGES_START, RT_WAGES_END)) !== wages || Number(slicePos(rt, RT_FIT_START, RT_FIT_END)) !== fit) {
    fail('CONSERVATION_VIOLATION', 'EFW2 RT totals do not cross-foot RW wage records.');
  }
  if (Number(slicePos(rt, RT_SS_START, RT_SS_END)) !== ss || Number(slicePos(rt, RT_MED_START, RT_MED_END)) !== med) {
    fail('CONSERVATION_VIOLATION', 'EFW2 RT FICA totals do not cross-foot RW wage records.');
  }
}

function assertRuTipsAndSimple(ru: string, optional: readonly Efw2EmployeeWage[]): void {
  const tips = sumField(optional, (w) => w.allocatedTipsCents ?? 0);
  const simple = sumField(optional, (w) => w.simpleIraCents ?? 0);
  if (Number(slicePos(ru, RU_TIPS_START, RU_TIPS_END)) !== tips || Number(slicePos(ru, RU_SIMPLE_START, RU_SIMPLE_END)) !== simple) {
    fail('CONSERVATION_VIOLATION', 'EFW2 RU totals do not cross-foot RO optional records.');
  }
}

const TY2026: TaxYear = 2026;

function assertRuCrossFoot(ru: string, optional: readonly Efw2EmployeeWage[]): void {
  assertRuTipsAndSimple(ru, optional);
  const cash = sumField(optional, (w) => w.cashTipsCents ?? 0);
  if (Number(slicePos(ru, RU_CASH_START, RU_CASH_END)) !== cash) {
    fail('CONSERVATION_VIOLATION', 'EFW2 RU cash-tip totals do not cross-foot RO optional records.');
  }
}

function assertRuForYear(ru: string, optional: readonly Efw2EmployeeWage[], taxYear: TaxYear): void {
  if (taxYear >= TY2026) assertRuCrossFoot(ru, optional);
  else assertRuTipsAndSimple(ru, optional);
}

function optionalRuRecord(optional: readonly Efw2EmployeeWage[], taxYear: TaxYear): string | undefined {
  if (optional.length === 0) return undefined;
  const ru = buildRuRecord(optional, taxYear);
  assertRuForYear(ru, optional, taxYear);
  return ru;
}

function stateTotals(employees: readonly Efw2EmployeeWage[]): { wages: number; tax: number } {
  return {
    wages: employees.reduce((a, w) => a + (w.stateWagesCents ?? w.wagesCents), 0),
    tax: employees.reduce((a, w) => a + (w.stateTaxCents ?? 0), 0),
  };
}

/** State-specific RV record mode for EFW2 generation. */
export type Efw2RvMode = 'ssa' | 'la-ldr' | 'none';

function buildStateRv(
  employees: readonly Efw2EmployeeWage[],
  rvMode: Efw2RvMode | undefined,
  quarterly: readonly [number, number, number, number] | undefined,
): string | undefined {
  const mode = rvMode ?? 'ssa';
  if (mode === 'none') return undefined;
  if (mode === 'la-ldr') return buildLdrRvRecord(quarterly ?? [0, 0, 0, 0]);
  const totals = stateTotals(employees);
  return buildRvRecord(totals.wages, totals.tax);
}

/** Generates a complete SSA EFW2 512-byte fixed-width flat file (CRLF delimited). */
export function generateEfw2File(options: {
  taxYear: TaxYear;
  employer: Efw2Employer;
  employees: readonly Efw2EmployeeWage[];
  rvMode?: Efw2RvMode;
  quarterlyStateWithholdingCents?: readonly [number, number, number, number];
}): string {
  if (options.employees.length === 0) fail('INVALID_INPUT', 'EFW2 generation requires at least one employee wage record.');
  const employees = options.employees.map((emp) => withEmployerAccount(emp, options.employer));
  const optional = employees.filter((emp) => needsRoRecord(emp, options.taxYear));
  const rt = buildRtRecord(employees);
  assertRtCrossFoot(rt, employees);
  const ru = optionalRuRecord(optional, options.taxYear);
  const rv = buildStateRv(employees, options.rvMode, options.quarterlyStateWithholdingCents);
  const lines = [
    buildRaRecord(options.employer),
    buildReRecord(options.employer, options.taxYear),
    ...employees.flatMap((emp) => employeeBlock(emp, options.taxYear)),
    rt,
    ...(ru !== undefined ? [ru] : []),
    ...(rv !== undefined ? [rv] : []),
    buildRfRecord(employees.length),
  ];
  return lines.join('\r\n') + '\r\n';
}
