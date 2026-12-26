/** Fail-closed atomic filesystem and path-containment helpers. */
export {
  ensureSafeDir,
  readJsonOrNull,
  readRegularFileUtf8,
  resolveContainedPath,
  sha256RegularFile,
  writeFileAtomic,
  writeJsonAtomic,
} from './fs-atomic.ts';
