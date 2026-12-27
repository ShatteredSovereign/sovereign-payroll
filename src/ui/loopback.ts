/**
 * Loopback bind-host checks for the local Sovereign Payroll UI.
 */
import { fail } from '../core/errors.ts';

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['127.0.0.1', '::1', 'localhost']);

/** True when host is a loopback name or address. */
export function isLoopbackHost(host: string): boolean {
  return LOOPBACK_HOSTS.has(host.trim().toLowerCase());
}

/** Normalizes a loopback host for listen(); localhost binds as 127.0.0.1. */
export function normalizeLoopbackHost(host: string): string {
  const trimmed = host.trim().toLowerCase();
  if (!isLoopbackHost(trimmed)) {
    fail('INVALID_INPUT', `UI host must be a loopback address, got: ${host}`);
  }
  return trimmed === 'localhost' ? '127.0.0.1' : trimmed;
}

/** Formats an HTTP origin for a bound loopback host and port. */
export function loopbackOrigin(host: string, port: number): string {
  const bind = normalizeLoopbackHost(host);
  const display = bind === '::1' ? '[::1]' : bind;
  return `http://${display}:${port}`;
}
