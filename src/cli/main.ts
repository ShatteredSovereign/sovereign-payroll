/**
 * Standalone CLI command router for spay / sovereign-payroll.
 */
import { createStandaloneContext, PAYROLL_MODULE_MANIFEST, resolvePayrollDataDir } from '../contract/manifest.ts';
import { buildEftps941Sheet, buildLouisianaLaTapSheet } from '../filings/portal-sheets.ts';
import { loadPayrollStore, savePayrollStore } from '../remittance/store.ts';
import type { TaxYear } from '../tax-tables/types.ts';
import { handleUiCommand } from './ui-command.ts';
import { runCheckUpdateCommand, type RegistryFetcher } from './check-update.ts';
import { ISSUES_URL, showStarLinks, STAR_LINKS_HELP, type TerminalFacts } from './star-links.ts';
import { buildAgeHintLine, TOOL_RELEASE_DATE } from './update-notice.ts';
import {
  handleContractorCli, handleEfw2Cli, handleEmployeeCli, handleFutaCli, handlePayrollCli, handleProfileCli, handleRunCli, handleSutaCli, handleW2Cli,
} from './employee-commands.ts';
import {
  BILLING_HELP, handleLicenseCli, LICENSE_HELP, renderBillingCommand, renderSupportInfoCommand, SUPPORT_INFO_HELP,
} from './support-info-cli.ts';

export const CLI_VERSION = '0.2.1';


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
    '  spay employee add --dir <path> --id <id> --name <name> --ssn-last4 <dddd> --pay-type salary|hourly --rate-cents <cents> --frequency weekly|biweekly|semimonthly|monthly --filing-status single|married|head_of_household --state <XX> [--gt-2pct-shareholder] [--s-corp-health-cents <cents>] [--s-corp-health-annual-cents <cents>]',
    '  spay employee list --dir <path> [--json]',
    '  spay run --dir <path> --run-id <id> --pay-date <YYYY-MM-DD> --period-start <YYYY-MM-DD> --period-end <YYYY-MM-DD> [--employee <id>] [--hours <id>=<h>] [--overtime <id>=<h>] [--supplemental-cents <id>=<cents>] [--s-corp-health-cents <id>=<cents>] [--futa-credit-reduction-ppm <ST>=<ppm>] [--period-key <key>] [--dry-run]',
    '  spay payroll import-register --dir <path> --file <path> [--format csv|json] [--run-id <id>] [--flag-variances] [--dry-run] [--json]',
    '  spay w2 --dir <path> [--json]',
  '  spay efw2 --dir <path> [--mode ssa|la-ldr|none] [--out <file>]',
  '  spay suta --dir <path> --quarter 1|2|3|4 [--format txt|csv] [--state-account <id>] [--out <file>]',
    '  spay futa --dir <path> [--credit-reduction-ppm <ST>=<ppm>] [--json]',
    '  spay contractor add --dir <path> --id <id> --name <name> --tin-last4 <dddd> --state <XX> [--json]',
    '  spay contractor list --dir <path> [--json]',
    '  spay contractor pay --dir <path> --batch-id <id> --pay-date <YYYY-MM-DD> --contractor <id> --amount-cents <cents> [--description <text>] [--dry-run] [--json]',
    '  spay contractor 1099-nec --dir <path> [--json]',
    '  spay status --dir <path> [--json]',
    '  spay profile --dir <path> [--json]',
    '  spay packets --dir <path> [--quarter 1|2|3|4] [--json]',
    '  spay manifest [--json]',
    '  spay ui --dir <path> [--host 127.0.0.1] [--port <num>] [--open] [--public-key-file <path>]',
    '  spay check-update [--json]',
    LICENSE_HELP,
    SUPPORT_INFO_HELP,
    BILLING_HELP,
    '  spay feedback',
  ].join('\n');
  return showStarLinks(facts) ? base + STAR_LINKS_HELP : base;
}

async function handleCheckUpdate(argv: readonly string[], io: CliIo): Promise<number> {
  if (io.fetcher !== undefined) return runCheckUpdateCommand(argv, io.stdout, CLI_VERSION, io.fetcher);
  return runCheckUpdateCommand(argv, io.stdout, CLI_VERSION);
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
  return handleUiCommand(argv.slice(1), io);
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
  ['profile', (argv, io) => handleProfileCli(argv, io)],
  ['packets', handlePackets],
  ['ui', handleUi],
  ['license', (argv, io) => handleLicenseCli(argv, { stdout: io.stdout, stderr: io.stderr, env: io.facts.env })],
  ['employee', (argv, io) => handleEmployeeCli(argv.slice(1), io)],
  ['run', (argv, io) => handleRunCli(argv.slice(1), io)],
  ['payroll', (argv, io) => handlePayrollCli(argv.slice(1), io)],
  ['w2', (argv, io) => handleW2Cli(argv.slice(1), io)],
  ['efw2', (argv, io) => handleEfw2Cli(argv.slice(1), io)],
  ['suta', (argv, io) => handleSutaCli(argv.slice(1), io)],
  ['futa', (argv, io) => handleFutaCli(argv.slice(1), io)],
  ['contractor', (argv, io) => handleContractorCli(argv.slice(1), io)],
]);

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
