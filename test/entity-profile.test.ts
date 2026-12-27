import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  ENTITY_PROFILE_SCHEMA,
  loadEntityProfile,
  maskEntityProfile,
  parseEntityProfile,
  PayrollError,
  saveEntityProfile,
  startPayrollUiServer,
} from '../src/index.ts';
import { ENTITY_PROFILE_MAX_BYTES } from '../src/profile/types.ts';
import { readRegularFileUtf8Bounded } from '../src/storage/fs-atomic.ts';
import { runCli } from '../src/cli/main.ts';
import { maskArchiveRecord } from '../src/client/archive-mask.ts';
import { resolvePayrollDataDir } from '../src/contract/manifest.ts';

const GOLDEN = {
  schemaVersion: ENTITY_PROFILE_SCHEMA,
  companyId: 'co-100',
  clientId: 'cl-200',
  legalName: 'Bayou Fabrication LLC',
  dbaName: 'Bayou Fab',
  entityType: 'smllc',
  ein: '12-3456789',
  address: {
    line1: '100 Main St',
    line2: 'Suite 4',
    city: 'Lake Charles',
    state: 'LA',
    postalCode: '70601',
    country: 'US',
  },
  stateRegistrations: [
    { state: 'LA', accountType: 'withholding', accountNumber: 'LA-99887766' },
    { state: 'LA', accountType: 'suta', accountNumber: 'LA-55443322' },
  ],
  payroll: { periodLock: true },
  salesTax: { parish: 'Calcasieu' },
  fixedAssets: { book: 'federal-tax' },
};

function validProfile(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: ENTITY_PROFILE_SCHEMA,
    legalName: 'Bayou Books LLC',
    dba: 'Bayou Books',
    ein: '12-3456789',
    entityType: 'llc',
    fiscalYearEnd: '12-31',
    accountingBasis: 'cash',
    state: 'LA',
    parish: 'Orleans',
    address: '100 Main St, New Orleans, LA',
    industry: 'Accounting',
    updatedAt: '2026-12-26T00:00:00.000Z',
    ...overrides,
  };
}

function writeGolden(root: string, extra: Record<string, unknown> = {}): void {
  writeFileSync(join(root, 'entity-profile.json'), `${JSON.stringify({ ...GOLDEN, ...extra }, null, 2)}\n`);
}

describe('canonical checklist: sovereign.entity-profile.v1', () => {
  it('1. requires schemaVersion, accepts schema alias, and fails closed on mismatch', () => {
    const viaAlias = parseEntityProfile({ schema: ENTITY_PROFILE_SCHEMA, legalName: 'Alias Co' });
    assert.equal(viaAlias.schemaVersion, ENTITY_PROFILE_SCHEMA);
    assert.equal(viaAlias.legalName, 'Alias Co');
    const matched = parseEntityProfile({
      schema: ENTITY_PROFILE_SCHEMA, schemaVersion: ENTITY_PROFILE_SCHEMA, legalName: 'Both Co',
    });
    assert.equal(matched.legalName, 'Both Co');
    assert.throws(() => parseEntityProfile({ legalName: 'No Schema' }), /schemaVersion/);
    assert.throws(() => parseEntityProfile({ schemaVersion: 'nope', legalName: 'X' }), /schemaVersion/);
    assert.throws(
      () => parseEntityProfile({ schema: ENTITY_PROFILE_SCHEMA, schemaVersion: 'other', legalName: 'X' }),
      /must match/,
    );
  });

  it('2. reads canonical aliases for name, DBA, state, books, fiscal year, and TIN', () => {
    const parsed = parseEntityProfile({
      schemaVersion: ENTITY_PROFILE_SCHEMA,
      entityName: 'Alias Legal LLC',
      dba: 'Alias DBA',
      tin: '123456789',
      filingState: 'TX',
      accountingBasis: 'cash',
      fiscalYearStart: '01-01',
    });
    assert.equal(parsed.legalName, 'Alias Legal LLC');
    assert.equal(parsed.dbaName, 'Alias DBA');
    assert.equal(parsed.tin, '12-3456789');
    assert.equal(parsed.state, 'TX');
    assert.equal(parsed.accountingMethod, 'cash');
    assert.equal(parsed.fiscalYearEnd, '12-31');
    assert.throws(
      () => parseEntityProfile({
        schemaVersion: ENTITY_PROFILE_SCHEMA, legalName: 'A', entityName: 'B',
      }),
      /must match/,
    );
  });

  it('3. accepts object and string addresses and rejects other address types', () => {
    const objectAddr = parseEntityProfile({
      schemaVersion: ENTITY_PROFILE_SCHEMA,
      legalName: 'Object Co',
      address: { street: '9 Oak', city: 'Austin', state: 'TX', zip: '78701' },
    });
    assert.equal(typeof objectAddr.address, 'object');
    assert.equal(objectAddr.addressText.includes('9 Oak'), true);
    assert.equal(objectAddr.state, 'TX');
    const stringAddr = parseEntityProfile({
      schemaVersion: ENTITY_PROFILE_SCHEMA,
      legalName: 'String Co',
      address: '100 Main St, New Orleans, LA',
    });
    assert.equal(stringAddr.address, '100 Main St, New Orleans, LA');
    assert.throws(
      () => parseEntityProfile({ schemaVersion: ENTITY_PROFILE_SCHEMA, legalName: 'Bad', address: 12 }),
      /address must be a string or object/,
    );
  });

  it('4. normalizes entityType in memory, preserves disk spelling, and fails closed on unknown values', () => {
    assert.equal(parseEntityProfile(validProfile({ entityType: 'LLC' })).entityType, 'smllc');
    assert.equal(parseEntityProfile(validProfile({ entityType: 'single-member llc' })).entityType, 'smllc');
    assert.equal(parseEntityProfile(validProfile({ entityType: 's_corporation' })).entityType, 's_corp');
    assert.equal(parseEntityProfile(validProfile({ entityType: 'estate' })).entityType, 'estate');
    assert.throws(() => parseEntityProfile(validProfile({ entityType: 'not-a-type' })), /not-a-type/);
    const root = mkdtempSync(join(tmpdir(), 'spay-etype-'));
    try {
      writeFileSync(join(root, 'entity-profile.json'), JSON.stringify(validProfile({ entityType: 'llc' })));
      const loaded = loadEntityProfile(root);
      assert.ok(loaded);
      assert.equal(loaded.entityType, 'smllc');
      saveEntityProfile(root, loaded);
      const disk = JSON.parse(readFileSync(join(root, 'entity-profile.json'), 'utf8')) as { entityType: string };
      assert.equal(disk.entityType, 'llc');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('5. validates EIN/TIN, normalizes to XX-XXXXXXX, and masks invalid values in errors', () => {
    assert.equal(parseEntityProfile(validProfile({ ein: '123456789' })).ein, '12-3456789');
    assert.equal(parseEntityProfile(validProfile({ tin: '98-7654321' })).tin, '98-7654321');
    try {
      parseEntityProfile(validProfile({ ein: '12-345678' }));
      assert.fail('expected invalid EIN to throw');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      assert.equal(msg.includes('12-345678'), false);
      assert.equal(msg.includes('12345678'), false);
      assert.ok(msg.includes('**-***'));
    }
  });

  it('6. preserves unknown root and nested keys on read-modify-write', () => {
    const root = mkdtempSync(join(tmpdir(), 'spay-additive-'));
    try {
      writeGolden(root, {
        workpapers: { binder: 'keep-me' },
        dba: 'Legacy DBA',
        dbaName: 'Legacy DBA',
      });
      const loaded = loadEntityProfile(root);
      assert.ok(loaded);
      assert.equal(loaded.clientId, 'cl-200');
      saveEntityProfile(root, parseEntityProfile({ ...loaded.disk, legalName: 'Bayou Fabrication LLC' }));
      const disk = JSON.parse(readFileSync(join(root, 'entity-profile.json'), 'utf8')) as Record<string, unknown>;
      assert.equal(disk['clientId'], 'cl-200');
      assert.deepEqual(disk['salesTax'], { parish: 'Calcasieu' });
      assert.deepEqual(disk['fixedAssets'], { book: 'federal-tax' });
      assert.deepEqual(disk['payroll'], { periodLock: true });
      assert.deepEqual(disk['workpapers'], { binder: 'keep-me' });
      assert.equal(disk['dba'], 'Legacy DBA');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('7. fails closed on hostile, oversized, invalid, and symlink profiles', () => {
    const root = mkdtempSync(join(tmpdir(), 'spay-profile-bad-'));
    try {
      assert.throws(() => parseEntityProfile(null), PayrollError);
      assert.throws(() => parseEntityProfile([]), PayrollError);
      assert.throws(() => parseEntityProfile(validProfile({ schemaVersion: 'nope' })), /schemaVersion/);
      assert.throws(() => parseEntityProfile(validProfile({ legalName: '' })), /legalName/);
      assert.throws(() => parseEntityProfile(validProfile({ legalName: 12 })), /must be a string/);
      const poisoned = validProfile();
      Object.defineProperty(poisoned, '__proto__', { value: { polluted: true }, enumerable: true });
      assert.throws(() => parseEntityProfile(poisoned), /reserved key/);
      assert.throws(
        () => parseEntityProfile(validProfile({ salesTax: { constructor: { polluted: true } } })),
        /reserved key/,
      );
      writeFileSync(join(root, 'entity-profile.json'), '{not json');
      assert.throws(() => loadEntityProfile(root), /not valid JSON/);
      writeFileSync(join(root, 'entity-profile.json'), 'x'.repeat(ENTITY_PROFILE_MAX_BYTES + 8));
      assert.throws(() => loadEntityProfile(root), /byte read limit/);
      assert.throws(() => readRegularFileUtf8Bounded(join(root, 'entity-profile.json'), 0), /maxBytes/);
      if (process.platform !== 'win32') {
        const linkRoot = mkdtempSync(join(tmpdir(), 'spay-profile-link-'));
        try {
          writeFileSync(join(root, 'real.json'), JSON.stringify(validProfile()));
          symlinkSync(join(root, 'real.json'), join(linkRoot, 'entity-profile.json'));
          assert.throws(() => loadEntityProfile(linkRoot), /SYMLINK_REJECTED|symlink/i);
        } finally {
          rmSync(linkRoot, { recursive: true, force: true });
        }
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('golden fixture round-trip and masking', () => {
  it('round-trips the golden fixture without rewriting sibling namespaces', () => {
    const root = mkdtempSync(join(tmpdir(), 'spay-golden-'));
    try {
      writeGolden(root);
      const loaded = loadEntityProfile(root);
      assert.ok(loaded);
      assert.equal(loaded.schemaVersion, ENTITY_PROFILE_SCHEMA);
      assert.equal(loaded.companyId, 'co-100');
      assert.equal(loaded.clientId, 'cl-200');
      assert.equal(loaded.legalName, 'Bayou Fabrication LLC');
      assert.equal(loaded.dbaName, 'Bayou Fab');
      assert.equal(loaded.entityType, 'smllc');
      assert.equal(loaded.ein, '12-3456789');
      assert.equal(typeof loaded.address, 'object');
      assert.equal(loaded.stateRegistrations[0]?.accountNumber, 'LA-99887766');
      assert.equal(loaded.stateRegistrations[1]?.accountNumber, 'LA-55443322');
      saveEntityProfile(root, loaded);
      const disk = JSON.parse(readFileSync(join(root, 'entity-profile.json'), 'utf8')) as typeof GOLDEN;
      assert.deepEqual(disk, GOLDEN);
      const stringRoot = mkdtempSync(join(tmpdir(), 'spay-golden-str-'));
      try {
        writeGolden(stringRoot, { address: '100 Main St, Lake Charles, LA 70601' });
        const stringLoaded = loadEntityProfile(stringRoot);
        assert.ok(stringLoaded);
        saveEntityProfile(stringRoot, stringLoaded);
        const stringDisk = JSON.parse(readFileSync(join(stringRoot, 'entity-profile.json'), 'utf8')) as { address: string };
        assert.equal(stringDisk.address, '100 Main St, Lake Charles, LA 70601');
      } finally {
        rmSync(stringRoot, { recursive: true, force: true });
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('masks EIN, TIN, and state account numbers across CLI, JSON, UI, API, and archive output', async () => {
    const root = mkdtempSync(join(tmpdir(), 'spay-mask-'));
    try {
      writeGolden(root, {
        tin: '98-7654321',
        payrollAccountIds: { LA: 'LA-99887766' },
        stateTaxIds: { LA: 'LA-55443322' },
      });
      const loaded = loadEntityProfile(root);
      assert.ok(loaded);
      const masked = maskEntityProfile(loaded);
      assert.equal(masked.ein, '**-***6789');
      assert.equal(masked.tin, '**-***4321');
      assert.equal(masked.stateRegistrations[0]?.accountNumber, '****7766');
      assert.equal(JSON.stringify(masked).includes('12-3456789'), false);
      assert.equal(JSON.stringify(masked).includes('LA-99887766'), false);

      const out: string[] = [];
      const err: string[] = [];
      const code = await runCli(['profile', '--dir', root, '--json'], {
        stdout: (t) => out.push(t),
        stderr: (t) => err.push(t),
        facts: { stdoutIsTty: false, stdinIsTty: false, env: {}, argv: [] },
        isStderrTty: false,
      });
      assert.equal(code, 0);
      assert.equal(out.join('\n').includes('12-3456789'), false);
      assert.equal(out.join('\n').includes('LA-99887766'), false);
      assert.ok(out.join('\n').includes('**-***6789'));

      const payrollDir = resolvePayrollDataDir(null, root);
      const server = await startPayrollUiServer({ payrollDataDir: payrollDir, workspaceRoot: root });
      try {
        const html = await (await fetch(server.url)).text();
        assert.equal(html.includes('12-3456789'), false);
        assert.equal(html.includes('LA-99887766'), false);
        const api = await (await fetch(`${server.url}api/entity-profile`)).text();
        assert.equal(api.includes('12-3456789'), false);
        assert.equal(api.includes('98-7654321'), false);
        assert.equal(api.includes('LA-55443322'), false);
        assert.ok(api.includes('**-***6789'));
      } finally {
        await server.close();
      }

      const archived = maskArchiveRecord({
        ein: '12-3456789',
        tin: '98-7654321',
        payrollAccountIds: { LA: 'LA-99887766' },
        stateTaxIds: { LA: 'LA-55443322' },
        stateRegistrations: [{ accountNumber: 'LA-99887766' }],
      }) as Record<string, unknown>;
      const archivedText = JSON.stringify(archived);
      assert.equal(archivedText.includes('12-3456789'), false);
      assert.equal(archivedText.includes('LA-99887766'), false);
      assert.equal(archivedText.includes('LA-55443322'), false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('round-trips a valid profile atomically and pre-fills from disk', () => {
    const root = mkdtempSync(join(tmpdir(), 'spay-profile-'));
    try {
      assert.equal(loadEntityProfile(root), null);
      const saved = saveEntityProfile(root, parseEntityProfile(validProfile()));
      assert.equal(saved.ein, '12-3456789');
      assert.equal(saved.legalName, 'Bayou Books LLC');
      const loaded = loadEntityProfile(root);
      assert.equal(loaded?.schemaVersion, ENTITY_PROFILE_SCHEMA);
      assert.equal(loaded?.dba, 'Bayou Books');
      assert.equal(loaded?.state, 'LA');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
