/**
 * Fail-closed vault key resolution for sovereign-payroll with S7-09 key/data separation.
 */
import { env as runtimeEnv } from 'node:process';
import { fail } from '../core/errors.ts';
import { ensureSafeDir } from './fs-atomic.ts';
import { validateKeyMaterial, type VaultKeyMaterial } from './vault-crypto.ts';
import { resolveExternalKeyLocation } from './vault-key-location.ts';
import { loadOrCreateExternalKey, migrateLegacyColocatedKey } from './vault-key-migrate.ts';

export { LEGACY_COLOCATED_KEY_FILENAME, VAULT_KEY_REPO_PREFIX } from './vault-key-location.ts';

/** Legacy co-located keyfile name (pre-S7-09); migrated out of the data directory on use. */
export const LOCAL_VAULT_KEY_FILENAME = '.vault.key';

/** Optional key configuration for encrypted store operations. */
export interface VaultKeyOptions {
  readonly vaultKey?: VaultKeyMaterial;
  readonly keyFilePath?: string;
  readonly requireExplicitKey?: boolean;
  readonly env?: Readonly<Record<string, string | undefined>>;
}

function envVaultKey(envMap: Readonly<Record<string, string | undefined>>): string | undefined {
  const primary = envMap['SOVEREIGN_PAYROLL_KEY'];
  if (primary !== undefined && primary.trim().length > 0) return primary;
  const shared = envMap['SOVEREIGN_VAULT_KEY'];
  if (shared !== undefined && shared.trim().length > 0) return shared;
  return undefined;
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
 * 3. External machine-local 0600 keyfile outside the data directory (unless requireExplicitKey or SOVEREIGN_VAULT_REQUIRE_KEY=1)
 * A legacy co-located <dataDir>/.vault.key is migrated to the external key directory whenever present.
 */
export function resolveVaultKey(
  dataDir: string,
  options: VaultKeyOptions | undefined,
  mode: 'read' | 'write',
): VaultKeyMaterial {
  const opts: VaultKeyOptions = options ?? {};
  if (opts.vaultKey !== undefined) validateKeyMaterial(opts.vaultKey);
  const envMap = opts.env ?? runtimeEnv;
  const supplied = opts.vaultKey ?? envVaultKey(envMap);
  const safeDir = ensureSafeDir(dataDir);
  const location = resolveExternalKeyLocation(safeDir, opts, envMap);
  if (supplied !== undefined) {
    migrateLegacyColocatedKey(safeDir, location, supplied);
    return supplied;
  }
  if (isExplicitKeyRequired(opts, envMap)) {
    fail('VAULT_KEY_REQUIRED', 'Explicit vault key required: set SOVEREIGN_PAYROLL_KEY or SOVEREIGN_VAULT_KEY.');
  }
  return loadOrCreateExternalKey(safeDir, location, mode);
}
