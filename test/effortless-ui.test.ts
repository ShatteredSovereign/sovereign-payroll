import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  loadEntityProfile,
  loadPayrollStore,
  resolvePayrollDataDir,
  startPayrollUiServer,
} from '../src/index.ts';

function tempRoot(): string {
  return mkdtempSync(join(tmpdir(), 'spay-setup-ui-'));
}

function csrfFrom(html: string): string {
  const match = /name="csrf" value="([0-9a-f]+)"/.exec(html);
  assert.ok(match?.[1], 'csrf token missing');
  return match[1];
}

async function getHtml(url: string): Promise<string> {
  const res = await fetch(url);
  assert.equal(res.status, 200);
  return res.text();
}

async function postForm(url: string, path: string, fields: Record<string, string>, origin?: string): Promise<Response> {
  const body = new URLSearchParams(fields);
  return fetch(new URL(path, url), {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      origin: origin ?? new URL(url).origin,
    },
    body,
    redirect: 'manual',
  });
}

describe('interactive local payroll UI forms', () => {
  it('completes company, employee, contractor, preview, post, and export without leaking secrets', async () => {
    const root = tempRoot();
    const payrollDir = resolvePayrollDataDir(null, root);
    const server = await startPayrollUiServer({ payrollDataDir: payrollDir, workspaceRoot: root });
    try {
      const html = await getHtml(server.url);
      const csrf = csrfFrom(html);
      assert.ok(html.includes('Company Setup'));
      assert.ok(html.includes('Employee Setup'));
      assert.ok(html.includes('Contractor Setup'));
      assert.ok(html.includes('Run Payroll'));

      const company = await postForm(server.url, '/setup/company', {
        csrf, legalName: 'Bayou <Books>', dba: 'Bayou', ein: '123456789', entityType: 'llc',
        state: 'LA', parish: 'Orleans', address: '100 Main', industry: 'Services',
        fiscalYearEnd: '12-31', accountingBasis: 'cash', payFrequency: 'biweekly',
        defaultPayMethod: 'direct_deposit', bankRoutingNumber: '065000090',
        bankAccountNumber: '998877665544', bankAccountType: 'checking', nextCheckNumber: '1001',
        streetAddress: '100 Main', city: 'New Orleans', zipCode: '70112',
        contactName: 'Pat Books', contactEmail: 'payroll@example.com', ssaUserId: 'BSOUSER1',
        stateUiAccount: '1234567', stateWithholdingAccount: '7654321',
      });
      assert.equal(company.status, 303);
      const profile = loadEntityProfile(root);
      assert.equal(profile?.legalName, 'Bayou <Books>');
      const afterCompany = await getHtml(server.url);
      assert.ok(afterCompany.includes('Bayou &lt;Books&gt;'));
      assert.ok(!afterCompany.includes('123456789'));
      assert.ok(!afterCompany.includes('065000090'));
      assert.ok(!afterCompany.includes('998877665544'));
      assert.ok(afterCompany.includes('**-***6789') || afterCompany.includes('Leave blank to keep'));

      const employee = await postForm(server.url, '/setup/employee', {
        csrf, id: 'e1', fullName: 'Camus <Castille>', ssn: '123-45-6789', payType: 'hourly',
        rate: '25.00', payFrequency: 'biweekly', filingStatus: 'single', stateCode: 'LA',
        routingNumber: '065000090', accountNumber: '111122223333', accountType: 'checking',
        streetAddress: '12 Oak St', city: 'New Orleans', zipCode: '70112', w4Step4c: '5.00',
      });
      assert.equal(employee.status, 303);
      const afterEmp = await getHtml(server.url);
      assert.ok(afterEmp.includes('Camus &lt;Castille&gt;'));
      assert.ok(afterEmp.includes('***-**-6789'));
      assert.ok(!afterEmp.includes('123-45-6789'));
      assert.ok(!afterEmp.includes('123456789'));
      assert.ok(!afterEmp.includes('111122223333'));
      assert.ok(!/value="123456789"/.test(afterEmp));
      assert.ok(!/value="111122223333"/.test(afterEmp));

      const csv = await postForm(server.url, '/setup/employee/import', {
        csrf,
        csv: 'id,fullName,ssn,payType,rate,payFrequency,filingStatus,stateCode,routingNumber,accountNumber,accountType,streetAddress,city,zipCode\ne2,Salary Sue,219098765,salary,78000.00,biweekly,married,TX,065000090,444455556666,checking,9 Pine,Austin,78701\n',
      });
      assert.equal(csv.status, 303);

      const contractor = await postForm(server.url, '/setup/contractor', {
        csrf, id: 'c1', fullName: 'Vendor LLC', tin: '111223333', stateCode: 'LA',
      });
      assert.equal(contractor.status, 303);
      const afterCon = await getHtml(server.url);
      assert.ok(afterCon.includes('***-**-3333'));
      assert.ok(!afterCon.includes('111223333'));

      const preview = await postForm(server.url, '/payroll/preview', {
        csrf, runId: 'PR-UI-1', periodStart: '2026-01-01', periodEnd: '2026-01-14', payDate: '2026-01-16',
        hours_e1: '40', overtime_e1: '2', bonus_e1: '50.00',
      });
      assert.equal(preview.status, 200);
      const previewHtml = await preview.text();
      assert.ok(previewHtml.includes('Gross-to-net preview'));
      assert.ok(previewHtml.includes('Employer taxes'));

      const posted = await postForm(server.url, '/payroll/post', {
        csrf, runId: 'PR-UI-1', periodStart: '2026-01-01', periodEnd: '2026-01-14', payDate: '2026-01-16',
        hours_e1: '40', overtime_e1: '2', bonus_e1: '50.00',
      });
      assert.equal(posted.status, 303);
      const snap = loadPayrollStore(payrollDir);
      assert.equal(snap.payRuns.length, 1);
      assert.equal(snap.employees.length, 2);

      const stubs = await fetch(`${server.url}export/stubs?runId=PR-UI-1`);
      assert.equal(stubs.status, 200);
      const stubsBody = await stubs.text();
      assert.ok(stubsBody.includes('PR-UI-1'));
      assert.ok(!stubsBody.includes('123456789'));

      assert.equal((await fetch(`${server.url}export/941?quarter=1`)).status, 200);
      assert.equal((await fetch(`${server.url}export/w2`)).status, 200);
      const gl = await fetch(`${server.url}export/gl?runId=PR-UI-1`);
      assert.equal(gl.status, 200);
      assert.ok((await gl.text()).includes('sovereign.gl-journal.v1'));
      const nacha = await fetch(`${server.url}export/nacha?runId=PR-UI-1`);
      assert.equal(nacha.status, 200);
      assert.ok((await nacha.text()).includes('PPD'));
    } finally {
      await server.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('rejects hostile input, missing CSRF, cross-origin posts, and oversized bodies', async () => {
    const root = tempRoot();
    const payrollDir = resolvePayrollDataDir(null, root);
    const server = await startPayrollUiServer({ payrollDataDir: payrollDir, workspaceRoot: root });
    try {
      const csrf = csrfFrom(await getHtml(server.url));
      const noCsrf = await postForm(server.url, '/setup/employee', {
        id: 'e1', fullName: 'X', ssn: '123456789', payType: 'salary', rate: '1000',
        payFrequency: 'weekly', filingStatus: 'single', stateCode: 'LA',
      });
      assert.equal(noCsrf.status, 403);

      const cross = await postForm(server.url, '/setup/company', { csrf, legalName: 'X' }, 'http://evil.example');
      assert.equal(cross.status, 403);

      const xss = await postForm(server.url, '/setup/employee', {
        csrf, id: 'e1', fullName: '<script>alert(1)</script>', ssn: '123456789', payType: 'salary',
        rate: '1000.00', payFrequency: 'weekly', filingStatus: 'single', stateCode: 'LA',
      });
      assert.equal(xss.status, 303);
      const xssHtml = await getHtml(server.url);
      assert.ok(xssHtml.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
      assert.ok(!xssHtml.includes('<script>alert(1)</script>'));

      const badCsv = await postForm(server.url, '/setup/employee/import', { csrf, csv: 'nope' });
      assert.equal(badCsv.status, 400);

      const huge = await fetch(new URL('/setup/company', server.url), {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', origin: new URL(server.url).origin },
        body: `csrf=${csrf}&legalName=${'A'.repeat(300_000)}`,
      });
      assert.equal(huge.status, 400);

      const store = JSON.parse(await (await fetch(`${server.url}api/store`)).text()) as { employees: { fullName: string; ssn?: string }[] };
      assert.equal(store.employees[0]?.fullName, '<script>alert(1)</script>');
      assert.equal(store.employees[0]?.ssn, undefined);
      assert.equal(loadPayrollStore(payrollDir).employees.length, 1);
    } finally {
      await server.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('pre-fills company setup from an existing entity-profile.json', async () => {
    const root = tempRoot();
    const payrollDir = resolvePayrollDataDir(null, root);
    const { saveEntityProfile, parseEntityProfile, ENTITY_PROFILE_SCHEMA } = await import('../src/index.ts');
    saveEntityProfile(root, parseEntityProfile({
      schemaVersion: ENTITY_PROFILE_SCHEMA,
      legalName: 'Prefill Co',
      dba: 'Prefill',
      ein: '987654321',
      entityType: 's_corp',
      fiscalYearEnd: '06-30',
      accountingBasis: 'accrual',
      state: 'TX',
      parish: '',
      address: '9 Congress',
      industry: 'Retail',
      updatedAt: '2026-12-26T12:00:00.000Z',
    }));
    const server = await startPayrollUiServer({ payrollDataDir: payrollDir, workspaceRoot: root });
    try {
      const html = await getHtml(server.url);
      assert.ok(html.includes('value="Prefill Co"'));
      assert.ok(html.includes('value="TX"'));
      assert.ok(html.includes('value="06-30"'));
      assert.ok(!html.includes('987654321'));
      const disk = readFileSync(join(root, 'entity-profile.json'), 'utf8');
      assert.ok(disk.includes('sovereign.entity-profile.v1'));
    } finally {
      await server.close();
      rmSync(root, { recursive: true, force: true });
    }
  });
});
