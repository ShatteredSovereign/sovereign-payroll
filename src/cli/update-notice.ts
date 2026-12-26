/**
 * Offline build-age hint (>90 days) on interactive TTY stderr only.
 * Zero network calls, zero telemetry, zero state files.
 */

export const TOOL_RELEASE_DATE = '2026-12-25';
export const BUILD_AGE_HINT_DAYS = 90;

const MS_PER_DAY = 86_400_000;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Injected inputs for deterministic offline build-age hint evaluation. */
export interface BuildAgeHintInput {
  readonly toolName: string;
  readonly version: string;
  readonly releaseDate: string;
  readonly now: Date;
  readonly isStderrTty: boolean;
  readonly argv: readonly string[];
  readonly env: Readonly<Record<string, string | undefined>>;
}

/** Parses a strict YYYY-MM-DD UTC date or returns null. */
export function parseIsoDateUtc(value: string): number | null {
  const m = ISO_DATE.exec(value);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const ms = Date.UTC(y, mo - 1, d);
  const back = new Date(ms);
  const ok = back.getUTCFullYear() === y && back.getUTCMonth() === mo - 1 && back.getUTCDate() === d;
  return ok ? ms : null;
}

/** Returns a one-line stderr hint when build age exceeds 90 days on an interactive TTY, else null. */
export function buildAgeHintLine(input: BuildAgeHintInput): string | null {
  if (!input.isStderrTty) return null;
  if (input.env['CI'] || input.env['NO_UPDATE_NOTIFIER']) return null;
  if (input.argv.some((a) => a === '--json' || a === '--quiet')) return null;

  const released = parseIsoDateUtc(input.releaseDate);
  if (released === null) return null;
  const days = Math.floor((input.now.getTime() - released) / MS_PER_DAY);
  if (days <= BUILD_AGE_HINT_DAYS) return null;

  return `Note: ${input.toolName} v${input.version} was built ${days} days ago. Run "${input.toolName} check-update" to check for a newer release.`;
}
