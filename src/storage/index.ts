/** Fail-closed atomic filesystem, path-containment, and AES-256-GCM vault helpers. */
export {
  ensureSafeDir,
  readJsonOrNull,
  readRegularFileUtf8,
  readRegularFileUtf8Bounded,
  resolveContainedPath,
  sha256RegularFile,
  writeFileAtomic,
  writeJsonAtomic,
} from './fs-atomic.ts';
export {
  decryptVaultPayload,
  encryptVaultPayload,
  isVaultEnvelope,
  maskSensitiveDigits,
  VAULT_ALG,
  VAULT_ENVELOPE_FORMAT,
  type VaultEnvelope,
  type VaultKdf,
  type VaultKeyMaterial,
} from './vault-crypto.ts';
export {
  LEGACY_COLOCATED_KEY_FILENAME,
  LOCAL_VAULT_KEY_FILENAME,
  resolveVaultKey,
  VAULT_KEY_REPO_PREFIX,
  type VaultKeyOptions,
} from './vault-key.ts';
