/**
 * S7-09 key separation for sovereign-payroll: the machine-local keyfile lives in a user-private
 * key directory OUTSIDE the data directory, so copying or backing up the data directory
 * never yields both the ciphertext and its decryption key.
 */
import { createHash } from 'node:crypto';
import { chmodSync, lstatSync, mkdirSync, realpathSync, type Stats } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { platform as runtimePlatform } from 'node:process';
import { fail } from '../core/errors.ts';
import { readRegularFileUtf8 } from './fs-atomic.ts';

export const LEGACY_COLOCATED_KEY_FILENAME = '.vault.key';
export const VAULT_KEY_REPO_PREFIX = 'sovereign-payroll';

const KEY_BYTES = 32;
const HEX_KEY_LENGTH = KEY_BYTES * 2;
const HASH_PREFIX_LENGTH = 16;
const KEY_DIR_MODE = 0o700;
const POSIX_GROUP_OTHER_MASK = 0o077;

type EnvMap = Readonly<Record<string, string | undefined>>;

/** Returns lstat for path, or null when it does not exist. */
export function lstatOrNull(path: string): Stats | null {
  try {
    return lstatSync(path);
  } catch (err) {
    if (err instanceof Error && 'code' in err && err.code === 'ENOENT') return null;
    throw err;
  }
}

function realpathOrNull(path: string): string | null {
  try {
    return realpathSync(path);
  } catch (err) {
    if (err instanceof Error && 'code' in err && err.code === 'ENOENT') return null;
    throw err;
  }
}

/** Canonical path of a possibly non-existent target: realpath of the nearest existing ancestor plus the remainder. */
export function canonicalProspectivePath(target: string): string {
  const missing: string[] = [];
  let current = resolve(target);
  let real = realpathOrNull(current);
  while (real === null) {
    const parent = dirname(current);
    if (parent === current) return resolve(target);
    missing.unshift(basename(current));
    current = parent;
    real = realpathOrNull(current);
  }
  return join(real, ...missing);
}

function comparable(path: string): string {
  return runtimePlatform === 'win32' ? path.toLowerCase() : path;
}

/** True when candidate is equal to or nested inside root (both canonical). */
export function isInsideOrEqual(candidate: string, root: string): boolean {
  const c = comparable(candidate);
  const r = comparable(root);
  const prefix = r.endsWith(sep) ? r : r + sep;
  return c === r || c.startsWith(prefix);
}

function nonEmpty(value: string | undefined): string | undefined {
  return value !== undefined && value.trim().length > 0 ? value.trim() : undefined;
}

function defaultKeyDir(envMap: EnvMap): string {
  if (runtimePlatform === 'win32') {
    const local = nonEmpty(envMap['LOCALAPPDATA']);
    return join(local ?? join(homedir(), 'AppData', 'Local'), 'sovereign-suite', 'keys');
  }
  const xdg = nonEmpty(envMap['XDG_CONFIG_HOME']);
  return join(xdg ?? join(homedir(), '.config'), 'sovereign-suite', 'keys');
}

/** Fails closed when candidate resolves inside or equal to the data directory (S7-09). */
export function assertOutsideDataDir(candidate: string, safeDataDir: string, label: string): void {
  if (isInsideOrEqual(canonicalProspectivePath(candidate), canonicalProspectivePath(safeDataDir))) {
    fail('VAULT_KEY_LOCATION', `S7-09: ${label} must be outside the data directory.`);
  }
}

/** Creates or tightens the external key directory to 0700 and rejects symlinked key directories. */
export function ensurePrivateKeyDir(dir: string): string {
  const abs = resolve(dir);
  mkdirSync(abs, { recursive: true, mode: KEY_DIR_MODE });
  const st = lstatSync(abs);
  if (st.isSymbolicLink() || !st.isDirectory()) {
    fail('SYMLINK_REJECTED', `Vault key directory is not a real directory: ${abs}`);
  }
  if (runtimePlatform !== 'win32') chmodSync(abs, KEY_DIR_MODE);
  return realpathSync(abs);
}

function derivedKeyFilename(safeDataDir: string): string {
  const canonical = canonicalProspectivePath(safeDataDir);
  const digest = createHash('sha256').update(`${VAULT_KEY_REPO_PREFIX}\0${canonical}`, 'utf8').digest('hex');
  return `${VAULT_KEY_REPO_PREFIX}-${digest.slice(0, HASH_PREFIX_LENGTH)}.key`;
}

/** Resolved external key location for one data directory. */
export interface ExternalKeyLocation {
  readonly keyPath: string;
  readonly keyDir: string;
  readonly legacyPath: string;
}

function explicitKeyFile(opts: { readonly keyFilePath?: string }, envMap: EnvMap): string | undefined {
  return opts.keyFilePath ?? nonEmpty(envMap['SOVEREIGN_VAULT_KEYFILE']);
}

/**
 * Resolves the external keyfile path and enforces S7-09 separation.
 * Precedence: options.keyFilePath -> SOVEREIGN_VAULT_KEYFILE -> SOVEREIGN_KEY_DIR/<derived> -> default user key dir/<derived>.
 */
export function resolveExternalKeyLocation(
  safeDataDir: string,
  opts: { readonly keyFilePath?: string },
  envMap: EnvMap,
): ExternalKeyLocation {
  const legacyPath = join(safeDataDir, LEGACY_COLOCATED_KEY_FILENAME);
  const explicitFile = explicitKeyFile(opts, envMap);
  if (explicitFile !== undefined) {
    if (!isAbsolute(explicitFile)) fail('VAULT_KEY_LOCATION', 'Explicit vault keyfile path must be absolute.');
    assertOutsideDataDir(explicitFile, safeDataDir, 'explicit vault keyfile');
    return { keyPath: resolve(explicitFile), keyDir: dirname(resolve(explicitFile)), legacyPath };
  }
  const configuredDir = nonEmpty(envMap['SOVEREIGN_KEY_DIR']);
  const keyDir = configuredDir ?? defaultKeyDir(envMap);
  assertOutsideDataDir(keyDir, safeDataDir, 'SOVEREIGN_KEY_DIR / default key directory');
  const keyPath = join(resolve(keyDir), derivedKeyFilename(safeDataDir));
  assertOutsideDataDir(keyPath, safeDataDir, 'vault keyfile');
  return { keyPath, keyDir: resolve(keyDir), legacyPath };
}

function assertKeyFileSafe(path: string, st: Stats): void {
  if (st.isSymbolicLink() || !st.isFile()) {
    fail('SYMLINK_REJECTED', `Refusing to read symlinked or non-regular vault keyfile: ${path}`);
  }
  if (runtimePlatform !== 'win32' && (st.mode & POSIX_GROUP_OTHER_MASK) !== 0) {
    fail('VAULT_KEY_PERMISSIONS', `Vault keyfile permissions must be 0600 (owner-only): ${path}`);
  }
}

/** Reads and validates a 32-byte hex keyfile, or returns null when absent. */
export function readKeyFileOrNull(path: string): Buffer | null {
  const st = lstatOrNull(path);
  if (st === null) return null;
  assertKeyFileSafe(path, st);
  const hex = readRegularFileUtf8(path).trim();
  if (hex.length !== HEX_KEY_LENGTH || !/^[0-9a-f]+$/i.test(hex)) {
    fail('VAULT_KEY_INVALID', 'Vault keyfile is corrupted or not a 32-byte hex key.');
  }
  return Buffer.from(hex, 'hex');
}
