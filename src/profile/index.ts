/** Shared workspace entity-profile.json helpers. */
export {
  entityProfilePath,
  loadEntityProfile,
  resolveWorkspaceRoot,
  saveEntityProfile,
} from './store.ts';
export { buildEntityProfile, parseEntityProfile } from './validate.ts';
export {
  ENTITY_PROFILE_FILENAME,
  ENTITY_PROFILE_MAX_BYTES,
  ENTITY_PROFILE_SCHEMA,
  type AccountingBasis,
  type EntityProfile,
  type EntityType,
} from './types.ts';
