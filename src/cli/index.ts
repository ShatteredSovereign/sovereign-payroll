/** Standalone spay CLI helpers and command router. */
export { ISSUES_URL, REPOSITORY_URL, showStarLinks, STAR_LINKS_HELP, type TerminalFacts } from './star-links.ts';
export {
  BUILD_AGE_HINT_DAYS,
  buildAgeHintLine,
  parseIsoDateUtc,
  TOOL_RELEASE_DATE,
  type BuildAgeHintInput,
} from './update-notice.ts';
export { checkForUpdate, isNewerVersion, type CheckUpdateResult, type RegistryFetcher } from './check-update.ts';
export { CLI_VERSION, runCli, type CliIo } from './main.ts';
