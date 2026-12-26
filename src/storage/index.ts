/** Fail-closed atomic filesystem, path-containment, and AES-256-GCM vault helpers. */
export {
  ensureSafeDir,
  readJsonOrNull,
  readRegularFileUtf8,
  resolveContainedPath,
  sha256RegularFile,
  writeFileAtomic,
  writeJsonAtomic,
} from './fs-atomic.ts';
export {
  decryptVaultPayload,
  encryptVaultPayload,
  isVaultEnvelope,
  LOCAL_VAULT_KEY_FILENAME,
  maskSensitiveDigits,
  resolveVaultKey,
  VAULT_ALG,
  VAULT_ENVELOPE_FORMAT,
  type VaultEnvelope,
  type VaultKdf,
  type VaultKeyMaterial,
  type VaultKeyOptions,
} from './vault-crypto.ts';
