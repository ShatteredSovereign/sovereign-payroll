/**
 * Interactive-only Star & Feedback links for CLI --help and feedback commands.
 * Silent on pipes, CI, and machine-readable JSON output.
 */

export const REPOSITORY_URL = 'https://github.com/ShatteredSovereign/sovereign-payroll';
export const ISSUES_URL = `${REPOSITORY_URL}/issues`;

export const STAR_LINKS_HELP =
  '\n\nEnjoying sovereign-payroll?\n' +
  `  Star it on GitHub: ${REPOSITORY_URL}\n` +
  `  Send feedback:     spay feedback  (${ISSUES_URL})`;

/** Terminal, environment, and CLI argument facts used to decide link visibility. */
export interface TerminalFacts {
  readonly stdoutIsTty: boolean;
  readonly stdinIsTty: boolean;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly argv: readonly string[];
}

const CI_VARS = ['CI', 'CONTINUOUS_INTEGRATION', 'GITHUB_ACTIONS', 'BUILD_NUMBER', 'TF_BUILD'] as const;

function isCi(env: TerminalFacts['env']): boolean {
  return CI_VARS.some((k) => {
    const v = env[k];
    return v !== undefined && v !== '' && v.toLowerCase() !== 'false' && v !== '0';
  });
}

function wantsJson(argv: readonly string[]): boolean {
  return argv.some((a) => a === '--json' || a.startsWith('--json=') || a === '--format=json');
}

/** Returns true only for an interactive human terminal outside CI without --json. */
export function showStarLinks(facts: TerminalFacts): boolean {
  return facts.stdoutIsTty && facts.stdinIsTty && !isCi(facts.env) && !wantsJson(facts.argv);
}
