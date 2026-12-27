/** Shared workspace entity-profile.json helpers. */
export {
  entityProfilePath,
  loadEntityProfile,
  resolveWorkspaceRoot,
  saveEntityProfile,
} from './store.ts';
export { buildEntityProfile, parseEntityProfile } from './validate.ts';
export { maskEntityProfile, redactProfileText } from './mask.ts';
export { maskProfileAccount, maskProfileEin } from './ein.ts';
export {
  ENTITY_PROFILE_FILENAME,
  ENTITY_PROFILE_MAX_BYTES,
  ENTITY_PROFILE_SCHEMA,
  type AccountingMethod,
  type EntityProfile,
  type EntityProfileAddress,
  type EntityType,
  type MaskedEntityProfile,
  type StateRegistration,
} from './types.ts';
