/**
 * Masked entity-profile CLI output. Raw EIN, TIN, and state account numbers never print.
 */
import { fail, PayrollError } from '../core/errors.ts';
import { loadEntityProfile, maskEntityProfile, redactProfileText, resolveWorkspaceRoot } from '../profile/index.ts';
import { resolvePayrollDataDir } from '../contract/manifest.ts';

function getFlag(argv: readonly string[], flag: string): string | undefined {
  const idx = argv.indexOf(flag);
  return idx >= 0 ? argv[idx + 1] : undefined;
}

function workspaceFromArgv(argv: readonly string[]): string {
  const dir = getFlag(argv, '--dir') ?? process.cwd();
  return resolveWorkspaceRoot(resolvePayrollDataDir(null, dir));
}

/** Prints the shared entity profile with fail-closed identifier masking. */
export function handleProfileCli(
  argv: readonly string[],
  io: { stdout: (text: string) => void; stderr: (text: string) => void },
): number {
  try {
    const profile = loadEntityProfile(workspaceFromArgv(argv));
    if (profile === null) fail('NOT_FOUND', 'entity-profile.json was not found.');
    const masked = maskEntityProfile(profile);
    if (argv.includes('--json')) {
      io.stdout(JSON.stringify(masked, null, 2));
      return 0;
    }
    io.stdout(`${masked.legalName} [${masked.entityType || 'unspecified'}] EIN ${masked.ein || 'none'}`);
    return 0;
  } catch (err) {
    const message = err instanceof PayrollError ? redactProfileText(err.message) : 'Unable to read entity-profile.json.';
    io.stderr(message);
    return 2;
  }
}
