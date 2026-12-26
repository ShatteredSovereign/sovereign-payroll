/**
 * Box-by-box Portal Entry Sheets for direct employer remittance (Zero Money-Transmitter Liability).
 * Covers EFTPS (Federal 941/940), Louisiana LaTAP (Form L-1 quarterly & L-3 annual),
 * Louisiana LWC HiRE SUTA, and generic state withholding/SUTA templates for all 50 states + DC.
 */
import { formatCentsGrouped, sumCents } from '../core/money.ts';
import type { PayRunResult } from '../engine/types.ts';
import { getStateTaxRule } from '../tax-tables/states.ts';
import type { StateCode, TaxYear } from '../tax-tables/types.ts';
import { buildForm941Workpaper } from './workpapers.ts';

/** Single labeled box amount on a government portal entry sheet. */
export interface PortalEntryLine {
  readonly box: string;
  readonly label: string;
  readonly amountCents: number;
  readonly formatted: string;
}

/** Box-by-box remittance sheet for direct employer filing on a government portal. */
export interface PortalEntrySheet {
  readonly portalName: string;
  readonly portalUrl: string;
  readonly formLabel: string;
  readonly jurisdiction: 'FEDERAL' | StateCode;
  readonly periodLabel: string;
  readonly dueDate: string;
  readonly totalRemittanceCents: number;
  readonly zeroCustodyNotice: string;
  readonly lines: readonly PortalEntryLine[];
}

const ZERO_CUSTODY_NOTICE =
  'Employer remits directly on the official government portal using their own bank account. Sovereign Payroll never holds or transmits client funds.';

function quarterDueDate(taxYear: TaxYear, quarter: 1 | 2 | 3 | 4): string {
  const map: Record<1 | 2 | 3 | 4, string> = {
    1: `${taxYear}-04-30`,
    2: `${taxYear}-07-31`,
    3: `${taxYear}-10-31`,
    4: `${taxYear + 1}-01-31`,
  };
  return map[quarter];
}

function makeLine(box: string, label: string, amountCents: number): PortalEntryLine {
  return { box, label, amountCents, formatted: `$${formatCentsGrouped(amountCents)}` };
}

/** Generates a box-by-box EFTPS Federal 941 deposit entry sheet. */
export function buildEftps941Sheet(
  taxYear: TaxYear,
  quarter: 1 | 2 | 3 | 4,
  runs: readonly PayRunResult[],
): PortalEntrySheet {
  const w941 = buildForm941Workpaper(taxYear, quarter, runs);
  return {
    portalName: 'EFTPS (Electronic Federal Tax Payment System)',
    portalUrl: 'https://www.eftps.gov',
    formLabel: 'IRS Form 941 Federal Tax Deposit',
    jurisdiction: 'FEDERAL',
    periodLabel: `${taxYear} Q${quarter}`,
    dueDate: quarterDueDate(taxYear, quarter),
    totalRemittanceCents: w941.line6TotalTaxesCents,
    zeroCustodyNotice: ZERO_CUSTODY_NOTICE,
    lines: [
      makeLine('Tax Type 94105', 'Federal Income Tax Withheld (Line 3)', w941.line3FederalIncomeTaxWithheldCents),
      makeLine('Line 5a', 'Social Security Tax (Employee + Employer)', w941.line5aSsTaxBothSidesCents),
      makeLine('Line 5c', 'Medicare Tax (Employee + Employer)', w941.line5cMedicareTaxBothSidesCents),
      makeLine('Line 5d', 'Additional Medicare Tax (> $200k)', w941.line5dAdditionalMedicareTaxCents),
      makeLine('Total Deposit', 'Total EFTPS 941 Payment Amount', w941.line6TotalTaxesCents),
    ],
  };
}

/** Generates a Louisiana LaTAP Form L-1 (Quarterly) or L-3 (Annual) withholding entry sheet. */
export function buildLouisianaLaTapSheet(options: {
  taxYear: TaxYear;
  filingType: 'L-1' | 'L-3';
  quarter?: 1 | 2 | 3 | 4;
  runs: readonly PayRunResult[];
}): PortalEntrySheet {
  const laStubs = options.runs.flatMap((r) => r.stubs).filter((s) => s.stateCode === 'LA');
  const laWages = sumCents(laStubs.map((s) => s.grossPayCents - s.totalPreTaxCents));
  const laWithheld = sumCents(laStubs.map((s) => s.taxes.stateIncomeTaxCents));
  const isQuarterly = options.filingType === 'L-1';
  const q = options.quarter ?? 4;

  return {
    portalName: 'Louisiana Taxpayer Access Point (LaTAP)',
    portalUrl: 'https://latap.revenue.louisiana.gov',
    formLabel: isQuarterly ? 'Louisiana Form L-1 (Quarterly Withholding)' : 'Louisiana Form L-3 (Annual Reconciliation)',
    jurisdiction: 'LA',
    periodLabel: isQuarterly ? `${options.taxYear} Q${q}` : `${options.taxYear} Annual`,
    dueDate: isQuarterly ? quarterDueDate(options.taxYear, q) : `${options.taxYear + 1}-01-31`,
    totalRemittanceCents: laWithheld,
    zeroCustodyNotice: ZERO_CUSTODY_NOTICE,
    lines: [
      makeLine('Line 1', 'Total Louisiana Taxable Wages', laWages),
      makeLine('Line 2', 'Louisiana Income Tax Withheld', laWithheld),
      makeLine('Line 3', 'Total Amount Due on LaTAP', laWithheld),
    ],
  };
}

/** Generates a state withholding Portal Entry Sheet for any of the 50 states + DC. */
export function buildStateWithholdingSheet(options: {
  stateCode: StateCode;
  taxYear: TaxYear;
  quarter: 1 | 2 | 3 | 4;
  runs: readonly PayRunResult[];
}): PortalEntrySheet {
  if (options.stateCode === 'LA') {
    return buildLouisianaLaTapSheet({
      taxYear: options.taxYear,
      filingType: 'L-1',
      quarter: options.quarter,
      runs: options.runs,
    });
  }
  const rule = getStateTaxRule(options.stateCode);
  const stubs = options.runs.flatMap((r) => r.stubs).filter((s) => s.stateCode === options.stateCode);
  const wages = sumCents(stubs.map((s) => s.grossPayCents - s.totalPreTaxCents));
  const withheld = sumCents(stubs.map((s) => s.taxes.stateIncomeTaxCents));
  return {
    portalName: rule.withholdingPortal,
    portalUrl: 'Verify official state DOR portal URL',
    formLabel: `${rule.name} ${rule.withholdingForm}`,
    jurisdiction: rule.code,
    periodLabel: `${options.taxYear} Q${options.quarter}`,
    dueDate: quarterDueDate(options.taxYear, options.quarter),
    totalRemittanceCents: withheld,
    zeroCustodyNotice: ZERO_CUSTODY_NOTICE,
    lines: [
      makeLine('Box 1', `${rule.name} Taxable Wages`, wages),
      makeLine('Box 2', `${rule.name} Income Tax Withheld`, withheld),
      makeLine('Total Due', 'Total State Withholding Remittance', withheld),
    ],
  };
}

/** Generates a state SUTA Portal Entry Sheet (Louisiana LWC HiRE or any of the 50 states + DC). */
export function buildStateSutaSheet(options: {
  stateCode: StateCode;
  taxYear: TaxYear;
  quarter: 1 | 2 | 3 | 4;
  runs: readonly PayRunResult[];
}): PortalEntrySheet {
  const rule = getStateTaxRule(options.stateCode);
  const stubs = options.runs.flatMap((r) => r.stubs).filter((s) => s.stateCode === options.stateCode);
  const gross = sumCents(stubs.map((s) => s.grossPayCents));
  const taxable = sumCents(stubs.map((s) => s.taxes.sutaTaxableWagesCents));
  const sutaTax = sumCents(stubs.map((s) => s.taxes.employerSutaCents));
  const portalUrl =
    options.stateCode === 'LA' ? 'https://www.louisianaworks.net/hire' : 'Verify official state workforce portal URL';

  return {
    portalName: rule.sutaPortal,
    portalUrl,
    formLabel: `${rule.name} Quarterly SUTA Wage Report & Remittance`,
    jurisdiction: rule.code,
    periodLabel: `${options.taxYear} Q${options.quarter}`,
    dueDate: quarterDueDate(options.taxYear, options.quarter),
    totalRemittanceCents: sutaTax,
    zeroCustodyNotice: ZERO_CUSTODY_NOTICE,
    lines: [
      makeLine('Total Wages', `${rule.name} Total Quarterly Gross Wages`, gross),
      makeLine('Excess Wages', 'Wages Above SUTA Wage Base Cap', Math.max(0, gross - taxable)),
      makeLine('Taxable Wages', `${rule.name} SUTA Taxable Wages`, taxable),
      makeLine('Total Due', `${rule.name} SUTA Tax Due (Upload ICESA/CSV + Remit)`, sutaTax),
    ],
  };
}
