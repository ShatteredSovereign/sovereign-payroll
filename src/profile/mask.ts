/**
 * Fail-closed PII masking for entity-profile CLI, UI, API, log, and error output.
 */
import { maskAccountMap } from './registrations.ts';
import { maskProfileAccount, maskProfileEin } from './ein.ts';
import type { EntityProfile, MaskedEntityProfile, StateRegistration } from './types.ts';

function maskRegistration(row: StateRegistration): StateRegistration {
  return { ...row, accountNumber: maskProfileAccount(row.accountNumber) };
}

function maskedEin(value: string): string {
  return value.length === 0 ? '' : maskProfileEin(value);
}

/** Returns a display-safe copy of a validated entity profile. */
export function maskEntityProfile(profile: EntityProfile): MaskedEntityProfile {
  return {
    schemaVersion: profile.schemaVersion,
    legalName: profile.legalName,
    dbaName: profile.dbaName,
    companyId: profile.companyId,
    clientId: profile.clientId,
    ein: maskedEin(profile.ein),
    tin: maskedEin(profile.tin),
    entityType: profile.entityType,
    fiscalYearEnd: profile.fiscalYearEnd,
    accountingMethod: profile.accountingMethod,
    state: profile.state,
    address: profile.address,
    taxYear: profile.taxYear,
    stateRegistrations: profile.stateRegistrations.map(maskRegistration),
    payrollAccountIds: maskAccountMap(profile.disk['payrollAccountIds'], maskProfileAccount),
    stateTaxIds: maskAccountMap(profile.disk['stateTaxIds'], maskProfileAccount),
  };
}

const RAW_EIN = /\b\d{2}-\d{7}\b/g;
const RAW_NINE = /\b\d{9}\b/g;

/** Masks EIN/TIN tokens in free text used by logs and errors. */
export function redactProfileText(text: string): string {
  return text.replace(RAW_EIN, (match) => maskProfileEin(match)).replace(RAW_NINE, (match) => maskProfileEin(match));
}
