import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  exportClientPayrollArchive,
  listClientPayrollFiles,
  listClientYears,
  migratePayrollClientCatalog,
  migratePayrollClientFile,
  PayrollError,
  rolloverClientPayrollYear,
  rolloverPayrollFile,
  verifyClientPayrollArchive,
  type ClientPayrollFile,
  type ClientPayrollStore,
} from '../src/index.ts';
import type { EmployeeRecord, EmployeeYtd } from '../src/engine/types.ts';

const RAW_SSN = '123-45-6789'; // data-guard: allow (synthetic PII-redaction fixture)
const RAW_EIN = '12-3456789'; // data-guard: allow (synthetic PII-redaction fixture)
const RAW_TIN = '98-7654321'; // data-guard: allow (synthetic PII-redaction fixture)

const PRIOR_YTD: EmployeeYtd = {
  grossCents: 5_000_00,
  ssWagesCents: 5_000_00,
  medicareWagesCents: 5_000_00,
  futaWagesCents: 700_000,
  sutaWagesCents: 700_000,
  federalIncomeTaxCents: 40_000,
  electiveDeferralCents: 10_000,
};

function employee(id: string, extra: Partial<EmployeeRecord> = {}): EmployeeRecord {
  return {
    id,
    fullName: `Employee ${id}`,
    ssnLast4: '6789',
    ssn: RAW_SSN,
    payType: 'salary',
    rateCents: 10_400_000,
    payFrequency: 'biweekly',
    filingStatus: 'single',
    stateCode: 'LA',
    laStandardDeductionCode: '1',
    w4Step2Checkbox: true,
    extraStateWithholdingCents: 2500,
    preTax401kCents: 15_000,
    ytd: PRIOR_YTD,
    ...extra,
  };
}

function payrollFile(taxYear: number, extra: Partial<ClientPayrollFile> = {}): ClientPayrollFile {
  return {
    schemaVersion: '1.0.0',
    fileId: `payroll:cpa-client-1:${taxYear}`,
    taxYear,
    companyName: 'Bayou Payroll LLC',
    clientId: 'cpa-client-1',
    engagementId: 'eng-2025',
    ein: RAW_EIN,
    employerSutaRatePpm: 12_000,
    stateEmployerAccountNumber: 'LA-998877',
    employees: [employee('e-active'), employee('e-term', { terminated: true, ssnLast4: '1111' })],
    contractors: [{ id: 'k1', fullName: 'Pat Contractor', tinLast4: '4321', tin: RAW_TIN, stateCode: 'LA' }],
    payRuns: [{
      schemaVersion: '1.0.0',
      idempotencyKey: 'run-key-1',
      runId: 'PR-1',
      taxYear: taxYear as 2025,
      payDate: `${taxYear}-01-16`,
      periodStart: `${taxYear}-01-01`,
      periodEnd: `${taxYear}-01-14`,
      clientId: 'cpa-client-1',
      engagementId: 'eng-2025',
      stubs: [],
      totals: {
        grossPayCents: 0, totalPreTaxCents: 0, federalIncomeTaxCents: 0, stateIncomeTaxCents: 0,
        employeeFicaCents: 0, employerFicaCents: 0, employerFutaCents: 0, employerSutaCents: 0,
        employeeSdiPfmlCents: 0, employerSdiPfmlCents: 0, totalEmployeeTaxesCents: 0,
        totalEmployerTaxesCents: 0, totalPostTaxCents: 0, totalGarnishmentsCents: 0, totalNetPayCents: 0,
      },
    }],
    contractorBatches: [],
    remittances: [],
    lockedPeriods: [`${taxYear}-Q1`],
    filings: [
      { id: 'f941', kind: '941', taxYear, quarter: 1, clientId: 'cpa-client-1', engagementId: 'eng-2025', finalized: true },
      { id: 'f940', kind: '940', taxYear, clientId: 'cpa-client-1', finalized: true },
      { id: 'fw2', kind: 'W-2', taxYear, clientId: 'cpa-client-1', finalized: true },
    ],
    benefitPlans: [{ id: '401k', kind: 'elective-deferral', employeeElectionCents: 15_000 }],
    ...extra,
  };
}

function storeWith(...files: ClientPayrollFile[]): ClientPayrollStore {
  return { files, rollovers: [] };
}

describe('client-file YoY linking, rollover, migration, and masked archive', () => {
  it('lists client payroll files and years deterministically and stays backward compatible when clientId is omitted', () => {
    const unbound = { ...payrollFile(2024, { fileId: 'payroll:unbound:2024' }) };
    delete (unbound as { clientId?: string }).clientId;
    delete (unbound as { engagementId?: string }).engagementId;
    const y2026 = payrollFile(2026, { fileId: 'payroll:cpa-client-1:2026' });
    const y2025 = payrollFile(2025);
    const other = payrollFile(2025, { fileId: 'payroll:other:2025', clientId: 'other-client' });
    const store = storeWith(y2026, unbound, other, y2025);
    const files = listClientPayrollFiles(store, 'cpa-client-1');
    assert.deepEqual(files.map((f) => f.taxYear), [2025, 2026]);
    assert.deepEqual(listClientYears(store, 'cpa-client-1'), [2025, 2026]);
    assert.equal(files[0]?.engagementId, 'eng-2025');
    assert.equal(files[0]?.payRuns[0]?.clientId, 'cpa-client-1');
    assert.equal(files[0]?.filings[0]?.kind, '941');
    assert.equal(listClientPayrollFiles(store, 'missing-client').length, 0);
    assert.throws(() => listClientPayrollFiles(store, '__proto__'), PayrollError);
  });

  it('rolls active employees forward, excludes terminated staff, resets YTD, and leaves the source year immutable', () => {
    const source = payrollFile(2025);
    const store = storeWith(source);
    const sourceJson = JSON.stringify(source);
    const result = rolloverClientPayrollYear(store, { clientId: 'cpa-client-1', sourceTaxYear: 2025 });
    assert.equal(result.alreadyRolledOver, false);
    assert.equal(result.file.taxYear, 2026);
    assert.equal(result.file.fileId, 'payroll:cpa-client-1:2026');
    assert.deepEqual(result.carriedForwardEmployeeIds, ['e-active']);
    assert.deepEqual(result.excludedEmployeeIds, ['e-term']);
    assert.equal(result.file.employees.length, 1);
    assert.equal(result.file.employees[0]?.laStandardDeductionCode, '1');
    assert.equal(result.file.employees[0]?.w4Step2Checkbox, true);
    assert.equal(result.file.employees[0]?.preTax401kCents, 15_000);
    assert.equal(result.file.employees[0]?.ytd?.grossCents, 0);
    assert.equal(result.file.employees[0]?.ytd?.federalIncomeTaxCents, 0);
    assert.equal(result.file.employees[0]?.ytd?.electiveDeferralCents, 0);
    assert.equal(result.file.employerSutaRatePpm, 12_000);
    assert.equal(result.file.ein, RAW_EIN);
    assert.equal(result.file.benefitPlans?.[0]?.id, '401k');
    assert.equal(result.file.payRuns.length, 0);
    assert.equal(result.file.filings.length, 0);
    assert.equal(JSON.stringify(store.files[0]), sourceJson);
    assert.equal(store.files.length, 1);
    assert.equal(result.store.files.length, 2);
    assert.equal(result.store.files[0]?.employees[0]?.ytd?.grossCents, 5_000_00);
  });

  it('is idempotent for the same client/year triple and fails closed on invalid years', () => {
    const first = rolloverPayrollFile(storeWith(payrollFile(2025)), {
      clientId: 'cpa-client-1', sourceTaxYear: 2025, targetTaxYear: 2026,
    });
    const second = rolloverClientPayrollYear(first.store, {
      clientId: 'cpa-client-1', sourceTaxYear: 2025, targetTaxYear: 2026,
    });
    assert.equal(second.alreadyRolledOver, true);
    assert.equal(second.file.fileId, first.file.fileId);
    assert.equal(second.link.hash, first.link.hash);
    assert.equal(second.store.files.length, 2);
    assert.equal(second.file.employees.length, 1);
    assert.throws(() => rolloverClientPayrollYear(storeWith(payrollFile(2025)), {
      clientId: 'cpa-client-1', sourceTaxYear: 2024,
    }), PayrollError);
    assert.throws(() => rolloverClientPayrollYear(storeWith(payrollFile(2025)), {
      clientId: 'cpa-client-1', sourceTaxYear: 2025, targetTaxYear: 2025,
    }), PayrollError);
    assert.throws(() => rolloverClientPayrollYear(storeWith(payrollFile(2025)), {
      clientId: 'cpa-client-1', sourceTaxYear: 2025, targetTaxYear: 2024,
    }), PayrollError);
    const occupied = storeWith(payrollFile(2025), payrollFile(2026, { fileId: 'payroll:cpa-client-1:2026' }));
    assert.throws(() => rolloverClientPayrollYear(occupied, {
      clientId: 'cpa-client-1', sourceTaxYear: 2025, targetTaxYear: 2026,
    }), PayrollError);
  });

  it('additively migrates older and newer client files without dropping unknown fields', () => {
    const older = {
      taxYear: 2025,
      companyName: 'Legacy Co',
      clientId: 'cpa-client-1',
      employees: [{ id: 'e1', fullName: 'Legacy', ssnLast4: '6789', legacyFlag: true }],
      futureTaxTableHint: 'keep-me',
    };
    const migrated = migratePayrollClientFile(older);
    assert.equal(migrated.schemaVersion, '1.0.0');
    assert.equal(migrated.fileId, 'payroll:cpa-client-1:2025');
    assert.equal((migrated as unknown as { futureTaxTableHint: string }).futureTaxTableHint, 'keep-me');
    assert.equal((migrated.employees[0] as unknown as { legacyFlag: boolean }).legacyFlag, true);
    assert.equal(migrated.payRuns.length, 0);
    const newer = migratePayrollClientCatalog({
      files: [{ ...payrollFile(2026), schemaVersion: '1.2.0', nextYearFormBox: 12 }],
      rollovers: [],
      catalogNote: 'cpa-handoff',
    });
    assert.equal(newer.files[0]?.schemaVersion, '1.2.0');
    assert.equal((newer.files[0] as unknown as { nextYearFormBox: number }).nextYearFormBox, 12);
    assert.equal(newer['catalogNote'], 'cpa-handoff');
    const polluted = JSON.parse('{"taxYear":2025,"companyName":"X","__proto__":{"polluted":true},"employees":[]}') as unknown;
    const safe = migratePayrollClientFile(polluted);
    assert.equal(Object.hasOwn(safe, '__proto__'), false);
    assert.equal(({} as { polluted?: boolean }).polluted, undefined);
  });

  it('exports a masked SHA-256 client binder and rejects tampering, schema mismatch, and raw TINs', () => {
    const rolled = rolloverClientPayrollYear(storeWith(payrollFile(2025)), {
      clientId: 'cpa-client-1', sourceTaxYear: 2025,
    });
    const archive = exportClientPayrollArchive(rolled.store, 'cpa-client-1');
    assert.equal(archive.schemaVersion, 'sovereign.payroll.client-archive.v1');
    assert.deepEqual(archive.years, [2025, 2026]);
    assert.equal(archive.payrollFiles.length, 2);
    assert.equal(archive.payRuns.length, 1);
    assert.equal(archive.filings.quarterly941.length, 1);
    assert.equal(archive.filings.annual940.length, 1);
    assert.equal(archive.filings.w2.length, 1);
    assert.equal(archive.rolloverLinks.length, 1);
    const json = JSON.stringify(archive);
    assert.equal(json.includes(RAW_SSN), false);
    assert.equal(json.includes(RAW_EIN), false);
    assert.equal(json.includes(RAW_TIN), false);
    assert.equal(json.includes('***-**-6789'), true);
    assert.equal(json.includes('**-***6789'), true);
    const verified = verifyClientPayrollArchive(archive);
    assert.equal(verified.ok, true);
    assert.equal(verified.manifestSha256, archive.manifestSha256);

    const tamperedPayload = structuredClone(archive) as typeof archive & { clientId: string };
    (tamperedPayload.payrollFiles[0] as { companyName: string }).companyName = 'Tampered Co';
    assert.throws(() => verifyClientPayrollArchive(tamperedPayload), PayrollError);

    const tamperedDigest = structuredClone(archive);
    const first = tamperedDigest.artifacts[0];
    assert.ok(first);
    const artifacts = tamperedDigest.artifacts.map((row, idx) => (idx === 0 ? { ...row, sha256: '0'.repeat(64) } : row));
    assert.throws(() => verifyClientPayrollArchive({ ...tamperedDigest, artifacts }), PayrollError);

    const badSchema = { ...archive, schemaVersion: 'sovereign.payroll.client-archive.v0' };
    assert.throws(() => verifyClientPayrollArchive(badSchema), PayrollError);

    const leaked = structuredClone(archive);
    (leaked.payrollFiles[0] as { ein: string }).ein = RAW_EIN;
    assert.throws(() => verifyClientPayrollArchive(leaked), PayrollError);
  });
});
