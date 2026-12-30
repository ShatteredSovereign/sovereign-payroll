import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  build1099NecWorkpaper,
  buildEftps941Sheet,
  buildForm940Workpaper,
  buildForm941Workpaper,
  buildLouisianaLaTapSheet,
  buildStateSutaSheet,
  buildStateWithholdingSheet,
  buildW2W3Workpaper,
  calculateContractorBatch,
  calculatePayRun,
  generateEfw2File,
  generateIcesaFile,
  generateNachaFile,
  generateSutaCsv,
  PayrollError,
  type EmployeeRecord,
} from '../src/index.ts';

function splitCrlfRecords(text: string): string[] {
  assert.ok(text.endsWith('\r\n'));
  return text.slice(0, -2).split('\r\n');
}

describe('portal-ready filing packets (EFW2, ICESA, NACHA, 941/940/W-2/1099-NEC, EFTPS/LaTAP/50-state)', () => {
  const emp: EmployeeRecord = {
    id: 'emp-1',
    fullName: 'Tyler Tolbert',
    ssnLast4: '4321',
    payType: 'salary',
    rateCents: 10_400_000,
    payFrequency: 'biweekly',
    filingStatus: 'single',
    stateCode: 'LA',
  };
  const empCa: EmployeeRecord = {
    id: 'emp-2',
    fullName: 'Alex Rivera',
    ssnLast4: '8765',
    payType: 'salary',
    rateCents: 7_800_000,
    payFrequency: 'biweekly',
    filingStatus: 'single',
    stateCode: 'CA',
  };
  const run = calculatePayRun({
    runId: 'PR-Q1-1',
    taxYear: 2026,
    payDate: '2026-01-15',
    periodStart: '2026-01-01',
    periodEnd: '2026-01-14',
    employees: [emp, empCa],
    entries: [{ employeeId: 'emp-1' }, { employeeId: 'emp-2' }],
  });

  it('generates exact 512-byte SSA EFW2 records', () => {
    const employer = {
      ein: '12-3456789',
      legalName: 'Infinite Systems LLC',
      streetAddress: '100 Main St',
      city: 'Lake Charles',
      stateCode: 'LA',
      zipCode: '70601',
      contactName: 'Tyler Tolbert',
      contactEmail: 'payroll@infinitesystems.org',
    };
    const efw2 = generateEfw2File({
      taxYear: 2026,
      employer,
      employees: [
        {
          ssn: '123-45-6789',
          firstName: 'Tyler',
          lastName: 'Tolbert',
          wagesCents: 400_000,
          fedWithheldCents: 50_000,
          ssWagesCents: 400_000,
          ssTaxCents: 24_800,
          medicareWagesCents: 400_000,
          medicareTaxCents: 5_800,
        },
      ],
    });
    const lines = splitCrlfRecords(efw2);
    assert.equal(lines.length, 7);
    assert.deepEqual(lines.map((l) => l.slice(0, 2)), ['RA', 'RE', 'RW', 'RS', 'RT', 'RV', 'RF']);
    for (const l of lines) assert.equal(l.length, 512);
    assert.equal(lines[0]!.slice(37, 94).trim(), 'INFINITE SYSTEMS LLC');
    assert.equal(lines[0]!.slice(216, 273).trim(), 'INFINITE SYSTEMS LLC');
    assert.equal(lines[2]!.slice(187, 198), '00000400000');
    assert.notEqual(lines[2]!.slice(185, 196), '00000400000');
    assert.throws(() => generateEfw2File({ taxYear: 2026, employer, employees: [] }), PayrollError);
    assert.throws(
      () =>
        generateEfw2File({
          taxYear: 2026,
          employer: { ...employer, ein: '123' },
          employees: [
            {
              ssn: '123-45-6789',
              firstName: 'A',
              lastName: 'B',
              wagesCents: 100,
              fedWithheldCents: 0,
              ssWagesCents: 100,
              ssTaxCents: 6,
              medicareWagesCents: 100,
              medicareTaxCents: 1,
            },
          ],
        }),
      PayrollError,
    );
  });

  it('generates exact 275-byte ICESA fixed-width files and FM-016-safe SUTA CSV', () => {
    const input = {
      taxYear: 2026 as const,
      quarter: 1 as const,
      stateCode: 'LA' as const,
      employerEin: '12-3456789',
      stateAccountNumber: 'LA-998877',
      employerName: 'Infinite Systems LLC',
      employees: [
        { ssn: '123-45-6789', lastName: '=Evil', firstName: 'Tyler', grossWagesCents: 400_000, taxableWagesCents: 400_000 },
      ],
    };
    const icesa = generateIcesaFile(input);
    const lines = splitCrlfRecords(icesa);
    assert.equal(lines.length, 5);
    assert.deepEqual(lines.map((l) => l[0]), ['A', 'E', 'S', 'T', 'F']);
    for (const l of lines) assert.equal(l.length, 275);

    const csv = generateSutaCsv(input);
    assert.ok(csv.includes("'=Evil"));
    assert.throws(() => generateIcesaFile({ ...input, employees: [] }), PayrollError);
    assert.throws(() => generateIcesaFile({ ...input, employerEin: '123' }), PayrollError);
    assert.throws(
      () =>
        generateIcesaFile({
          ...input,
          employees: [{ ssn: 'bad', lastName: 'X', firstName: 'Y', grossWagesCents: 100, taxableWagesCents: 100 }],
        }),
      PayrollError,
    );
  });

  it('generates 94-char 10-line-blocked NACHA ACH PPD batch files', () => {
    const originator = {
      immediateDestinationRouting: '065000090',
      immediateOriginId: '1234567890',
      immediateDestinationName: 'First Federal Bank',
      companyName: 'Infinite Systems LLC',
      companyId: '1234567890',
      effectiveDateYymmdd: '260115',
    };
    const nacha = generateNachaFile({
      originator,
      entries: [
        {
          employeeId: 'emp-1',
          receiverName: 'Tyler Tolbert',
          routingNumber: '065000090',
          accountNumber: '0001234567',
          accountType: 'checking',
          amountCents: 310_000,
        },
        {
          employeeId: 'emp-2',
          receiverName: 'Alex Rivera',
          routingNumber: '121000358',
          accountNumber: '0007654321',
          accountType: 'savings',
          amountCents: 220_000,
        },
      ],
    });
    const lines = splitCrlfRecords(nacha);
    assert.equal(lines.length, 10);
    for (const l of lines) assert.equal(l.length, 94);
    assert.equal(lines[0]![0], '1');
    assert.equal(lines[1]![0], '5');
    assert.equal(lines[2]![0], '6');
    assert.equal(lines[4]![0], '8');
    assert.equal(lines[5]![0], '9');
    assert.throws(() => generateNachaFile({ originator, entries: [] }), PayrollError);
    assert.throws(
      () =>
        generateNachaFile({
          originator: { ...originator, immediateOriginId: '123' },
          entries: [
            {
              employeeId: 'e',
              receiverName: 'X',
              routingNumber: '065000090',
              accountNumber: '1',
              accountType: 'checking',
              amountCents: 100,
            },
          ],
        }),
      PayrollError,
    );
    assert.throws(
      () =>
        generateNachaFile({
          originator: { ...originator, immediateDestinationRouting: '123' },
          entries: [
            {
              employeeId: 'e',
              receiverName: 'X',
              routingNumber: '065000090',
              accountNumber: '1',
              accountType: 'checking',
              amountCents: 100,
            },
          ],
        }),
      PayrollError,
    );
  });

  it('builds Form 941, 940, W-2/W-3, 1099-NEC workpapers and EFTPS / LaTAP / 50-state Portal Entry Sheets', () => {
    const w941 = buildForm941Workpaper(2026, 1, [run]);
    assert.equal(w941.line1EmployeeCount, 0);
    assert.ok(w941.line6TotalTaxesCents > 0);

    const w940 = buildForm940Workpaper(2026, [run]);
    assert.equal(w940.part2Line3TotalPaymentsCents, run.totals.grossPayCents);

    const w3 = buildW2W3Workpaper(2026, [run, run]);
    assert.equal(w3.employeeCount, 2);
    assert.equal(w3.w3Box1TotalWagesCents, run.totals.grossPayCents * 2);

    const necBatch = calculateContractorBatch({
      batchId: 'b1',
      taxYear: 2026,
      payDate: '2026-03-01',
      contractors: [
        { id: 'c1', fullName: 'Big Vendor', tinLast4: '1111', stateCode: 'LA' },
        { id: 'c2', fullName: 'Small Vendor', tinLast4: '2222', stateCode: 'TX' },
      ],
      payments: [
        { contractorId: 'c1', amountCents: 100_000, description: 'Consulting' },
        { contractorId: 'c2', amountCents: 25_000, description: 'Minor' },
      ],
    });
    const necWp = build1099NecWorkpaper(2026, [necBatch]);
    assert.equal(necWp.totalReportedCents, 100_000);

    const eftps = buildEftps941Sheet(2026, 1, [run]);
    assert.equal(eftps.totalRemittanceCents, w941.line10TotalTaxesAfterAdjustmentsCents);
    assert.ok(eftps.zeroCustodyNotice.includes('never holds'));

    const laL1 = buildStateWithholdingSheet({ stateCode: 'LA', taxYear: 2026, quarter: 1, runs: [run] });
    assert.equal(laL1.portalName, 'Louisiana Taxpayer Access Point (LaTAP)');
    assert.ok(laL1.lines.some((line) => line.formatted.includes(',')));
    const laL3 = buildLouisianaLaTapSheet({ taxYear: 2026, filingType: 'L-3', runs: [run] });
    assert.equal(laL3.dueDate, '2027-02-01');

    const caWh = buildStateWithholdingSheet({ stateCode: 'CA', taxYear: 2026, quarter: 2, runs: [run] });
    assert.equal(caWh.jurisdiction, 'CA');
    const laSuta = buildStateSutaSheet({ stateCode: 'LA', taxYear: 2026, quarter: 1, runs: [run] });
    assert.equal(laSuta.portalUrl, 'https://www.louisianaworks.net/hire');
    const caSuta = buildStateSutaSheet({ stateCode: 'CA', taxYear: 2026, quarter: 4, runs: [run] });
    assert.equal(caSuta.dueDate, '2027-02-01');
  });
});
