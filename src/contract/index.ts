/** Bolt-in module contract (sovereign.module.v1 / sovereign.payroll.v1). */
export {
  SOVEREIGN_MODULE_CONTRACT,
  SOVEREIGN_PAYROLL_CONTRACT_TAG,
  SOVEREIGN_PAYROLL_MODULE_ID,
  type ContextSeatRole,
  type PayrollModuleToggleState,
  type SovereignModuleManifest,
  type SuiteContextState,
} from './types.ts';
export {
  createStandaloneContext,
  getPayrollModuleEnabled,
  PAYROLL_MODULE_MANIFEST,
  resolvePayrollDataDir,
  setPayrollModuleEnabled,
} from './manifest.ts';
