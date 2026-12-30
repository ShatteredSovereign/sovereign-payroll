import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  buildForm940Workpaper,
  buildForm941Workpaper,
  calculatePayRun,
  type EmployeeRecord,
} from '../src/index.ts';
import { buildStoreEfw2Packet } from '../src/filings/store-exports.ts';
import { renderPrintable940, renderPrintable941 } from '../src/filings/printable-forms.ts';
import { loadPayrollStore } from '../src/remittance/store.ts';

function emp(partial: Partial<EmployeeRecord> & Pick<EmployeeRecord, 'id' | 'fullName'>): EmployeeRecord {
  return {
    ssnLast4: '1234', ssn: '219091234', payType: 'salary', rateCents: 18_200_000,
    payFrequency: 'biweekly', filingStatus: 'single', stateCode: 'LA',
    streetAddress: '12 Oak St', city: 'New Orleans', zipCode: '70112',
    ...partial,
  };
}

describe('IRS Form 941 and 940 lines from the official instructions', () => {
  it('fills Form 940 Part 5 when annual FUTA is over $500 and records 941 deposits', () => {
    const workers = Array.from({ length: 13 }, (_, i) => emp({
      id: `f${i}`, fullName: `Worker ${i}`, ssn: `21909${String(1000 + i).slice(-4)}`,
    }));
    const run = calculatePayRun({
      runId: 'Q1', taxYear: 2026, payDate: '2026-03-15', periodStart: '2026-03-01', periodEnd: '2026-03-14',
      employees: workers, entries: workers.map((e) => ({ employeeId: e.id })),
    });
    const f940 = buildForm940Workpaper(2026, [run]);
    assert.equal(f940.part5Required, true);
    assert.ok(f940.part2Line12TotalFutaCents > 50_000);
    assert.equal(
      f940.part5Line16aCents + f940.part5Line16bCents + f940.part5Line16cCents + f940.part5Line16dCents,
      f940.part2Line12TotalFutaCents,
    );
    const snap = {
      ...loadPayrollStore(mkdtempSync(join(tmpdir(), 'spay-940-')), { companyName: 'Bayou Sample LLC', taxYear: 2026 }),
      ein: '728419203', stateCode: 'LA' as const, streetAddress: '12 Oak St', city: 'New Orleans', zipCode: '70112',
      contactName: 'Pat', contactEmail: 'payroll@example.com', ssaUserId: 'BSOUSER1',
      employees: workers, payRuns: [run], remittances: [{
        id: 'r1', kind: 'FEDERAL_941' as const, jurisdiction: 'FEDERAL' as const, periodKey: '2026-Q1',
        portalName: 'EFTPS', confirmationNumber: 'ABC', filingDate: '2026-04-15', paidAmountCents: 10_000,
      }],
    };
    assert.ok(renderPrintable940(snap).includes('First quarter FUTA liability'));
    const paid = buildForm941Workpaper(2026, 1, [run], 10_000);
    assert.equal(paid.line13TotalDepositsCents, 10_000);
    assert.ok(paid.line14BalanceDueCents < paid.line12TotalAfterCreditsCents);
    assert.ok(renderPrintable941(snap, 1).includes('$100.00'));
    const over = buildForm941Workpaper(2026, 1, [run], paid.line12TotalAfterCreditsCents + 500);
    assert.equal(over.line15OverpaymentCents, 500);
    const later = calculatePayRun({
      runId: 'Q2', taxYear: 2026, payDate: '2026-04-16', periodStart: '2026-04-01', periodEnd: '2026-04-14',
      employees: [workers[0]!], entries: [{ employeeId: workers[0]!.id }],
    });
    assert.equal(buildForm941Workpaper(2026, 1, [run, later]).line16Month3LiabilityCents > 0, true);
    assert.throws(() => buildStoreEfw2Packet(snap, 'la-ldr'), /withholding account/);
  });
});
