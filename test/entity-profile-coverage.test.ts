import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
  verifyClientPayrollArchive,
} from '../src/index.ts';
import { CLIENT_ARCHIVE_SCHEMA } from '../src/client/types.ts';
import { maskArchiveRecord } from '../src/client/archive-mask.ts';
import { runCli } from '../src/cli/main.ts';
import { handleProfileCli } from '../src/cli/profile-command.ts';
import { sameProfileEin, maskProfileAccount, maskProfileEin } from '../src/profile/ein.ts';
import { sameEntityType } from '../src/profile/entity-type.ts';
import { redactProfileText } from '../src/profile/mask.ts';
import { serializeEntityProfile } from '../src/profile/serialize.ts';
import { buildEntityProfile } from '../src/profile/validate.ts';
import { saveCompanySetup } from '../src/ui/company-save.ts';
import { resolvePayrollDataDir } from '../src/contract/manifest.ts';

function base(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { schemaVersion: ENTITY_PROFILE_SCHEMA, legalName: 'Coverage Co', ...overrides };
}

function cliIo(): { stdout: string[]; stderr: string[]; io: Parameters<typeof runCli>[1] } {
  const stdout: string[] = [];
  const stderr: string[] = [];
  return {
    stdout,
    stderr,
    io: {
      stdout: (text) => stdout.push(text),
      stderr: (text) => stderr.push(text),
      facts: { stdoutIsTty: false, stdinIsTty: false, env: {}, argv: [] },
      isStderrTty: false,
    },
  };
}

describe('entity-profile branch coverage', () => {
  it('covers address aliases, fiscal calendar, books, and taxYear branches', () => {
    const withLine2 = parseEntityProfile(base({
      address: { line1: '1 Main', line2: 'Apt 2', city: 'Austin', state: 'tx', postalCode: '78701', country: 'US' },
    }));
    assert.equal(typeof withLine2.address, 'object');
    assert.equal(withLine2.addressText.includes('Apt 2'), true);
    assert.equal(parseEntityProfile(base({ address: null })).address, '');
    assert.throws(() => parseEntityProfile(base({
      address: { line1: 'A', street: 'B', city: 'X', state: 'LA', postalCode: '1' },
    })), /must match/);
    assert.throws(() => parseEntityProfile(base({
      address: { line1: 'A', city: 'X', state: 'LA', postalCode: '1', zip: '2' },
    })), /must match/);
    assert.throws(() => parseEntityProfile(base({ address: 'x'.repeat(241) })), /address is invalid/);
    assert.throws(() => parseEntityProfile(base({ address: { line1: 'A', city: 'X', state: 'ZZ', postalCode: '1' } })), /US state/);
    assert.equal(parseEntityProfile(base({ fiscalYearEnd: '2026-06-30' })).fiscalYearEnd, '06-30');
    assert.equal(parseEntityProfile(base({ fiscalYearStart: '03-01' })).fiscalYearEnd, '02-28');
    assert.equal(parseEntityProfile(base({ fiscalYearStart: '2024-03-01' })).fiscalYearEnd, '02-29');
    assert.equal(parseEntityProfile(base({ fiscalYearStart: '2025-03-01' })).fiscalYearEnd, '02-28');
    assert.equal(parseEntityProfile(base({ fiscalYearStart: '2024-02-29' })).fiscalYearEnd, '02-28');
    assert.throws(() => parseEntityProfile(base({ fiscalYearStart: 'nope' })), /fiscalYearStart/);
    assert.throws(() => parseEntityProfile(base({ fiscalYearStart: '2025-02-29' })), /real calendar date/);
    assert.throws(() => parseEntityProfile(base({ fiscalYearEnd: 'nope' })), /fiscalYearEnd/);
    assert.equal(parseEntityProfile(base({ accountingMethod: 'hybrid' })).accountingMethod, 'hybrid');
    assert.throws(() => parseEntityProfile(base({ accountingMethod: 'other' })), /accountingMethod/);
    assert.equal(parseEntityProfile(base({ taxYear: 2026 })).taxYear, 2026);
    assert.throws(() => parseEntityProfile(base({ taxYear: 1899 })), /taxYear/);
    assert.throws(() => parseEntityProfile(base({ taxYear: 2026.5 })), /taxYear/);
    assert.throws(() => parseEntityProfile(base({ dbaName: 'A', dba: 'B' })), /must match/);
    assert.throws(() => parseEntityProfile(base({ updatedAt: 'yesterday' })), /updatedAt/);
    assert.throws(() => parseEntityProfile(base({ legalName: '' })), /legalName/);
    const built = buildEntityProfile({ legalName: 'Built Co', entityType: 'c_corp' });
    assert.equal(built.entityType, 'c_corp');
    assert.equal(built.updatedAt.endsWith('Z'), true);
  });

  it('covers registration maps, aliases, and fail-closed row validation', () => {
    const aliased = parseEntityProfile(base({
      stateRegistrations: [{
        state: 'LA', accountType: 'suta', registrationId: 'LA-1111', effectiveDate: '2026-01-01',
      }],
    }));
    assert.equal(aliased.stateRegistrations[0]?.accountNumber, 'LA-1111');
    const fromMaps = parseEntityProfile(base({
      stateTaxIds: { LA: 'LA-2222' },
      payrollAccountIds: { TXWH: 'TX-3333' },
    }));
    assert.equal(fromMaps.stateRegistrations.length, 2);
    assert.throws(() => parseEntityProfile(base({
      stateRegistrations: [{ state: 'LA', accountNumber: 'A', registrationId: 'B' }],
    })), /must match/);
    assert.throws(() => parseEntityProfile(base({
      stateRegistrations: [{ state: 'LA' }],
    })), /accountNumber is required/);
    assert.throws(() => parseEntityProfile(base({
      stateRegistrations: [{ accountNumber: 'LA-1' }],
    })), /state is required/);
    assert.throws(() => parseEntityProfile(base({ stateRegistrations: ['nope'] })), /must be an object/);
    assert.throws(() => parseEntityProfile(base({
      stateRegistrations: [{ state: 'LA', accountNumber: 'A', effectiveDate: '01-01-2026' }],
    })), /effectiveDate/);
    assert.throws(() => parseEntityProfile(base({ stateRegistrations: {} })), /must be an array/);
    assert.throws(() => parseEntityProfile(base({
      stateRegistrations: Array.from({ length: 65 }, () => ({ state: 'LA', accountNumber: 'A1' })),
    })), /exceeds 64/);
    assert.throws(() => parseEntityProfile(base({ stateTaxIds: [] })), /must be an object/);
    assert.throws(() => parseEntityProfile(base({ payrollAccountIds: { LA: 12 } })), /must be a string/);
  });

  it('covers EIN helpers, masking, redaction, and serialize write branches', () => {
    assert.equal(maskProfileAccount(''), '');
    assert.equal(maskProfileAccount('12'), '****');
    assert.equal(maskProfileAccount('LA-99887766'), '****7766');
    assert.equal(maskProfileEin('12'), '**-******');
    assert.equal(sameProfileEin('', ''), true);
    assert.equal(sameProfileEin('123456789', '12-3456789'), true);
    assert.equal(sameProfileEin('bad', 'bad'), true);
    assert.equal(sameProfileEin('bad', 'worse'), false);
    assert.equal(sameEntityType('', ''), true);
    assert.equal(sameEntityType('llc', 'smllc'), true);
    assert.equal(sameEntityType('nope', 'nope'), true);
    assert.equal(sameEntityType('nope', 'other'), false);
    assert.equal(redactProfileText('EIN 12-3456789 TIN 123456789').includes('12-3456789'), false);
    const emptyIds = parseEntityProfile(base());
    const maskedEmpty = maskEntityProfile(emptyIds);
    assert.equal(maskedEmpty.ein, '');
    assert.equal(maskedEmpty.tin, '');

    const root = mkdtempSync(join(tmpdir(), 'spay-ser-'));
    try {
      const created = saveEntityProfile(root, parseEntityProfile(base({
        companyId: 'co-1', ein: '123456789', entityType: 'llc', dbaName: 'Old DBA',
        address: '1 Main', state: 'LA', fiscalYearEnd: '12-31', accountingMethod: 'cash',
      })));
      const edited = parseEntityProfile({
        ...created.disk,
        legalName: 'Coverage Co',
        companyId: 'co-2',
        ein: '98-7654321',
        entityType: 's_corp',
        dbaName: 'New DBA',
        address: '2 Main',
        state: 'TX',
        fiscalYearEnd: '06-30',
        accountingMethod: 'hybrid',
        taxYear: 2026,
        updatedAt: '2026-12-27T00:00:00.000Z',
      });
      saveEntityProfile(root, edited);
      const disk = JSON.parse(readFileSync(join(root, 'entity-profile.json'), 'utf8')) as Record<string, unknown>;
      assert.equal(disk['companyId'], 'co-2');
      assert.equal(disk['ein'], '98-7654321');
      assert.equal(disk['entityType'], 's_corp');
      assert.equal(disk['dbaName'], 'New DBA');
      assert.equal(disk['address'], '2 Main');
      const addedEin = serializeEntityProfile(
        parseEntityProfile(base({ ein: '12-3456789', entityType: 'partnership' })),
        { schemaVersion: ENTITY_PROFILE_SCHEMA, legalName: 'Coverage Co' },
      );
      assert.equal(addedEin['ein'], '12-3456789');
      assert.equal(addedEin['entityType'], 'partnership');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('covers CLI profile text/json/error paths and archive account-map masking', async () => {
    const root = mkdtempSync(join(tmpdir(), 'spay-cli-prof-'));
    try {
      const missing = cliIo();
      assert.equal(await runCli(['profile', '--dir', root], missing.io), 2);
      assert.ok(missing.stderr.join('\n').includes('not found'));
      writeFileSync(join(root, 'entity-profile.json'), JSON.stringify(base({
        ein: '12-3456789', entityType: 'smllc',
      })));
      const text = cliIo();
      assert.equal(await runCli(['profile', '--dir', root], text.io), 0);
      assert.ok(text.stdout.join('\n').includes('**-***6789'));
      assert.equal(text.stdout.join('\n').includes('12-3456789'), false);
      writeFileSync(join(root, 'entity-profile.json'), '{bad');
      const bad = cliIo();
      assert.equal(handleProfileCli(['profile', '--dir', root], bad.io), 2);
      assert.ok(bad.stderr.join('\n').includes('not valid JSON'));
      const archived = maskArchiveRecord({
        payrollAccountIds: { LA: 'LA-99887766', skip: { nested: 'LA-11112222' } },
        stateTaxIds: 'not-a-map',
      }) as Record<string, unknown>;
      assert.equal(JSON.stringify(archived).includes('LA-99887766'), false);
      assert.throws(() => verifyClientPayrollArchive({
        schemaVersion: CLIENT_ARCHIVE_SCHEMA,
        clientId: 'c1',
        payrollAccountIds: { LA: 'LA-99887766' },
      }), PayrollError);
      assert.throws(() => verifyClientPayrollArchive({
        schemaVersion: CLIENT_ARCHIVE_SCHEMA,
        clientId: 'c1',
        payrollAccountIds: { LA: '****7766' },
        stateTaxIds: 'plain',
      }), PayrollError);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('covers company-save address, entityType, and validation branches', () => {
    const root = mkdtempSync(join(tmpdir(), 'spay-co-save-'));
    const payrollDataDir = resolvePayrollDataDir(null, root);
    try {
      saveEntityProfile(root, parseEntityProfile(base({
        entityType: 'llc',
        address: { line1: '100 Main St', city: 'Lake Charles', state: 'LA', postalCode: '70601' },
        accountingMethod: 'accrual',
      })));
      const form = new Map<string, string>([
        ['legalName', 'Coverage Co'],
        ['dba', 'Coverage'],
        ['ein', '123456789'],
        ['entityType', 'smllc'],
        ['fiscalYearEnd', '12-31'],
        ['accountingBasis', 'hybrid'],
        ['state', 'LA'],
        ['parish', 'Calcasieu'],
        ['address', '100 Main St, Lake Charles, LA, 70601'],
        ['industry', 'Services'],
        ['payFrequency', 'biweekly'],
        ['defaultPayMethod', 'check'],
        ['bankAccountType', 'checking'],
      ]);
      saveCompanySetup({ payrollDataDir, workspaceRoot: root, form, vault: {} });
      const disk = JSON.parse(readFileSync(join(root, 'entity-profile.json'), 'utf8')) as {
        entityType: string; address: { line1: string }; accountingMethod: string;
      };
      assert.equal(disk.entityType, 'llc');
      assert.equal(disk.address.line1, '100 Main St');
      assert.equal(disk.accountingMethod, 'hybrid');
      form.set('address', '200 Oak St');
      form.set('entityType', 's_corp');
      saveCompanySetup({ payrollDataDir, workspaceRoot: root, form, vault: {} });
      const changed = JSON.parse(readFileSync(join(root, 'entity-profile.json'), 'utf8')) as {
        entityType: string; address: { line1: string };
      };
      assert.equal(changed.entityType, 's_corp');
      assert.equal(changed.address.line1, '200 Oak St');
      form.set('legalName', '');
      assert.throws(() => saveCompanySetup({ payrollDataDir, workspaceRoot: root, form, vault: {} }), /Legal name/);
      form.set('legalName', 'Coverage Co');
      form.set('accountingBasis', 'other');
      assert.throws(() => saveCompanySetup({ payrollDataDir, workspaceRoot: root, form, vault: {} }), /Accounting method/);
      form.set('accountingBasis', 'cash');
      form.set('defaultPayMethod', 'wire');
      assert.throws(() => saveCompanySetup({ payrollDataDir, workspaceRoot: root, form, vault: {} }), /pay method/);
      form.set('defaultPayMethod', 'check');
      form.set('bankAccountNumber', '12');
      assert.throws(() => saveCompanySetup({ payrollDataDir, workspaceRoot: root, form, vault: {} }), /Account number/);
      form.set('bankAccountNumber', '');
      form.set('bankRoutingNumber', '123');
      assert.throws(() => saveCompanySetup({ payrollDataDir, workspaceRoot: root, form, vault: {} }), /Routing number/);
      form.set('bankRoutingNumber', '');
      form.set('ein', '12');
      assert.throws(() => saveCompanySetup({ payrollDataDir, workspaceRoot: root, form, vault: {} }), /EIN must be 9 digits/);
      form.set('ein', '');
      form.set('nextCheckNumber', '0');
      assert.throws(() => saveCompanySetup({ payrollDataDir, workspaceRoot: root, form, vault: {} }), /check number/);
      const loaded = loadEntityProfile(root);
      assert.ok(loaded);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
