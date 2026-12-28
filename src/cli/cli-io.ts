/**
 * Shared fail-closed I/O helpers for payroll CLI subcommands.
 */
import { PayrollError } from '../core/errors.ts';

const EXIT_USAGE = 2;

/** Output streams needed by the payroll CLI commands. */
export interface PayrollCommandIo {
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
}

function ioErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : 'unknown CLI failure';
}

/** Runs a CLI action and maps payroll or I/O failures to a usage exit. */
export function runGuarded(action: () => number, io: PayrollCommandIo): number {
  try {
    return action();
  } catch (err) {
    if (err instanceof PayrollError) {
      io.stderr(`${err.code}: ${err.message}`);
    } else {
      io.stderr(`IO_ERROR: ${ioErrorMessage(err)}`);
    }
    return EXIT_USAGE;
  }
}
