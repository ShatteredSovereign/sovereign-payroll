/**
 * Store-backed EFW2 (SSA / Louisiana LDR) and State UI (LAWATS / ICESA) file builders.
 * Enforces full 9-digit SSNs and entered employer/employee identity; never invents defaults.
 */
import { fail } from '../core/errors.ts';
import type { EmployeeRecord, PayRunResult } from '../engine/types.ts';
import type { PayrollStoreSnapshot } from '../remittance/types.ts';
import type { StateCode } from '../tax-tables/types.ts';
import { validateEfw2AccuWage } from './efw2-accuwage.ts';
import { generateEfw2File, type Efw2EmployeeWage, type Efw2RvMode } from './efw2.ts';
import {
  requireEfw2Employer, requireEmployeeAddress, requireStateUiAccount, requireSubmitterEmail,
} from './filing-identity.ts';
import { generateSutaCsv, generateIcesaFile, type IcesaEmployeeQuarter } from './icesa.ts';
import { generateLawatsCsvFile, generateLawatsTxtFile, type LawatsEmployeeQuarter } from './lawats.ts';
import { buildW2W3Workpaper } from './workpapers.ts';

/** Downloadable government filing file payload. */
export interface FilingFilePacket {
  readonly filename: string;
  readonly contentType: string;
  readonly body: string;
}

const SSN_9 = /^\d{9}$/;

function requireFullSsn(emp: EmployeeRecord | undefined, id: string, name: string): string {
  const raw = emp?.ssn?.replaceAll(/\D/g, '') ?? '';
  if (!SSN_9.test(raw)) {
    fail('INVALID_INPUT', 'Full 9-digit SSN is required for filing export (missing for ' + name + ' / ' + id + ').');
  }
  return raw;
}

function splitName(fullName: string): { firstName: string; lastName: string } {
  const parts = fullName.trim().split(/\s+/).filter((p) => p.length > 0);
  if (parts.length <= 1) return { firstName: parts[0] ?? '', lastName: parts[0] ?? '' };
  return { firstName: parts.slice(0, -1).join(' '), lastName: parts.at(-1) ?? '' };
}

function quarterlyStateTax(runs: readonly PayRunResult[]): [number, number, number, number] {
  const totals: [number, number, number, number] = [0, 0, 0, 0];
  for (const r of runs) {
    const month = Number(r.payDate.slice(5, 7));
    const qIdx = Math.floor((month - 1) / 3);
    if (qIdx >= 0 && qIdx <= 3) {
      for (const s of r.stubs) totals[qIdx] = (totals[qIdx] ?? 0) + s.taxes.stateIncomeTaxCents;
    }
  }
  return totals;
}

function efw2WagesFromStore(snap: PayrollStoreSnapshot): Efw2EmployeeWage[] {
  const byId = new Map(snap.employees.map((e) => [e.id, e] as const));
  const wp = buildW2W3Workpaper(snap.taxYear, snap.payRuns, snap.employees);
  return wp.w2s.map((w) => {
    const emp = byId.get(w.employeeId);
    const ssn = requireFullSsn(emp, w.employeeId, w.fullName);
    const address = requireEmployeeAddress(emp, w.fullName);
    const { firstName, lastName } = splitName(w.fullName);
    if (!emp?.stateCode) fail('INVALID_INPUT', `Employee Setup for ${w.fullName}: work state is required.`);
    return {
      ssn, firstName, lastName, ...address,
      wagesCents: w.box1WagesCents, fedWithheldCents: w.box2FedWithheldCents,
      ssWagesCents: w.box3SsWagesCents, ssTaxCents: w.box4SsTaxCents,
      medicareWagesCents: w.box5MedicareWagesCents, medicareTaxCents: w.box6MedicareTaxCents,
      stateCode: emp.stateCode,
      stateWagesCents: w.box16StateWagesCents, stateTaxCents: w.box17StateTaxCents,
    };
  });
}

/** Builds an SSA or Louisiana LDR LaWage EFW2 512-byte upload file from the payroll store. */
export function buildStoreEfw2Packet(snap: PayrollStoreSnapshot, mode: Efw2RvMode = 'ssa'): FilingFilePacket {
  const employer = requireEfw2Employer(snap);
  if (mode === 'la-ldr' && (snap.stateWithholdingAccountNumber ?? '').trim().length === 0) {
    fail('INVALID_INPUT', 'Fill in Company Setup: state withholding account number before creating this filing.');
  }
  const employees = efw2WagesFromStore(snap);
  const body = generateEfw2File({
    taxYear: snap.taxYear, employer, employees, rvMode: mode,
    ...(mode === 'la-ldr' ? { quarterlyStateWithholdingCents: quarterlyStateTax(snap.payRuns) } : {}),
  });
  const check = validateEfw2AccuWage(body);
  if (!check.ok) fail('CONSERVATION_VIOLATION', 'EFW2 AccuWage validation failed: ' + check.errors.join('; '));
  const suffix = mode === 'la-ldr' ? 'la-ldr' : 'ssa';
  return { filename: 'efw2-' + String(snap.taxYear) + '-' + suffix + '.txt', contentType: 'text/plain; charset=utf-8', body };
}

function quarterRuns(snap: PayrollStoreSnapshot, quarter: 1 | 2 | 3 | 4): readonly PayRunResult[] {
  return snap.payRuns.filter((r) => Math.ceil(Number(r.payDate.slice(5, 7)) / 3) === quarter);
}

interface QuarterAgg { ssn: string; firstName: string; lastName: string; gross: number; taxable: number; }

function aggregateQuarterEmployees(snap: PayrollStoreSnapshot, quarter: 1 | 2 | 3 | 4): QuarterAgg[] {
  const byId = new Map(snap.employees.map((e) => [e.id, e] as const));
  const agg = new Map<string, QuarterAgg>();
  for (const run of quarterRuns(snap, quarter)) {
    for (const s of run.stubs) {
      const emp = byId.get(s.employeeId);
      const ssn = requireFullSsn(emp, s.employeeId, s.fullName);
      const { firstName, lastName } = splitName(s.fullName);
      const prev = agg.get(s.employeeId) ?? { ssn, firstName, lastName, gross: 0, taxable: 0 };
      prev.gross += s.grossPayCents;
      prev.taxable += s.taxes.sutaTaxableWagesCents;
      agg.set(s.employeeId, prev);
    }
  }
  return [...agg.values()];
}

interface StateUiCtx {
  readonly snap: PayrollStoreSnapshot;
  readonly quarter: 1 | 2 | 3 | 4;
  readonly format: 'txt' | 'csv';
  readonly ein: string;
  readonly stateCode: StateCode;
  readonly rows: readonly QuarterAgg[];
  readonly account: string;
}

function buildLaStateUi(ctx: StateUiCtx): FilingFilePacket {
  const laEmployees: LawatsEmployeeQuarter[] = ctx.rows.map((r) => ({
    ssn: r.ssn, firstName: r.firstName, lastName: r.lastName, grossWagesCents: r.gross,
  }));
  const input = {
    taxYear: ctx.snap.taxYear, quarter: ctx.quarter, employerEin: ctx.ein,
    laAccountNumber: ctx.account, employerName: ctx.snap.companyName,
    submitterEmail: requireSubmitterEmail(ctx.snap), employees: laEmployees,
  };
  const body = ctx.format === 'csv' ? generateLawatsCsvFile(input) : generateLawatsTxtFile(input);
  const contentType = ctx.format === 'csv' ? 'text/csv; charset=utf-8' : 'text/plain; charset=utf-8';
  return { filename: 'lawats-' + String(ctx.snap.taxYear) + '-Q' + String(ctx.quarter) + '.' + ctx.format, contentType, body };
}

function buildGenericStateUi(ctx: StateUiCtx): FilingFilePacket {
  const icesaRows: IcesaEmployeeQuarter[] = ctx.rows.map((r) => ({
    ssn: r.ssn, firstName: r.firstName, lastName: r.lastName, grossWagesCents: r.gross, taxableWagesCents: r.taxable,
  }));
  const input = {
    taxYear: ctx.snap.taxYear, quarter: ctx.quarter, stateCode: ctx.stateCode, employerEin: ctx.ein,
    stateAccountNumber: ctx.account, employerName: ctx.snap.companyName, employees: icesaRows,
  };
  const body = ctx.format === 'csv' ? generateSutaCsv(input) : generateIcesaFile(input);
  const contentType = ctx.format === 'csv' ? 'text/csv; charset=utf-8' : 'text/plain; charset=utf-8';
  return { filename: 'suta-' + ctx.stateCode.toLowerCase() + '-' + String(ctx.snap.taxYear) + '-Q' + String(ctx.quarter) + '.' + ctx.format, contentType, body };
}

/** Builds a quarterly State UI wage upload file (LAWATS 512-byte/CSV for LA, ICESA/CSV for other states). */
export function buildStoreStateUiPacket(
  snap: PayrollStoreSnapshot,
  quarter: 1 | 2 | 3 | 4,
  format: 'txt' | 'csv' = 'txt',
  stateAccountNumber?: string,
): FilingFilePacket {
  const ein = (snap.ein ?? '').replaceAll(/\D/g, '');
  if (ein.length !== 9) fail('INVALID_INPUT', 'Fill in Company Setup: 9-digit EIN before generating a state wage file.');
  if (snap.stateCode === undefined) fail('INVALID_INPUT', 'Fill in Company Setup: state before generating a state wage file.');
  const account = requireStateUiAccount(snap, stateAccountNumber);
  const rows = aggregateQuarterEmployees(snap, quarter);
  const ctx: StateUiCtx = { snap, quarter, format, ein, stateCode: snap.stateCode, rows, account };
  return snap.stateCode === 'LA' ? buildLaStateUi(ctx) : buildGenericStateUi(ctx);
}
