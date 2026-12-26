import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  exportClientPayrollArchive,
  migratePayrollClientCatalog,
  migratePayrollClientFile,
  PayrollError,
  rolloverClientPayrollYear,
  verifyClientPayrollArchive,
  type ClientPayrollFile,
  type ClientPayrollStore,
} from '../src/index.ts';
import { maskArchiveRecord, maskPayrollFile } from '../src/client/archive-mask.ts';
import { canonicalize, sha256Canonical } from '../src/client/canonical.ts';
import { asRecord, deepCopySafe } from '../src/client/copy.ts';
import { assertClientTaxYear, optionalSafeClientId } from '../src/client/ids.ts';
import { containsRawTin, maskEin, maskSsn } from '../src/client/mask.ts';
import { findClientPayrollFile, listClientPayrollFiles } from '../src/client/ids.ts';

function baseFile(taxYear: number, extra: Partial<ClientPayrollFile> = {}): ClientPayrollFile {
  return {
    schemaVersion: '1.0.0',
    fileId: `payroll:cov:${taxYear}`,
    taxYear,
    companyName: 'Coverage Co',
    clientId: 'cov-client',
    employees: [{
      id: 'e1', fullName: 'No Tin', ssnLast4: '0001', payType: 'salary', rateCents: 100,
      payFrequency: 'monthly', filingStatus: 'single', stateCode: 'TX',
    }],
    contractors: [],
    payRuns: [],
    contractorBatches: [],
    remittances: [],
    lockedPeriods: [],
    filings: [],
    ...extra,
  };
}

describe('client-file branch coverage for masking, migration, rollover, and verify', () => {
  it('masks SSNs and EINs across fallback, short, and omitted values', () => {
    assert.equal(maskSsn(undefined, undefined), undefined);
    assert.equal(maskSsn('12', undefined), '***-**-****');
    assert.equal(maskSsn(undefined, '6789'), '***-**-6789');
    assert.equal(maskEin(undefined, undefined), undefined);
    assert.equal(maskEin('12', undefined), '**-******');
    assert.equal(maskEin(undefined, '4321'), '**-***4321');
    assert.equal(containsRawTin('123456789'), true);
    assert.equal(containsRawTin('**-***6789'), false);
    assert.equal(optionalSafeClientId(undefined, 'clientId'), undefined);
    assert.equal(optionalSafeClientId('  ', 'clientId'), undefined);
    assert.throws(() => assertClientTaxYear(2025.5, 'taxYear'), PayrollError);
    assert.throws(() => assertClientTaxYear(1999, 'taxYear'), PayrollError);
  });

  it('masks files with bank fields, missing TINs, and non-object nested rows', () => {
    const masked = maskPayrollFile({
      ein: '98-7654321',
      employees: [
        { ssnLast4: '2222', routingNumber: '065000090', accountNumber: '123456789' },
        'skip-me',
        { fullName: 'No Last4' },
      ],
      contractors: [{ tinLast4: '3333', routingNumber: '111000025' }, null],
    });
    assert.equal(masked['ein'], '**-***4321');
    const employees = masked['employees'] as Record<string, unknown>[];
    assert.equal(employees[0]?.['ssn'], '***-**-2222');
    assert.equal(employees[0]?.['routingNumber'], '****0090');
    assert.equal(maskArchiveRecord('plain'), 'plain');
    assert.equal((maskArchiveRecord({ ssn: '123-45-6789', tin: '12-3456789' }) as { ssn: string }).ssn, '***-**-6789');
    const noLists = maskPayrollFile({ companyName: 'Bare' });
    assert.deepEqual(noLists['employees'], []);
    assert.deepEqual(maskPayrollFile(null)['employees'], []);
    assert.equal(maskPayrollFile({ ein: '98-7654321' }, true)['ein'], '98-7654321');
  });

  it('migrates catalogs from arrays or single files and strips blank optional ids', () => {
    const fromArray = migratePayrollClientCatalog([{ taxYear: 2025, companyName: 'Array Co' }]);
    assert.equal(fromArray.files[0]?.fileId, 'payroll:unbound:2025');
    const fromSingle = migratePayrollClientCatalog({ taxYear: 2024, companyName: 'Solo', clientId: '  ' });
    assert.equal(fromSingle.files[0]?.clientId, undefined);
    const blankNested = migratePayrollClientFile({
      taxYear: 2025,
      employees: [{ id: 'e1', clientId: '  ', engagementId: 12 }],
      lockedPeriods: ['2025-Q1', 9],
    });
    assert.equal(Object.hasOwn(blankNested.employees[0] as object, 'clientId'), false);
    assert.deepEqual(blankNested.lockedPeriods, ['2025-Q1']);
    assert.throws(() => migratePayrollClientFile({ companyName: 'No Year' }), PayrollError);
    assert.throws(() => migratePayrollClientFile(['nope']), PayrollError);
    assert.throws(() => asRecord(null, 'x'), PayrollError);
    const copied = deepCopySafe({ constructor: 'nope', nested: [{ prototype: 1, ok: true }], skip: undefined });
    assert.equal(Object.hasOwn(copied as object, 'constructor'), false);
    assert.equal(canonicalize({ b: 1, a: undefined, constructor: 'x' }) !== null, true);
    assert.equal(sha256Canonical({ z: 1, a: 2 }).length, 64);
  });

  it('rolls sparse files, excludes terminated contractors, and fails closed on catalog conflicts', () => {
    const sparse = baseFile(2025, {
      contractors: [
        { id: 'k-live', fullName: 'Live', tinLast4: '1111', stateCode: 'TX' },
        { id: 'k-gone', fullName: 'Gone', tinLast4: '2222', stateCode: 'TX', terminated: true },
      ],
    });
    const rolled = rolloverClientPayrollYear({ files: [sparse], rollovers: [] }, {
      clientId: 'cov-client', sourceTaxYear: 2025, targetTaxYear: 2027,
    });
    assert.equal(rolled.file.contractors.length, 1);
    assert.equal(rolled.file.benefitPlans, undefined);
    assert.equal(rolled.file.ein, undefined);
    const sameYear: ClientPayrollStore = {
      files: [
        baseFile(2025, { fileId: 'payroll:cov:2025-b' }),
        baseFile(2025, { fileId: 'payroll:cov:2025-a' }),
      ],
      rollovers: [],
    };
    assert.deepEqual(listClientPayrollFiles(sameYear, 'cov-client').map((f) => f.fileId), [
      'payroll:cov:2025-a', 'payroll:cov:2025-b',
    ]);
    assert.equal(findClientPayrollFile(sameYear, 'cov-client', 2024), undefined);
    assert.throws(() => rolloverClientPayrollYear(sameYear, { clientId: 'cov-client', sourceTaxYear: 2025 }), PayrollError);
    const dangling: ClientPayrollStore = {
      files: [sparse],
      rollovers: [{
        clientId: 'cov-client', sourceTaxYear: 2025, targetTaxYear: 2026,
        sourceFileId: sparse.fileId, targetFileId: 'missing-target',
        carriedEmployeeIds: [], excludedEmployeeIds: [], hash: 'abc',
      }],
    };
    assert.throws(() => rolloverClientPayrollYear(dangling, {
      clientId: 'cov-client', sourceTaxYear: 2025, targetTaxYear: 2026,
    }), PayrollError);
  });

  it('rejects incomplete archives and still verifies a sparse masked binder', () => {
    const archive = exportClientPayrollArchive({ files: [baseFile(2025)], rollovers: [] }, 'cov-client');
    assert.equal(verifyClientPayrollArchive(archive).ok, true);
    assert.throws(() => verifyClientPayrollArchive({ ...archive, clientId: 12 }), PayrollError);
    assert.throws(() => verifyClientPayrollArchive({ ...archive, manifestSha256: 'short' }), PayrollError);
    assert.throws(() => verifyClientPayrollArchive({ ...archive, artifacts: [] }), PayrollError);
    assert.throws(() => verifyClientPayrollArchive({
      ...archive,
      artifacts: archive.artifacts.map((row, idx) => (idx === 0 ? { ...row, id: 'wrong' } : row)),
    }), PayrollError);
    const noFilings = { ...archive, filings: undefined, payrollFiles: 'nope', payRuns: null, rolloverLinks: 1 };
    assert.throws(() => verifyClientPayrollArchive(noFilings), PayrollError);
    const rawNine = structuredClone(archive);
    (rawNine.payrollFiles[0] as { employees: { ssn: string }[] }).employees[0] = {
      ...(rawNine.payrollFiles[0] as { employees: { ssn: string }[] }).employees[0],
      ssn: '123456789',
    };
    assert.throws(() => verifyClientPayrollArchive(rawNine), PayrollError);
  });

  it('covers multi-link archive sorting, nested migration lists, and multi-employee roster sorts', () => {
    const first = rolloverClientPayrollYear({
      files: [baseFile(2024, {
        employees: [
          { id: 'e-b', fullName: 'B', ssnLast4: '0002', payType: 'salary', rateCents: 100, payFrequency: 'monthly', filingStatus: 'single', stateCode: 'TX' },
          { id: 'e-a', fullName: 'A', ssnLast4: '0003', payType: 'salary', rateCents: 100, payFrequency: 'monthly', filingStatus: 'single', stateCode: 'TX' },
          { id: 'e-z', fullName: 'Z', ssnLast4: '0004', payType: 'salary', rateCents: 100, payFrequency: 'monthly', filingStatus: 'single', stateCode: 'TX', terminated: true },
          { id: 'e-y', fullName: 'Y', ssnLast4: '0005', payType: 'salary', rateCents: 100, payFrequency: 'monthly', filingStatus: 'single', stateCode: 'TX', terminated: true },
        ],
        contractorBatches: [{ schemaVersion: '1.0.0', idempotencyKey: 'b1', batchId: 'B1', taxYear: 2024, payDate: '2024-02-01', items: [], totalNonEmployeeCompCents: 0 }],
        remittances: [{
          id: 'r1', kind: 'FEDERAL_941', jurisdiction: 'FEDERAL', periodKey: '2024-Q1', portalName: 'EFTPS',
          confirmationNumber: 'C1', filingDate: '2024-04-15', paidAmountCents: 100,
        }],
      })],
      rollovers: [],
    }, { clientId: 'cov-client', sourceTaxYear: 2024, targetTaxYear: 2025 });
    const second = rolloverClientPayrollYear(first.store, { clientId: 'cov-client', sourceTaxYear: 2025, targetTaxYear: 2026 });
    const archive = exportClientPayrollArchive({
      files: second.store.files,
      rollovers: [
        ...second.store.rollovers,
        { ...second.link, clientId: 'other-client' },
      ],
    }, 'cov-client');
    assert.equal(archive.rolloverLinks.length, 2);
    assert.deepEqual(first.carriedForwardEmployeeIds, ['e-a', 'e-b']);
    assert.deepEqual(first.excludedEmployeeIds, ['e-y', 'e-z']);
    const migrated = migratePayrollClientFile({
      taxYear: 2024,
      contractorBatches: [{ batchId: 'B1' }],
      remittances: [{ id: 'r1' }],
    });
    assert.equal(migrated.contractorBatches.length, 1);
    assert.equal(migrated.remittances.length, 1);
  });
});
