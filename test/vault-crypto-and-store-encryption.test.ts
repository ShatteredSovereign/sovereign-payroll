import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  decryptVaultPayload,
  encryptVaultPayload,
  isVaultEnvelope,
  loadPayrollStore,
  maskSensitiveDigits,
  migratePayrollStoreToEncrypted,
  PAYROLL_STORE_AAD,
  PayrollError,
  redactPayrollSnapshot,
  resolvePayrollDataDir,
  resolveVaultKey,
  savePayrollStore,
  startPayrollUiServer,
  upsertContractor,
  upsertEmployee,
  VAULT_ALG,
  VAULT_ENVELOPE_FORMAT,
  type EmployeeRecord,
  type PayrollStoreSnapshot,
} from '../src/index.ts';

function withTempDir(fn: (dir: string) => void | Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'spay-vault-'));
  return Promise.resolve(fn(dir)).finally(() => {
    rmSync(dir, { recursive: true, force: true });
  });
}

function withEnv(vars: Record<string, string | undefined>, fn: () => void | Promise<void>): Promise<void> {
  const prev = new Map<string, string | undefined>();
  for (const [k, v] of Object.entries(vars)) {
    prev.set(k, process.env[k]);
    if (v === undefined) Reflect.deleteProperty(process.env, k);
    else process.env[k] = v;
  }
  return Promise.resolve(fn()).finally(() => {
    for (const [k, v] of prev.entries()) {
      if (v === undefined) Reflect.deleteProperty(process.env, k);
      else process.env[k] = v;
    }
  });
}

describe('vault-crypto AES-256-GCM authenticated encryption and payroll store at-rest security', () => {
  it('round-trips passphrase (scrypt) and 32-byte key (hkdf-sha256) with fresh IVs', () => {
    const payload = JSON.stringify({ routingNumber: '065000090', accountNumber: '000987654321' });
    const env1 = encryptVaultPayload(payload, 'correct-horse-battery-staple', PAYROLL_STORE_AAD);
    const env2 = encryptVaultPayload(payload, 'correct-horse-battery-staple', PAYROLL_STORE_AAD);
    assert.equal(env1.format, VAULT_ENVELOPE_FORMAT);
    assert.equal(env1.alg, VAULT_ALG);
    assert.equal(env1.kdf, 'scrypt');
    assert.notEqual(env1.iv, env2.iv);
    assert.notEqual(env1.salt, env2.salt);
    assert.notEqual(env1.ciphertext, env2.ciphertext);
    assert.equal(decryptVaultPayload(env1, 'correct-horse-battery-staple', PAYROLL_STORE_AAD), payload);

    const rawKey = randomBytes(32);
    const envRaw = encryptVaultPayload(payload, rawKey, PAYROLL_STORE_AAD);
    assert.equal(envRaw.kdf, 'hkdf-sha256');
    assert.equal(decryptVaultPayload(envRaw, rawKey, PAYROLL_STORE_AAD), payload);
    assert.equal(isVaultEnvelope(envRaw), true);
    assert.equal(isVaultEnvelope({ schemaVersion: '1.0.0' }), false);
    assert.equal(isVaultEnvelope(null), false);
  });

  it('fails closed on tampered ciphertext, auth tag, IV, salt, AAD, alg, kdf, or wrong key without leaking secrets', () => {
    const secretPass = 'super-secret-passphrase-999';
    const payload = '{"routingNumber":"065000090","accountNumber":"000987654321"}';
    const env = encryptVaultPayload(payload, secretPass, PAYROLL_STORE_AAD);

    const flipFirstByte = (b64: string): string => {
      const buf = Buffer.from(b64, 'base64');
      buf[0] = (buf[0] ?? 0) ^ 0xff;
      return buf.toString('base64');
    };

    const tamperedCases: unknown[] = [
      { ...env, ciphertext: flipFirstByte(env.ciphertext) },
      { ...env, tag: flipFirstByte(env.tag) },
      { ...env, iv: flipFirstByte(env.iv) },
      { ...env, salt: flipFirstByte(env.salt) },
      { ...env, aad: 'sovereign-eforms:eforms-store:v1' },
      { ...env, alg: 'aes-256-cbc' },
      { ...env, kdf: 'pbkdf2' },
      { ...env, tag: Buffer.alloc(8).toString('base64') },
      { ...env, iv: 12345 },
      'not-an-envelope',
    ];

    for (const bad of tamperedCases) {
      assert.throws(
        () => decryptVaultPayload(bad, secretPass, PAYROLL_STORE_AAD),
        (err: unknown) => err instanceof PayrollError && err.code === 'VAULT_DECRYPT_FAILED',
      );
    }

    assert.throws(
      () => decryptVaultPayload(env, 'wrong-passphrase-xyz', PAYROLL_STORE_AAD),
      (err: unknown) => {
        assert.ok(err instanceof PayrollError);
        assert.equal(err.code, 'VAULT_DECRYPT_FAILED');
        assert.ok(!err.message.includes('wrong-passphrase-xyz'));
        assert.ok(!err.message.includes('065000090'));
        assert.ok(!err.message.includes('000987654321'));
        return true;
      },
    );

    // Cross-AAD mismatch on decrypt
    assert.throws(
      () => decryptVaultPayload(env, secretPass, 'other-purpose:v1'),
      (err: unknown) => err instanceof PayrollError && err.code === 'VAULT_DECRYPT_FAILED',
    );

    // Invalid key material & empty AAD
    assert.throws(
      () => encryptVaultPayload(payload, '   ', PAYROLL_STORE_AAD),
      (err: unknown) => err instanceof PayrollError && err.code === 'VAULT_KEY_INVALID',
    );
    assert.throws(
      () => encryptVaultPayload(payload, randomBytes(16), PAYROLL_STORE_AAD),
      (err: unknown) => err instanceof PayrollError && err.code === 'VAULT_KEY_INVALID',
    );
    assert.throws(
      () => encryptVaultPayload(payload, secretPass, '   '),
      (err: unknown) => err instanceof PayrollError && err.code === 'INVALID_INPUT',
    );
  });

  it('persists payroll-store.json encrypted on disk with zero plaintext banking substrings and 0600 permissions', async () => {
    await withTempDir((root) => {
      const payrollDir = resolvePayrollDataDir(null, root);
      const routing = '065000090';
      const account = '000987654321';
      const emp: EmployeeRecord = {
        id: 'emp-enc-1',
        fullName: 'Alice Sovereign',
        ssnLast4: '8899',
        payType: 'salary',
        rateCents: 12_000_000,
        payFrequency: 'biweekly',
        filingStatus: 'single',
        stateCode: 'LA',
        routingNumber: routing,
        accountNumber: account,
      };

      upsertEmployee(payrollDir, emp, { companyName: 'Vault Test LLC', taxYear: 2026 });
      upsertContractor(payrollDir, {
        id: 'con-enc-1',
        fullName: 'Bob Contractor',
        tinLast4: '7766',
        stateCode: 'LA',
        routingNumber: '021000021',
        accountNumber: '112233445566',
      });

      const storeFile = join(payrollDir, 'payroll-store.json');
      const keyDir = process.env['SOVEREIGN_KEY_DIR'] ?? join(process.env['XDG_CONFIG_HOME'] ?? join(process.env['HOME'] ?? '', '.config'), 'sovereign-suite', 'keys');
      const digest = createHash('sha256').update('sovereign-payroll\0' + realpathSync(payrollDir), 'utf8').digest('hex');
      const keyFile = join(keyDir, 'sovereign-payroll-' + digest.slice(0, 16) + '.key');
      const rawDisk = readFileSync(storeFile, 'utf8');

      assert.ok(!rawDisk.includes(routing), 'raw routing number must not appear on disk');
      assert.ok(!rawDisk.includes(account), 'raw account number must not appear on disk');
      assert.ok(!rawDisk.includes('021000021'), 'contractor routing must not appear on disk');
      assert.ok(!rawDisk.includes('112233445566'), 'contractor account must not appear on disk');
      assert.ok(!rawDisk.includes('Alice Sovereign'), 'employee name must not appear on disk');

      const parsedDisk = JSON.parse(rawDisk) as unknown;
      assert.equal(isVaultEnvelope(parsedDisk), true);

      if (process.platform !== 'win32') {
        assert.equal(statSync(storeFile).mode & 0o777, 0o600);
        assert.equal(statSync(keyFile).mode & 0o777, 0o600);
      }

      const reloaded = loadPayrollStore(payrollDir);
      assert.equal(reloaded.employees[0]?.routingNumber, routing);
      assert.equal(reloaded.employees[0]?.accountNumber, account);
      assert.equal(reloaded.contractors[0]?.routingNumber, '021000021');
    });
  });

  it('enforces explicit key modes, env var priority, missing key fail-closed, bad keyfile perms, and symlink rejection', async () => {
    await withTempDir(async (root) => {
      const payrollDir = resolvePayrollDataDir(null, root);

      // requireExplicitKey fails closed without creating .vault.key
      await withEnv(
        { SOVEREIGN_PAYROLL_KEY: undefined, SOVEREIGN_VAULT_KEY: undefined, SOVEREIGN_VAULT_REQUIRE_KEY: undefined },
        () => {
          assert.throws(
            () => resolveVaultKey(payrollDir, { requireExplicitKey: true }, 'write'),
            (err: unknown) => err instanceof PayrollError && err.code === 'VAULT_KEY_REQUIRED',
          );
        },
      );

      // Env var SOVEREIGN_PAYROLL_KEY takes precedence over SOVEREIGN_VAULT_KEY
      await withEnv(
        { SOVEREIGN_PAYROLL_KEY: 'primary-payroll-pass', SOVEREIGN_VAULT_KEY: 'shared-vault-pass' },
        () => {
          assert.equal(resolveVaultKey(payrollDir, undefined, 'write'), 'primary-payroll-pass');
        },
      );
      await withEnv(
        { SOVEREIGN_PAYROLL_KEY: undefined, SOVEREIGN_VAULT_KEY: 'shared-vault-pass' },
        () => {
          assert.equal(resolveVaultKey(payrollDir, undefined, 'write'), 'shared-vault-pass');
        },
      );

      // Explicit key write + wrong key read fails closed
      const snap: PayrollStoreSnapshot = {
        schemaVersion: '1.0.0',
        taxYear: 2026,
        companyName: 'Explicit Key LLC',
        employees: [],
        contractors: [],
        payRuns: [],
        contractorBatches: [],
        remittances: [],
        lockedPeriods: [],
      };
      savePayrollStore(payrollDir, snap, { vaultKey: 'explicit-secret-1' });
      assert.equal(loadPayrollStore(payrollDir, { vaultKey: 'explicit-secret-1' }).companyName, 'Explicit Key LLC');
      assert.throws(
        () => loadPayrollStore(payrollDir, { vaultKey: 'explicit-secret-2' }),
        (err: unknown) => err instanceof PayrollError && err.code === 'VAULT_DECRYPT_FAILED',
      );

      // Missing keyfile on read fails closed (never auto-provisions a new key)
      await withEnv(
        { SOVEREIGN_PAYROLL_KEY: undefined, SOVEREIGN_VAULT_KEY: undefined, SOVEREIGN_VAULT_REQUIRE_KEY: undefined },
        () => {
          assert.throws(
            () => loadPayrollStore(payrollDir),
            (err: unknown) => err instanceof PayrollError && err.code === 'VAULT_KEY_REQUIRED',
          );
        },
      );

      // Corrupted keyfile fails closed with VAULT_KEY_INVALID
      const badKeyPath = join(root, 'bad.key');
      writeFileSync(badKeyPath, 'not-hex-at-all\n', { mode: 0o600 });
      assert.throws(
        () => resolveVaultKey(payrollDir, { keyFilePath: badKeyPath }, 'read'),
        (err: unknown) => err instanceof PayrollError && err.code === 'VAULT_KEY_INVALID',
      );

      // World-readable keyfile fails closed on POSIX
      if (process.platform !== 'win32') {
        const looseKeyPath = join(root, 'loose.key');
        writeFileSync(looseKeyPath, randomBytes(32).toString('hex') + '\n', { mode: 0o600 });
        chmodSync(looseKeyPath, 0o644);
        assert.throws(
          () => resolveVaultKey(payrollDir, { keyFilePath: looseKeyPath }, 'read'),
          (err: unknown) => err instanceof PayrollError && err.code === 'VAULT_KEY_PERMISSIONS',
        );

        // Symlinked keyfile fails closed with SYMLINK_REJECTED
        const linkKeyPath = join(root, 'link.key');
        symlinkSync(badKeyPath, linkKeyPath);
        assert.throws(
          () => resolveVaultKey(payrollDir, { keyFilePath: linkKeyPath }, 'read'),
          (err: unknown) => err instanceof PayrollError && err.code === 'SYMLINK_REJECTED',
        );
      }

      // Corrupt decrypted JSON inside valid envelope fails closed
      const badEnv = encryptVaultPayload('{not valid json', 'explicit-secret-1', PAYROLL_STORE_AAD);
      writeFileSync(join(payrollDir, 'payroll-store.json'), JSON.stringify(badEnv), { mode: 0o600 });
      assert.throws(
        () => loadPayrollStore(payrollDir, { vaultKey: 'explicit-secret-1' }),
        (err: unknown) => err instanceof PayrollError && err.code === 'VAULT_DECRYPT_FAILED',
      );

      // Wrong schema inside valid envelope fails closed
      const wrongSchemaEnv = encryptVaultPayload(JSON.stringify({ schemaVersion: '9.9.9' }), 'explicit-secret-1', PAYROLL_STORE_AAD);
      writeFileSync(join(payrollDir, 'payroll-store.json'), JSON.stringify(wrongSchemaEnv), { mode: 0o600 });
      assert.throws(
        () => loadPayrollStore(payrollDir, { vaultKey: 'explicit-secret-1' }),
        (err: unknown) => err instanceof PayrollError && err.code === 'IO_ERROR',
      );
      unlinkSync(join(payrollDir, 'payroll-store.json'));
    });
  });

  it('auto-migrates legacy plaintext payroll-store.json and supports explicit migration idempotently', async () => {
    await withTempDir((root) => {
      const payrollDir = resolvePayrollDataDir(null, root);
      const storeFile = join(payrollDir, 'payroll-store.json');
      const legacy: PayrollStoreSnapshot = {
        schemaVersion: '1.0.0',
        taxYear: 2026,
        companyName: 'Legacy Plaintext LLC',
        employees: [
          {
            id: 'leg-1',
            fullName: 'Legacy Emp',
            ssnLast4: '4321',
            payType: 'salary',
            rateCents: 9_000_000,
            payFrequency: 'biweekly',
            filingStatus: 'single',
            stateCode: 'LA',
            routingNumber: '065000090',
            accountNumber: '000555666777',
          },
        ],
        contractors: [],
        payRuns: [],
        contractorBatches: [],
        remittances: [],
        lockedPeriods: [],
      };
      writeFileSync(storeFile, JSON.stringify(legacy, null, 2), 'utf8');

      // Explicit migration
      const m1 = migratePayrollStoreToEncrypted(payrollDir, { vaultKey: 'migrate-key-1' });
      assert.equal(m1.migrated, true);
      const m2 = migratePayrollStoreToEncrypted(payrollDir, { vaultKey: 'migrate-key-1' });
      assert.equal(m2.migrated, false);
      const rawAfter = readFileSync(storeFile, 'utf8');
      assert.ok(!rawAfter.includes('065000090'));
      assert.ok(!rawAfter.includes('000555666777'));
      assert.equal(loadPayrollStore(payrollDir, { vaultKey: 'migrate-key-1' }).employees[0]?.accountNumber, '000555666777');

      // Auto-migration on loadPayrollStore
      writeFileSync(storeFile, JSON.stringify(legacy, null, 2), 'utf8');
      const loaded = loadPayrollStore(payrollDir, { vaultKey: 'migrate-key-2' });
      assert.equal(loaded.companyName, 'Legacy Plaintext LLC');
      assert.ok(!readFileSync(storeFile, 'utf8').includes('000555666777'));

      // Unrecognized file fails closed on both load and migrate
      writeFileSync(storeFile, JSON.stringify({ garbage: true }), 'utf8');
      assert.throws(
        () => loadPayrollStore(payrollDir, { vaultKey: 'migrate-key-2' }),
        (err: unknown) => err instanceof PayrollError && err.code === 'IO_ERROR',
      );
      assert.throws(
        () => migratePayrollStoreToEncrypted(payrollDir, { vaultKey: 'migrate-key-2' }),
        (err: unknown) => err instanceof PayrollError && err.code === 'IO_ERROR',
      );
    });
  });

  it('redacts raw routing and account numbers in redactPayrollSnapshot and live UI /api/store responses', async () => {
    await withTempDir(async (root) => {
      assert.equal(maskSensitiveDigits(undefined), undefined);
      assert.equal(maskSensitiveDigits('   '), undefined);
      assert.equal(maskSensitiveDigits('1234'), '****');
      assert.equal(maskSensitiveDigits('065000090'), '****0090');

      const payrollDir = resolvePayrollDataDir(null, root);
      const key = 'ui-server-test-key';
      upsertEmployee(
        payrollDir,
        {
          id: 'e-ui',
          fullName: 'UI Employee',
          ssnLast4: '2222',
          payType: 'salary',
          rateCents: 10_000_000,
          payFrequency: 'biweekly',
          filingStatus: 'single',
          stateCode: 'LA',
          routingNumber: '065000090',
          accountNumber: '998877665544',
        },
        { companyName: 'UI Test LLC', taxYear: 2026, vaultKey: key },
      );
      upsertContractor(
        payrollDir,
        {
          id: 'c-ui',
          fullName: 'UI Contractor',
          tinLast4: '3333',
          stateCode: 'LA',
          routingNumber: '021000021',
          accountNumber: '445566778899',
        },
        { vaultKey: key },
      );

      const redacted = redactPayrollSnapshot(loadPayrollStore(payrollDir, { vaultKey: key }));
      assert.equal(redacted.employees[0]?.routingNumber, '****0090');
      assert.equal(redacted.employees[0]?.accountNumber, '****5544');
      assert.equal(redacted.contractors[0]?.routingNumber, '****0021');
      assert.equal(redacted.contractors[0]?.accountNumber, '****8899');

      const handle = await startPayrollUiServer({ payrollDataDir: payrollDir, vaultKey: key });
      try {
        const res = await fetch(`${handle.url}api/store`);
        assert.equal(res.status, 200);
        const body = await res.text();
        assert.ok(!body.includes('065000090'));
        assert.ok(!body.includes('998877665544'));
        assert.ok(!body.includes('021000021'));
        assert.ok(!body.includes('445566778899'));
        assert.ok(body.includes('****0090'));
        assert.ok(body.includes('****5544'));
      } finally {
        await handle.close();
      }
    });
  });
});
