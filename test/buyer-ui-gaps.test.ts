import assert from 'node:assert/strict';
import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  buildEftpsRunDepositPacket,
  calculatePayRun,
  EMBEDDED_LICENSE_PUBLIC_KEY,
  loadPayrollStore,
  monthlyDepositDueDate,
  nextCalendarDay,
  recordPayRun,
  renderPayrollDashboardHtml,
  resolvePayrollDataDir,
  startPayrollUiServer,
  upsertEmployee,
  type EmployeeRecord,
} from '../src/index.ts';
import { renderLicenseForm } from '../src/ui/license-form.ts';
import type { RegistryFetcher } from '../src/support/check-update.ts';

const pair = generateKeyPairSync('ed25519');
const PUBLIC_RAW = String(pair.publicKey.export({ format: 'jwk' }).x);

function b64u(value: string | Buffer): string {
  return Buffer.from(value).toString('base64url');
}

function makeKey(payload: Record<string, unknown>, privateKey: KeyObject = pair.privateKey): string {
  const body = `SOV1.${b64u(JSON.stringify(payload))}`;
  return `${body}.${sign(null, Buffer.from(body, 'ascii'), privateKey).toString('base64url')}`;
}

const BASE = {
  licenseId: 'lic_payroll_ui',
  accountEmail: 'buyer@example.com',
  productSku: 'sovereign-payroll',
  tier: 'standard',
  seats: 1,
  issuedAt: 1_766_707_200,
  expiresAt: null,
  kind: 'paid',
  note: 'offline fixture',
  license_type: 'perpetual_snapshot',
  entitled_through: '2027-12-26',
  snapshot_branch: '0.1',
};

function employee(id: string, name: string): EmployeeRecord {
  return {
    id, fullName: name, ssnLast4: '4321', payType: 'salary', rateCents: 7_800_000,
    payFrequency: 'biweekly', filingStatus: 'single', stateCode: 'LA',
  };
}

function populatedDir(): string {
  const root = mkdtempSync(join(tmpdir(), 'spay-buyer-ui-'));
  const dir = resolvePayrollDataDir(null, root);
  const emp = employee('e1', 'Camus Castille');
  upsertEmployee(dir, emp, { companyName: 'Bayou LLC', taxYear: 2026 });
  const run = calculatePayRun({
    runId: 'PR-Q1', taxYear: 2026, payDate: '2026-02-13', periodStart: '2026-02-01', periodEnd: '2026-02-12',
    employees: [emp], entries: [{ employeeId: 'e1' }],
  });
  recordPayRun(dir, run, '2026-Q1');
  return dir;
}

function csrfFrom(html: string): string {
  const match = /name="csrf" value="([0-9a-f]+)"/.exec(html);
  assert.ok(match?.[1], 'csrf token missing');
  return match[1];
}

async function postForm(url: string, path: string, fields: Record<string, string>): Promise<Response> {
  return fetch(new URL(path, url), {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin: new URL(url).origin },
    body: new URLSearchParams(fields),
    redirect: 'manual',
  });
}

describe('buyer UI gaps: License & Updates and EFTPS deposit packet', () => {
  it('renders License & Updates and the EFTPS packet on the dashboard HTML', () => {
    const dir = populatedDir();
    try {
      const html = renderPayrollDashboardHtml(loadPayrollStore(dir));
      for (const needle of [
        'License &amp; Updates', 'id="license-updates"', 'Licensed modules', 'Updates window',
        'Checked on this computer', 'Check for Updates', 'name="licenseKey"',
        'EFTPS Tax Deposit', 'id="eftps-deposit"', 'Federal Income Tax Withheld',
        'Employee + Employer Social Security', 'Employee + Employer Medicare',
        'Total EFTPS Deposit Amount', '94105', '94005', 'Download EFTPS Deposit Packet',
        'Print EFTPS Deposit Packet',
      ]) {
        assert.ok(html.includes(needle), needle);
      }
      assert.equal(html.includes(EMBEDDED_LICENSE_PUBLIC_KEY), false);
      const emptyRoot = mkdtempSync(join(tmpdir(), 'spay-buyer-empty-'));
      try {
        const empty = renderPayrollDashboardHtml(loadPayrollStore(resolvePayrollDataDir(null, emptyRoot)));
        assert.ok(empty.includes('Post a pay run to build the federal tax deposit packet'));
        assert.ok(empty.includes('License &amp; Updates'));
      } finally {
        rmSync(emptyRoot, { recursive: true, force: true });
      }
    } finally {
      rmSync(join(dir, '..'), { recursive: true, force: true });
    }
  });

  it('builds per-run EFTPS amounts, tax type codes, and deposit due dates', () => {
    const dir = populatedDir();
    try {
      const snap = loadPayrollStore(dir);
      const packet = buildEftpsRunDepositPacket(snap.payRuns, 'PR-Q1');
      const stub = snap.payRuns[0]?.stubs[0];
      assert.ok(stub);
      assert.equal(packet.federalIncomeTaxWithheldCents, stub.taxes.federalIncomeTaxCents);
      assert.equal(packet.socialSecurityBothSidesCents, stub.taxes.employeeSsCents + stub.taxes.employerSsCents);
      assert.equal(packet.medicareBothSidesCents, stub.taxes.employeeMedicareCents + stub.taxes.employerMedicareCents);
      assert.equal(packet.taxType941, '94105');
      assert.equal(packet.taxType940, '94005');
      assert.equal(packet.dueDate941, '2026-03-16');
      assert.equal(monthlyDepositDueDate('2026-12-20'), '2027-01-15');
      assert.equal(nextCalendarDay('2026-02-13'), '2026-02-14');
      assert.throws(() => buildEftpsRunDepositPacket(snap.payRuns, 'missing'));
      assert.throws(() => monthlyDepositDueDate('bad'));
      assert.throws(() => nextCalendarDay('bad'));
      const q2 = calculatePayRun({
        runId: 'PR-Q2', taxYear: 2026, payDate: '2026-05-15', periodStart: '2026-05-01', periodEnd: '2026-05-14',
        employees: [employee('e1', 'Camus Castille')], entries: [{ employeeId: 'e1' }],
      });
      const q3 = calculatePayRun({
        runId: 'PR-Q3', taxYear: 2026, payDate: '2026-08-14', periodStart: '2026-08-01', periodEnd: '2026-08-13',
        employees: [employee('e1', 'Camus Castille')], entries: [{ employeeId: 'e1' }],
      });
      const q4 = calculatePayRun({
        runId: 'PR-Q4', taxYear: 2026, payDate: '2026-11-13', periodStart: '2026-11-01', periodEnd: '2026-11-12',
        employees: [employee('e1', 'Camus Castille')], entries: [{ employeeId: 'e1' }],
      });
      const many = [snap.payRuns[0]!, q2, q3, q4];
      assert.equal(buildEftpsRunDepositPacket(many, 'PR-Q2').dueDate940.length > 0, true);
      const orphan = buildEftpsRunDepositPacket([q4], 'PR-Q4');
      assert.equal(orphan.taxType940, '94005');
      const crew = Array.from({ length: 30 }, (_, i) => employee(`f${String(i)}`, `Futa ${String(i)}`));
      const q2Futa = calculatePayRun({
        runId: 'PR-Q2F', taxYear: 2026, payDate: '2026-05-15', periodStart: '2026-05-01', periodEnd: '2026-05-14',
        employees: crew, entries: crew.map((e) => ({ employeeId: e.id })),
      });
      const q3Futa = calculatePayRun({
        runId: 'PR-Q3F', taxYear: 2026, payDate: '2026-08-14', periodStart: '2026-08-01', periodEnd: '2026-08-13',
        employees: crew, entries: crew.map((e) => ({ employeeId: e.id })),
      });
      const q4Futa = calculatePayRun({
        runId: 'PR-Q4F', taxYear: 2026, payDate: '2026-11-13', periodStart: '2026-11-01', periodEnd: '2026-11-12',
        employees: crew, entries: crew.map((e) => ({ employeeId: e.id })),
      });
      assert.equal(buildEftpsRunDepositPacket([q2Futa], 'PR-Q2F').dueDate940, '2026-07-31');
      assert.equal(buildEftpsRunDepositPacket([q3Futa], 'PR-Q3F').dueDate940, '2026-11-02');
      assert.equal(buildEftpsRunDepositPacket([q4Futa], 'PR-Q4F').dueDate940, '2027-02-01');
      const high = calculatePayRun({
        runId: 'PR-HIGH', taxYear: 2026, payDate: '2026-03-13', periodStart: '2026-03-01', periodEnd: '2026-03-12',
        employees: [{ ...employee('e1', 'High Earner'), rateCents: 1_200_000_000 }],
        entries: [{ employeeId: 'e1' }],
      });
      const nextDay = buildEftpsRunDepositPacket([high], 'PR-HIGH');
      assert.ok(nextDay.total941DepositCents >= 10_000_000);
      assert.match(nextDay.depositSchedule941, /Next-day/);
      assert.equal(nextDay.dueDate941, '2026-03-16');
      const futaRun = calculatePayRun({
        runId: 'PR-FUTA', taxYear: 2026, payDate: '2026-01-16', periodStart: '2026-01-01', periodEnd: '2026-01-15',
        employees: crew, entries: crew.map((e) => ({ employeeId: e.id })),
      });
      const futaPacket = buildEftpsRunDepositPacket([futaRun], 'PR-FUTA');
      assert.ok(futaPacket.ytdFutaCents > 50_000);
      assert.match(futaPacket.depositSchedule940, /Quarterly FUTA/);
      assert.equal(futaPacket.dueDate940, '2026-04-30');
      const fallbackHtml = renderLicenseForm({
        status: 'perpetual-fallback', tier: 'standard', licenseType: 'perpetual_snapshot',
        entitledThrough: '2025-12-26', snapshotBranch: '0.1', productSku: 'sovereign-payroll',
        keyFingerprint: 'abcd', activatedAt: '2026-01-01T00:00:00.000Z',
        perpetualFallbackGuaranteed: true, notice: 'fallback',
      }, 'tok');
      assert.ok(fallbackHtml.includes('perpetual offline fallback active'));
      const tamperedHtml = renderLicenseForm({
        status: 'tampered', tier: 'free', licenseType: 'community', entitledThrough: null,
        snapshotBranch: null, productSku: null, keyFingerprint: null, activatedAt: null,
        perpetualFallbackGuaranteed: true, notice: 'tampered',
      }, 'tok', EMBEDDED_LICENSE_PUBLIC_KEY, {
        package: 'sovereign-payroll', currentVersion: '0.1.0', latestVersion: '0.2.0',
        updateAvailable: true, status: 'update-available', upgradeCommand: 'npm install -g sovereign-payroll@latest',
      });
      assert.ok(tamperedHtml.includes('update-available'));
      assert.ok(tamperedHtml.includes('Community payroll (offline)'));
    } finally {
      rmSync(join(dir, '..'), { recursive: true, force: true });
    }
  });

  it('serves license, EFTPS, and manual update endpoints without background phone-home', async () => {
    const dir = populatedDir();
    let fetches = 0;
    const fetcher: RegistryFetcher = () => {
      fetches += 1;
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ version: '0.1.0' }) });
    };
    const server = await startPayrollUiServer({
      payrollDataDir: dir, licensePublicKey: PUBLIC_RAW, updateFetcher: fetcher,
    });
    try {
      const html = await (await fetch(server.url)).text();
      assert.equal(fetches, 0);
      assert.ok(html.includes('License &amp; Updates'));
      assert.equal(html.includes(PUBLIC_RAW), false);
      assert.ok(html.includes('Checked on this computer'));
      const csrf = csrfFrom(html);
      const license = await (await fetch(`${server.url}api/license`)).json() as { status: string; publicKey: string };
      assert.equal(license.status, 'community');
      assert.equal(license.publicKey, PUBLIC_RAW);
      const local = await (await fetch(`${server.url}api/updates`)).json() as { phoneHome: boolean };
      assert.equal(local.phoneHome, false);
      assert.equal(fetches, 0);

      const eftps = await fetch(`${server.url}api/eftps?runId=PR-Q1`);
      assert.equal(eftps.status, 200);
      const packet = await eftps.json() as { taxType941: string; total941DepositCents: number };
      assert.equal(packet.taxType941, '94105');
      assert.ok(packet.total941DepositCents > 0);
      assert.equal((await fetch(`${server.url}api/eftps?runId=missing`)).status, 400);
      const download = await fetch(`${server.url}export/eftps?runId=PR-Q1`);
      assert.equal(download.status, 200);
      assert.ok((await download.text()).includes('94105'));

      const noCsrf = await postForm(server.url, '/updates/check', {});
      assert.equal(noCsrf.status, 403);
      const opaque = await fetch(new URL('/updates/check', server.url), {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          origin: 'null',
          'sec-fetch-site': 'same-origin',
        },
        body: new URLSearchParams({ csrf }),
      });
      assert.equal(opaque.status, 200);
      const opaqueCross = await fetch(new URL('/license/activate', server.url), {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          origin: 'null',
          'sec-fetch-site': 'cross-site',
        },
        body: new URLSearchParams({ csrf, licenseKey: 'SOV1.bad.sig' }),
      });
      assert.equal(opaqueCross.status, 403);
      const checked = await postForm(server.url, '/updates/check', { csrf });
      assert.equal(checked.status, 200);
      assert.equal(fetches, 2);
      assert.ok((await checked.text()).includes('up-to-date'));

      const bad = await postForm(server.url, '/license/activate', { csrf, licenseKey: 'SOV1.bad.sig' });
      assert.equal(bad.status, 400);
      const badHtml = await bad.text();
      assert.ok(badHtml.includes('License &amp; Updates'));
      assert.equal(badHtml.includes('SOV1.bad.sig'), false);

      const key = makeKey(BASE);
      const act = await postForm(server.url, '/license/activate', { csrf, licenseKey: key });
      assert.equal(act.status, 303);
      assert.equal(act.headers.get('location'), '/#license-updates');
      const after = await (await fetch(server.url)).text();
      assert.equal(after.includes(key), false);
      assert.equal(after.includes('buyer@example.com'), false);
      assert.ok(after.includes('Sovereign Payroll (sovereign-payroll)'));
      const status = await (await fetch(`${server.url}api/license`)).json() as { status: string };
      assert.equal(status.status, 'active');
      const suiteKey = makeKey({ ...BASE, productSku: 'sovereign-suite' });
      const suite = await postForm(server.url, '/license/activate', { csrf, licenseKey: suiteKey });
      assert.equal(suite.status, 303);
      assert.ok((await (await fetch(server.url)).text()).includes('Full Scale Bundle'));
    } finally {
      await server.close();
      rmSync(join(dir, '..'), { recursive: true, force: true });
    }
  });
});
