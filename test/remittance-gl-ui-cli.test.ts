import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  buildPayRunAccrualJournal,
  buildRemittanceClearingJournal,
  calculateContractorBatch,
  calculatePayRun,
  loadPayrollStore,
  lockPayrollPeriod,
  PayrollError,
  reconcileRemittanceWithBankAch,
  recordContractorBatch,
  recordPayRun,
  recordRemittance,
  renderPayrollDashboardHtml,
  renderSovereignCrownSvg,
  resolvePayrollDataDir,
  startPayrollUiServer,
  upsertContractor,
  upsertEmployee,
  type EmployeeRecord,
} from '../src/index.ts';
import { buildAgeHintLine, checkForUpdate, isNewerVersion, runCli, showStarLinks } from '../src/cli/index.ts';

describe('remittance tracker, GL reconciliation, local Web UI, and standalone CLI', () => {
  it('tracks remittances with PDF SHA-256 hash, matches bank ACH, produces balanced GL journals, and enforces period locks', () => {
    const root = mkdtempSync(join(tmpdir(), 'spay-remit-'));
    try {
      const payrollDir = resolvePayrollDataDir(null, root);
      const emp: EmployeeRecord = {
        id: 'e1',
        fullName: 'Tyler Tolbert',
        ssnLast4: '1234',
        payType: 'salary',
        rateCents: 10_400_000,
        payFrequency: 'biweekly',
        filingStatus: 'single',
        stateCode: 'LA',
      };
      upsertEmployee(payrollDir, emp, { companyName: 'Infinite Systems LLC', taxYear: 2026 });
      upsertContractor(payrollDir, { id: 'c1', fullName: 'Vendor', tinLast4: '1111', stateCode: 'LA' });

      const run = calculatePayRun({
        runId: 'PR-1',
        taxYear: 2026,
        payDate: '2026-01-15',
        periodStart: '2026-01-01',
        periodEnd: '2026-01-14',
        employees: [emp],
        entries: [{ employeeId: 'e1' }],
      });
      recordPayRun(payrollDir, run, '2026-Q1');
      assert.throws(() => recordPayRun(payrollDir, run, '2026-Q1'), PayrollError);

      const accrualJournal = buildPayRunAccrualJournal(run);
      assert.equal(accrualJournal.schemaVersion, 'sovereign.gl-journal.v1');
      assert.equal(accrualJournal.totalDebitsCents, accrualJournal.totalCreditsCents);

      const batch = calculateContractorBatch({
        batchId: 'B1',
        taxYear: 2026,
        payDate: '2026-01-20',
        contractors: [{ id: 'c1', fullName: 'Vendor', tinLast4: '1111', stateCode: 'LA' }],
        payments: [{ contractorId: 'c1', amountCents: 80_000, description: 'Work' }],
      });
      recordContractorBatch(payrollDir, batch);
      assert.throws(() => recordContractorBatch(payrollDir, batch), PayrollError);

      assert.throws(
        () =>
          recordRemittance(payrollDir, {
            id: 'bad-conf',
            kind: 'FEDERAL_941',
            jurisdiction: 'FEDERAL',
            periodKey: '2026-Q1',
            portalName: 'EFTPS',
            confirmationNumber: '   ',
            filingDate: '2026-01-20',
            paidAmountCents: 100,
          }),
        PayrollError,
      );

      writeFileSync(join(payrollDir, 'eftps-q1.pdf'), '%PDF-1.4 EFTPS CONFIRMATION 99887766');
      const { record } = recordRemittance(payrollDir, {
        id: 'rem-1',
        kind: 'FEDERAL_941',
        jurisdiction: 'FEDERAL',
        periodKey: '2026-Q1',
        portalName: 'EFTPS',
        confirmationNumber: 'EFTPS-99887766',
        filingDate: '2026-01-20',
        paidAmountCents: run.totals.federalIncomeTaxCents + run.totals.employeeFicaCents + run.totals.employerFicaCents,
        receiptPdfRelPath: 'eftps-q1.pdf',
      });
      assert.equal(record.receiptPdfSha256?.length, 64);

      // Render dashboard with populated runs and pending remittance
      const populatedPendingHtml = renderPayrollDashboardHtml(loadPayrollStore(payrollDir));
      assert.ok(populatedPendingHtml.includes('PR-1'));
      assert.ok(populatedPendingHtml.includes('Pending ACH'));

      assert.throws(
        () =>
          reconcileRemittanceWithBankAch({
            payrollDataDir: payrollDir,
            remittanceId: 'missing-rem',
            bankDebits: [],
          }),
        PayrollError,
      );
      assert.throws(
        () =>
          reconcileRemittanceWithBankAch({
            payrollDataDir: payrollDir,
            remittanceId: 'rem-1',
            bankDebits: [{ id: 'wrong', date: '2026-01-21', amountCents: 1, description: 'Other' }],
          }),
        PayrollError,
      );

      const reconciled = reconcileRemittanceWithBankAch({
        payrollDataDir: payrollDir,
        remittanceId: 'rem-1',
        bankDebits: [
          {
            id: 'ach-001',
            date: '2026-01-21',
            amountCents: record.paidAmountCents,
            description: 'IRS USATAXPYMT',
          },
        ],
      });
      assert.equal(reconciled.remittance.matchedAchDebitId, 'ach-001');
      assert.equal(reconciled.journal.totalDebitsCents, record.paidAmountCents);
      assert.equal(buildRemittanceClearingJournal(reconciled.remittance).totalDebitsCents, record.paidAmountCents);

      const populatedReconciledHtml = renderPayrollDashboardHtml(loadPayrollStore(payrollDir));
      assert.ok(populatedReconciledHtml.includes('Reconciled'));

      lockPayrollPeriod(payrollDir, '2026-Q1');
      lockPayrollPeriod(payrollDir, '2026-Q1');
      assert.throws(() => recordPayRun(payrollDir, { ...run, idempotencyKey: 'payrun:new' }, '2026-Q1'), PayrollError);
      assert.throws(
        () =>
          recordRemittance(payrollDir, {
            id: 'rem-2',
            kind: 'STATE_WITHHOLDING',
            jurisdiction: 'LA',
            periodKey: '2026-Q1',
            portalName: 'LaTAP',
            confirmationNumber: 'LATAP-123',
            filingDate: '2026-01-25',
            paidAmountCents: 10_000,
          }),
        PayrollError,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('serves standalone local Web UI on 127.0.0.1 with 4-pointed crown emblem and JSON endpoints', async () => {
    const root = mkdtempSync(join(tmpdir(), 'spay-ui-'));
    const payrollDir = resolvePayrollDataDir(null, root);
    const server = await startPayrollUiServer({ payrollDataDir: payrollDir });
    try {
      assert.ok(server.url.startsWith('http://127.0.0.1:'));
      assert.ok(renderSovereignCrownSvg(Number.NaN).includes('width="28"'));
      const htmlRes = await fetch(server.url);
      assert.equal(htmlRes.status, 200);
      const html = await htmlRes.text();
      assert.ok(html.includes('sov-crown'));
      assert.ok(html.includes('sovereign.payroll.v1'));

      assert.equal((await fetch(`${server.url}api/health`)).status, 200);
      assert.equal((await fetch(`${server.url}api/manifest`)).status, 200);
      assert.equal((await fetch(`${server.url}api/store`)).status, 200);
      assert.equal((await fetch(`${server.url}api/missing`)).status, 404);
    } finally {
      await server.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('runs standalone CLI commands, interactive Star links, >90-day offline hint, and manual check-update', async () => {
    const root = mkdtempSync(join(tmpdir(), 'spay-cli-'));
    try {
      const out: string[] = [];
      const err: string[] = [];
      const makeIo = (argv: string[], interactive = false, now?: Date) => ({
        stdout: (t: string) => out.push(t),
        stderr: (t: string) => err.push(t),
        facts: { stdoutIsTty: interactive, stdinIsTty: interactive, env: {}, argv },
        isStderrTty: interactive,
        ...(now ? { now } : {}),
        fetcher: () => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ version: '0.2.0' }) }),
      });

      assert.equal(await runCli(['--help'], makeIo(['--help'], true, new Date('2027-06-01T00:00:00Z'))), 0);
      assert.ok(out[0]?.includes('Star it on GitHub'));
      assert.ok(err[0]?.includes('check-update'));

      out.length = 0;
      err.length = 0;
      assert.equal(await runCli(['--help'], makeIo(['--help'], false, new Date('2027-06-01T00:00:00Z'))), 0);
      assert.ok(!out[0]?.includes('Star it on GitHub'));
      assert.equal(err.length, 0);

      assert.equal(await runCli(['--version'], makeIo(['--version'])), 0);
      assert.equal(await runCli(['manifest'], makeIo(['manifest'])), 0);
      assert.equal(await runCli(['feedback'], makeIo(['feedback'])), 0);
      assert.equal(await runCli(['init', '--dir', root, '--company', 'Bayou Co', '--year', '2026'], makeIo(['init'])), 0);
      assert.equal(await runCli(['status', '--dir', root], makeIo(['status'])), 0);
      assert.equal(await runCli(['packets', '--dir', root, '--quarter', '1'], makeIo(['packets'])), 0);
      assert.equal(await runCli(['check-update'], makeIo(['check-update'])), 0);
      assert.equal(await runCli(['check-update', '--json'], makeIo(['check-update', '--json'])), 0);
      assert.equal(await runCli(['unknown-cmd'], makeIo(['unknown-cmd'])), 2);

      assert.equal(isNewerVersion('0.1.0', '1.0.0'), true);
      assert.equal(isNewerVersion('0.1.0', '0.1.1'), true);
      assert.equal(isNewerVersion('0.2.0', '0.1.9'), false);
      assert.equal(isNewerVersion('bad', '0.2.0'), false);
      assert.equal(showStarLinks({ stdoutIsTty: true, stdinIsTty: true, env: { CI: 'true' }, argv: [] }), false);
      assert.equal(showStarLinks({ stdoutIsTty: true, stdinIsTty: true, env: {}, argv: ['--json'] }), false);
      assert.equal(
        buildAgeHintLine({
          toolName: 'spay',
          version: '0.1.0',
          releaseDate: '2026-02-30',
          now: new Date('2027-01-01'),
          isStderrTty: true,
          argv: [],
          env: {},
        }),
        null,
      );
      assert.equal(
        buildAgeHintLine({
          toolName: 'spay',
          version: '0.1.0',
          releaseDate: '2026-12-25',
          now: new Date('2026-12-26'),
          isStderrTty: true,
          argv: [],
          env: {},
        }),
        null,
      );
      const upToDate = await checkForUpdate({
        packageName: 'sovereign-payroll',
        currentVersion: '0.1.0',
        fetcher: () => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ version: '0.1.0' }) }),
      });
      assert.equal(upToDate.status, 'up-to-date');
      const unpub = await checkForUpdate({
        packageName: 'sovereign-payroll',
        currentVersion: '0.1.0',
        fetcher: () => Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve({}) }),
      });
      assert.equal(unpub.status, 'unpublished');
      const http500 = await checkForUpdate({
        packageName: 'sovereign-payroll',
        currentVersion: '0.1.0',
        fetcher: () => Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({}) }),
      });
      assert.equal(http500.status, 'error');
      const netErr = await checkForUpdate({
        packageName: 'sovereign-payroll',
        currentVersion: '0.1.0',
        fetcher: () => Promise.reject(new Error('offline')),
      });
      assert.equal(netErr.status, 'error');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
