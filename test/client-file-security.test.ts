import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  exportClientPayrollArchive,
  PayrollError,
  rolloverClientPayrollYear,
  verifyClientPayrollArchive,
  type ClientPayrollFile,
  type ClientPayrollStore,
} from '../src/index.ts';
import { maskArchiveRecord, maskPayrollFile } from '../src/client/archive-mask.ts';
import { belongsToClient } from '../src/client/rollover-carry.ts';
import {
  containsDashedRawTin,
  isUnmaskedSensitive,
  rawIdentifierKind,
  sensitiveKind,
} from '../src/client/sensitive.ts';
import type { EmployeeRecord } from '../src/engine/types.ts';

const RAW_SSN = '123-45-6789'; // data-guard: allow (synthetic PII-redaction fixture)
const RAW_EIN = '12-3456789'; // data-guard: allow (synthetic PII-redaction fixture)
const RAW_TIN = '98-7654321'; // data-guard: allow (synthetic PII-redaction fixture)
const RAW_ROUTING = '065000090'; // data-guard: allow (synthetic PII-redaction fixture)
const RAW_ACCOUNT = '123456789012'; // data-guard: allow (synthetic PII-redaction fixture)
const RAW_STATE_ACCT = 'LA-998877'; // data-guard: allow (synthetic PII-redaction fixture)
const RAW_SUTA_ACCT = 'SUTA-445566'; // data-guard: allow (synthetic PII-redaction fixture)

function employee(id: string, extra: Record<string, unknown> = {}): EmployeeRecord {
  return {
    id,
    fullName: `Employee ${id}`,
    ssnLast4: '6789',
    ssn: RAW_SSN,
    payType: 'salary',
    rateCents: 100,
    payFrequency: 'monthly',
    filingStatus: 'single',
    stateCode: 'LA',
    routingNumber: RAW_ROUTING,
    accountNumber: RAW_ACCOUNT,
    ...extra,
  };
}

function payrollFile(clientId: string, taxYear: number, extra: Record<string, unknown> = {}): ClientPayrollFile {
  return {
    schemaVersion: '1.0.0',
    fileId: `payroll:${clientId}:${taxYear}`,
    taxYear,
    companyName: `${clientId} Co`,
    clientId,
    ein: RAW_EIN,
    stateEmployerAccountNumber: RAW_STATE_ACCT,
    employees: [employee('e1')],
    contractors: [{ id: 'k1', fullName: 'Pat', tinLast4: '4321', tin: RAW_TIN, stateCode: 'LA' }],
    payRuns: [{
      schemaVersion: '1.0.0',
      idempotencyKey: `${clientId}-run`,
      runId: 'PR-1',
      taxYear: taxYear as 2025,
      payDate: `${taxYear}-01-16`,
      periodStart: `${taxYear}-01-01`,
      periodEnd: `${taxYear}-01-14`,
      clientId,
      stubs: [],
      totals: {
        grossPayCents: 0, totalPreTaxCents: 0, federalIncomeTaxCents: 0, stateIncomeTaxCents: 0,
        employeeFicaCents: 0, employerFicaCents: 0, employerFutaCents: 0, employerSutaCents: 0,
        employeeSdiPfmlCents: 0, employerSdiPfmlCents: 0, totalEmployeeTaxesCents: 0,
        totalEmployerTaxesCents: 0, totalPostTaxCents: 0, totalGarnishmentsCents: 0, totalNetPayCents: 0,
      },
      employeeSsn: RAW_SSN,
      employerEin: RAW_EIN,
      bank: { routingNumber: RAW_ROUTING, accountNumber: RAW_ACCOUNT, abaRoutingNumber: RAW_ROUTING },
    } as ClientPayrollFile['payRuns'][number]],
    contractorBatches: [{
      schemaVersion: '1.0.0',
      idempotencyKey: `${clientId}-batch`,
      batchId: 'B1',
      taxYear: taxYear as 2025,
      payDate: `${taxYear}-02-01`,
      clientId,
      items: [],
      totalNonEmployeeCompCents: 0,
      contractorTin: RAW_TIN,
      recipientTin: RAW_TIN,
      payerTin: RAW_EIN,
    } as ClientPayrollFile['contractorBatches'][number]],
    remittances: [{
      id: 'r1', kind: 'FEDERAL_941', jurisdiction: 'FEDERAL', periodKey: `${taxYear}-Q1`, portalName: 'EFTPS',
      confirmationNumber: 'C1', filingDate: `${taxYear}-04-15`, paidAmountCents: 100,
      bankRoutingNumber: RAW_ROUTING,
      bankAccountNumber: RAW_ACCOUNT,
      directDepositAccount: RAW_ACCOUNT,
    } as ClientPayrollFile['remittances'][number]],
    lockedPeriods: [],
    filings: [
      {
        id: 'f941', kind: '941', taxYear, quarter: 1, clientId, finalized: true,
        ein: RAW_EIN, taxId: RAW_EIN, sutaAccountNumber: RAW_SUTA_ACCT,
      } as ClientPayrollFile['filings'][number],
    ],
    ...extra,
  };
}

function storeWith(...files: ClientPayrollFile[]): ClientPayrollStore {
  return { files, rollovers: [] };
}

function errorCode(err: unknown): string | undefined {
  return err instanceof PayrollError ? err.code : undefined;
}

describe('CPA archive masking and client isolation regressions', () => {
  it('classifies sensitive keys and raw identifier patterns', () => {
    assert.equal(sensitiveKind('ssnLast4'), undefined);
    assert.equal(sensitiveKind('ssn_last4'), undefined);
    assert.equal(sensitiveKind('employeeSsn'), 'ssn');
    assert.equal(sensitiveKind('socialSecurityNumber'), 'ssn');
    assert.equal(sensitiveKind('employerEin'), 'ein');
    assert.equal(sensitiveKind('taxId'), 'ein');
    assert.equal(sensitiveKind('tax_id'), 'ein');
    assert.equal(sensitiveKind('abaRoutingNumber'), 'bank');
    assert.equal(sensitiveKind('routing_number'), 'bank');
    assert.equal(sensitiveKind('acctNumber'), 'bank');
    assert.equal(sensitiveKind('aba'), 'bank');
    assert.equal(sensitiveKind('accountNumbers'), 'bank');
    assert.equal(sensitiveKind('directDepositAccount'), 'bank');
    assert.equal(sensitiveKind('stateEmployerAccountNumber'), 'state');
    assert.equal(sensitiveKind('sutaAccountNumber'), 'state');
    assert.equal(sensitiveKind('companyName'), undefined);
    assert.equal(rawIdentifierKind(RAW_SSN), 'ssn');
    assert.equal(rawIdentifierKind(RAW_EIN), 'ein');
    assert.equal(rawIdentifierKind('not-a-tin'), undefined);
    assert.equal(containsDashedRawTin(`note ${RAW_SSN}`), true);
    assert.equal(containsDashedRawTin(`ein ${RAW_EIN}`), true);
    assert.equal(containsDashedRawTin('***-**-6789'), false);
    assert.equal(isUnmaskedSensitive('routingNumber', RAW_ROUTING), true);
    assert.equal(isUnmaskedSensitive('routingNumber', '****0090'), false);
    assert.equal(isUnmaskedSensitive('ssn', ''), false);
    assert.equal(isUnmaskedSensitive('notes', RAW_SSN), true);
    assert.equal(belongsToClient({ clientId: 'c1' }, 'c1'), true);
    assert.equal(belongsToClient({ clientId: 'c2' }, 'c1'), false);
    assert.equal(belongsToClient({ id: 'e1' }, 'c1'), true);
    assert.equal(belongsToClient('skip', 'c1'), true);
  });

  it('deep-masks nested pay-run, filing, remittance, contractor, and bank secrets', () => {
    const archive = exportClientPayrollArchive(storeWith(payrollFile('c1', 2025)), 'c1');
    const json = JSON.stringify(archive);
    for (const leak of [RAW_SSN, RAW_EIN, RAW_TIN, RAW_ROUTING, RAW_ACCOUNT, RAW_STATE_ACCT, RAW_SUTA_ACCT]) {
      assert.equal(json.includes(leak), false, `archive leaked ${leak}`);
    }
    assert.equal(json.includes('***-**-6789'), true);
    assert.equal(json.includes('**-***6789'), true);
    assert.equal(json.includes('****0090'), true);
    assert.equal(json.includes('****9012'), true);
    assert.equal(json.includes('****8877'), true);
    assert.equal(json.includes('****5566'), true);
    assert.equal(verifyClientPayrollArchive(archive).ok, true);

    const nested = maskPayrollFile({
      payRuns: [{ employeeSsn: RAW_SSN, nestedUnknown: RAW_EIN }],
      filings: [{ payerTin: RAW_TIN, stateWithholdingAccountNumber: RAW_STATE_ACCT }],
    });
    const nestedJson = JSON.stringify(nested);
    assert.equal(nestedJson.includes(RAW_SSN), false);
    assert.equal(nestedJson.includes(RAW_EIN), false);
    assert.equal((maskArchiveRecord({ recipientTin: RAW_TIN }) as { recipientTin: string }).recipientTin, '**-***4321');
    const unmasked = exportClientPayrollArchive(storeWith(payrollFile('c1', 2025)), 'c1', { includeSensitive: true });
    assert.equal(JSON.stringify(unmasked).includes(RAW_SSN), true);
    assert.throws(() => verifyClientPayrollArchive(unmasked), PayrollError);
  });

  it('rejects masked archives that still contain routing, account, or state numbers', () => {
    const archive = exportClientPayrollArchive(storeWith(payrollFile('c1', 2025)), 'c1');
    const leakedRouting = structuredClone(archive);
    (leakedRouting.payrollFiles[0] as { employees: { routingNumber: string }[] }).employees[0]!.routingNumber = RAW_ROUTING;
    assert.throws(() => verifyClientPayrollArchive(leakedRouting), PayrollError);

    const leakedAccount = structuredClone(archive);
    (leakedAccount.payRuns[0] as { bank: { accountNumber: string } }).bank = {
      ...((leakedAccount.payRuns[0] as { bank: { accountNumber: string } }).bank),
      accountNumber: RAW_ACCOUNT,
    };
    assert.throws(() => verifyClientPayrollArchive(leakedAccount), PayrollError);

    const leakedState = structuredClone(archive);
    (leakedState.payrollFiles[0] as { stateEmployerAccountNumber: string }).stateEmployerAccountNumber = RAW_STATE_ACCT;
    assert.throws(() => verifyClientPayrollArchive(leakedState), PayrollError);

    const leakedUnknown = structuredClone(archive);
    (leakedUnknown.payrollFiles[0] as { notes: string }).notes = RAW_SSN;
    assert.throws(() => verifyClientPayrollArchive(leakedUnknown), PayrollError);
  });

  it('fails closed when repeat rollover fileId collides across clients', () => {
    const c1 = rolloverClientPayrollYear(storeWith(payrollFile('c1', 2025), payrollFile('c2', 2025)), {
      clientId: 'c1', sourceTaxYear: 2025, targetTaxYear: 2026,
    });
    const collided: ClientPayrollStore = {
      files: c1.store.files.map((file) => (
        file.fileId === 'payroll:c1:2026' ? { ...file, clientId: 'c2', companyName: 'Hijacked C2' } : file
      )),
      rollovers: c1.store.rollovers,
    };
    assert.throws(() => rolloverClientPayrollYear(collided, {
      clientId: 'c1', sourceTaxYear: 2025, targetTaxYear: 2026,
    }), (err: unknown) => errorCode(err) === 'INVALID_INPUT');

    const foreignPointer: ClientPayrollStore = {
      files: [
        payrollFile('c1', 2025),
        payrollFile('c2', 2026, { fileId: 'payroll:c1:2026', companyName: 'C2 Target' }),
      ],
      rollovers: [{
        clientId: 'c1', sourceTaxYear: 2025, targetTaxYear: 2026,
        sourceFileId: 'payroll:c1:2025', targetFileId: 'payroll:c1:2026',
        carriedEmployeeIds: ['e1'], excludedEmployeeIds: [], hash: 'abc',
      }],
    };
    assert.throws(() => rolloverClientPayrollYear(foreignPointer, {
      clientId: 'c1', sourceTaxYear: 2025, targetTaxYear: 2026,
    }), (err: unknown) => {
      assert.equal(errorCode(err), 'INVALID_INPUT');
      assert.match(String(err), /different client/);
      return true;
    });

    const firstCollision = storeWith(
      payrollFile('c1', 2025),
      payrollFile('c2', 2026, { fileId: 'payroll:c1:2026' }),
    );
    assert.throws(() => rolloverClientPayrollYear(firstCollision, {
      clientId: 'c1', sourceTaxYear: 2025, targetTaxYear: 2026,
    }), (err: unknown) => errorCode(err) === 'INVALID_INPUT');
  });

  it('fails closed with NOT_FOUND when exporting an unknown client archive', () => {
    assert.throws(
      () => exportClientPayrollArchive(storeWith(payrollFile('c1', 2025)), 'missing-client'),
      (err: unknown) => errorCode(err) === 'NOT_FOUND',
    );
  });

  it('excludes inner records whose clientId belongs to a different client', () => {
    const source = payrollFile('c1', 2025, {
      employees: [
        employee('e-own', { clientId: 'c1' }),
        employee('e-foreign', { clientId: 'c2', ssnLast4: '1111' }),
        employee('e-term', { clientId: 'c1', terminated: true, ssnLast4: '2222' }),
      ],
      contractors: [
        { id: 'k-own', fullName: 'Own', tinLast4: '1111', stateCode: 'LA', clientId: 'c1' },
        { id: 'k-foreign', fullName: 'Foreign', tinLast4: '2222', stateCode: 'LA', clientId: 'c2' },
      ],
      deductions: [
        { id: 'd-own', clientId: 'c1', amountCents: 100 },
        { id: 'd-foreign', clientId: 'c2', amountCents: 200 },
      ],
      benefitPlans: [
        { id: 'p-own', kind: 'elective-deferral', clientId: 'c1' },
        { id: 'p-foreign', kind: 'elective-deferral', clientId: 'c2' },
      ],
      payRuns: [{
        schemaVersion: '1.0.0', idempotencyKey: 'foreign-run', runId: 'PR-X', taxYear: 2025,
        payDate: '2025-01-16', periodStart: '2025-01-01', periodEnd: '2025-01-14', clientId: 'c2',
        stubs: [],
        totals: {
          grossPayCents: 0, totalPreTaxCents: 0, federalIncomeTaxCents: 0, stateIncomeTaxCents: 0,
          employeeFicaCents: 0, employerFicaCents: 0, employerFutaCents: 0, employerSutaCents: 0,
          employeeSdiPfmlCents: 0, employerSdiPfmlCents: 0, totalEmployeeTaxesCents: 0,
          totalEmployerTaxesCents: 0, totalPostTaxCents: 0, totalGarnishmentsCents: 0, totalNetPayCents: 0,
        },
      }],
      filings: [{ id: 'f-foreign', kind: '941', taxYear: 2025, quarter: 1, clientId: 'c2', finalized: true }],
    });
    const rolled = rolloverClientPayrollYear(storeWith(source), {
      clientId: 'c1', sourceTaxYear: 2025, targetTaxYear: 2026,
    });
    assert.deepEqual(rolled.file.employees.map((emp) => emp.id), ['e-own']);
    assert.deepEqual(rolled.carriedForwardEmployeeIds, ['e-own']);
    assert.deepEqual(rolled.excludedEmployeeIds, ['e-term']);
    assert.deepEqual(rolled.file.contractors.map((row) => row.id), ['k-own']);
    assert.deepEqual((rolled.file as unknown as { deductions: { id: string }[] }).deductions.map((row) => row.id), ['d-own']);
    assert.deepEqual(rolled.file.benefitPlans?.map((plan) => plan.id), ['p-own']);
    assert.equal(rolled.file.payRuns.length, 0);
    assert.equal(rolled.file.filings.length, 0);
    const nestedDeduction = payrollFile('c1', 2025, {
      employees: [employee('e-ded', {
        clientId: 'c1',
        deductions: [{ id: 'keep', clientId: 'c1' }, { id: 'drop', clientId: 'c2' }],
      })],
    });
    const nested = rolloverClientPayrollYear(storeWith(nestedDeduction), {
      clientId: 'c1', sourceTaxYear: 2025,
    });
    const deductions = (nested.file.employees[0] as unknown as { deductions: { id: string }[] }).deductions;
    assert.deepEqual(deductions.map((row) => row.id), ['keep']);
  });
});
