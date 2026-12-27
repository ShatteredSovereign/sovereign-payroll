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
import { isolateClientPayrollFile } from '../src/client/archive-isolate.ts';
import { maskArchiveRecord } from '../src/client/archive-mask.ts';
import {
  containsRawIdentifier,
  identifierText,
  isUnmaskedNumericSecret,
  isUnmaskedSensitive,
  normalizeSensitiveKey,
  rawIdentifierKind,
  sensitiveKind,
} from '../src/client/sensitive.ts';
import type { EmployeeRecord } from '../src/engine/types.ts';

const RAW_SSN = '123-45-6789'; // data-guard: allow (synthetic PII-redaction fixture)
const UNDASHED_SSN = '123456789'; // data-guard: allow (synthetic PII-redaction fixture)
const RAW_EIN = '12-3456789'; // data-guard: allow (synthetic PII-redaction fixture)
const RAW_ROUTING = '065000090'; // data-guard: allow (synthetic PII-redaction fixture)
const RAW_ACCOUNT = '123456789012'; // data-guard: allow (synthetic PII-redaction fixture)
const RAW_ACCOUNT_B = '998877665544'; // data-guard: allow (synthetic PII-redaction fixture)
const NUMERIC_ROUTING = 65000090; // data-guard: allow (synthetic PII-redaction fixture)
const NUMERIC_ACCOUNT = 123456789012; // data-guard: allow (synthetic PII-redaction fixture)
const NUMERIC_SSN = 123456789; // data-guard: allow (synthetic PII-redaction fixture)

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
    employees: [employee('e1')],
    contractors: [],
    payRuns: [],
    contractorBatches: [],
    remittances: [],
    lockedPeriods: [],
    filings: [],
    ...extra,
  };
}

function storeWith(...files: ClientPayrollFile[]): ClientPayrollStore {
  return { files, rollovers: [] };
}

function errorCode(err: unknown): string | undefined {
  return err instanceof PayrollError ? err.code : undefined;
}

function archiveJson(file: ClientPayrollFile): string {
  return JSON.stringify(exportClientPayrollArchive(storeWith(file), file.clientId ?? 'c1'));
}

describe('CPA remaining archive masking, isolation, and rollover findings', () => {
  it('normalizes snake_case and alias keys before classifying secrets', () => {
    assert.equal(normalizeSensitiveKey('routing_number'), 'routingnumber');
    assert.equal(normalizeSensitiveKey('tax-id'), 'taxid');
    assert.equal(sensitiveKind('routing_number'), 'bank');
    assert.equal(sensitiveKind('account_number'), 'bank');
    assert.equal(sensitiveKind('bank_account_number'), 'bank');
    assert.equal(sensitiveKind('acctNumber'), 'bank');
    assert.equal(sensitiveKind('acct_no'), 'bank');
    assert.equal(sensitiveKind('account_no'), 'bank');
    assert.equal(sensitiveKind('acctNo'), 'bank');
    assert.equal(sensitiveKind('accountNo'), 'bank');
    assert.equal(sensitiveKind('aba'), 'bank');
    assert.equal(sensitiveKind('tax_id'), 'ein');
    assert.equal(sensitiveKind('ein'), 'ein');
    assert.equal(sensitiveKind('ssn'), 'ssn');
    assert.equal(sensitiveKind('tin'), 'ein');
    assert.equal(sensitiveKind('socialSecurityNumber'), 'ssn');
    assert.equal(sensitiveKind('accountNumbers'), 'bank');
    assert.equal(rawIdentifierKind(UNDASHED_SSN), 'ssn');
    assert.equal(containsRawIdentifier(`ssn ${UNDASHED_SSN}`), true);
    assert.equal(containsRawIdentifier('***-**-6789'), false);
    assert.equal(identifierText(NUMERIC_SSN), UNDASHED_SSN);
    assert.equal(identifierText(true), undefined);
    assert.equal(isUnmaskedSensitive('socialSecurityNumber', UNDASHED_SSN), true);
    assert.equal(isUnmaskedNumericSecret('routing_number', NUMERIC_ROUTING), true);
    assert.equal(isUnmaskedNumericSecret('rateCents', 100), false);
    assert.equal(isUnmaskedNumericSecret(undefined, NUMERIC_SSN), true);
    assert.equal(isUnmaskedNumericSecret('taxYear', 2025), false);
  });

  it('masks snake_case bank keys, acctNumber, and aba aliases in binder archives', () => {
    const file = payrollFile('c1', 2025, {
      employees: [employee('e-alias', {
        routing_number: RAW_ROUTING,
        account_number: RAW_ACCOUNT,
        bank_account_number: RAW_ACCOUNT_B,
        acctNumber: RAW_ACCOUNT,
        acct_no: RAW_ACCOUNT,
        account_no: RAW_ACCOUNT_B,
        aba: RAW_ROUTING,
        tax_id: RAW_EIN,
      })],
    });
    const json = archiveJson(file);
    for (const leak of [RAW_ROUTING, RAW_ACCOUNT, RAW_ACCOUNT_B, RAW_EIN]) {
      assert.equal(json.includes(leak), false, `archive leaked ${leak}`);
    }
    const archive = exportClientPayrollArchive(storeWith(file), 'c1');
    assert.equal(verifyClientPayrollArchive(archive).ok, true);
    const leaked = structuredClone(archive);
    (leaked.payrollFiles[0] as { employees: Record<string, string>[] }).employees[0]!['routing_number'] = RAW_ROUTING;
    assert.throws(() => verifyClientPayrollArchive(leaked), PayrollError);
    const leakedAcct = structuredClone(archive);
    (leakedAcct.payrollFiles[0] as { employees: Record<string, string>[] }).employees[0]!['acctNumber'] = RAW_ACCOUNT;
    assert.throws(() => verifyClientPayrollArchive(leakedAcct), PayrollError);
    const leakedAcctNo = structuredClone(archive);
    (leakedAcctNo.payrollFiles[0] as { employees: Record<string, string>[] }).employees[0]!['acct_no'] = RAW_ACCOUNT;
    assert.throws(() => verifyClientPayrollArchive(leakedAcctNo), PayrollError);
    const leakedAccountNo = structuredClone(archive);
    (leakedAccountNo.payrollFiles[0] as { employees: Record<string, string>[] }).employees[0]!['account_no'] = RAW_ACCOUNT_B;
    assert.throws(() => verifyClientPayrollArchive(leakedAccountNo), PayrollError);
    const leakedAba = structuredClone(archive);
    (leakedAba.payrollFiles[0] as { employees: Record<string, string>[] }).employees[0]!['aba'] = RAW_ROUTING;
    assert.throws(() => verifyClientPayrollArchive(leakedAba), PayrollError);
  });

  it('masks undashed SSNs under socialSecurityNumber and SSN-like free text', () => {
    const file = payrollFile('c1', 2025, {
      employees: [employee('e-ssn', { socialSecurityNumber: UNDASHED_SSN, notes: `worker ${UNDASHED_SSN}` })],
    });
    const archive = exportClientPayrollArchive(storeWith(file), 'c1');
    const json = JSON.stringify(archive);
    assert.equal(json.includes(UNDASHED_SSN), false);
    assert.equal(json.includes('***-**-6789'), true);
    assert.equal(verifyClientPayrollArchive(archive).ok, true);

    const leakedField = structuredClone(archive);
    (leakedField.payrollFiles[0] as { employees: Record<string, string>[] }).employees[0]!['socialSecurityNumber'] = UNDASHED_SSN;
    assert.throws(() => verifyClientPayrollArchive(leakedField), PayrollError);

    const leakedText = structuredClone(archive);
    (leakedText.payrollFiles[0] as { notes: string }).notes = `leaked ${UNDASHED_SSN}`;
    assert.throws(() => verifyClientPayrollArchive(leakedText), PayrollError);
  });

  it('masks numeric identifiers stored in sensitive fields', () => {
    const masked = maskArchiveRecord({
      routingNumber: NUMERIC_ROUTING,
      accountNumber: NUMERIC_ACCOUNT,
      socialSecurityNumber: NUMERIC_SSN,
    }) as Record<string, string>;
    assert.equal(masked['routingNumber'], '****0090');
    assert.equal(masked['accountNumber'], '****9012');
    assert.equal(masked['socialSecurityNumber'], '***-**-6789');

    const file = payrollFile('c1', 2025, {
      employees: [employee('e-num', {
        routingNumber: NUMERIC_ROUTING,
        accountNumber: NUMERIC_ACCOUNT,
        socialSecurityNumber: NUMERIC_SSN,
      })],
    });
    const archive = exportClientPayrollArchive(storeWith(file), 'c1');
    const json = JSON.stringify(archive);
    assert.equal(json.includes(String(NUMERIC_ROUTING)), false);
    assert.equal(json.includes(String(NUMERIC_ACCOUNT)), false);
    assert.equal(verifyClientPayrollArchive(archive).ok, true);

    const leaked = structuredClone(archive);
    (leaked.payrollFiles[0] as { employees: Record<string, unknown>[] }).employees[0]!['routingNumber'] = NUMERIC_ROUTING;
    assert.throws(() => verifyClientPayrollArchive(leaked), PayrollError);
    const leakedSsn = structuredClone(archive);
    (leakedSsn.payrollFiles[0] as { employees: Record<string, unknown>[] }).employees[0]!['socialSecurityNumber'] = NUMERIC_SSN;
    assert.throws(() => verifyClientPayrollArchive(leakedSsn), PayrollError);
  });

  it('masks arrays of sensitive account numbers', () => {
    const file = payrollFile('c1', 2025, {
      employees: [employee('e-arr', { accountNumbers: [RAW_ACCOUNT, RAW_ACCOUNT_B, NUMERIC_ACCOUNT] })],
    });
    const archive = exportClientPayrollArchive(storeWith(file), 'c1');
    const json = JSON.stringify(archive);
    assert.equal(json.includes(RAW_ACCOUNT), false);
    assert.equal(json.includes(RAW_ACCOUNT_B), false);
    assert.equal(json.includes(String(NUMERIC_ACCOUNT)), false);
    assert.equal(json.includes('****9012'), true);
    assert.equal(json.includes('****5544'), true);
    assert.equal(verifyClientPayrollArchive(archive).ok, true);

    const leaked = structuredClone(archive);
    (leaked.payrollFiles[0] as { employees: { accountNumbers: string[] }[] }).employees[0]!.accountNumbers = [RAW_ACCOUNT];
    assert.throws(() => verifyClientPayrollArchive(leaked), PayrollError);
    const leakedNumeric = structuredClone(archive);
    (leakedNumeric.payrollFiles[0] as { employees: { accountNumbers: number[] }[] }).employees[0]!.accountNumbers = [NUMERIC_ACCOUNT];
    assert.throws(() => verifyClientPayrollArchive(leakedNumeric), PayrollError);
  });

  it('drops mismatched-clientId inner records from archive export', () => {
    const source = payrollFile('c1', 2025, {
      employees: [
        employee('e-own', { clientId: 'c1' }),
        employee('e-foreign', { clientId: 'c2', ssnLast4: '1111' }),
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
      }, {
        schemaVersion: '1.0.0', idempotencyKey: 'own-run', runId: 'PR-OWN', taxYear: 2025,
        payDate: '2025-01-16', periodStart: '2025-01-01', periodEnd: '2025-01-14', clientId: 'c1',
        stubs: [],
        totals: {
          grossPayCents: 0, totalPreTaxCents: 0, federalIncomeTaxCents: 0, stateIncomeTaxCents: 0,
          employeeFicaCents: 0, employerFicaCents: 0, employerFutaCents: 0, employerSutaCents: 0,
          employeeSdiPfmlCents: 0, employerSdiPfmlCents: 0, totalEmployeeTaxesCents: 0,
          totalEmployerTaxesCents: 0, totalPostTaxCents: 0, totalGarnishmentsCents: 0, totalNetPayCents: 0,
        },
      }],
      filings: [
        { id: 'f-own', kind: '941', taxYear: 2025, quarter: 1, clientId: 'c1', finalized: true },
        { id: 'f-foreign', kind: '941', taxYear: 2025, quarter: 1, clientId: 'c2', finalized: true },
      ],
    });
    const isolated = isolateClientPayrollFile(source, 'c1');
    assert.deepEqual(isolated.employees.map((emp) => emp.id), ['e-own']);
    const archive = exportClientPayrollArchive(storeWith(source), 'c1');
    const json = JSON.stringify(archive);
    assert.equal(json.includes('e-foreign'), false);
    assert.equal(json.includes('k-foreign'), false);
    assert.equal(json.includes('d-foreign'), false);
    assert.equal(json.includes('p-foreign'), false);
    assert.equal(json.includes('PR-X'), false);
    assert.equal(json.includes('f-foreign'), false);
    assert.equal(json.includes('e-own'), true);
    assert.equal(json.includes('PR-OWN'), true);
    assert.equal(json.includes('f-own'), true);
    assert.equal(archive.payRuns.length, 1);
    assert.equal(archive.filings.quarterly941.length, 1);
    assert.equal(verifyClientPayrollArchive(archive).ok, true);
  });

  it('fails closed when a repeat rollover link hash does not match', () => {
    const first = rolloverClientPayrollYear(storeWith(payrollFile('c1', 2025)), {
      clientId: 'c1', sourceTaxYear: 2025, targetTaxYear: 2026,
    });
    const tampered: ClientPayrollStore = {
      files: first.store.files,
      rollovers: first.store.rollovers.map((link) => ({ ...link, hash: '0'.repeat(64) })),
    };
    assert.throws(() => rolloverClientPayrollYear(tampered, {
      clientId: 'c1', sourceTaxYear: 2025, targetTaxYear: 2026,
    }), (err: unknown) => {
      assert.equal(errorCode(err), 'INVALID_INPUT');
      assert.match(String(err), /hash mismatch/);
      return true;
    });
  });

  it('fails closed when a repeat rollover target file tax year mismatches', () => {
    const first = rolloverClientPayrollYear(storeWith(payrollFile('c1', 2025)), {
      clientId: 'c1', sourceTaxYear: 2025, targetTaxYear: 2026,
    });
    const tampered: ClientPayrollStore = {
      files: first.store.files.map((file) => (
        file.fileId === 'payroll:c1:2026' ? { ...file, taxYear: 2027 } : file
      )),
      rollovers: first.store.rollovers,
    };
    assert.throws(() => rolloverClientPayrollYear(tampered, {
      clientId: 'c1', sourceTaxYear: 2025, targetTaxYear: 2026,
    }), (err: unknown) => {
      assert.equal(errorCode(err), 'INVALID_INPUT');
      assert.match(String(err), /tax year/);
      return true;
    });
  });
});
