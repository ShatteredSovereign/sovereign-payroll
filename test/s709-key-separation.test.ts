import assert from 'node:assert/strict';
import { cpSync, existsSync, symlinkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  loadPayrollStore,
  PayrollError,
  resolvePayrollDataDir,
  resolveVaultKey,
  savePayrollStore,
  upsertEmployee,
  type EmployeeRecord,
} from '../src/index.ts';

interface Fixture {
  readonly root: string;
  readonly dataDir: string;
  readonly keyDir: string;
}

function withFixture(fn: (f: Fixture) => void): void {
  const root = mkdtempSync(join(tmpdir(), 'spay-s709-'));
  const prev = process.env['SOVEREIGN_KEY_DIR'];
  const keyDir = join(root, 'keys');
  process.env['SOVEREIGN_KEY_DIR'] = keyDir;
  for (const k of ['SOVEREIGN_PAYROLL_KEY', 'SOVEREIGN_VAULT_KEY', 'SOVEREIGN_VAULT_KEYFILE', 'SOVEREIGN_VAULT_REQUIRE_KEY']) {
    Reflect.deleteProperty(process.env, k);
  }
  try {
    fn({ root, dataDir: resolvePayrollDataDir(null, join(root, 'data')), keyDir });
  } finally {
    if (prev === undefined) Reflect.deleteProperty(process.env, 'SOVEREIGN_KEY_DIR');
    else process.env['SOVEREIGN_KEY_DIR'] = prev;
    rmSync(root, { recursive: true, force: true });
  }
}

function keyFilesUnder(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...keyFilesUnder(full));
    else if (entry.name.endsWith('.key') || entry.name === '.vault.key') found.push(full);
  }
  return found;
}

const ROUTING = '065000090';
const ACCOUNT = '000987654321';

function seedEmployee(dataDir: string): void {
  const emp: EmployeeRecord = {
    id: 'e-s709',
    fullName: 'Key Separation',
    ssnLast4: '4242',
    payType: 'salary',
    rateCents: 9_000_000,
    payFrequency: 'biweekly',
    filingStatus: 'single',
    stateCode: 'LA',
    routingNumber: ROUTING,
    accountNumber: ACCOUNT,
  };
  upsertEmployee(dataDir, emp, { companyName: 'S7-09 LLC', taxYear: 2026 });
}

describe('S7-09 vault key separation from the payroll data directory', () => {
  it('(a) writes no .key file anywhere inside dataDir and keeps the external key 0600 in a 0700 dir', () => {
    withFixture(({ dataDir, keyDir }) => {
      seedEmployee(dataDir);
      assert.equal(loadPayrollStore(dataDir).employees[0]?.accountNumber, ACCOUNT);
      assert.deepEqual(keyFilesUnder(dataDir), []);
      const keys = keyFilesUnder(keyDir);
      assert.equal(keys.length, 1);
      assert.match(keys[0] ?? '', /sovereign-payroll-[0-9a-f]{16}\.key$/);
      if (process.platform !== 'win32') {
        assert.equal(statSync(keys[0] ?? '').mode & 0o777, 0o600);
        assert.equal(statSync(keyDir).mode & 0o777, 0o700);
      }
    });
  });

  it('(b) copying dataDir alone cannot decrypt without the external key', () => {
    withFixture(({ root, dataDir, keyDir }) => {
      seedEmployee(dataDir);
      const copy = join(root, 'stolen-backup');
      cpSync(dataDir, copy, { recursive: true });
      assert.deepEqual(keyFilesUnder(copy), []);
      const keyHex = readFileSync(keyFilesUnder(keyDir)[0] ?? '', 'utf8').trim();
      assert.ok(!readFileSync(join(copy, 'payroll-store.json'), 'utf8').includes(keyHex));
      assert.throws(
        () => loadPayrollStore(copy),
        (err: unknown) => err instanceof PayrollError && err.code === 'VAULT_KEY_REQUIRED',
      );
      // Even pointing the copy at the original key directory fails: the key filename is bound to the canonical dataDir.
      assert.throws(
        () => loadPayrollStore(copy),
        (err: unknown) => err instanceof PayrollError && err.code === 'VAULT_KEY_REQUIRED',
      );
    });
  });

  it('(c) SOVEREIGN_KEY_DIR or explicit keyfile inside dataDir fails closed without writing a key', () => {
    withFixture(({ dataDir }) => {
      for (const inside of [dataDir, join(dataDir, 'keys')]) {
        process.env['SOVEREIGN_KEY_DIR'] = inside;
        assert.throws(
          () => savePayrollStore(dataDir, loadPayrollStore(dataDir)),
          (err: unknown) => err instanceof PayrollError && err.code === 'VAULT_KEY_LOCATION',
        );
      }
      Reflect.deleteProperty(process.env, 'SOVEREIGN_KEY_DIR');
      assert.throws(
        () => resolveVaultKey(dataDir, { keyFilePath: join(dataDir, 'mine.key') }, 'write'),
        (err: unknown) => err instanceof PayrollError && err.code === 'VAULT_KEY_LOCATION',
      );
      assert.throws(
        () => resolveVaultKey(dataDir, { env: { SOVEREIGN_KEY_DIR: join(dataDir, 'nested') } }, 'write'),
        (err: unknown) => err instanceof PayrollError && err.code === 'VAULT_KEY_LOCATION',
      );
      assert.deepEqual(keyFilesUnder(dataDir), []);
      assert.equal(existsSync(join(dataDir, 'keys')), false);
    });
  });

  it('(d) legacy co-located .vault.key migrates out of dataDir and still decrypts', () => {
    withFixture(({ dataDir, keyDir }) => {
      seedEmployee(dataDir);
      const external = keyFilesUnder(keyDir)[0] ?? '';
      const legacy = join(dataDir, '.vault.key');
      cpSync(external, legacy);
      rmSync(external);
      const loaded = loadPayrollStore(dataDir);
      assert.equal(loaded.employees[0]?.routingNumber, ROUTING);
      assert.equal(existsSync(legacy), false);
      assert.deepEqual(keyFilesUnder(dataDir), []);
      assert.equal(keyFilesUnder(keyDir).length, 1);
      assert.equal(loadPayrollStore(dataDir).employees[0]?.accountNumber, ACCOUNT);
    });
  });

  it('(d2) legacy co-located key that cannot be verified is left in place and fails closed', () => {
    withFixture(({ dataDir, keyDir }) => {
      seedEmployee(dataDir);
      const legacy = join(dataDir, '.vault.key');
      writeFileSync(legacy, 'ab'.repeat(32) + '\n', { mode: 0o600 });
      for (const k of keyFilesUnder(keyDir)) rmSync(k);
      assert.throws(
        () => loadPayrollStore(dataDir),
        (err: unknown) => err instanceof PayrollError && err.code === 'VAULT_DECRYPT_FAILED',
      );
      assert.equal(existsSync(legacy), true);
    });
  });

  it('migrates the legacy key out even when an explicit env passphrase is supplied', () => {
    withFixture(({ dataDir, keyDir }) => {
      seedEmployee(dataDir);
      const external = keyFilesUnder(keyDir)[0] ?? '';
      cpSync(external, join(dataDir, '.vault.key'));
      rmSync(external);
      process.env['SOVEREIGN_PAYROLL_KEY'] = 'passphrase-for-s709';
      try {
        // Store was encrypted with the keyfile, so the passphrase cannot decrypt; migration must not delete a key it cannot verify.
        assert.throws(() => loadPayrollStore(dataDir), PayrollError);
        // The legacy key itself decrypts the store, so it is verified, moved out, and the co-located copy removed.
        assert.equal(existsSync(join(dataDir, '.vault.key')), false);
        assert.deepEqual(keyFilesUnder(dataDir), []);
      } finally {
        Reflect.deleteProperty(process.env, 'SOVEREIGN_PAYROLL_KEY');
      }
      assert.equal(loadPayrollStore(dataDir).employees[0]?.accountNumber, ACCOUNT);
    });
  });

  it('rejects a symlinked external key directory', () => {
    withFixture(({ root, dataDir }) => {
      if (process.platform === 'win32') return;
      const real = join(root, 'real-keys');
      mkdirSync(real, { mode: 0o700 });
      const link = join(root, 'link-keys');
      symlinkSync(real, link);
      process.env['SOVEREIGN_KEY_DIR'] = link;
      assert.throws(() => resolveVaultKey(dataDir, undefined, 'write'), PayrollError);
    });
  });
});
