/**
 * Zero-dependency AES-256-GCM authenticated encryption at rest for sovereign-payroll.
 * Enforces fresh 12-byte IVs, AAD binding, scrypt/HKDF key derivation, and fail-closed verification.
 */
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes, scryptSync } from 'node:crypto';
import { lstatSync, type Stats } from 'node:fs';
import { join } from 'node:path';
import { env as runtimeEnv, platform as runtimePlatform } from 'node:process';
import { fail } from '../core/errors.ts';
import { ensureSafeDir, readRegularFileUtf8, writeFileAtomic } from './fs-atomic.ts';

export const VAULT_ENVELOPE_FORMAT = 'sovereign.vault.v1';
export const VAULT_ALG = 'aes-256-gcm';
export const LOCAL_VAULT_KEY_FILENAME = '.vault.key';

const KEY_BYTES = 32;
const IV_BYTES = 12;
const SALT_BYTES = 16;
const AUTH_TAG_BYTES = 16;
const HEX_KEY_LENGTH = KEY_BYTES * 2;
const MASK_VISIBLE_CHARS = 4;
const POSIX_GROUP_OTHER_MASK = 0o077;
const SCRYPT_PARAMS = { N: 16_384, r: 8, p: 1, maxmem: 32 * 1024 * 1024 } as const;

export type VaultKdf = 'scrypt' | 'hkdf-sha256';
export type VaultKeyMaterial = string | Buffer;

/** Authenticated encrypted envelope persisted on disk. */
export interface VaultEnvelope {
  readonly format: typeof VAULT_ENVELOPE_FORMAT;
  readonly alg: typeof VAULT_ALG;
  readonly kdf: VaultKdf;
  readonly aad: string;
  readonly salt: string;
  readonly iv: string;
  readonly tag: string;
  readonly ciphertext: string;
}

/** Optional key configuration for encrypted store operations. */
export interface VaultKeyOptions {
  readonly vaultKey?: VaultKeyMaterial;
  readonly keyFilePath?: string;
  readonly requireExplicitKey?: boolean;
  readonly env?: Readonly<Record<string, string | undefined>>;
}

/** Type guard for sovereign.vault.v1 encrypted envelopes. */
export function isVaultEnvelope(value: unknown): value is VaultEnvelope {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as { format?: unknown }).format === VAULT_ENVELOPE_FORMAT
  );
}

/** Masks sensitive banking/TIN digits so only the trailing 4 characters are visible. */
export function maskSensitiveDigits(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  if (trimmed.length === 0) return undefined;
  if (trimmed.length <= MASK_VISIBLE_CHARS) return '****';
  return '****' + trimmed.slice(-MASK_VISIBLE_CHARS);
}

function validateKeyMaterial(keyMaterial: VaultKeyMaterial): void {
  if (Buffer.isBuffer(keyMaterial)) {
    if (keyMaterial.length !== KEY_BYTES) {
      fail('VAULT_KEY_INVALID', `Raw vault key buffer must be exactly ${KEY_BYTES} bytes.`);
    }
    return;
  }
  if (keyMaterial.trim().length === 0) {
    fail('VAULT_KEY_INVALID', 'Vault passphrase must be a non-empty string.');
  }
}

function deriveKey(keyMaterial: VaultKeyMaterial, kdf: VaultKdf, salt: Buffer, aad: string): Buffer {
  if (kdf === 'hkdf-sha256') {
    const ikm = Buffer.isBuffer(keyMaterial) ? keyMaterial : Buffer.from(keyMaterial, 'utf8');
    return Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from(aad, 'utf8'), KEY_BYTES));
  }
  return scryptSync(keyMaterial, salt, KEY_BYTES, SCRYPT_PARAMS);
}

/** Encrypts UTF-8 plaintext into an AES-256-GCM VaultEnvelope bound to the given AAD. */
export function encryptVaultPayload(
  plaintextUtf8: string,
  keyMaterial: VaultKeyMaterial,
  aad: string,
): VaultEnvelope {
  validateKeyMaterial(keyMaterial);
  if (aad.trim().length === 0) {
    fail('INVALID_INPUT', 'Vault AAD must be non-empty.');
  }
  const kdf: VaultKdf = Buffer.isBuffer(keyMaterial) ? 'hkdf-sha256' : 'scrypt';
  const salt = randomBytes(SALT_BYTES);
  const iv = randomBytes(IV_BYTES);
  const derived = deriveKey(keyMaterial, kdf, salt, aad);
  try {
    const cipher = createCipheriv(VAULT_ALG, derived, iv, { authTagLength: AUTH_TAG_BYTES });
    cipher.setAAD(Buffer.from(aad, 'utf8'));
    const encrypted = Buffer.concat([cipher.update(plaintextUtf8, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return {
      format: VAULT_ENVELOPE_FORMAT,
      alg: VAULT_ALG,
      kdf,
      aad,
      salt: salt.toString('base64'),
      iv: iv.toString('base64'),
      tag: tag.toString('base64'),
      ciphertext: encrypted.toString('base64'),
    };
  } finally {
    derived.fill(0);
  }
}

function decodeBase64Field(raw: unknown, expectedBytes?: number): Buffer {
  if (typeof raw !== 'string') {
    fail('VAULT_DECRYPT_FAILED', 'Malformed vault envelope field.');
  }
  const buf = Buffer.from(raw, 'base64');
  if (expectedBytes !== undefined && buf.length !== expectedBytes) {
    fail('VAULT_DECRYPT_FAILED', 'Invalid vault envelope field length.');
  }
  return buf;
}

function parseEnvelopeFields(envelope: unknown, expectedAad: string): {
  readonly kdf: VaultKdf;
  readonly salt: Buffer;
  readonly iv: Buffer;
  readonly tag: Buffer;
  readonly ciphertext: Buffer;
} {
  if (!isVaultEnvelope(envelope)) {
    fail('VAULT_DECRYPT_FAILED', 'Payload is not a valid sovereign.vault.v1 envelope.');
  }
  const rec: Record<string, unknown> = { ...envelope };
  if (rec['alg'] !== VAULT_ALG || rec['aad'] !== expectedAad) {
    fail('VAULT_DECRYPT_FAILED', 'Vault envelope algorithm or AAD mismatch.');
  }
  const kdf = rec['kdf'];
  if (kdf !== 'scrypt' && kdf !== 'hkdf-sha256') {
    fail('VAULT_DECRYPT_FAILED', 'Unsupported vault KDF.');
  }
  return {
    kdf,
    salt: decodeBase64Field(rec['salt'], SALT_BYTES),
    iv: decodeBase64Field(rec['iv'], IV_BYTES),
    tag: decodeBase64Field(rec['tag'], AUTH_TAG_BYTES),
    ciphertext: decodeBase64Field(rec['ciphertext']),
  };
}

/** Decrypts and authenticates a VaultEnvelope, failing closed on any tamper or key mismatch. */
export function decryptVaultPayload(
  envelope: unknown,
  keyMaterial: VaultKeyMaterial,
  expectedAad: string,
): string {
  validateKeyMaterial(keyMaterial);
  const fields = parseEnvelopeFields(envelope, expectedAad);
  const derived = deriveKey(keyMaterial, fields.kdf, fields.salt, expectedAad);
  try {
    const decipher = createDecipheriv(VAULT_ALG, derived, fields.iv, { authTagLength: AUTH_TAG_BYTES });
    decipher.setAAD(Buffer.from(expectedAad, 'utf8'));
    decipher.setAuthTag(fields.tag);
    const plain = Buffer.concat([decipher.update(fields.ciphertext), decipher.final()]);
    return plain.toString('utf8');
  } catch {
    fail('VAULT_DECRYPT_FAILED', 'Failed to decrypt vault payload: invalid key, tampered ciphertext, or AAD mismatch.');
  } finally {
    derived.fill(0);
  }
}

function safeLstatOrNull(keyPath: string): Stats | null {
  try {
    return lstatSync(keyPath);
  } catch (err) {
    if (err instanceof Error && 'code' in err && err.code === 'ENOENT') return null;
    throw err;
  }
}

function assertKeyFileSafe(keyPath: string, st: Stats): void {
  if (st.isSymbolicLink()) {
    fail('SYMLINK_REJECTED', `Refusing to read symlinked vault keyfile: ${keyPath}`);
  }
  if (runtimePlatform !== 'win32' && (st.mode & POSIX_GROUP_OTHER_MASK) !== 0) {
    fail('VAULT_KEY_PERMISSIONS', `Vault keyfile permissions must be 0600 (owner-only): ${keyPath}`);
  }
}

function readLocalKeyFileOrNull(keyPath: string): Buffer | null {
  const st = safeLstatOrNull(keyPath);
  if (st === null) return null;
  assertKeyFileSafe(keyPath, st);
  const hex = readRegularFileUtf8(keyPath).trim();
  if (hex.length !== HEX_KEY_LENGTH || !/^[0-9a-f]+$/i.test(hex)) {
    fail('VAULT_KEY_INVALID', 'Vault keyfile is corrupted or not a 32-byte hex key.');
  }
  return Buffer.from(hex, 'hex');
}

function envVaultKey(envMap: Readonly<Record<string, string | undefined>>): string | undefined {
  const primary = envMap['SOVEREIGN_PAYROLL_KEY'];
  if (primary !== undefined && primary.trim().length > 0) return primary;
  const shared = envMap['SOVEREIGN_VAULT_KEY'];
  if (shared !== undefined && shared.trim().length > 0) return shared;
  return undefined;
}

function resolveLocalKeyFile(
  dataDir: string,
  keyFilePath: string | undefined,
  envMap: Readonly<Record<string, string | undefined>>,
  mode: 'read' | 'write',
): Buffer {
  const safeDir = ensureSafeDir(dataDir);
  const keyPath = keyFilePath ?? envMap['SOVEREIGN_VAULT_KEYFILE'] ?? join(safeDir, LOCAL_VAULT_KEY_FILENAME);
  const existing = readLocalKeyFileOrNull(keyPath);
  if (existing !== null) return existing;
  if (mode === 'read') {
    fail('VAULT_KEY_REQUIRED', 'Encrypted store requires a vault key: set SOVEREIGN_PAYROLL_KEY/SOVEREIGN_VAULT_KEY or restore .vault.key.');
  }
  const generated = randomBytes(KEY_BYTES);
  writeFileAtomic(keyPath, generated.toString('hex') + '\n');
  return generated;
}

function isExplicitKeyRequired(
  opts: VaultKeyOptions,
  envMap: Readonly<Record<string, string | undefined>>,
): boolean {
  return opts.requireExplicitKey === true || envMap['SOVEREIGN_VAULT_REQUIRE_KEY'] === '1';
}

/**
 * Resolves encryption key material in strict priority order:
 * 1. Explicit options.vaultKey
 * 2. SOVEREIGN_PAYROLL_KEY or SOVEREIGN_VAULT_KEY env var
 * 3. Machine-local 0600 keyfile (unless requireExplicitKey or SOVEREIGN_VAULT_REQUIRE_KEY=1)
 */
export function resolveVaultKey(
  dataDir: string,
  options: VaultKeyOptions | undefined,
  mode: 'read' | 'write',
): VaultKeyMaterial {
  const opts: VaultKeyOptions = options ?? {};
  if (opts.vaultKey !== undefined) {
    validateKeyMaterial(opts.vaultKey);
    return opts.vaultKey;
  }
  const envMap = opts.env ?? runtimeEnv;
  const fromEnv = envVaultKey(envMap);
  if (fromEnv !== undefined) return fromEnv;
  if (isExplicitKeyRequired(opts, envMap)) {
    fail('VAULT_KEY_REQUIRED', 'Explicit vault key required: set SOVEREIGN_PAYROLL_KEY or SOVEREIGN_VAULT_KEY.');
  }
  return resolveLocalKeyFile(dataDir, opts.keyFilePath, envMap, mode);
}
