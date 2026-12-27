/**
 * CLI adapter for the manual opt-in npm registry update check.
 * The shared checker lives in support so the local UI never imports CLI modules.
 */
import { checkForUpdate, type RegistryFetcher } from '../support/check-update.ts';

export {
  checkForUpdate,
  isNewerVersion,
  type CheckUpdateResult,
  type RegistryFetcher,
} from '../support/check-update.ts';

const EXIT_ERR = 2;

/** Runs `spay check-update` and writes text or JSON to stdout. */
export async function runCheckUpdateCommand(
  argv: readonly string[],
  stdout: (text: string) => void,
  currentVersion: string,
  fetcher?: RegistryFetcher,
): Promise<number> {
  const result = await checkForUpdate({
    packageName: 'sovereign-payroll',
    currentVersion,
    ...(fetcher !== undefined ? { fetcher } : {}),
  });
  if (argv.includes('--json')) {
    stdout(JSON.stringify(result, null, 2));
  } else {
    const suffix = result.latestVersion ? ` (latest: ${result.latestVersion})` : '';
    stdout(`sovereign-payroll v${result.currentVersion}: ${result.status}${suffix}`);
  }
  return result.status === 'error' ? EXIT_ERR : 0;
}
