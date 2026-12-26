/**
 * Standalone CLI command router for spay / sovereign-payroll.
 */
import { createStandaloneContext, PAYROLL_MODULE_MANIFEST, resolvePayrollDataDir } from '../contract/manifest.ts';
import { buildEftps941Sheet, buildLouisianaLaTapSheet } from '../filings/portal-sheets.ts';
import { loadPayrollStore, savePayrollStore } from '../remittance/store.ts';
import type { TaxYear } from '../tax-tables/types.ts';
import { startPayrollUiServer } from '../ui/server.ts';
import { checkForUpdate, type RegistryFetcher } from './check-update.ts';
import { ISSUES_URL, showStarLinks, STAR_LINKS_HELP, type TerminalFacts } from './star-links.ts';
import { buildAgeHintLine, TOOL_RELEASE_DATE } from './update-notice.ts';
import { PayrollError } from '../core/errors.ts';
import { runEmployeeCommand } from './employee-commands.ts';
import { runPayPeriodCommand } from './run-command.ts';
import { BILLING_HELP, renderBillingCommand, renderSupportInfoCommand, SUPPORT_INFO_HELP } from './support-info-cli.ts';

export const CLI_VERSION = '0.1.0';


/** Injected I/O streams and terminal facts for deterministic CLI execution. */
export interface CliIo {
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
  readonly facts: TerminalFacts;
  readonly isStderrTty: boolean;
  readonly now?: Date;
  readonly fetcher?: RegistryFetcher;
}

type CommandHandler = (argv: readonly string[], io: CliIo) => number | Promise<number>;

function getFlag(argv: readonly string[], flag: string): string | undefined {
  const idx = argv.indexOf(flag);
  return idx >= 0 ? argv[idx + 1] : undefined;
}

function formatHelp(facts: TerminalFacts): string {
  const base = [
    `sovereign-payroll (spay) v${CLI_VERSION}`,
    'Zero-dependency local-first US payroll engine & portal filing packet generator.',
    '',
    'Commands:',
    '  spay init --dir <path> [--company <name>] [--year 2024|2025|2026]',
    '  spay employee add --dir <path> --id <id> --name <name> --ssn-last4 <dddd> --pay-type salary|hourly --rate-cents <cents> --frequency weekly|biweekly|semimonthly|monthly --filing-status single|married|head_of_household --state <XX>',
    '  spay employee list --dir <path> [--json]',
    '  spay run --dir <path> --run-id <id> --pay-date <YYYY-MM-DD> --period-start <YYYY-MM-DD> --period-end <YYYY-MM-DD> [--employee <id>] [--hours <id>=<h>] [--overtime <id>=<h>] [--supplemental-cents <id>=<cents>] [--period-key <key>] [--dry-run]',
    '  spay status --dir <path> [--json]',
    '  spay packets --dir <path> [--quarter 1|2|3|4] [--json]',
    '  spay manifest [--json]',
    '  spay ui --dir <path> [--port <num>]',
    '  spay check-update [--json]',
    SUPPORT_INFO_HELP,
    BILLING_HELP,
    '  spay feedback',
  ].join('\n');
  return showStarLinks(facts) ? base + STAR_LINKS_HELP : base;
}

async function handleCheckUpdate(argv: readonly string[], io: CliIo): Promise<number> {
  const result = await checkForUpdate({
    packageName: 'sovereign-payroll',
    currentVersion: CLI_VERSION,
    ...(io.fetcher ? { fetcher: io.fetcher } : {}),
  });
  if (argv.includes('--json')) {
    io.stdout(JSON.stringify(result, null, 2));
  } else {
    const suffix = result.latestVersion ? ` (latest: ${result.latestVersion})` : '';
    io.stdout(`sovereign-payroll v${result.currentVersion}: ${result.status}${suffix}`);
  }
  const EXIT_ERR = 2;
  return result.status === 'error' ? EXIT_ERR : 0;
}

function handleInit(argv: readonly string[], io: CliIo): number {
  const dir = getFlag(argv, '--dir') ?? process.cwd();
  const company = getFlag(argv, '--company') ?? 'Standalone Company';
  const year = Number(getFlag(argv, '--year') ?? '2026') as TaxYear;
  const ctx = createStandaloneContext({ companyName: company, dataRoot: dir, taxYear: year });
  const payrollDir = resolvePayrollDataDir(ctx);
  const snap = loadPayrollStore(payrollDir, { companyName: company, taxYear: year });
  savePayrollStore(payrollDir, snap);
  io.stdout(JSON.stringify({ initialized: true, payrollDir, companyName: snap.companyName, taxYear: snap.taxYear }));
  return 0;
}

function handleStatus(argv: readonly string[], io: CliIo): number {
  const dir = getFlag(argv, '--dir') ?? process.cwd();
  const snap = loadPayrollStore(resolvePayrollDataDir(null, dir));
  io.stdout(
    JSON.stringify(
      {
        companyName: snap.companyName,
        taxYear: snap.taxYear,
        employees: snap.employees.length,
        contractors: snap.contractors.length,
        payRuns: snap.payRuns.length,
        remittances: snap.remittances.length,
        lockedPeriods: snap.lockedPeriods,
      },
      null,
      2,
    ),
  );
  return 0;
}

function handlePackets(argv: readonly string[], io: CliIo): number {
  const dir = getFlag(argv, '--dir') ?? process.cwd();
  const quarter = Number(getFlag(argv, '--quarter') ?? '1') as 1 | 2 | 3 | 4;
  const snap = loadPayrollStore(resolvePayrollDataDir(null, dir));
  const eftps = buildEftps941Sheet(snap.taxYear, quarter, snap.payRuns);
  const laTap = buildLouisianaLaTapSheet({ taxYear: snap.taxYear, filingType: 'L-1', quarter, runs: snap.payRuns });
  io.stdout(JSON.stringify({ eftps, laTap }, null, 2));
  return 0;
}

async function handleUi(argv: readonly string[], io: CliIo): Promise<number> {
  const dir = getFlag(argv, '--dir') ?? process.cwd();
  const port = Number(getFlag(argv, '--port') ?? '0');
  const server = await startPayrollUiServer({ payrollDataDir: resolvePayrollDataDir(null, dir), port });
  io.stdout(`Sovereign Payroll UI running at ${server.url}`);
  return 0;
}

const COMMANDS: ReadonlyMap<string, CommandHandler> = new Map<string, CommandHandler>([
  ['--help', (_a, io) => { io.stdout(formatHelp(io.facts)); return 0; }],
  ['-h', (_a, io) => { io.stdout(formatHelp(io.facts)); return 0; }],
  ['--version', (_a, io) => { io.stdout(CLI_VERSION); return 0; }],
  ['-v', (_a, io) => { io.stdout(CLI_VERSION); return 0; }],
  ['manifest', (_a, io) => { io.stdout(JSON.stringify(PAYROLL_MODULE_MANIFEST, null, 2)); return 0; }],
  ['feedback', (_a, io) => { io.stdout(`Report bugs or request features at: ${ISSUES_URL}`); return 0; }],
  ['check-update', handleCheckUpdate],
  ['support-info', (argv, io) => { io.stdout(`${renderSupportInfoCommand(argv.slice(1), { taxPackVersion: '2026.1' })}\n`); return 0; }],
  ['--support-info', (argv, io) => { io.stdout(`${renderSupportInfoCommand(argv.slice(1), { taxPackVersion: '2026.1' })}\n`); return 0; }],
  ['billing', (argv, io) => { io.stdout(`${renderBillingCommand(argv.slice(1), { appSlug: 'payroll', taxPackVersion: '2026.1' })}\n`); return 0; }],
  ['--billing', (argv, io) => { io.stdout(`${renderBillingCommand(argv.slice(1), { appSlug: 'payroll', taxPackVersion: '2026.1' })}\n`); return 0; }],
  ['init', handleInit],
  ['status', handleStatus],
  ['packets', handlePackets],
  ['ui', handleUi],
  ['employee', (argv, io) => runGuarded(() => runEmployeeCommand(argv.slice(1), io), io)],
  ['run', (argv, io) => runGuarded(() => runPayPeriodCommand(argv.slice(1), io), io)],
]);

const EXIT_USAGE = 2;

/** Runs a fail-closed command, printing `CODE: message` (no stack trace) and exiting 2 on error. */
function runGuarded(action: () => number, io: CliIo): number {
  try {
    return action();
  } catch (err) {
    if (err instanceof PayrollError) {
      io.stderr(`${err.code}: ${err.message}`);
      return EXIT_USAGE;
    }
    io.stderr(`IO_ERROR: ${err instanceof Error ? err.message : String(err)}`);
    return EXIT_USAGE;
  }
}

/** Executes a CLI invocation and returns the process exit code. */
export async function runCli(argv: readonly string[], io: CliIo): Promise<number> {
  const hint = buildAgeHintLine({
    toolName: 'spay',
    version: CLI_VERSION,
    releaseDate: TOOL_RELEASE_DATE,
    now: io.now ?? new Date(),
    isStderrTty: io.isStderrTty,
    argv,
    env: io.facts.env,
  });
  if (hint) io.stderr(hint);

  const cmd = argv[0] ?? '--help';
  const handler = COMMANDS.get(cmd);
  if (!handler) {
    io.stderr(`Unknown command: ${cmd}. Run "spay --help" for usage.`);
    const EXIT_USAGE = 2;
    return EXIT_USAGE;
  }
  return handler(argv, io);
}
