/**
 * Scalar field readers and read-alias resolution for entity-profile.json.
 */
import { fail } from '../core/errors.ts';
import { asProfileRecord } from './safety.ts';

const UNSAFE_TEXT = /[\p{Cc}\u200b-\u200f\u202a-\u202e\u2066-\u2069]/u;

/** Reads an optional string, treating null as absent. */
export function optionalString(value: unknown, key: string, max: number): string | undefined {
  const rec = asProfileRecord(value);
  const raw = rec[key];
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'string') fail('INVALID_INPUT', `entity-profile.json ${key} must be a string.`);
  const text = raw.trim();
  if (text.length > max || UNSAFE_TEXT.test(text)) {
    fail('INVALID_INPUT', `entity-profile.json ${key} is invalid.`);
  }
  return text;
}

/** Reads a required non-empty trimmed string. */
export function requiredString(value: unknown, key: string, max: number): string {
  const rec = asProfileRecord(value);
  const text = optionalString(rec, key, max);
  if (text === undefined || text.length === 0) {
    fail('INVALID_INPUT', `entity-profile.json ${key} is required.`);
  }
  return text;
}

function aliasConflict(canonical: string, alias: string): never {
  fail('INVALID_INPUT', `entity-profile.json ${canonical} and ${alias} must match.`);
}

/** Picks a canonical string or its read alias; conflicting values fail closed. */
export function pickAliasedString(
  value: unknown,
  canonical: string,
  alias: string,
  max: number,
): string | undefined {
  const rec = asProfileRecord(value);
  const primary = optionalString(rec, canonical, max);
  const secondary = optionalString(rec, alias, max);
  if (primary !== undefined && secondary !== undefined && primary !== secondary) {
    aliasConflict(canonical, alias);
  }
  return primary ?? secondary;
}

/** Reads schemaVersion, accepting `schema` as a read alias. */
export function readSchemaVersion(value: unknown, expected: string): string {
  const rec = asProfileRecord(value);
  const version = rec['schemaVersion'];
  const schema = rec['schema'];
  if (version !== undefined && schema !== undefined && version !== schema) {
    fail('INVALID_INPUT', 'entity-profile.json schema and schemaVersion must match.');
  }
  const resolved = version ?? schema;
  if (resolved !== expected) {
    fail('INVALID_INPUT', 'entity-profile.json schemaVersion must be sovereign.entity-profile.v1.');
  }
  return expected;
}

/** Reads an optional integer in `[min, max]`. */
export function optionalInt(value: unknown, key: string, min: number, max: number): number | undefined {
  const rec = asProfileRecord(value);
  const raw = rec[key];
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < min || raw > max) {
    fail('INVALID_INPUT', `entity-profile.json ${key} must be an integer from ${min} to ${max}.`);
  }
  return raw;
}
