/**
 * Company, employee, and contractor setup forms for the local payroll UI.
 */
import type { EntityProfile } from '../profile/types.ts';
import type { ContractorRecord, EmployeeRecord } from '../engine/types.ts';
import type { PayrollStoreSnapshot } from '../remittance/types.ts';
import { escapeHtml } from './brand.ts';
import { checkInput, csrfField, displayBank, displayEin, displaySsn, displayTin, secretInput, selectInput, textInput } from './form-fields.ts';

export {
  communityLicenseStatus,
  EMBEDDED_LICENSE_PUBLIC_KEY,
  renderLicenseForm,
  type ActiveLicenseStatus,
  type CheckUpdateResult,
} from './license-form.ts';

const ENTITY_OPTIONS: readonly (readonly [string, string])[] = [
  ['smllc', 'Single-member LLC'], ['llc_multi', 'Multi-member LLC'], ['s_corp', 'S corporation'],
  ['c_corp', 'C corporation'], ['partnership', 'Partnership'], ['sole_prop', 'Sole proprietorship'],
  ['nonprofit', 'Nonprofit'], ['trust', 'Trust'], ['individual', 'Individual'],
];
const FREQ_OPTIONS: readonly (readonly [string, string])[] = [
  ['weekly', 'Weekly'], ['biweekly', 'Biweekly'], ['semimonthly', 'Semimonthly'], ['monthly', 'Monthly'],
];
const STATUS_OPTIONS: readonly (readonly [string, string])[] = [
  ['single', 'Single'], ['married', 'Married filing jointly'],
  ['head_of_household', 'Head of household'], ['married_filing_separately', 'Married filing separately'],
];

function pick(profileValue: string | undefined, fallback: string): string {
  return profileValue !== undefined && profileValue.length > 0 ? profileValue : fallback;
}

function fromProfile(profile: EntityProfile | null, key: keyof EntityProfile): string | undefined {
  if (profile === null) return undefined;
  const value = profile[key];
  return typeof value === 'string' ? value : undefined;
}

function companyIdentityFields(snap: PayrollStoreSnapshot, profile: EntityProfile | null): string {
  return [
    textInput('legalName', 'Legal name', pick(fromProfile(profile, 'legalName'), snap.companyName), 'required maxlength="200"'),
    textInput('dba', 'DBA', pick(fromProfile(profile, 'dbaName'), snap.dba ?? ''), 'maxlength="200"'),
    secretInput('ein', 'EIN', displayEin(fromProfile(profile, 'ein') ?? snap.ein)),
    selectInput('entityType', 'Entity type', pick(fromProfile(profile, 'entityType'), snap.entityType ?? 'smllc'), ENTITY_OPTIONS),
    textInput('state', 'State', pick(fromProfile(profile, 'state'), snap.stateCode ?? ''), 'maxlength="2" required'),
    ...identityExtras(profile),
  ].join('');
}

function identityExtras(profile: EntityProfile | null): string[] {
  const parish = profile === null ? '' : profile.parish;
  const address = profile === null ? '' : profile.addressText;
  const industry = profile === null ? '' : profile.industry;
  const yearEnd = profile === null ? '12-31' : profile.fiscalYearEnd;
  const basis = profile === null ? 'accrual' : profile.accountingMethod;
  return [
    textInput('parish', 'Parish / county', parish, 'maxlength="80"'),
    textInput('address', 'Address', address, 'maxlength="240"'),
    textInput('industry', 'Industry', industry, 'maxlength="80"'),
    textInput('fiscalYearEnd', 'Fiscal year end (month-day)', yearEnd, 'maxlength="5"'),
    selectInput('accountingBasis', 'Accounting basis', basis, [['cash', 'Cash'], ['accrual', 'Accrual'], ['hybrid', 'Hybrid']]),
  ];
}

function companyBankFields(snap: PayrollStoreSnapshot): string {
  const check = snap.nextCheckNumber !== undefined ? String(snap.nextCheckNumber) : '';
  return [
    selectInput('payFrequency', 'Pay frequency', snap.payFrequency ?? 'biweekly', FREQ_OPTIONS),
    selectInput('defaultPayMethod', 'Default pay method', snap.defaultPayMethod ?? 'direct_deposit', [['direct_deposit', 'Direct deposit'], ['check', 'Check']]),
    secretInput('bankRoutingNumber', 'Bank routing number', displayBank(snap.bankRoutingNumber)),
    secretInput('bankAccountNumber', 'Bank account number', displayBank(snap.bankAccountNumber)),
    selectInput('bankAccountType', 'Bank account type', snap.bankAccountType ?? 'checking', [['checking', 'Checking'], ['savings', 'Savings']]),
    textInput('nextCheckNumber', 'Next check number', check, 'inputmode="numeric"'),
  ].join('');
}

/** Company setup form, prefilled from entity-profile.json when present. */
export function renderCompanyForm(snap: PayrollStoreSnapshot, profile: EntityProfile | null, csrf: string): string {
  return [
    '<section class="panel" id="company-setup"><h2>Company Setup</h2>',
    '<form method="post" action="/setup/company" class="setup-form">', csrfField(csrf),
    companyIdentityFields(snap, profile),
    companyBankFields(snap),
    '<button type="submit" class="btn-accent">Save company setup</button></form></section>',
  ].join('');
}

function employeeRows(employees: readonly EmployeeRecord[]): string {
  if (employees.length === 0) return '<tr><td colspan="6" class="muted">No W-2 employees yet.</td></tr>';
  return employees.map((e) => `<tr><td>${escapeHtml(e.id)}</td><td>${escapeHtml(e.fullName)}</td><td>${escapeHtml(displaySsn(e.ssn, e.ssnLast4))}</td><td>${escapeHtml(e.payType)}</td><td>${escapeHtml(e.stateCode)}</td><td>${escapeHtml(displayBank(e.accountNumber) || 'Check')}</td></tr>`).join('');
}

/** Employee setup form plus roster with masked SSN and bank numbers. */
export function renderEmployeeForm(snap: PayrollStoreSnapshot, csrf: string): string {
  return [
    '<section class="panel" id="employee-setup"><h2>Employee Setup</h2>',
    '<div class="table-wrap"><table><thead><tr><th>ID</th><th>Name</th><th>SSN</th><th>Pay type</th><th>State</th><th>Deposit</th></tr></thead><tbody>',
    employeeRows(snap.employees), '</tbody></table></div>',
    '<form method="post" action="/setup/employee" class="setup-form">', csrfField(csrf),
    textInput('id', 'Employee ID', '', 'required maxlength="64"'),
    textInput('fullName', 'Full name', '', 'required maxlength="120"'),
    secretInput('ssn', 'SSN', ''),
    selectInput('payType', 'Pay type', 'salary', [['salary', 'Salary'], ['hourly', 'Hourly']]),
    textInput('rate', 'Rate (annual salary or hourly dollars)', '', 'required'),
    selectInput('payFrequency', 'Pay frequency', snap.payFrequency ?? 'biweekly', FREQ_OPTIONS),
    selectInput('filingStatus', 'W-4 filing status', 'single', STATUS_OPTIONS),
    checkInput('w4Step2', 'W-4 Step 2: multiple jobs', false),
    textInput('w4Step3', 'W-4 Step 3 credits (dollars)', '', ''),
    textInput('w4Step4a', 'W-4 Step 4a other income (dollars)', '', ''),
    textInput('w4Step4b', 'W-4 Step 4b deductions (dollars)', '', ''),
    textInput('stateCode', 'Work state', snap.stateCode ?? '', 'maxlength="2" required'),
    textInput('stateWithholding', 'Extra state withholding (dollars)', '', ''),
    textInput('sCorpHealthAnnual', '>2% S-Corp health insurance (annual dollars)', '', 'placeholder="0.00"'),
    secretInput('routingNumber', 'Direct deposit routing', ''),
    secretInput('accountNumber', 'Direct deposit account', ''),
    selectInput('accountType', 'Account type', 'checking', [['checking', 'Checking'], ['savings', 'Savings']]),
    '<button type="submit" class="btn-accent">Save employee</button></form>',
    '<form method="post" action="/setup/employee/import" class="setup-form">', csrfField(csrf),
    '<label>CSV import<textarea name="csv" rows="6" maxlength="200000" placeholder="Employee ID,Full name,SSN,Pay type,Rate,Pay frequency,Filing status,State"></textarea></label>',
    '<button type="submit">Import employees</button></form></section>',
  ].join('');
}

function contractorRows(contractors: readonly ContractorRecord[]): string {
  if (contractors.length === 0) return '<tr><td colspan="4" class="muted">No 1099-NEC contractors yet.</td></tr>';
  return contractors.map((c) => `<tr><td>${escapeHtml(c.id)}</td><td>${escapeHtml(c.fullName)}</td><td>${escapeHtml(displayTin(c.tin, c.tinLast4))}</td><td>${escapeHtml(c.stateCode)}</td></tr>`).join('');
}

/** Contractor setup form plus roster with masked TIN. */
export function renderContractorForm(snap: PayrollStoreSnapshot, csrf: string): string {
  return [
    '<section class="panel" id="contractor-setup"><h2>Contractor Setup</h2>',
    '<div class="table-wrap"><table><thead><tr><th>ID</th><th>Name</th><th>TIN</th><th>State</th></tr></thead><tbody>',
    contractorRows(snap.contractors), '</tbody></table></div>',
    '<form method="post" action="/setup/contractor" class="setup-form">', csrfField(csrf),
    textInput('id', 'Contractor ID', '', 'required maxlength="64"'),
    textInput('fullName', 'Full name', '', 'required maxlength="120"'),
    secretInput('tin', 'TIN / SSN', ''),
    textInput('stateCode', 'State', snap.stateCode ?? '', 'maxlength="2" required'),
    secretInput('routingNumber', 'Direct deposit routing', ''),
    secretInput('accountNumber', 'Direct deposit account', ''),
    selectInput('accountType', 'Account type', 'checking', [['checking', 'Checking'], ['savings', 'Savings']]),
    '<button type="submit" class="btn-accent">Save contractor</button></form></section>',
  ].join('');
}
