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
import { redactProfileText } from './mask.ts';
import { asProfileRecord } from './safety.ts';
import { serializeEntityProfile } from './serialize.ts';
import { ENTITY_PROFILE_FILENAME, ENTITY_PROFILE_MAX_BYTES, type EntityProfile } from './types.ts';
import { parseEntityProfile } from './validate.ts';

/** Resolves the workspace root that holds entity-profile.json for a payroll data dir. */
export function resolveWorkspaceRoot(payrollDataDir: string): string {
  return dirname(resolve(payrollDataDir));
}

/** Absolute path of entity-profile.json for a workspace root. */
export function entityProfilePath(workspaceRoot: string): string {
  return join(ensureSafeDir(workspaceRoot), ENTITY_PROFILE_FILENAME);
}

function parseProfileJson(raw: string): unknown {
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    fail('INVALID_INPUT', 'entity-profile.json is not valid JSON.');
  }
}

function readRawProfile(workspaceRoot: string): Record<string, unknown> | null {
  const path = entityProfilePath(workspaceRoot);
  if (!existsSync(path)) return null;
  const parsed = parseProfileJson(readRegularFileUtf8Bounded(path, ENTITY_PROFILE_MAX_BYTES));
  return asProfileRecord(parsed);
}

function rethrowMasked(err: unknown): never {
  if (err instanceof PayrollError) {
    fail(err.code, redactProfileText(err.message));
  }
  fail('IO_ERROR', 'Unable to read entity-profile.json.');
}

/** Loads the shared entity profile, or null when the file is absent. */
export function loadEntityProfile(workspaceRoot: string): EntityProfile | null {
  try {
    const raw = readRawProfile(workspaceRoot);
    return raw === null ? null : parseEntityProfile(raw);
  } catch (err) {
    rethrowMasked(err);
  }
}

/** Atomically writes a validated entity profile, preserving unknown on-disk keys. */
export function saveEntityProfile(workspaceRoot: string, profile: EntityProfile): EntityProfile {
  const existing = existsSync(entityProfilePath(workspaceRoot)) ? readRawProfile(workspaceRoot) : null;
  const payload = serializeEntityProfile(profile, existing ?? profile.disk);
  writeJsonAtomic(entityProfilePath(workspaceRoot), payload);
  return parseEntityProfile(payload);
}
