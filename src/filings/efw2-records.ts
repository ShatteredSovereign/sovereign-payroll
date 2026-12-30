/**
 * SSA Pub 42-007 TY2026 EFW2 RA/RE/RW/RO/RS builders with exact 1-indexed positions.
 * CPA REVIEW ITEM.
 */
import { fail } from '../core/errors.ts';
import type { TaxYear } from '../tax-tables/types.ts';
import {
  blankRecord, cleanEin, cleanSsn, EFW2_W, finishRecord, fipsNumericCode, moneyFieldStarts,
  putCents, putDigits, putEmail, putPhone, putText, splitZip, zeroMoney,
} from './efw2-layout.ts';
import type { Efw2EmployeeWage, Efw2Employer } from './efw2-types.ts';

const RA_RESUB_POS = 29;
const RA_SOFTWARE_POS = 36;
const RA_COMPANY_POS = 38;
const RA_DELIVERY_POS = 117;
const RA_SUBMITTER_POS = 217;
const RA_SUBMITTER_DELIVERY_POS = 296;
const RA_CONTACT_POS = 396;
const RA_PHONE_POS = 423;
const RA_EMAIL_POS = 446;
const RA_PREPARER_POS = 500;
const RE_TERM_POS = 26;
const RE_NAME_POS = 40;
const RE_DELIVERY_POS = 119;
const RE_KIND_POS = 174;
const RE_EMPLOYMENT_POS = 219;
const RE_SICK_POS = 221;
const RE_CONTACT_POS = 222;
const RE_PHONE_POS = 249;
const RE_EMAIL_POS = 279;
const RW_MID_POS = 27;
const RW_LAST_POS = 42;
const RW_WAGES_POS = 188;
const RW_FIT_POS = 199;
const RW_SS_WAGES_POS = 210;
const RW_SS_TAX_POS = 221;
const RW_MED_WAGES_POS = 232;
const RW_MED_TAX_POS = 243;
const RW_TIPS_POS = 254;
const RW_DEP_POS = 276;
const RW_D_POS = 287;
const RW_W_POS = 364;
const RW_AA_POS = 441;
const RW_BB_POS = 452;
const RW_DD_POS = 463;
const RW_STAT_POS = 486;
const RW_RET_POS = 488;
const RW_SICK_POS = 489;
const RW_TIP_OCC_POS = 490;
const RW_TIP_OCC_WIDTH = 3;
const RO_TIPS_POS = 12;
const RO_UNCOLLECTED_TIPS_POS = 23;
const RO_SIMPLE_POS = 45;
const RO_CASH_POS = 232;
const RS_FIPS_POS = 3;
const RS_SSN_POS = 10;
const RS_FIRST_POS = 19;
const RS_MID_POS = 34;
const RS_LAST_POS = 49;
const RS_STATE_POS = 139;
const RS_PERIOD_POS = 197;
const RS_UI_WAGES_POS = 203;
const RS_UI_TAXABLE_POS = 214;
const RS_TAX_STATE_POS = 274;
const RS_TAX_WAGES_POS = 276;
const RS_TAX_WH_POS = 287;
const RS_ACCOUNT_POS = 248;
const RS_ACCOUNT_WIDTH = 20;
const RS_LOCATION_POS = 73;
const RS_DELIVERY_POS = 95;
const RS_CITY_POS = 117;
const RS_ZIP_POS = 141;
const TY2026 = 2026;
const RO_TY2025_BLANK_FIRST = 155;
const RO_TY2025_BLANK_LAST = 253;

function putAddress(rec: string[], deliveryStart: number, employer: Efw2Employer): void {
  const zip = splitZip(employer.zipCode);
  putText(rec, deliveryStart, EFW2_W.addr, employer.streetAddress);
  putText(rec, deliveryStart + EFW2_W.cityOff, EFW2_W.addr, employer.city);
  putText(rec, deliveryStart + EFW2_W.stateOff, EFW2_W.state, employer.stateCode);
  putText(rec, deliveryStart + EFW2_W.zipOff, EFW2_W.zip5, zip.zip5);
  putText(rec, deliveryStart + EFW2_W.zip4Off, EFW2_W.zip4, zip.ext);
}

function box12(emp: Efw2EmployeeWage): { d: number; w: number; aa: number; bb: number; dd: number; dep: number } {
  return {
    d: emp.box12CodeDCents ?? 0,
    w: emp.box12CodeWCents ?? 0,
    aa: emp.box12CodeAaCents ?? 0,
    bb: emp.box12CodeBbCents ?? 0,
    dd: emp.box12CodeDdCents ?? 0,
    dep: emp.dependentCareCents ?? 0,
  };
}

/** RA Submitter Record — company name at 38-94; submitter name at 217-273. */
export function buildRaRecord(employer: Efw2Employer): string {
  const rec = blankRecord();
  putText(rec, 1, EFW2_W.id, 'RA');
  putDigits(rec, 3, EFW2_W.ein, cleanEin(employer.ein, 'Submitter EIN'));
  putText(rec, 12, EFW2_W.user, employer.userId ?? '');
  putText(rec, RA_RESUB_POS, EFW2_W.flag, '0');
  putText(rec, RA_SOFTWARE_POS, EFW2_W.soft, '98');
  putText(rec, RA_COMPANY_POS, EFW2_W.name57, employer.legalName);
  putAddress(rec, RA_DELIVERY_POS, employer);
  putText(rec, RA_SUBMITTER_POS, EFW2_W.name57, employer.legalName);
  putAddress(rec, RA_SUBMITTER_DELIVERY_POS, employer);
  putText(rec, RA_CONTACT_POS, EFW2_W.contact, employer.contactName);
  putPhone(rec, RA_PHONE_POS, EFW2_W.phone, employer.contactPhone ?? '');
  putEmail(rec, RA_EMAIL_POS, EFW2_W.email, employer.contactEmail);
  putText(rec, RA_PREPARER_POS, EFW2_W.flag, 'L');
  return finishRecord(rec);
}

/** RE Employer Record — employer name at 40-96. */
export function buildReRecord(employer: Efw2Employer, taxYear: TaxYear): string {
  const rec = blankRecord();
  putText(rec, 1, EFW2_W.id, 'RE');
  putDigits(rec, 3, EFW2_W.year, String(taxYear));
  putDigits(rec, 8, EFW2_W.ein, cleanEin(employer.ein, 'Employer EIN'));
  putText(rec, RE_TERM_POS, EFW2_W.flag, '0');
  putText(rec, RE_NAME_POS, EFW2_W.name57, employer.legalName);
  putAddress(rec, RE_DELIVERY_POS, employer);
  putText(rec, RE_KIND_POS, EFW2_W.flag, 'N');
  putText(rec, RE_EMPLOYMENT_POS, EFW2_W.flag, 'R');
  putText(rec, RE_SICK_POS, EFW2_W.flag, '0');
  putText(rec, RE_CONTACT_POS, EFW2_W.contact, employer.contactName);
  putPhone(rec, RE_PHONE_POS, EFW2_W.phone, employer.contactPhone ?? '');
  putEmail(rec, RE_EMAIL_POS, EFW2_W.email, employer.contactEmail);
  return finishRecord(rec);
}

function zeroRwMoney(rec: string[]): void {
  for (const start of moneyFieldStarts('rw')) zeroMoney(rec, start, EFW2_W.money11);
}

function putTipOccupation(rec: string[], emp: Efw2EmployeeWage): void {
  if ((emp.cashTipsCents ?? 0) === 0) return;
  const code = (emp.tippedOccupationCode ?? '').replaceAll(/\D/g, '');
  if (code.length !== RW_TIP_OCC_WIDTH) {
    fail('INVALID_INPUT', 'RW positions 490-492 require a 3-digit Treasury tipped occupation code when cash tips are reported.');
  }
  putDigits(rec, RW_TIP_OCC_POS, RW_TIP_OCC_WIDTH, code);
}

/** RW Employee Wage Record — wages at positions 188-198. */
export function buildRwRecord(emp: Efw2EmployeeWage): string {
  const rec = blankRecord();
  const b = box12(emp);
  zeroRwMoney(rec);
  putText(rec, 1, EFW2_W.id, 'RW');
  putDigits(rec, 3, EFW2_W.ssn, cleanSsn(emp.ssn));
  putText(rec, 12, EFW2_W.first, emp.firstName);
  putText(rec, RW_MID_POS, EFW2_W.first, emp.middleName ?? '');
  putText(rec, RW_LAST_POS, EFW2_W.last, emp.lastName);
  putCents(rec, RW_WAGES_POS, EFW2_W.money11, emp.wagesCents);
  putCents(rec, RW_FIT_POS, EFW2_W.money11, emp.fedWithheldCents);
  putCents(rec, RW_SS_WAGES_POS, EFW2_W.money11, emp.ssWagesCents);
  putCents(rec, RW_SS_TAX_POS, EFW2_W.money11, emp.ssTaxCents);
  putCents(rec, RW_MED_WAGES_POS, EFW2_W.money11, emp.medicareWagesCents);
  putCents(rec, RW_MED_TAX_POS, EFW2_W.money11, emp.medicareTaxCents);
  putCents(rec, RW_TIPS_POS, EFW2_W.money11, emp.ssTipsCents ?? 0);
  putCents(rec, RW_DEP_POS, EFW2_W.money11, b.dep);
  putCents(rec, RW_D_POS, EFW2_W.money11, b.d);
  putCents(rec, RW_W_POS, EFW2_W.money11, b.w);
  putCents(rec, RW_AA_POS, EFW2_W.money11, b.aa);
  putCents(rec, RW_BB_POS, EFW2_W.money11, b.bb);
  putCents(rec, RW_DD_POS, EFW2_W.money11, b.dd);
  putText(rec, RW_STAT_POS, EFW2_W.flag, emp.statutoryEmployee === true ? '1' : '0');
  putText(rec, RW_RET_POS, EFW2_W.flag, emp.retirementPlan === true || b.d > 0 ? '1' : '0');
  putText(rec, RW_SICK_POS, EFW2_W.flag, emp.thirdPartySickPay === true ? '1' : '0');
  putTipOccupation(rec, emp);
  return finishRecord(rec);
}

/** True when any RO optional money field is present. Cash tips are TY2026-only. */
export function needsRoRecord(emp: Efw2EmployeeWage, taxYear: TaxYear = TY2026): boolean {
  if ((emp.allocatedTipsCents ?? 0) > 0 || (emp.simpleIraCents ?? 0) > 0) return true;
  return taxYear >= TY2026 && (emp.cashTipsCents ?? 0) > 0;
}

function skipRoZero(taxYear: TaxYear, start: number): boolean {
  if (taxYear >= TY2026) return start === RO_UNCOLLECTED_TIPS_POS;
  return start >= RO_TY2025_BLANK_FIRST && start <= RO_TY2025_BLANK_LAST;
}

function zeroRoMoney(rec: string[], taxYear: TaxYear): void {
  for (const start of moneyFieldStarts('ro')) {
    if (skipRoZero(taxYear, start)) continue;
    zeroMoney(rec, start, EFW2_W.money11);
  }
}

/** RO Employee Optional Record. Positions 3-11 remain blank. TY2026 leaves 23-33 blank. */
export function buildRoRecord(emp: Efw2EmployeeWage, taxYear: TaxYear): string {
  const rec = blankRecord();
  zeroRoMoney(rec, taxYear);
  putText(rec, 1, EFW2_W.id, 'RO');
  putCents(rec, RO_TIPS_POS, EFW2_W.money11, emp.allocatedTipsCents ?? 0);
  putCents(rec, RO_SIMPLE_POS, EFW2_W.money11, emp.simpleIraCents ?? 0);
  if (taxYear >= TY2026) putCents(rec, RO_CASH_POS, EFW2_W.money11, emp.cashTipsCents ?? 0);
  return finishRecord(rec);
}

function rsAccountNumber(emp: Efw2EmployeeWage): string {
  return (emp.stateEmployerAccountNumber ?? '').replaceAll(/[^\x20-\x7E]/g, '');
}

function putRsAddress(rec: string[], emp: Efw2EmployeeWage, state: string): void {
  putText(rec, RS_LOCATION_POS, EFW2_W.addr, emp.streetAddress ?? '');
  putText(rec, RS_DELIVERY_POS, EFW2_W.addr, emp.streetAddress ?? '');
  putText(rec, RS_CITY_POS, EFW2_W.addr, emp.city ?? '');
  putText(rec, RS_STATE_POS, EFW2_W.state, state);
  putText(rec, RS_ZIP_POS, EFW2_W.zip5, splitZip(emp.zipCode ?? '').zip5);
}

function rsStateCode(emp: Efw2EmployeeWage): string {
  const state = (emp.stateCode ?? '').toUpperCase();
  if (state.length !== 2) fail('INVALID_INPUT', 'Employee work state is required on the RS wage record.');
  return state;
}

/** RS State Wage Record. FIPS numeric codes occupy positions 3-4 and 274-275. */
export function buildRsRecord(emp: Efw2EmployeeWage, taxYear: TaxYear): string {
  const rec = blankRecord();
  const state = rsStateCode(emp);
  const fips = fipsNumericCode(state);
  const wages = emp.stateWagesCents ?? emp.wagesCents;
  putText(rec, 1, EFW2_W.id, 'RS');
  putText(rec, RS_FIPS_POS, EFW2_W.state, fips);
  putDigits(rec, RS_SSN_POS, EFW2_W.ssn, cleanSsn(emp.ssn));
  putText(rec, RS_FIRST_POS, EFW2_W.first, emp.firstName);
  putText(rec, RS_MID_POS, EFW2_W.first, emp.middleName ?? '');
  putText(rec, RS_LAST_POS, EFW2_W.last, emp.lastName);
  putRsAddress(rec, emp, state);
  putText(rec, RS_PERIOD_POS, EFW2_W.period, `12${taxYear}`);
  putCents(rec, RS_UI_WAGES_POS, EFW2_W.money11, wages);
  putCents(rec, RS_UI_TAXABLE_POS, EFW2_W.money11, wages);
  putText(rec, RS_ACCOUNT_POS, RS_ACCOUNT_WIDTH, rsAccountNumber(emp));
  putText(rec, RS_TAX_STATE_POS, EFW2_W.state, fips);
  putCents(rec, RS_TAX_WAGES_POS, EFW2_W.money11, wages);
  putCents(rec, RS_TAX_WH_POS, EFW2_W.money11, emp.stateTaxCents ?? 0);
  return finishRecord(rec);
}
