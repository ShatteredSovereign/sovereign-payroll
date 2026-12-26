/**
 * Manifest, non-destructive storage resolution, and toggle helpers for sovereign-payroll.
 */
import { join } from 'node:path';
import { fail } from '../core/errors.ts';
import { ensureSafeDir, readJsonOrNull, writeJsonAtomic } from '../storage/fs-atomic.ts';
import {
  SOVEREIGN_MODULE_CONTRACT,
  SOVEREIGN_PAYROLL_CONTRACT_TAG,
  SOVEREIGN_PAYROLL_MODULE_ID,
  type PayrollModuleToggleState,
  type SovereignModuleManifest,
  type SuiteContextState,
} from './types.ts';

/** Canonical sovereign.module.v1 manifest for sovereign-payroll. */
export const PAYROLL_MODULE_MANIFEST: SovereignModuleManifest = {
  contract: SOVEREIGN_MODULE_CONTRACT,
  moduleContractTag: SOVEREIGN_PAYROLL_CONTRACT_TAG,
  id: SOVEREIGN_PAYROLL_MODULE_ID,
  name: 'Sovereign Payroll',
  version: '0.1.0',
  description:
    'Standalone and bolt-in US payroll engine (2024-2026 Federal + 50-state + DC), portal filing packets (EFW2/ICESA/NACHA/LaTAP/EFTPS), and remittance GL reconciliation.',
  required: false,
  defaultEnabled: true,
  standaloneSupported: true,
  dataSubdir: 'payroll',
  navRoutes: ['/payroll', '/payroll/runs', '/payroll/packets', '/payroll/remittances'],
  dataTables: ['payroll_employees', 'payroll_contractors', 'payroll_runs', 'payroll_remittances'],
};

/**
 * Resolves the company's non-destructive payroll/ storage folder.
 * Uses SuiteContextState.activeBooksPath when bolted into sovereign-accounting,
 * or standaloneRoot when running standalone.
 */
export function resolvePayrollDataDir(
  context: Pick<SuiteContextState, 'activeBooksPath'> | null,
  standaloneRoot?: string,
): string {
  const base = context?.activeBooksPath ?? standaloneRoot;
  if (!base || base.trim().length === 0) {
    fail('INVALID_INPUT', 'Either SuiteContextState.activeBooksPath or standaloneRoot is required.');
  }
  const safeBase = ensureSafeDir(base);
  return ensureSafeDir(join(safeBase, PAYROLL_MODULE_MANIFEST.dataSubdir));
}

/** Creates a default standalone SuiteContextState when running without sovereign-accounting. */
export function createStandaloneContext(options: {
  companyName: string;
  dataRoot: string;
  taxYear: number;
  companyId?: string;
}): SuiteContextState {
  return {
    activeCompanyId: options.companyId ?? 'standalone-company',
    activeCompanyName: options.companyName,
    activeBooksPath: options.dataRoot,
    taxYear: options.taxYear,
    activeSeatId: 'local-owner',
    activeSeatName: 'Local Owner',
    activeSeatRole: 'owner',
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Non-destructively toggles module UI visibility on/off.
 * Never deletes or modifies payroll data files on disk.
 */
export function setPayrollModuleEnabled(
  payrollDataDir: string,
  enabled: boolean,
): PayrollModuleToggleState {
  const safeDir = ensureSafeDir(payrollDataDir);
  const state: PayrollModuleToggleState = {
    schemaVersion: '1.0.0',
    contract: SOVEREIGN_MODULE_CONTRACT,
    moduleId: SOVEREIGN_PAYROLL_MODULE_ID,
    enabled,
    updatedAt: new Date().toISOString(),
  };
  writeJsonAtomic(join(safeDir, 'module-state.json'), state);
  return state;
}

/** Reads persisted toggle state, defaulting to PAYROLL_MODULE_MANIFEST.defaultEnabled. */
export function getPayrollModuleEnabled(payrollDataDir: string): boolean {
  const safeDir = ensureSafeDir(payrollDataDir);
  const state = readJsonOrNull(join(safeDir, 'module-state.json')) as PayrollModuleToggleState | null;
  return state?.enabled ?? PAYROLL_MODULE_MANIFEST.defaultEnabled;
}
