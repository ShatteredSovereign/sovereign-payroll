/**
 * `spay ui` loopback launcher: --host, --port, --open, fail-closed unknown flags.
 */
import { resolvePayrollDataDir } from '../contract/manifest.ts';
import { fail, PayrollError } from '../core/errors.ts';
import { resolveWorkspaceRoot } from '../profile/store.ts';
import { openBrowserUrl } from '../ui/open-browser.ts';
import { startPayrollUiServer } from '../ui/server.ts';
import { flagValue, parseFlags, type FlagSpec } from './payroll-flags.ts';

const UI_SPEC: FlagSpec = {
  valueFlags: new Set(['--dir', '--host', '--port']),
  repeatableFlags: new Set(),
  booleanFlags: new Set(['--open']),
};

const EXIT_USAGE = 2;
const MAX_PORT = 65535;

function parsePort(raw: string | undefined): number {
  if (raw === undefined) return 0;
  if (!/^\d{1,5}$/.test(raw)) fail('INVALID_INPUT', '--port must be an integer from 0 to 65535.');
  const port = Number(raw);
  if (port > MAX_PORT) fail('INVALID_INPUT', '--port must be an integer from 0 to 65535.');
  return port;
}

function keepStdinFromExiting(): void {
  try {
    process.stdin.pause();
  } catch (err) {
    // intentional-fallback: detached or closed stdin must not stop the UI server.
    if (err instanceof Error) return;
  }
}

function waitUntilStopped(): Promise<void> {
  return new Promise((resolveStop) => {
    const stop = (): void => { resolveStop(); };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  });
}

/** Output streams needed by the UI command. */
export interface UiCommandIo {
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
}

/** Starts the local UI and blocks until SIGINT/SIGTERM. */
export async function handleUiCommand(argv: readonly string[], io: UiCommandIo): Promise<number> {
  try {
    const parsed = parseFlags(argv, UI_SPEC);
    const dir = flagValue(parsed, '--dir') ?? process.cwd();
    const payrollDataDir = resolvePayrollDataDir(null, dir);
    const host = flagValue(parsed, '--host') ?? '127.0.0.1';
    const port = parsePort(flagValue(parsed, '--port'));
    const server = await startPayrollUiServer({
      payrollDataDir,
      workspaceRoot: resolveWorkspaceRoot(payrollDataDir),
      host,
      port,
    });
    io.stdout(`Sovereign Payroll UI running at ${server.url}`);
    if (parsed.flags.has('--open')) {
      openBrowserUrl(server.url, { env: process.env, platform: process.platform });
    }
    keepStdinFromExiting();
    await waitUntilStopped();
    await server.close();
    return 0;
  } catch (err) {
    const message = err instanceof PayrollError ? `${err.code}: ${err.message}` : 'IO_ERROR: Unable to start UI.';
    io.stderr(message);
    return EXIT_USAGE;
  }
}
