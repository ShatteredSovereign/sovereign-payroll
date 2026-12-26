import { performance } from 'node:perf_hooks';
import {
  buildForm941Workpaper,
  buildPayRunAccrualJournal,
  calculatePayRun,
  generateEfw2File,
  generateNachaFile,
  listSupportedStates,
} from '../dist/index.js';

const states = listSupportedStates();
const sizes = [100, 500, 1000];
const rows = [];

for (const n of sizes) {
  const employees = Array.from({ length: n }, (_, i) => ({
    id: `emp-${String(i + 1).padStart(4, '0')}`,
    fullName: `Employee ${i + 1}`,
    ssnLast4: String(1000 + (i % 9000)),
    payType: i % 2 === 0 ? 'salary' : 'hourly',
    rateCents: i % 2 === 0 ? 9_100_000 : 4_500,
    payFrequency: 'biweekly',
    filingStatus: i % 3 === 0 ? 'married' : 'single',
    stateCode: states[i % states.length].code,
    preTax401kCents: 15_000,
  }));
  const entries = employees.map((e) => ({ employeeId: e.id, regularHours: 80, overtimeHours: 4 }));
  const t0 = performance.now();
  const run = calculatePayRun({
    runId: `BENCH-${n}`,
    taxYear: 2026,
    payDate: '2026-03-15',
    periodStart: '2026-03-01',
    periodEnd: '2026-03-14',
    employees,
    entries,
  });
  buildPayRunAccrualJournal(run);
  buildForm941Workpaper(2026, 1, [run]);
  generateEfw2File({
    taxYear: 2026,
    employer: {
      ein: '12-3456789',
      legalName: 'Bench Corp',
      streetAddress: '1 Main St',
      city: 'Lake Charles',
      stateCode: 'LA',
      zipCode: '70601',
      contactName: 'Admin',
      contactEmail: 'admin@example.com',
    },
    employees: run.stubs.map((s, idx) => ({
      ssn: `12345${String(1000 + (idx % 9000))}`,
      firstName: 'Emp',
      lastName: String(idx + 1),
      wagesCents: s.grossPayCents - s.totalPreTaxCents,
      fedWithheldCents: s.taxes.federalIncomeTaxCents,
      ssWagesCents: s.taxes.ssTaxableWagesCents,
      ssTaxCents: s.taxes.employeeSsCents,
      medicareWagesCents: s.taxes.medicareTaxableWagesCents,
      medicareTaxCents: s.taxes.employeeMedicareCents,
    })),
  });
  generateNachaFile({
    originator: {
      immediateDestinationRouting: '065000090',
      immediateOriginId: '1234567890',
      immediateDestinationName: 'First Bank',
      companyName: 'Bench Corp',
      companyId: '1234567890',
      effectiveDateYymmdd: '260315',
    },
    entries: run.stubs.map((s) => ({
      employeeId: s.employeeId,
      receiverName: s.fullName,
      routingNumber: '065000090',
      accountNumber: '0001234567',
      accountType: 'checking',
      amountCents: s.netPayCents,
    })),
  });
  const ms = Number((performance.now() - t0).toFixed(2));
  const perSec = Math.round((n / ms) * 1000);
  rows.push({ employees: n, elapsedMs: ms, throughputEmpPerSec: perSec });
}

console.log(JSON.stringify({ node: process.version, results: rows }, null, 2));
