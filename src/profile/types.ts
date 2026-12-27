/**
 * Shared workspace entity profile (`sovereign.entity-profile.v1`).
 * Sibling modules read and write the same `entity-profile.json` file.
 */

/** Canonical schema tag for the shared workspace entity profile. */
export const ENTITY_PROFILE_SCHEMA = 'sovereign.entity-profile.v1';

/** Filename of the shared workspace entity profile. */
export const ENTITY_PROFILE_FILENAME = 'entity-profile.json';

/** Hard cap for entity-profile.json reads (bytes). */
export const ENTITY_PROFILE_MAX_BYTES = 16_384;

/** Allowed legal entity types for the shared profile. */
export type EntityType =
  | 'sole_proprietorship'
  | 'partnership'
  | 'llc'
  | 'corporation'
  | 's_corporation'
  | 'nonprofit';

/** Cash or accrual books basis recorded on the shared profile. */
export type AccountingBasis = 'cash' | 'accrual';

/** Shared workspace identity used to pre-fill Sovereign suite modules. */
export interface EntityProfile {
  readonly schemaVersion: typeof ENTITY_PROFILE_SCHEMA;
  readonly legalName: string;
  readonly dba: string;
  readonly ein: string;
  readonly entityType: EntityType;
  readonly fiscalYearEnd: string;
  readonly accountingBasis: AccountingBasis;
  readonly state: string;
  readonly parish: string;
  readonly address: string;
  readonly industry: string;
  readonly updatedAt: string;
}
