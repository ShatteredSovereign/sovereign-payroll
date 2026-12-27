/**
 * `spay license status` and `spay license activate <key>`: offline Ed25519, zero phone-home.
 * Status output reports the key fingerprint only and never prints email or the raw key.
 */
import { resolvePayrollDataDir } from '../contract/manifest.ts';
import { fail, PayrollError } from '../core/errors.ts';
import { resolveLicensePublicKey } from '../support/license-public-key.ts';
import {
  activateLicenseKey,
  getActiveLicenseStatus,
  type ActiveLicenseStatus,
} from '../support/license-store.ts';

const EXIT_USAGE = 2;
const EXIT_TAMPERED = 1;

/** I/O streams and environment used by the license command. */
export interface LicenseCliIo {
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
  readonly env?: Readonly<Record<string, string | undefined>>;
}

function flagValue(argv: readonly string[], flag: string): string | undefined {
  const idx = argv.indexOf(flag);
  const value = idx >= 0 ? argv[idx + 1] : undefined;
  return value === undefined || value.startsWith('--') ? undefined : value;
}

function licenseDir(argv: readonly string[]): string {
  return resolvePayrollDataDir(null, flagValue(argv, '--dir') ?? process.cwd());
}

function publicKeyOf(argv: readonly string[], env: LicenseCliIo['env']): string | null {
  return resolveLicensePublicKey(flagValue(argv, '--public-key-file'), env?.['SOVEREIGN_LICENSE_PUBLIC_KEY']);
}

function statusText(status: ActiveLicenseStatus): string {
  return [
    `status: ${status.status}`,
    `tier: ${status.tier}`,
    `licenseType: ${status.licenseType}`,
    `entitledThrough: ${status.entitledThrough ?? 'null'}`,
    `snapshotBranch: ${status.snapshotBranch ?? 'null'}`,
    `productSku: ${status.productSku ?? 'null'}`,
    `keyFingerprint: ${status.keyFingerprint ?? 'null'}`,
    `perpetualFallbackGuaranteed: ${String(status.perpetualFallbackGuaranteed)}`,
    `notice: ${status.notice}`,
  ].join('\n');
}

function printStatus(argv: readonly string[], io: LicenseCliIo, status: ActiveLicenseStatus): number {
  io.stdout(argv.includes('--json') ? JSON.stringify(status, null, 2) : statusText(status));
  return status.status === 'tampered' ? EXIT_TAMPERED : 0;
}

function requirePublicKey(argv: readonly string[], env: LicenseCliIo['env']): string {
  const key = publicKeyOf(argv, env);
  if (key === null) fail('INVALID_INPUT', 'Ed25519 license public key is required.');
  return key;
}

function positionalKey(argv: readonly string[]): string | undefined {
  const activateAt = argv.indexOf('activate');
  const candidate = activateAt >= 0 ? argv[activateAt + 1] : undefined;
  if (candidate === undefined || candidate.startsWith('--')) return undefined;
  return candidate;
}

function runLicense(argv: readonly string[], io: LicenseCliIo): number {
  const action = argv[1] ?? 'status';
  if (action === 'status') {
    return printStatus(argv, io, getActiveLicenseStatus(licenseDir(argv), publicKeyOf(argv, io.env), flagValue(argv, '--as-of')));
  }
  if (action === 'activate') {
    const licenseKey = positionalKey(argv);
    if (licenseKey === undefined || licenseKey.trim() === '') {
      fail('INVALID_INPUT', 'Usage: spay license activate <key>');
    }
    return printStatus(argv, io, activateLicenseKey(licenseDir(argv), licenseKey, requirePublicKey(argv, io.env)));
  }
  fail('INVALID_INPUT', 'Usage: spay license status | spay license activate <key>');
}

/** Dispatches `spay license status` and `spay license activate <key>`. */
export function handleLicenseCli(argv: readonly string[], io: LicenseCliIo): number {
  try {
    return runLicense(argv, io);
  } catch (err) {
    const message = err instanceof PayrollError ? `${err.code}: ${err.message}` : 'Unable to update license activation.';
    io.stderr(message);
    return EXIT_USAGE;
  }
}

export const LICENSE_HELP =
  '  spay license status --dir <path> [--json] [--public-key-file <path>] [--as-of YYYY-MM-DD]\n' +
  '  spay license activate <key> --dir <path> [--json] [--public-key-file <path>]';
