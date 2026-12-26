/**
 * SSA EFW2 employer and employee wage record types.
 * CPA REVIEW ITEM.
 */

/** Employer submitter details for SSA EFW2 RA/RE records. */
export interface Efw2Employer {
  readonly ein: string;
  readonly legalName: string;
  readonly streetAddress: string;
  readonly city: string;
  readonly stateCode: string;
  readonly zipCode: string;
  readonly contactName: string;
  readonly contactEmail: string;
  readonly contactPhone?: string;
  readonly userId?: string;
}

/** Annual W-2 employee wage record for SSA EFW2 RW/RO/RS/RT records. */
export interface Efw2EmployeeWage {
  readonly ssn: string;
  readonly firstName: string;
  readonly lastName: string;
  readonly middleName?: string;
  readonly wagesCents: number;
  readonly fedWithheldCents: number;
  readonly ssWagesCents: number;
  readonly ssTaxCents: number;
  readonly medicareWagesCents: number;
  readonly medicareTaxCents: number;
  readonly ssTipsCents?: number;
  readonly dependentCareCents?: number;
  readonly box12CodeDCents?: number;
  readonly box12CodeWCents?: number;
  readonly box12CodeAaCents?: number;
  readonly box12CodeBbCents?: number;
  readonly box12CodeDdCents?: number;
  readonly allocatedTipsCents?: number;
  readonly simpleIraCents?: number;
  readonly cashTipsCents?: number;
  readonly tippedOccupationCode?: string;
  readonly stateCode?: string;
  readonly stateWagesCents?: number;
  readonly stateTaxCents?: number;
  readonly statutoryEmployee?: boolean;
  readonly retirementPlan?: boolean;
  readonly thirdPartySickPay?: boolean;
}
