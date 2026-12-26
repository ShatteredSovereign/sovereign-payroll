import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import {
  buildForm941Workpaper,
  buildPayRunAccrualJournal,
  calculatePayRun,
  generateEfw2File,
  generateIcesaFile,
  generateNachaFile,
  listSupportedStates,
} from '../dist/index.js';

const states = listSupportedStates();
const count = 1000;
const employees = Array.from({ length: count }, (_, i) => ({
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
const entries = employees.map((e) => ({
  employeeId: e.id,
  regularHours: 80,
  overtimeHours: 4,
  supplementalCents: 10_000,
}));

const t0 = performance.now();
const run = calculatePayRun({
  runId: 'STRESS-1000',
  taxYear: 2026,
  payDate: '2026-03-15',
  periodStart: '2026-03-01',
  periodEnd: '2026-03-14',
  employees,
  entries,
});
const journal = buildPayRunAccrualJournal(run);
const w941 = buildForm941Workpaper(2026, 1, [run]);
const efw2 = generateEfw2File({
  taxYear: 2026,
  employer: {
    ein: '12-3456789',
    legalName: 'Stress Corp',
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
const icesa = generateIcesaFile({
  taxYear: 2026,
  quarter: 1,
  stateCode: 'LA',
  employerEin: '12-3456789',
  stateAccountNumber: 'LA-1000',
  employerName: 'Stress Corp',
  employees: run.stubs.slice(0, 100).map((s, idx) => ({
    ssn: `12345${String(1000 + (idx % 9000))}`,
    lastName: `Emp${idx}`,
    firstName: 'Test',
    grossWagesCents: s.grossPayCents,
    taxableWagesCents: s.taxes.sutaTaxableWagesCents,
  })),
});
const nacha = generateNachaFile({
  originator: {
    immediateDestinationRouting: '065000090',
    immediateOriginId: '1234567890',
    immediateDestinationName: 'First Bank',
    companyName: 'Stress Corp',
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
const elapsedMs = Number((performance.now() - t0).toFixed(2));
const rssMb = Number((process.memoryUsage().rss / (1024 * 1024)).toFixed(1));

assert.equal(run.stubs.length, count);
assert.equal(journal.totalDebitsCents, journal.totalCreditsCents);
assert.equal(w941.line1EmployeeCount, count);
assert.ok(efw2.length > 512 * count);
assert.ok(icesa.length > 275 * 100);
assert.ok(nacha.length > 94 * count);

console.log(`Stress test passed: ${count} employees across 51 jurisdictions + GL + EFW2 + ICESA + NACHA in ${elapsedMs} ms (RSS ${rssMb} MB).`);
