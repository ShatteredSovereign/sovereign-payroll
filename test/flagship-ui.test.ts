import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Script } from 'node:vm';
import { describe, it } from 'node:test';
import {
  calculatePayRun,
  loadPayrollStore,
  recordPayRun,
  renderPayrollDashboardHtml,
  resolvePayrollDataDir,
  savePayrollStore,
  startPayrollUiServer,
  upsertEmployee,
  type EmployeeRecord,
} from '../src/index.ts';
import { renderClientScript, THEME_BOOT_SCRIPT } from '../src/ui/client-script.ts';
import { quarterOfPayDate } from '../src/ui/panels.ts';

function employee(id: string, name: string, stateCode: EmployeeRecord['stateCode']): EmployeeRecord {
  return {
    id,
    fullName: name,
    ssnLast4: '4321',
    payType: 'salary',
    rateCents: 7_800_000,
    payFrequency: 'biweekly',
    filingStatus: 'single',
    stateCode,
  };
}

function populatedDir(): string {
  const root = mkdtempSync(join(tmpdir(), 'spay-flagship-'));
  const dir = resolvePayrollDataDir(null, root);
  const la = employee('e1', 'Camus <Castille>', 'LA');
  const tx = employee('e2', 'Lone Star', 'TX');
  upsertEmployee(dir, la, { companyName: 'Bayou & Co <LLC>', taxYear: 2026 });
  upsertEmployee(dir, tx);
  const q1 = calculatePayRun({
    runId: 'PR-Q1', taxYear: 2026, payDate: '2026-02-13', periodStart: '2026-02-01', periodEnd: '2026-02-12',
    employees: [la, tx], entries: [{ employeeId: 'e1' }, { employeeId: 'e2' }],
  });
  const q3 = calculatePayRun({
    runId: 'PR-Q3', taxYear: 2026, payDate: '2026-08-14', periodStart: '2026-08-01', periodEnd: '2026-08-13',
    employees: [la], entries: [{ employeeId: 'e1' }],
  });
  recordPayRun(dir, q1, '2026-Q1');
  recordPayRun(dir, q3, '2026-Q3');
  return dir;
}

describe('Flagship payroll UI: themes, Ctrl+K, runs, tax breakdown, filings preview, tutorial', () => {
  it('renders the flagship shell with crown, theme toggle, Ctrl+K palette, and Replay Tutorial', () => {
    const dir = populatedDir();
    try {
      const html = renderPayrollDashboardHtml(loadPayrollStore(dir));
      for (const needle of ['sov-emblem', 'sov-crown', 'data-theme="dark"', 'id="theme-toggle"', 'id="cmd-palette"', 'id="replay-tutorial"', 'Replay Tutorial', 'Ctrl+K', '[data-theme="light"]', 'tabular-nums', "localStorage.getItem('sov-theme')", 'sov-payroll-tutorial', 'sovereign.payroll.v1']) {
        assert.ok(html.includes(needle), 'missing ' + needle);
      }
      assert.ok(html.includes(THEME_BOOT_SCRIPT));
      assert.ok(html.includes('Bayou &amp; Co &lt;LLC&gt;'));
      assert.ok(!html.includes('Bayou & Co <LLC>'));
      assert.ok(html.includes('Camus &lt;Castille&gt;'));
    } finally {
      rmSync(join(dir, '..'), { recursive: true, force: true });
    }
  });

  it('shows interactive runs, withholding/FICA/LA breakdown, and 941/940/W-2 previews', () => {
    const dir = populatedDir();
    try {
      const html = renderPayrollDashboardHtml(loadPayrollStore(dir));
      for (const id of ['id="overview"', 'id="payroll-runs"', 'id="tax-breakdown"', 'id="filings-preview"', 'id="remittances"']) {
        assert.ok(html.includes(id), id);
      }
      assert.ok(html.includes('class="run-pick"'));
      assert.ok(html.includes('PR-Q1') && html.includes('PR-Q3'));
      assert.ok(html.includes('data-run-index="1" hidden'));
      assert.ok(html.includes('Federal income tax withheld'));
      assert.ok(html.includes('Social Security'));
      assert.ok(html.includes('Louisiana state withholding (LaTAP)'));
      assert.ok(html.includes('<td>TX</td>'));
      assert.ok(html.includes('class="quarter-pick"'));
      assert.ok(html.includes('Form 941 · 2026 Q1') && html.includes('Form 941 · 2026 Q4'));
      assert.ok(html.includes('Form 940 · Annual FUTA'));
      assert.ok(html.includes('W-2 / W-3 Summary'));
    } finally {
      rmSync(join(dir, '..'), { recursive: true, force: true });
    }
  });

  it('renders empty states and tolerates an unparseable pay date without crashing', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spay-flagship-empty-'));
    try {
      const payrollDir = resolvePayrollDataDir(null, dir);
      const empty = renderPayrollDashboardHtml(loadPayrollStore(payrollDir));
      assert.ok(empty.includes('No pay runs recorded yet.'));
      assert.ok(empty.includes('No state wages recorded yet.'));
      assert.ok(empty.includes('No Louisiana wages recorded yet.'));
      assert.ok(empty.includes('No W-2 employees paid yet.'));
      assert.ok(empty.includes('No portal remittances recorded yet.'));

      const snap = loadPayrollStore(payrollDir);
      const emp = employee('e9', 'Odd Date', 'LA');
      const run = calculatePayRun({
        runId: 'PR-ODD', taxYear: 2026, payDate: '2026-01-15', periodStart: '2026-01-01', periodEnd: '2026-01-14',
        employees: [emp], entries: [{ employeeId: 'e9' }],
      });
      savePayrollStore(payrollDir, { ...snap, payRuns: [{ ...run, payDate: 'not-a-date', stubs: [] }] });
      const odd = renderPayrollDashboardHtml(loadPayrollStore(payrollDir));
      assert.ok(odd.includes('PR-ODD'));
      assert.ok(odd.includes('No stubs in this run.'));
      assert.equal(quarterOfPayDate('2026-11-02'), 4);
      assert.equal(quarterOfPayDate('2026-13-02'), null);
      assert.equal(quarterOfPayDate('bad'), null);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects unsafe tutorial storage keys and parses both inline scripts', () => {
    assert.throws(() => renderClientScript("x'</script>"), /Invalid tutorial storage key/);
    assert.doesNotThrow(() => new Script(renderClientScript('sov-payroll-tutorial')));
  });

  it('serves security headers, supports HEAD, and rejects non-read methods', async () => {
    const dir = populatedDir();
    const server = await startPayrollUiServer({ payrollDataDir: dir });
    try {
      const home = await fetch(server.url);
      assert.equal(home.status, 200);
      assert.equal(home.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(home.headers.get('x-frame-options'), 'SAMEORIGIN');
      assert.equal(home.headers.get('referrer-policy'), 'same-origin');
      assert.equal((await fetch(server.url, { method: 'HEAD' })).status, 200);
      const post = await fetch(server.url, { method: 'POST' });
      assert.equal(post.status, 405);
      assert.ok((await (await fetch(server.url)).text()).includes('id="company-setup"'));
    } finally {
      await server.close();
      rmSync(join(dir, '..'), { recursive: true, force: true });
    }
  });
});
