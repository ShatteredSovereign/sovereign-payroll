import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { lockPayrollPeriod, PayrollError, resolvePayrollDataDir, startPayrollUiServer } from '../src/index.ts';
import { csrfTokensMatch, isSameOriginRequest } from '../src/ui/csrf.ts';
import { parseEmployeeCsv } from '../src/ui/csv-import.ts';
import { displayBank, displayEin, displaySsn, displayTin } from '../src/ui/form-fields.ts';
import { exportForm941, exportNacha, exportPayStubs } from '../src/ui/exports.ts';
import { parseContractorForm, parseDollarsToCents, parseEmployeeForm, parseOptionalBonusCents, parseOptionalHours } from '../src/ui/form-parse.ts';
import { parseFormBody } from '../src/ui/http-util.ts';
import { loopbackOrigin } from '../src/ui/loopback.ts';
import { openBrowserUrl } from '../src/ui/open-browser.ts';
import { postPayRunFromForm, previewPayRunFromForm } from '../src/ui/payroll-actions.ts';
import { handleUiPost } from '../src/ui/post-handlers.ts';
import { parseEntityProfile } from '../src/profile/validate.ts';
import { ENTITY_PROFILE_SCHEMA } from '../src/profile/types.ts';
import type { IncomingMessage } from 'node:http';

function form(entries: Record<string, string>): Map<string, string> {
  return new Map(Object.entries(entries));
}

describe('effortless setup branch coverage', () => {
  it('covers CSRF origin/referer parsing and token mismatch lengths', () => {
    const req = { headers: { origin: 'http://127.0.0.1:9' } } as unknown as IncomingMessage;
    assert.equal(isSameOriginRequest(req, 'http://127.0.0.1:9'), true);
    const ref = { headers: { referer: 'http://127.0.0.1:9/setup' } } as unknown as IncomingMessage;
    assert.equal(isSameOriginRequest(ref, 'http://127.0.0.1:9'), true);
    const badRef = { headers: { referer: 'not-a-url' } } as unknown as IncomingMessage;
    assert.equal(isSameOriginRequest(badRef, 'http://127.0.0.1:9'), false);
    const none = { headers: {} } as unknown as IncomingMessage;
    assert.equal(isSameOriginRequest(none, 'http://127.0.0.1:9'), false);
    const opaqueSame = { headers: { origin: 'null', 'sec-fetch-site': 'same-origin' } } as unknown as IncomingMessage;
    assert.equal(isSameOriginRequest(opaqueSame, 'http://127.0.0.1:9'), true);
    const opaqueCross = { headers: { origin: 'null', 'sec-fetch-site': 'cross-site' } } as unknown as IncomingMessage;
    assert.equal(isSameOriginRequest(opaqueCross, 'http://127.0.0.1:9'), false);
    const opaqueRef = { headers: { origin: 'null', referer: 'http://127.0.0.1:9/' } } as unknown as IncomingMessage;
    assert.equal(isSameOriginRequest(opaqueRef, 'http://127.0.0.1:9'), true);
    const evil = { headers: { origin: 'http://evil.example', 'sec-fetch-site': 'same-origin' } } as unknown as IncomingMessage;
    assert.equal(isSameOriginRequest(evil, 'http://127.0.0.1:9'), false);
    assert.equal(csrfTokensMatch('abc', undefined), false);
    assert.equal(csrfTokensMatch('abc', 'abcd'), false);
    assert.equal(csrfTokensMatch('abc', 'abc'), true);
    assert.equal(loopbackOrigin('::1', 9), 'http://[::1]:9');
  });

  it('covers form parsers, CSV quotes, and display masking fallbacks', () => {
    assert.equal(parseDollarsToCents('12.3', 'rate'), 1230);
    assert.throws(() => parseDollarsToCents('nope', 'rate'), PayrollError);
    assert.equal(parseOptionalHours('', 'h'), undefined);
    assert.equal(parseOptionalBonusCents('', 'b'), undefined);
    const emp = parseEmployeeForm(form({
      id: 'e1', fullName: 'Pat', ssn: '123456789', payType: 'salary', rate: '1000',
      payFrequency: 'weekly', filingStatus: 'single', stateCode: 'LA', w4Step2: 'on',
      w4Step3: '10', w4Step4a: '1', w4Step4b: '2', stateWithholding: '3',
      routingNumber: '065000090', accountNumber: '1234', accountType: 'savings',
    }), undefined);
    assert.equal(emp.w4Step2Checkbox, true);
    const kept = parseEmployeeForm(form({
      id: 'e1', fullName: 'Pat', ssn: '', payType: 'salary', rate: '1000',
      payFrequency: 'weekly', filingStatus: 'single', stateCode: 'LA',
    }), emp);
    assert.equal(kept.ssn, '123456789');
    assert.throws(() => parseEmployeeForm(form({
      id: 'e1', fullName: 'Pat', ssn: '12', payType: 'salary', rate: '1000',
      payFrequency: 'weekly', filingStatus: 'single', stateCode: 'LA',
    }), undefined), /SSN/);
    assert.throws(() => parseEmployeeForm(form({
      id: 'e1', fullName: 'Pat', ssn: '', payType: 'salary', rate: '1000',
      payFrequency: 'weekly', filingStatus: 'single', stateCode: 'LA',
    }), undefined), /SSN is required/);
    const contractor = parseContractorForm(form({ id: 'c1', fullName: 'Vend', tin: '111223333', stateCode: 'TX' }), undefined);
    const keptC = parseContractorForm(form({ id: 'c1', fullName: 'Vend', tin: '', stateCode: 'TX' }), contractor);
    assert.equal(keptC.tin, '111223333');
    assert.throws(() => parseContractorForm(form({ id: 'c1', fullName: 'Vend', tin: '1', stateCode: 'TX' }), undefined), /TIN/);
    assert.throws(() => parseContractorForm(form({ id: 'c1', fullName: 'Vend', tin: '', stateCode: 'TX' }), undefined), /TIN is required/);
    assert.throws(() => parseEmployeeForm(form({
      id: 'e1', fullName: 'Pat', ssn: '123456789', payType: 'salary', rate: '1000',
      payFrequency: 'weekly', filingStatus: 'single', stateCode: 'LA', routingNumber: '123',
    }), undefined), /Routing/);
    assert.throws(() => parseEmployeeForm(form({
      id: 'e1', fullName: 'Pat', ssn: '123456789', payType: 'salary', rate: '1000',
      payFrequency: 'weekly', filingStatus: 'single', stateCode: 'LA', accountType: 'crypto',
    }), undefined), /Account type/);

    const quoted = parseEmployeeCsv('id,fullName,ssn,payType,rate,payFrequency,filingStatus,stateCode\n"e9","Sue, Q",123456789,salary,10.00,weekly,single,LA\n');
    assert.equal(quoted[0]?.fullName, 'Sue, Q');
    const escaped = parseEmployeeCsv('id,fullName,ssn,payType,rate,payFrequency,filingStatus,stateCode\ne8,"Ann ""Ace""",123456789,salary,10.00,weekly,single,LA\n');
    assert.equal(escaped[0]?.fullName, 'Ann "Ace"');
    assert.throws(() => parseEmployeeCsv(''), /empty/);
    assert.throws(() => parseEmployeeCsv('id,fullName\n'), /header|column|needs/);
    assert.throws(() => parseEmployeeCsv('id,fullName,ssn,payType,rate,payFrequency,filingStatus,stateCode\n"oops'), /unclosed/);
    assert.equal(displaySsn(undefined, '1234'), '***-**-1234');
    assert.equal(displayTin(undefined, '9999'), '***-**-9999');
    assert.equal(displayEin(undefined), '');
    assert.equal(displayBank(undefined), '');
    const parsed = parseFormBody('a=1&a=2&__proto__=x&constructor=y');
    assert.equal(parsed.get('a'), '1');
    assert.equal(parsed.has('__proto__'), false);
  });

  it('covers payroll preview/post failures, exports, invalid profile flash, and UI post 404', async () => {
    const root = mkdtempSync(join(tmpdir(), 'spay-cov-'));
    try {
      const payrollDir = resolvePayrollDataDir(null, root);
      assert.throws(() => previewPayRunFromForm(payrollDir, form({}), {}), /employee/);
      const post = handleUiPost({
        path: '/nope', payrollDataDir: payrollDir, workspaceRoot: root, form: form({}), vault: {},
      });
      assert.equal(post.status, 404);
      assert.throws(() => exportPayStubs(payrollDir, 'missing', {}), /not found/);
      assert.throws(() => exportNacha(payrollDir, 'missing', {}), /not found|EIN|routing/);
      assert.equal(exportForm941(payrollDir, 1, {}, 'json').filename.includes('form-941'), true);

      writeFileSync(join(root, 'entity-profile.json'), JSON.stringify({ schemaVersion: 'bad' }));
      const server = await startPayrollUiServer({ payrollDataDir: payrollDir, workspaceRoot: root });
      try {
        const html = await (await fetch(server.url)).text();
        assert.ok(html.includes('schemaVersion') || html.includes('entity-profile'));
        const csrf = /name="csrf" value="([0-9a-f]+)"/.exec(html)?.[1] ?? '';
        const badExport = await fetch(`${server.url}export/941?quarter=9`);
        assert.equal(badExport.status, 400);
        const missing = await fetch(`${server.url}export/stubs?runId=nope`);
        assert.equal(missing.status, 400);
        const put = await fetch(server.url, { method: 'PUT' });
        assert.equal(put.status, 405);
        const unknownWrite = await fetch(`${server.url}setup/company`, {
          method: 'POST',
          headers: { origin: new URL(server.url).origin, 'content-type': 'application/x-www-form-urlencoded' },
          body: `csrf=${csrf}&legalName=X&entityType=llc&state=LA&payFrequency=weekly&defaultPayMethod=wire&accountingBasis=cash`,
        });
        assert.equal(unknownWrite.status, 400);
      } finally {
        await server.close();
      }

      assert.throws(() => parseEntityProfile({
        schemaVersion: ENTITY_PROFILE_SCHEMA, legalName: 'A\u0007B', entityType: 'llc', accountingBasis: 'cash',
      }), /invalid/);
      const sparse = parseEntityProfile({
        schemaVersion: ENTITY_PROFILE_SCHEMA, legalName: 'Solo', entityType: 'llc', accountingBasis: 'cash',
      });
      assert.equal(sparse.dba, '');
      assert.equal(sparse.fiscalYearEnd, '12-31');
      assert.equal(sparse.entityType, 'smllc');

      const throwing = (() => { throw new Error('spawn failed'); }) as unknown as typeof import('node:child_process').spawn;
      assert.equal(openBrowserUrl('http://127.0.0.1/', { env: { DISPLAY: ':0' }, platform: 'linux', spawnFn: throwing }), false);
      assert.equal(openBrowserUrl('http://127.0.0.1/', { env: { SOVEREIGN_NO_OPEN: '1', DISPLAY: ':0' }, platform: 'linux' }), false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('rejects hourly preview without hours and locked payroll posts', async () => {
    const root = mkdtempSync(join(tmpdir(), 'spay-cov-run-'));
    try {
      const payrollDir = resolvePayrollDataDir(null, root);
      const { upsertEmployee } = await import('../src/index.ts');
      upsertEmployee(payrollDir, {
        id: 'h1', fullName: 'Hourly', ssnLast4: '1111', payType: 'hourly', rateCents: 2000,
        payFrequency: 'weekly', filingStatus: 'single', stateCode: 'LA',
      }, { taxYear: 2026 });
      assert.throws(() => previewPayRunFromForm(payrollDir, form({
        runId: 'PR-H', periodStart: '2026-01-01', periodEnd: '2026-01-07', payDate: '2026-01-09',
      }), {}), /requires hours/);
      previewPayRunFromForm(payrollDir, form({
        runId: 'PR-H', periodStart: '2026-01-01', periodEnd: '2026-01-07', payDate: '2026-01-09', hours_h1: '8',
      }), {});
      lockPayrollPeriod(payrollDir, '2026-Q1');
      assert.throws(() => postPayRunFromForm(payrollDir, form({
        runId: 'PR-H', periodStart: '2026-01-01', periodEnd: '2026-01-07', payDate: '2026-01-09', hours_h1: '8',
      }), {}), /locked/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
