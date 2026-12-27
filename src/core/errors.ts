/**
 * Structured fail-closed error type for sovereign-payroll.
 */

export type PayrollErrorCode =
  | 'INVALID_AMOUNT'
  | 'INVALID_INPUT'
  | 'UNSUPPORTED_YEAR'
  | 'UNSUPPORTED_STATE'
  | 'PATH_TRAVERSAL'
  | 'SYMLINK_REJECTED'
  | 'PERIOD_LOCKED'
  | 'CONSERVATION_VIOLATION'
  | 'DUPLICATE_IDEMPOTENCY_KEY'
  | 'NOT_FOUND'
  | 'NOT_ALLOWED'
  | 'VAULT_KEY_REQUIRED'
  | 'VAULT_KEY_INVALID'
  | 'VAULT_KEY_PERMISSIONS'
  | 'VAULT_DECRYPT_FAILED'
  | 'VAULT_KEY_LOCATION'
  | 'IO_ERROR';

/** Typed fail-closed error carrying a machine-readable PayrollErrorCode. */
export class PayrollError extends Error {
  public readonly code: PayrollErrorCode;

  public constructor(code: PayrollErrorCode, message: string) {
    super(message);
    this.name = 'PayrollError';
    this.code = code;
  }
}

/** Throws a typed PayrollError. */
export function fail(code: PayrollErrorCode, message: string): never {
  throw new PayrollError(code, message);
}
