/**
 * S7-09 legacy co-located key migration for sovereign-payroll.
 * Moves <dataDir>/.vault.key into the external key directory only after verification.
 */
import { chmodSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { platform as runtimePlatform } from 'node:process';
import { fail } from '../core/errors.ts';
import { readRegularFileUtf8, writeFileAtomic } from './fs-atomic.ts';
import { decryptVaultPayload, type VaultKeyMaterial } from './vault-crypto.ts';
import {
  assertOutsideDataDir,
  ensurePrivateKeyDir,
  lstatOrNull,
  readKeyFileOrNull,
  type ExternalKeyLocation,
} from './vault-key-location.ts';

const KEY_BYTES = 32;
const HEX_KEY_LENGTH = KEY_BYTES * 2;
const KEY_FILE_MODE = 0o600;
const STORE_FILENAME = 'payroll-store.json';
const STORE_AAD = 'sovereign-payroll:payroll-store:v1';

function writeKeyFile(path: string, key: Buffer): void {
  writeFileAtomic(path, key.toString('hex') + '\n');
  if (runtimePlatform !== 'win32') chmodSync(path, KEY_FILE_MODE);
}

function readStoreEnvelopeOrNull(safeDataDir: string): unknown {
  const storePath = join(safeDataDir, STORE_FILENAME);
  if (lstatOrNull(storePath) === null) return null;
  try {
    return JSON.parse(readRegularFileUtf8(storePath)) as unknown;
  } catch {
    // intentional-fallback: an unreadable/corrupt store cannot prove a key; caller treats false as "not verified".
    return null;
  }
}

function isEncryptedEnvelope(value: unknown): boolean {
  return typeof value === 'object' && value !== null && (value as { format?: unknown }).format === 'sovereign.vault.v1';
}

function decryptsCleanly(envelope: unknown, key: VaultKeyMaterial): boolean {
  try {
    decryptVaultPayload(envelope, key, STORE_AAD);
    return true;
  } catch {
    // intentional-fallback: verification probe only; false means this key does not open the store.
    return false;
  }
}

function removeLegacyKeyFile(legacyPath: string): void {
  if (runtimePlatform !== 'win32') writeFileSync(legacyPath, '0'.repeat(HEX_KEY_LENGTH + 1));
  unlinkSync(legacyPath);
}

function placeLegacyKeyExternally(location: ExternalKeyLocation, legacyKey: Buffer, safeDataDir: string): string {
  const keyDir = ensurePrivateKeyDir(location.keyDir);
  assertOutsideDataDir(keyDir, safeDataDir, 'vault key directory');
  const target = join(keyDir, basename(location.keyPath));
  const existing = readKeyFileOrNull(target);
  if (existing === null) {
    writeKeyFile(target, legacyKey);
  } else if (!existing.equals(legacyKey)) {
    const sidecar = target.replace(/\.key$/, '.migrated-legacy.key');
    const sidecarExisting = readKeyFileOrNull(sidecar);
    if (sidecarExisting !== null && !sidecarExisting.equals(legacyKey)) {
      fail('VAULT_KEY_INVALID', 'Conflicting migrated legacy vault key already exists in the external key directory.');
    }
    if (sidecarExisting === null) writeKeyFile(sidecar, legacyKey);
    return sidecar;
  }
  const readBack = readKeyFileOrNull(target);
  if (readBack === null || !readBack.equals(legacyKey)) {
    fail('VAULT_KEY_INVALID', 'Migrated vault key could not be verified in the external key directory.');
  }
  return target;
}

/**
 * Moves a legacy co-located <dataDir>/.vault.key into the external key directory (S7-09).
 * The co-located copy is removed only after the external copy is verified and, when the store is
 * an encrypted envelope, after the legacy key or another available key decrypts it cleanly.
 */
export function migrateLegacyColocatedKey(
  safeDataDir: string,
  location: ExternalKeyLocation,
  activeKey: VaultKeyMaterial | undefined,
): void {
  const legacyKey = readKeyFileOrNull(location.legacyPath);
  if (legacyKey === null) return;
  placeLegacyKeyExternally(location, legacyKey, safeDataDir);
  const envelope = readStoreEnvelopeOrNull(safeDataDir);
  if (isEncryptedEnvelope(envelope)) {
    const legacyOk = decryptsCleanly(envelope, legacyKey);
    const activeOk = activeKey !== undefined && decryptsCleanly(envelope, activeKey);
    const external = readKeyFileOrNull(location.keyPath);
    const externalOk = external !== null && decryptsCleanly(envelope, external);
    if (!legacyOk && !activeOk && !externalOk) {
      fail('VAULT_DECRYPT_FAILED', 'Legacy co-located vault key migration could not verify decryption; co-located key left in place.');
    }
  }
  removeLegacyKeyFile(location.legacyPath);
}

/** Returns the external key, migrating a legacy co-located key first; generates a new key only in write mode. */
export function loadOrCreateExternalKey(
  safeDataDir: string,
  location: ExternalKeyLocation,
  mode: 'read' | 'write',
): Buffer {
  migrateLegacyColocatedKey(safeDataDir, location, undefined);
  const existing = readKeyFileOrNull(location.keyPath);
  if (existing !== null) {
    assertOutsideDataDir(location.keyPath, safeDataDir, 'vault keyfile');
    return existing;
  }
  if (mode === 'read') {
    fail('VAULT_KEY_REQUIRED', 'Encrypted store requires a vault key: set the vault key env var or restore the external keyfile.');
  }
  const keyDir = ensurePrivateKeyDir(location.keyDir);
  assertOutsideDataDir(keyDir, safeDataDir, 'vault key directory');
  const target = join(keyDir, basename(location.keyPath));
  const generated = randomBytes(KEY_BYTES);
  writeKeyFile(target, generated);
  return generated;
}

