/**
 * Local UI export packets: pay stubs, Form 941, W-2, NACHA, and GL journals.
 */
import { fail } from '../core/errors.ts';
import {
  buildEftpsRunDepositPacket,
  buildForm940Workpaper,
  buildForm941Workpaper,
  buildStoreEfw2Packet,
  buildStoreStateUiPacket,
  buildW2W3Workpaper,
  generateNachaFile,
  type Efw2RvMode,
  type NachaDepositEntry,
} from '../filings/index.ts';
import { renderPrintable940, renderPrintable941, renderPrintableW2W3 } from '../filings/printable-forms.ts';
import { requireFormEmployer } from '../filings/filing-identity.ts';
import { buildPayRunAccrualJournal } from '../remittance/gl-reconcile.ts';
import { loadPayrollStore } from '../remittance/store.ts';
import type { PayrollStoreSnapshot } from '../remittance/types.ts';
import type { VaultKeyOptions } from '../storage/vault-key.ts';

/** Download packet returned by local UI export builders. */
export interface ExportPacket {
  readonly filename: string;
  readonly contentType: string;
  readonly body: string;
}

function findRun(snap: PayrollStoreSnapshot, runId: string) {
  const run = snap.payRuns.find((r) => r.runId === runId);
  if (!run) fail('NOT_FOUND', `Pay run not found: ${runId}`);
  return run;
}

function jsonPacket(filename: string, value: unknown): ExportPacket {
  return { filename, contentType: 'application/json; charset=utf-8', body: JSON.stringify(value, null, 2) + '\n' };
}

/** Builds a pay-stub JSON packet for one recorded run. */
export function exportPayStubs(payrollDataDir: string, runId: string, vault: VaultKeyOptions): ExportPacket {
  const snap = loadPayrollStore(payrollDataDir, vault);
  const run = findRun(snap, runId);
  return jsonPacket(`pay-stubs-${run.runId}.json`, { companyName: snap.companyName, run });
}

function wantsJson(format: string | undefined): boolean {
  return format === 'json';
}

/** Builds a printable Form 941 packet, or JSON when requested. */
export function exportForm941(
  payrollDataDir: string,
  quarter: 1 | 2 | 3 | 4,
  vault: VaultKeyOptions,
  format?: string,
): ExportPacket {
  const snap = loadPayrollStore(payrollDataDir, vault);
  const runs = snap.payRuns.filter((r) => Math.ceil(Number(r.payDate.slice(5, 7)) / 3) === quarter);
  if (wantsJson(format)) {
    const deposits = snap.remittances
      .filter((r) => r.kind === 'FEDERAL_941' && r.periodKey === `${snap.taxYear}-Q${quarter}`)
      .reduce((sum, r) => sum + r.paidAmountCents, 0);
    return jsonPacket(`form-941-${snap.taxYear}-Q${quarter}.json`, buildForm941Workpaper(snap.taxYear, quarter, runs, deposits));
  }
  return {
    filename: `form-941-${snap.taxYear}-Q${quarter}.html`,
    contentType: 'text/html; charset=utf-8',
    body: renderPrintable941(snap, quarter),
  };
}

/** Builds a printable Form 940 packet, or JSON when requested. */
export function exportForm940(payrollDataDir: string, vault: VaultKeyOptions, format?: string): ExportPacket {
  const snap = loadPayrollStore(payrollDataDir, vault);
  if (wantsJson(format)) {
    const deposits = snap.remittances
      .filter((r) => r.kind === 'FEDERAL_940' && r.periodKey === String(snap.taxYear))
      .reduce((sum, r) => sum + r.paidAmountCents, 0);
    return jsonPacket(`form-940-${snap.taxYear}.json`, buildForm940Workpaper(snap.taxYear, snap.payRuns, { futaDepositedCents: deposits }));
  }
  requireFormEmployer(snap);
  return {
    filename: `form-940-${snap.taxYear}.html`,
    contentType: 'text/html; charset=utf-8',
    body: renderPrintable940(snap),
  };
}

/** Builds a printable W-2 / W-3 packet, or JSON when requested. */
export function exportW2(payrollDataDir: string, vault: VaultKeyOptions, format?: string): ExportPacket {
  const snap = loadPayrollStore(payrollDataDir, vault);
  if (wantsJson(format)) {
    return jsonPacket(`w2-${snap.taxYear}.json`, buildW2W3Workpaper(snap.taxYear, snap.payRuns, snap.employees));
  }
  return {
    filename: `w2-w3-${snap.taxYear}.html`,
    contentType: 'text/html; charset=utf-8',
    body: renderPrintableW2W3(snap),
  };
}

function nachaEntries(snap: PayrollStoreSnapshot, runId: string): NachaDepositEntry[] {
  const run = findRun(snap, runId);
  const byId = new Map(snap.employees.map((e) => [e.id, e]));
  return run.stubs.map((stub) => {
    const emp = byId.get(stub.employeeId);
    if (!emp?.routingNumber || !emp.accountNumber) {
      fail('INVALID_INPUT', `Employee ${stub.employeeId} is missing direct-deposit bank details.`);
    }
    return {
      employeeId: emp.id,
      receiverName: emp.fullName,
      routingNumber: emp.routingNumber,
      accountNumber: emp.accountNumber,
      accountType: emp.accountType ?? 'checking',
      amountCents: stub.netPayCents,
    };
  });
}

/** Builds a NACHA ACH packet for a recorded run. */
export function exportNacha(payrollDataDir: string, runId: string, vault: VaultKeyOptions): ExportPacket {
  const snap = loadPayrollStore(payrollDataDir, vault);
  if (!snap.bankRoutingNumber || !snap.ein) {
    fail('INVALID_INPUT', 'Company bank routing number and EIN are required for NACHA export.');
  }
  const run = findRun(snap, runId);
  const yymmdd = run.payDate.slice(2, 4) + run.payDate.slice(5, 7) + run.payDate.slice(8, 10);
  const body = generateNachaFile({
    originator: {
      immediateDestinationRouting: snap.bankRoutingNumber,
      immediateOriginId: snap.ein,
      immediateDestinationName: snap.companyName,
      companyName: snap.companyName,
      companyId: snap.ein,
      effectiveDateYymmdd: yymmdd,
    },
    entries: nachaEntries(snap, runId),
  });
  return { filename: `nacha-${run.runId}.ach`, contentType: 'text/plain; charset=utf-8', body };
}

/** Builds an EFTPS federal tax deposit packet for one recorded run. */
export function exportEftpsPacket(payrollDataDir: string, runId: string, vault: VaultKeyOptions): ExportPacket {
  const snap = loadPayrollStore(payrollDataDir, vault);
  findRun(snap, runId);
  return jsonPacket(`eftps-deposit-${runId}.json`, buildEftpsRunDepositPacket(snap.payRuns, runId));
}

/** Builds a sovereign.gl-journal.v1 accrual packet for sovereign-accounting. */
export function exportGlJournal(payrollDataDir: string, runId: string, vault: VaultKeyOptions): ExportPacket {
  const snap = loadPayrollStore(payrollDataDir, vault);
  const run = findRun(snap, runId);
  return jsonPacket(`gl-journal-${run.runId}.json`, buildPayRunAccrualJournal(run));
}

/** Builds an SSA or Louisiana LDR EFW2 512-byte upload file (requires full SSNs). */
export function exportEfw2(payrollDataDir: string, mode: Efw2RvMode, vault: VaultKeyOptions): ExportPacket {
  return buildStoreEfw2Packet(loadPayrollStore(payrollDataDir, vault), mode);
}

/** Options for exporting a quarterly State UI wage file. */
export interface StateUiExportOptions {
  readonly quarter: 1 | 2 | 3 | 4;
  readonly format: 'txt' | 'csv';
  readonly stateAccountNumber?: string;
}

/** Builds a quarterly State UI wage upload file (LAWATS for LA, ICESA for other states). */
export function exportStateUi(
  payrollDataDir: string,
  options: StateUiExportOptions,
  vault: VaultKeyOptions,
): ExportPacket {
  return buildStoreStateUiPacket(
    loadPayrollStore(payrollDataDir, vault),
    options.quarter,
    options.format,
    options.stateAccountNumber,
  );
}
