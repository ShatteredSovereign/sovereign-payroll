/**
 * Fail-closed flag parsing for the spay employee / run CLI commands.
 * Rejects unknown flags, missing values, duplicate single-value flags, and stray positionals.
 */
import { fail } from '../core/errors.ts';

/** Parsed flags: every occurrence of each flag, in argv order. */
export interface ParsedFlags {
  readonly flags: ReadonlyMap<string, readonly string[]>;
}

/** Flag grammar for one command. */
export interface FlagSpec {
  readonly valueFlags: ReadonlySet<string>;
  readonly repeatableFlags: ReadonlySet<string>;
  readonly booleanFlags: ReadonlySet<string>;
}

const MAX_FLAG_VALUE_LENGTH = 256;

function pushFlag(flags: Map<string, string[]>, name: string, value: string, spec: FlagSpec): void {
  const existing = flags.get(name) ?? [];
  if (existing.length > 0 && !spec.repeatableFlags.has(name)) {
    fail('INVALID_INPUT', `Duplicate flag: ${name}`);
  }
  flags.set(name, [...existing, value]);
}

function readValue(argv: readonly string[], idx: number, name: string): string {
  const next = argv[idx + 1];
  if (next === undefined || next.startsWith('--')) {
    fail('INVALID_INPUT', `Flag ${name} requires a value.`);
  }
  if (next.length > MAX_FLAG_VALUE_LENGTH) {
    fail('INVALID_INPUT', `Flag ${name} value exceeds ${MAX_FLAG_VALUE_LENGTH} characters.`);
  }
  return next;
}

function assertValueLength(value: string, name: string): string {
  if (value.length === 0) fail('INVALID_INPUT', `Flag ${name} requires a value.`);
  if (value.length > MAX_FLAG_VALUE_LENGTH) fail('INVALID_INPUT', `Flag ${name} value exceeds ${MAX_FLAG_VALUE_LENGTH} characters.`);
  return value;
}

/** Consumes one flag token and returns the index of the last argv element it used. */
function consumeFlag(argv: readonly string[], idx: number, spec: FlagSpec, flags: Map<string, string[]>): number {
  const tok = argv[idx] ?? '';
  const eq = tok.indexOf('=');
  const name = eq === -1 ? tok : tok.slice(0, eq);
  const inline = eq === -1 ? undefined : tok.slice(eq + 1);
  if (spec.booleanFlags.has(name)) {
    if (inline !== undefined) fail('INVALID_INPUT', `Flag ${name} does not take a value.`);
    pushFlag(flags, name, 'true', spec);
    return idx;
  }
  if (!spec.valueFlags.has(name)) fail('INVALID_INPUT', `Unknown flag: ${name}`);
  if (inline !== undefined) {
    pushFlag(flags, name, assertValueLength(inline, name), spec);
    return idx;
  }
  pushFlag(flags, name, readValue(argv, idx, name), spec);
  return idx + 1;
}

/** Parses `--flag value`, `--flag=value`, and boolean flags; fails closed on anything else. */
export function parseFlags(argv: readonly string[], spec: FlagSpec): ParsedFlags {
  const flags = new Map<string, string[]>();
  for (let i = 0; i < argv.length; i += 1) {
    const tok = argv[i] ?? '';
    if (!tok.startsWith('--')) fail('INVALID_INPUT', `Unexpected argument: ${tok}`);
    i = consumeFlag(argv, i, spec, flags);
  }
  return { flags };
}

/** Returns the single value of a flag, if present. */
export function flagValue(parsed: ParsedFlags, name: string): string | undefined {
  return parsed.flags.get(name)?.[0];
}

/** Returns the single value of a required flag. */
export function requireFlag(parsed: ParsedFlags, name: string): string {
  const value = flagValue(parsed, name);
  if (value === undefined || value.trim().length === 0) {
    fail('INVALID_INPUT', `Missing required flag: ${name}`);
  }
  return value;
}

/** Returns every value of a repeatable flag. */
export function flagValues(parsed: ParsedFlags, name: string): readonly string[] {
  return parsed.flags.get(name) ?? [];
}
