/**
 * Atomic, bounded, fail-closed read/write of workspace `entity-profile.json`.
 */
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fail, PayrollError } from '../core/errors.ts';
import {
  ensureSafeDir,
  readRegularFileUtf8Bounded,
  writeJsonAtomic,
} from '../storage/fs-atomic.ts';
import { ENTITY_PROFILE_FILENAME, ENTITY_PROFILE_MAX_BYTES, type EntityProfile } from './types.ts';
import { parseEntityProfile } from './validate.ts';

/** Resolves the workspace root that holds entity-profile.json for a payroll data dir. */
export function resolveWorkspaceRoot(payrollDataDir: string): string {
  const abs = resolve(payrollDataDir);
  const parent = dirname(abs);
  return parent;
}

/** Absolute path of entity-profile.json for a workspace root. */
export function entityProfilePath(workspaceRoot: string): string {
  return join(ensureSafeDir(workspaceRoot), ENTITY_PROFILE_FILENAME);
}

function parseProfileJson(raw: string): EntityProfile {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    fail('INVALID_INPUT', 'entity-profile.json is not valid JSON.');
  }
  return parseEntityProfile(parsed);
}

/** Loads the shared entity profile, or null when the file is absent. */
export function loadEntityProfile(workspaceRoot: string): EntityProfile | null {
  const path = entityProfilePath(workspaceRoot);
  if (!existsSync(path)) return null;
  try {
    return parseProfileJson(readRegularFileUtf8Bounded(path, ENTITY_PROFILE_MAX_BYTES));
  } catch (err) {
    if (err instanceof PayrollError) throw err;
    fail('IO_ERROR', 'Unable to read entity-profile.json.');
  }
}

/** Atomically writes a validated entity profile to the workspace root. */
export function saveEntityProfile(workspaceRoot: string, profile: EntityProfile): EntityProfile {
  const validated = parseEntityProfile(profile);
  writeJsonAtomic(entityProfilePath(workspaceRoot), validated);
  return validated;
}
