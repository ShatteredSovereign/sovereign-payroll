/**
 * Fail-closed atomic filesystem helpers (FM-006, FM-008, FM-011, FM-031).
 */
import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fail } from '../core/errors.ts';

/** Ensures a directory exists and is not a symlink. */
export function ensureSafeDir(dirPath: string): string {
  const abs = resolve(dirPath);
  mkdirSync(abs, { recursive: true });
  const stat = lstatSync(abs);
  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    fail('SYMLINK_REJECTED', `Directory path is not a real directory: ${abs}`);
  }
  return realpathSync(abs);
}

/**
 * Resolves a relative path inside rootDir and enforces realpath containment (FM-008).
 */
export function resolveContainedPath(rootDir: string, relPath: string): string {
  if (relPath.length === 0 || isAbsolute(relPath)) {
    fail('PATH_TRAVERSAL', `Path must be relative and non-empty: ${relPath}`);
  }
  const safeRoot = ensureSafeDir(rootDir);
  const candidate = resolve(safeRoot, relPath);
  const rel = relative(safeRoot, candidate);
  if (rel.startsWith('..') || isAbsolute(rel)) {
    fail('PATH_TRAVERSAL', `Path escapes root directory: ${relPath}`);
  }
  const parentDir = ensureSafeDir(dirname(candidate));
  if (parentDir !== safeRoot && !parentDir.startsWith(safeRoot + sep)) {
    fail('PATH_TRAVERSAL', `Parent directory escapes root: ${relPath}`);
  }
  return candidate;
}

/** Reads a regular file safely, rejecting symlinks cross-platform (FM-031). */
export function readRegularFileUtf8(filePath: string): string {
  return readRegularFileUtf8Bounded(filePath, Number.MAX_SAFE_INTEGER);
}

function assertMaxBytes(maxBytes: number): void {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) {
    fail('INVALID_INPUT', 'maxBytes must be a positive safe integer.');
  }
}

function assertWithinLimit(size: number, maxBytes: number): void {
  if (size > maxBytes) fail('IO_ERROR', `File exceeds ${maxBytes} byte read limit.`);
}

function assertReadablePath(filePath: string, maxBytes: number): void {
  const st = lstatSync(filePath);
  if (st.isSymbolicLink()) fail('SYMLINK_REJECTED', `Refusing to read symlink: ${filePath}`);
  assertWithinLimit(st.size, maxBytes);
}

function readOpenedUtf8(fd: number, filePath: string, maxBytes: number): string {
  const fst = fstatSync(fd);
  if (!fst.isFile()) fail('IO_ERROR', `Path is not a regular file: ${filePath}`);
  assertWithinLimit(fst.size, maxBytes);
  return readFileSync(fd, 'utf8');
}

/** Reads a regular file with a hard byte cap, rejecting symlinks and oversized files. */
export function readRegularFileUtf8Bounded(filePath: string, maxBytes: number): string {
  assertMaxBytes(maxBytes);
  assertReadablePath(filePath, maxBytes);
  const flags = constants.O_RDONLY | (constants.O_NOFOLLOW || 0);
  const fd = openSync(filePath, flags);
  try {
    return readOpenedUtf8(fd, filePath, maxBytes);
  } finally {
    closeSync(fd);
  }
}

const TMP_SUFFIX_BYTES = 6;
const FILE_MODE_PRIVATE = 0o600;

/** Atomically writes UTF-8 text via temp file + fsync + rename (FM-006). */
export function writeFileAtomic(filePath: string, content: string): void {
  const dir = ensureSafeDir(dirname(filePath));
  const tmpPath = resolve(dir, `.tmp-${process.pid}-${randomBytes(TMP_SUFFIX_BYTES).toString('hex')}`);
  const fd = openSync(tmpPath, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, FILE_MODE_PRIVATE);
  try {
    writeFileSync(fd, content, 'utf8');
    fsyncSync(fd);
  } catch (err) {
    closeSync(fd);
    unlinkSync(tmpPath);
    throw err;
  }
  closeSync(fd);
  renameSync(tmpPath, filePath);
}

/** Atomically writes formatted JSON to disk. */
export function writeJsonAtomic(filePath: string, value: unknown): void {
  writeFileAtomic(filePath, JSON.stringify(value, null, 2) + '\n');
}

/** Reads and parses a JSON file, or returns null when it does not exist. */
export function readJsonOrNull(filePath: string): unknown {
  try {
    return JSON.parse(readRegularFileUtf8(filePath)) as unknown;
  } catch (err) {
    if (err instanceof Error && 'code' in err && err.code === 'ENOENT') {
      return null;
    }
    throw err;
  }
}

/** Computes a SHA-256 hex digest of a regular file (for receipt PDF integrity). */
export function sha256RegularFile(filePath: string): string {
  const st = lstatSync(filePath);
  if (st.isSymbolicLink()) {
    fail('SYMLINK_REJECTED', `Refusing to hash symlink: ${filePath}`);
  }
  const flags = constants.O_RDONLY | (constants.O_NOFOLLOW || 0);
  const fd = openSync(filePath, flags);
  try {
    const fst = fstatSync(fd);
    if (!fst.isFile()) {
      fail('IO_ERROR', `Path is not a regular file: ${filePath}`);
    }
    const buf = readFileSync(fd);
    return createHash('sha256').update(buf).digest('hex');
  } finally {
    closeSync(fd);
  }
}
