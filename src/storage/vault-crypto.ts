/**
 * Zero-dependency AES-256-GCM authenticated encryption at rest for sovereign-payroll.
 * Enforces fresh 12-byte IVs, AAD binding, scrypt/HKDF key derivation, and fail-closed verification.
 */
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes, scryptSync } from 'node:crypto';
import { fail } from '../core/errors.ts';

export const VAULT_ENVELOPE_FORMAT = 'sovereign.vault.v1';
export const VAULT_ALG = 'aes-256-gcm';

const KEY_BYTES = 32;
const IV_BYTES = 12;
const SALT_BYTES = 16;
const AUTH_TAG_BYTES = 16;
const MASK_VISIBLE_CHARS = 4;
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

/** Validates raw 32-byte key buffers and non-empty passphrases. */
export function validateKeyMaterial(keyMaterial: VaultKeyMaterial): void {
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

