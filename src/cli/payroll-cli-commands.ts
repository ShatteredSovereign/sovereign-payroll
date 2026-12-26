/**
 * CLI entry for the `spay employee` and `spay run` commands: runs them fail-closed,
 * printing `CODE: message` (never a stack trace) and returning exit code 2 on error.
 */
import { PayrollError } from '../core/errors.ts';
import { runEmployeeCommand } from './employee-commands.ts';
import { runPayPeriodCommand } from './run-command.ts';

const EXIT_USAGE = 2;

/** Output streams needed by the payroll CLI commands. */
export interface PayrollCommandIo {
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
}

function describeUnknown(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function runGuarded(action: () => number, io: PayrollCommandIo): number {
  try {
    return action();
  } catch (err) {
    if (err instanceof PayrollError) {
      io.stderr(`${err.code}: ${err.message}`);
    } else {
      io.stderr(`IO_ERROR: ${describeUnknown(err)}`);
    }
    return EXIT_USAGE;
  }
}

/** Handles `spay employee <add|list> ...` (argv excludes `employee`). */
export function handleEmployeeCli(argv: readonly string[], io: PayrollCommandIo): number {
  return runGuarded(() => runEmployeeCommand(argv, io), io);
}

/** Handles `spay run ...` (argv excludes `run`). */
export function handleRunCli(argv: readonly string[], io: PayrollCommandIo): number {
  return runGuarded(() => runPayPeriodCommand(argv, io), io);
}
