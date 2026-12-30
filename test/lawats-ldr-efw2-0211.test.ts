import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { runCli } from '../src/cli/main.ts';
import { calculatePayRun } from '../src/engine/calculator.ts';
import { validateEfw2AccuWage } from '../src/filings/efw2-accuwage.ts';
import { generateEfw2File } from '../src/filings/efw2.ts';
import { generateLawatsCsvFile, generateLawatsTxtFile, roundCentsToWholeDollars } from '../src/filings/lawats.ts';
import { buildStoreEfw2Packet, buildStoreStateUiPacket } from '../src/filings/store-exports.ts';
import { resolvePayrollDataDir } from '../src/contract/manifest.ts';
import { loadPayrollStore, savePayrollStore } from '../src/remittance/store.ts';
import type { ServerResponse } from 'node:http';
import { handleExportGet } from '../src/ui/export-route.ts';
import { exportEfw2, exportStateUi } from '../src/ui/exports.ts';
import type { EmployeeRecord } from '../src/engine/types.ts';
import { parseEmployeeForm } from '../src/ui/form-parse.ts';
import { usd } from '../src/ui/panels.ts';
import { renderPayrollDashboardHtml } from '../src/ui/render.ts';

describe('0.2.11 LAWATS 512-byte TXT/CSV, LDR RV, AccuWage, UI polish & CPA demo scenarios', () => {
  it('generates exact 512-byte CRLF LAWATS TXT and template CSV with full SSNs and whole-dollar rounding', () => {
    assert.equal(roundCentsToWholeDollars(108_149), 1081);
    assert.equal(roundCentsToWholeDollars(108_150), 1082);
    const txt = generateLawatsTxtFile({
      taxYear: 2026, quarter: 1, employerEin: '72-1234567', laAccountNumber: '1234567',
      employerName: 'Bayou Timber Supply LLC', submitterEmail: 'cpa@bayou.example',
      employees: [{ ssn: '123-45-6789', firstName: 'Catherine', lastName: 'Dupuis', grossWagesCents: 108_150 }],
    });
    assert.ok(txt.endsWith('\r\n'));
    const recs = txt.slice(0, -2).split('\r\n');
    assert.equal(recs.length, 4);
    for (const r of recs) assert.equal(r.length, 512);
    assert.equal(recs[0]?.slice(0, 2), 'RA');
    assert.equal(recs[1]?.slice(0, 2), 'RE');
    assert.equal(recs[1]?.slice(7, 16), '721234567');
    assert.equal(recs[2]?.slice(0, 4), 'RS22');
    assert.equal(recs[2]?.slice(9, 18), '123456789');
    assert.equal(recs[2]?.slice(196, 202), '032026');
    assert.equal(recs[2]?.slice(202, 213), '00000108200');
    assert.equal(recs[2]?.slice(356, 359), '111');
    assert.equal(recs[3]?.slice(0, 2), 'RF');
    const csv = generateLawatsCsvFile({
      taxYear: 2026, quarter: 1, employerEin: '72-1234567', laAccountNumber: '1234567',
      employerName: 'Bayou Timber Supply LLC', submitterEmail: 'cpa@bayou.example',
      employees: [{ ssn: '123-45-6789', firstName: 'Catherine', lastName: 'Dupuis', grossWagesCents: 108_150 }],
    });
    assert.ok(csv.includes('1234567,123456789,DUPUIS,CATHERINE,,1082,1,1,1'));
    assert.throws(() => generateLawatsTxtFile({
      taxYear: 2026, quarter: 1, employerEin: '72-1234567', laAccountNumber: '1234567',
      employerName: 'Bayou Timber Supply LLC', submitterEmail: 'cpa@bayou.example',
      employees: [{ ssn: '6789', firstName: 'Catherine', lastName: 'Dupuis', grossWagesCents: 108_150 }],
    }), /9 digits/);
  });

  it('emits state-specific LDR RV with Q1-Q4 L-1 withholding in positions 3-50 and passes AccuWage', () => {
    const efw2 = generateEfw2File({
      taxYear: 2026, rvMode: 'la-ldr', quarterlyStateWithholdingCents: [100_00, 200_00, 300_00, 400_00],
      employer: { ein: '721234567', legalName: 'Bayou Timber Supply LLC', streetAddress: '100 Main St', city: 'Lake Charles', stateCode: 'LA', zipCode: '70601', contactName: 'Catherine', contactEmail: 'cpa@bayou.example' },
      employees: [{ ssn: '123456789', firstName: 'Marcus', lastName: 'Guidry', wagesCents: 6_000_000, fedWithheldCents: 500_000, ssWagesCents: 6_000_000, ssTaxCents: 372_000, medicareWagesCents: 6_000_000, medicareTaxCents: 87_000, stateCode: 'LA', stateWagesCents: 6_000_000, stateTaxCents: 100_000 }],
    });
    const accu = validateEfw2AccuWage(efw2);
    assert.equal(accu.ok, true, accu.errors.join('; '));
    const rv = efw2.slice(0, -2).split('\r\n').find((r) => r.startsWith('RV'));
    assert.ok(rv !== undefined && rv.length === 512);
    assert.equal(rv.slice(2, 14), '000000010000');
    assert.equal(rv.slice(14, 26), '000000020000');
    assert.equal(rv.slice(26, 38), '000000030000');
    assert.equal(rv.slice(38, 50), '000000040000');
    const noRv = generateEfw2File({
      taxYear: 2026, rvMode: 'none',
      employer: { ein: '721234567', legalName: 'Bayou Timber Supply LLC', streetAddress: '100 Main St', city: 'Lake Charles', stateCode: 'LA', zipCode: '70601', contactName: 'Catherine', contactEmail: 'cpa@bayou.example' },
      employees: [{ ssn: '123456789', firstName: 'Marcus', lastName: 'Guidry', wagesCents: 100_000, fedWithheldCents: 10_000, ssWagesCents: 100_000, ssTaxCents: 6_200, medicareWagesCents: 100_000, medicareTaxCents: 1_450 }],
    });
    assert.equal(noRv.slice(0, -2).split('\r\n').some((r) => r.startsWith('RV')), false);
    const bad = validateEfw2AccuWage('XXshort');
    assert.equal(bad.ok, false);
  });

  it('enforces full SSN for store exports and supports spay efw2 / suta CLI and UI polish', async () => {
    assert.equal(usd(1898000), '$18,980.00');
    assert.equal(usd(-123456), '-$1,234.56');
    assert.ok(renderPayrollDashboardHtml(loadPayrollStore(mkdtempSync(join(tmpdir(), 'spay-css-')))).includes('top:72px;bottom:auto'));
    const form = new Map([['id', 'E1'], ['fullName', 'Catherine Dupuis'], ['ssn', '123-45-6789'], ['payType', 'salary'], ['rate', '72000'], ['payFrequency', 'monthly'], ['filingStatus', 'married'], ['stateCode', 'LA'], ['sCorpHealthAnnual', '7800'], ['streetAddress', '10 River Rd'], ['city', 'Baton Rouge'], ['zipCode', '70801']]);
    const parsed = parseEmployeeForm(form, undefined);
    assert.equal(parsed.isGreaterThan2PercentShareholder, true);
    assert.equal(parsed.sCorpHealthInsuranceAnnualCents, 780_000);
    assert.equal(parsed.ssn, '123456789');
    assert.equal(parsed.ssnLast4, '6789');
    const baseDir = mkdtempSync(join(tmpdir(), 'spay-0211-'));
      const dir = resolvePayrollDataDir(null, baseDir);
    try {
      const run = calculatePayRun({ runId: '2026-01', taxYear: 2026, periodStart: '2026-01-01', periodEnd: '2026-01-31', payDate: '2026-01-31', employees: [parsed], entries: [{ employeeId: 'E1' }] });
      const snap = { ...loadPayrollStore(dir, { companyName: 'Bayou Timber Supply LLC', taxYear: 2026 }), ein: '72-1234567', stateCode: 'LA' as const, streetAddress: '10 River Rd', city: 'Baton Rouge', zipCode: '70801', contactName: 'Catherine Dupuis', contactEmail: 'cpa@bayou.example', ssaUserId: 'BSOUSER1', stateUiAccountNumber: '1234567', stateWithholdingAccountNumber: '7654321', employees: [parsed], payRuns: [run] };
      savePayrollStore(dir, snap);
      const html = renderPayrollDashboardHtml(snap);
      assert.ok(html.includes('Bayou Timber Supply LLC · Tax Year 2026</span>'));
      assert.ok(html.includes('/export/efw2?mode=la-ldr'));
      assert.ok(html.includes('/export/suta?quarter=1&amp;format=txt'));
      assert.ok(html.includes('sCorpHealthAnnual'));
      const efw2Pkt = buildStoreEfw2Packet(snap, 'la-ldr');
      assert.equal(validateEfw2AccuWage(efw2Pkt.body).ok, true);
      const laTxt = buildStoreStateUiPacket(snap, 1, 'txt', '1234567');
      assert.equal(laTxt.filename, 'lawats-2026-Q1.txt');
      const outFile = join(dir, 'efw2.txt');
      const logs: string[] = [];
      const io = { stdout: (t: string) => logs.push(t), stderr: (t: string) => logs.push(t), facts: { stdoutIsTty: false, stdinIsTty: false, argv: [], env: {} }, isStderrTty: false };
      const code1 = await runCli(['efw2', '--dir', baseDir, '--mode', 'la-ldr', '--out', outFile], io);
      assert.equal(code1, 0);
      assert.equal(validateEfw2AccuWage(readFileSync(outFile, 'utf8')).ok, true);
      const code2 = await runCli(['suta', '--dir', baseDir, '--quarter', '1', '--format', 'csv', '--state-account', '1234567'], io);
      assert.equal(code2, 0);
      assert.ok(logs.at(-1)?.includes('123456789'));
      const withoutSsn = { ...parsed }; delete (withoutSsn as { ssn?: string }).ssn;
      const noSsnSnap = { ...snap, employees: [withoutSsn] };
      assert.throws(() => buildStoreEfw2Packet(noSsnSnap, 'ssa'), /Full 9-digit SSN/);
      assert.throws(() => buildStoreStateUiPacket(noSsnSnap, 1, 'txt', '1234567'), /Full 9-digit SSN/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it('supports UI export helpers (EFW2 + LAWATS TXT/CSV) and matches CPA demo scenarios', () => {
    const baseDir = mkdtempSync(join(tmpdir(), 'spay-0211-uiexp-'));
    const dir = resolvePayrollDataDir(null, baseDir);
    const emp: EmployeeRecord = {
      id: 'e-cpa',
      fullName: 'Alex Morgan',
      ssnLast4: '6789',
      ssn: '439126789',
      payType: 'hourly',
      rateCents: 4500,
      payFrequency: 'biweekly',
      filingStatus: 'single',
      stateCode: 'LA',
      streetAddress: '10 River Rd', city: 'Baton Rouge', zipCode: '70801',
      preTax401kCents: 20000,
      preTaxSection125Cents: 15000,
      isGreaterThan2PercentShareholder: true,
      sCorpHealthInsuranceCents: 40000,
    };
    const run = calculatePayRun({
      runId: 'run-cpa-1',
      payDate: '2026-01-16',
      periodStart: '2026-01-01',
      periodEnd: '2026-01-14',
      taxYear: 2026,
      employees: [emp],
      entries: [{ employeeId: 'e-cpa', regularHours: 80, overtimeHours: 10, supplementalCents: 0 }],
    });
    const stub = run.stubs[0];
    assert.ok(stub);
    assert.equal(stub.grossPayCents, 427500);
    assert.equal(stub.sCorpHealthInsuranceCents, 40000);
    assert.equal(stub.preTax401kCents, 20000);
    assert.equal(stub.preTaxSection125Cents, 15000);

    const snap = loadPayrollStore(dir, { companyName: 'CPA Demo LLC', taxYear: 2026 });
    savePayrollStore(dir, { ...snap, ein: '72-1234567', stateCode: 'LA', streetAddress: '10 River Rd', city: 'Baton Rouge', zipCode: '70801', contactName: 'Alex Morgan', contactEmail: 'cpa@bayou.example', ssaUserId: 'BSOUSER1', stateUiAccountNumber: '1234567', stateWithholdingAccountNumber: '7654321', employees: [emp], payRuns: [run] });

    const efw2Ldr = exportEfw2(dir, 'la-ldr', {});
    assert.ok(efw2Ldr.filename.includes('la-ldr') && efw2Ldr.body.includes('RV'));
    const efw2Ssa = exportEfw2(dir, 'ssa', {});
    assert.ok(efw2Ssa.filename.includes('ssa') && efw2Ssa.body.includes('RF'));
    const sutaTxt = exportStateUi(dir, { quarter: 1, format: 'txt' }, {});
    assert.ok(sutaTxt.filename.endsWith('.txt') && sutaTxt.body.includes('439126789'));
    const sutaCsv = exportStateUi(dir, { quarter: 1, format: 'csv' }, {});
    assert.ok(sutaCsv.filename.endsWith('.csv') && sutaCsv.body.includes('439126789'));
    // Cover handleExportGet HTTP routes for /export/efw2 and /export/suta
    const makeRes = (): { status: number; body: string; res: ServerResponse } => {
      const box = { status: 0, body: '' };
      const res = {
        writeHead: (code: number) => { box.status = code; return res; },
        end: (chunk?: string) => { box.body = chunk ?? ''; return res; },
      } as unknown as ServerResponse;
      return { get status() { return box.status; }, get body() { return box.body; }, res };
    };
    const rEfw2 = makeRes();
    assert.equal(handleExportGet({ path: '/export/efw2', query: new URLSearchParams('mode=la-ldr'), payrollDataDir: dir, vault: {} }, rEfw2.res), true);
    assert.equal(rEfw2.status, 200);
    const rEfw2Ssa = makeRes();
    assert.equal(handleExportGet({ path: '/export/efw2', query: new URLSearchParams('mode=ssa'), payrollDataDir: dir, vault: {} }, rEfw2Ssa.res), true);
    assert.equal(rEfw2Ssa.status, 200);
    const rSutaTxt = makeRes();
    assert.equal(handleExportGet({ path: '/export/suta', query: new URLSearchParams('quarter=1&format=txt&account=1234567'), payrollDataDir: dir, vault: {} }, rSutaTxt.res), true);
    assert.equal(rSutaTxt.status, 200);
    const rSutaCsv = makeRes();
    assert.equal(handleExportGet({ path: '/export/suta', query: new URLSearchParams('quarter=1&format=csv'), payrollDataDir: dir, vault: {} }, rSutaCsv.res), true);
    assert.equal(rSutaCsv.status, 200);
  });
});
