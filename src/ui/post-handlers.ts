/**
 * CSRF-protected POST handlers for local UI setup and payroll runs.
 */
import { PayrollError } from '../core/errors.ts';
import { redactProfileText } from '../profile/mask.ts';
import type { PayRunResult } from '../engine/types.ts';
import { loadPayrollStore, upsertContractor, upsertEmployee } from '../remittance/store.ts';
import type { VaultKeyOptions } from '../storage/vault-key.ts';
import { saveCompanySetup } from './company-save.ts';
import { parseEmployeeCsv } from './csv-import.ts';
import { formField, parseContractorForm, parseEmployeeForm } from './form-parse.ts';
import { activateUiLicense } from './license-form.ts';
import { postPayRunFromForm, previewPayRunFromForm, saveRemittanceFromForm } from './payroll-actions.ts';

/** Result of a validated UI POST: redirect, preview HTML, or an error status. */
export interface UiPostResult {
  readonly redirect?: string;
  readonly preview?: PayRunResult;
  readonly form?: ReadonlyMap<string, string>;
  readonly error?: string;
  readonly status: number;
}

interface UiPostOptions {
  readonly path: string;
  readonly payrollDataDir: string;
  readonly workspaceRoot: string;
  readonly form: ReadonlyMap<string, string>;
  readonly vault: VaultKeyOptions;
  readonly licensePublicKey?: string | null;
}

function failResult(err: unknown): UiPostResult {
  const message = err instanceof PayrollError ? redactProfileText(err.message) : 'Request failed.';
  return { status: 400, error: message };
}

function saveEmployee(payrollDataDir: string, form: ReadonlyMap<string, string>, vault: VaultKeyOptions): void {
  const snap = loadPayrollStore(payrollDataDir, vault);
  const existing = snap.employees.find((e) => e.id === formField(form, 'id'));
  upsertEmployee(payrollDataDir, parseEmployeeForm(form, existing), vault);
}

function saveContractor(payrollDataDir: string, form: ReadonlyMap<string, string>, vault: VaultKeyOptions): void {
  const snap = loadPayrollStore(payrollDataDir, vault);
  const existing = snap.contractors.find((c) => c.id === formField(form, 'id'));
  upsertContractor(payrollDataDir, parseContractorForm(form, existing), vault);
}

function importEmployees(payrollDataDir: string, form: ReadonlyMap<string, string>, vault: VaultKeyOptions): void {
  const rows = parseEmployeeCsv(formField(form, 'csv'));
  for (const emp of rows) upsertEmployee(payrollDataDir, emp, vault);
}

function redirectOk(redirect: string): UiPostResult {
  return { status: 303, redirect };
}

const POST_HANDLERS: ReadonlyMap<string, (options: UiPostOptions) => UiPostResult> = new Map([
  ['/setup/company', (options) => {
    saveCompanySetup(options);
    return redirectOk('/#company-setup');
  }],
  ['/setup/employee', (options) => {
    saveEmployee(options.payrollDataDir, options.form, options.vault);
    return redirectOk('/#employee-setup');
  }],
  ['/setup/employee/import', (options) => {
    importEmployees(options.payrollDataDir, options.form, options.vault);
    return redirectOk('/#employee-setup');
  }],
  ['/setup/contractor', (options) => {
    saveContractor(options.payrollDataDir, options.form, options.vault);
    return redirectOk('/#contractor-setup');
  }],
  ['/payroll/preview', (options) => {
    const preview = previewPayRunFromForm(options.payrollDataDir, options.form, options.vault);
    return { status: 200, preview, form: options.form };
  }],
  ['/payroll/post', (options) => {
    postPayRunFromForm(options.payrollDataDir, options.form, options.vault);
    return redirectOk('/#payroll-runs');
  }],
  ['/license/activate', (options) => {
    activateUiLicense(options.payrollDataDir, formField(options.form, 'licenseKey'), options.licensePublicKey);
    return redirectOk('/#license-updates');
  }],
  ['/remittance/record', (options) => {
    saveRemittanceFromForm(options.payrollDataDir, options.form, options.vault);
    return redirectOk('/#remittances');
  }],
]);

/** Dispatches a validated same-origin POST to a setup or payroll action. */
export function handleUiPost(options: UiPostOptions): UiPostResult {
  try {
    const handler = POST_HANDLERS.get(options.path);
    if (handler === undefined) return { status: 404, error: 'Not found' };
    return handler(options);
  } catch (err) {
    return failResult(err);
  }
}
