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
import { requireEfw2Employer, requireEmployeeAddress, requireSubmitterEmail } from '../src/filings/filing-identity.ts';
import { form941DueDate, isIrsNonBusinessDay, nextIrsBusinessDay } from '../src/filings/irs-calendar.ts';
import { buildStoreEfw2Packet } from '../src/filings/store-exports.ts';
import { renderPrintable940, renderPrintable941, renderPrintableW2W3 } from '../src/filings/printable-forms.ts';
import { loadPayrollStore } from '../src/remittance/store.ts';
import { lstatOrNull, resolveExternalKeyLocation } from '../src/storage/vault-key-location.ts';
import { writeFileSync } from 'node:fs';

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

  it('covers Additional Medicare, February liability, deposits, and key-path branches', () => {
    const high = emp({
      id: 'hi', fullName: 'High Earner', ssn: '219091111', rateCents: 26_000_000,
      ytd: {
        grossCents: 20_000_000, ssWagesCents: 18_450_000, medicareWagesCents: 20_000_000,
        futaWagesCents: 700_000, sutaWagesCents: 770_000,
      },
    });
    const feb = calculatePayRun({
      runId: 'FEB', taxYear: 2026, payDate: '2026-02-13', periodStart: '2026-02-01', periodEnd: '2026-02-14',
      employees: [high], entries: [{ employeeId: 'hi' }],
    });
    const w941 = buildForm941Workpaper(2026, 1, [feb]);
    assert.ok(feb.stubs[0]!.taxes.additionalMedicareCents > 0);
    assert.ok(w941.line5dAdditionalMedicareWagesCents > 0);
    assert.ok(w941.line16Month2LiabilityCents > 0);
    const snap = {
      ...loadPayrollStore(mkdtempSync(join(tmpdir(), 'spay-med-')), { companyName: 'Bayou Sample LLC', taxYear: 2026 }),
      ein: '728419203', stateCode: 'LA' as const, streetAddress: '12 Oak St', city: 'New Orleans', zipCode: '70112',
      employees: [high], payRuns: [feb], remittances: [
        {
          id: 'd1', kind: 'FEDERAL_941' as const, jurisdiction: 'FEDERAL' as const, periodKey: '2026-Q1',
          portalName: 'EFTPS', confirmationNumber: 'DEP1', filingDate: '2026-03-15',
          paidAmountCents: w941.line12TotalAfterCreditsCents + 250,
        },
        {
          id: 'd2', kind: 'FEDERAL_940' as const, jurisdiction: 'FEDERAL' as const, periodKey: '2026',
          portalName: 'EFTPS', confirmationNumber: 'DEP2', filingDate: '2026-04-15', paidAmountCents: 100,
        },
      ],
    };
    const html941 = renderPrintable941(snap, 1);
    assert.ok(html941.includes('Overpayment'));
    assert.ok(renderPrintable940(snap).includes('FUTA tax deposited for the year'));
    const missing = join(tmpdir(), 'spay-missing-key-path-does-not-exist');
    assert.equal(lstatOrNull(missing), null);
    const present = join(mkdtempSync(join(tmpdir(), 'spay-key-')), 'note.txt');
    writeFileSync(present, 'ok');
    assert.equal(lstatOrNull(present)?.isFile(), true);
    const dataDir = mkdtempSync(join(tmpdir(), 'spay-data-'));
    const linuxDir = resolveExternalKeyLocation(dataDir, {}, { XDG_CONFIG_HOME: join(dataDir, '..', 'xdg-keys') });
    const winDir = resolveExternalKeyLocation(dataDir, {}, { LOCALAPPDATA: join(dataDir, '..', 'local-keys') });
    assert.ok(linuxDir.keyDir.length > 0);
    assert.ok(winDir.keyDir.length > 0);
    const empty = buildForm941Workpaper(2026, 2, [], -25);
    assert.equal(empty.line4NoSsMedicareWages, true);
    assert.equal(empty.line13TotalDepositsCents, 0);
    const phoneSnap = {
      ...snap,
      contactName: 'Pat Sample',
      contactEmail: 'payroll@example.com',
      ssaUserId: 'BSOUSER1',
      contactPhone: '5045550100',
      stateWithholdingAccountNumber: '7654321',
    };
    const employer = requireEfw2Employer(phoneSnap);
    assert.equal(employer.contactPhone, '5045550100');
    assert.equal(employer.stateEmployerAccountNumber, '7654321');
    assert.throws(() => requireSubmitterEmail({ ...phoneSnap, contactEmail: '' }), /contact email/);
    const noSs = {
      ...phoneSnap,
      payRuns: [],
      employees: [],
    };
    assert.ok(renderPrintable941(noSs, 1).includes('>Yes</td>'));
    assert.ok(renderPrintableW2W3(phoneSnap).includes('High Earner'));
    assert.equal(isIrsNonBusinessDay('2026-04-30'), false);
    assert.equal(isIrsNonBusinessDay('2026-05-02'), true);
    assert.equal(isIrsNonBusinessDay('2026-07-03'), true);
    assert.equal(nextIrsBusinessDay('2026-05-02'), '2026-05-04');
    assert.equal(nextIrsBusinessDay('2026-07-03'), '2026-07-06');
    assert.throws(() => requireEmployeeAddress({ ...high, zipCode: '' }, 'High Earner'), /ZIP/);
    assert.equal(form941DueDate(2026, 2), '2026-07-31');
    assert.equal(form941DueDate(2026, 3), '2026-11-02');
    assert.equal(form941DueDate(2026, 4), '2027-02-01');
    assert.throws(() => requireEmployeeAddress({ ...high, city: '' }, 'High Earner'), /city/);
    assert.throws(() => requireEfw2Employer({ ...phoneSnap, ein: '123' }), /EIN/);
  });
});
