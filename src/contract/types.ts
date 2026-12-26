/**
 * Bolt-in Suite Module Contract (sovereign.module.v1 / sovereign.payroll.v1).
 * Compatible with sovereign-accounting's Unified Suite Shell while working 100% standalone.
 */

export const SOVEREIGN_MODULE_CONTRACT = 'sovereign.module.v1' as const;
export const SOVEREIGN_PAYROLL_CONTRACT_TAG = 'sovereign.payroll.v1' as const;
export const SOVEREIGN_PAYROLL_MODULE_ID = 'local-payroll' as const;

export type ContextSeatRole =
  | 'owner'
  | 'partner'
  | 'manager'
  | 'preparer'
  | 'reviewer'
  | 'bookkeeper'
  | 'read-only';

/** Shared top-bar context broadcast by sovereign-accounting or created standalone. */
export interface SuiteContextState {
  readonly activeCompanyId: string | null;
  readonly activeCompanyName: string;
  readonly activeBooksPath: string | null;
  readonly taxYear: number;
  readonly activeSeatId: string | null;
  readonly activeSeatName: string;
  readonly activeSeatRole: ContextSeatRole;
  readonly updatedAt: string;
}

/** Declarative manifest matching sovereign.module.v1. */
export interface SovereignModuleManifest {
  readonly contract: typeof SOVEREIGN_MODULE_CONTRACT;
  readonly moduleContractTag: typeof SOVEREIGN_PAYROLL_CONTRACT_TAG;
  readonly id: typeof SOVEREIGN_PAYROLL_MODULE_ID;
  readonly name: string;
  readonly version: string;
  readonly description: string;
  readonly required: boolean;
  readonly defaultEnabled: boolean;
  readonly standaloneSupported: boolean;
  readonly dataSubdir: 'payroll';
  readonly navRoutes: readonly string[];
  readonly dataTables: readonly string[];
}

/** Non-destructive toggle state stored alongside module data. */
export interface PayrollModuleToggleState {
  readonly schemaVersion: '1.0.0';
  readonly contract: typeof SOVEREIGN_MODULE_CONTRACT;
  readonly moduleId: typeof SOVEREIGN_PAYROLL_MODULE_ID;
  readonly enabled: boolean;
  readonly updatedAt: string;
}
