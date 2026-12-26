/**
 * Deterministic IRS Pub 15-T Federal Income Tax Withholding + FICA + FUTA tables (2024, 2025, 2026).
 * CPA REVIEW ITEM — TY2025 withholding uses Pub 15-T $15,000/$30,000/$22,500 (IRS did not reissue
 * 2025 Pub 15-T after OBBBA). TY2026 standard deduction is Rev. Proc. 2025-32 $16,100/$32,200/$24,150.
 */
import { fail } from '../core/errors.ts';
import { applyRatePpm } from '../core/money.ts';
import { activeBracket, parseBrackets } from './brackets.ts';
import type { FederalTaxTable, FilingStatus, TaxBracket, TaxYear } from './types.ts';

const SS_RATE_PPM = 62_000;
const MEDICARE_RATE_PPM = 14_500;
const ADDL_MEDICARE_THRESHOLD_CENTS = 20_000_000;
const ADDL_MEDICARE_RATE_PPM = 9_000;
const FUTA_WAGE_BASE_CENTS = 700_000;
const FUTA_NET_RATE_PPM = 6_000;

interface RawYearSchedule {
  readonly taxYear: TaxYear;
  readonly source: string;
  readonly ssWageBaseCents: number;
  readonly stdDed: Readonly<Record<FilingStatus, number>>;
  readonly single: string;
  readonly married: string;
  readonly head_of_household: string;
  readonly married_filing_separately: string;
}

const RAW_SCHEDULES: readonly RawYearSchedule[] = [
  {
    taxYear: 2024,
    source: 'IRS Publication 15-T (2024) Percentage Method Tables',
    ssWageBaseCents: 16_860_000,
    stdDed: { single: 1_460_000, married: 2_920_000, head_of_household: 2_190_000, married_filing_separately: 1_460_000 },
    single: '0:0:100000|1160000:116000:120000|4715000:542600:220000|10052500:1716850:240000|19195000:3911050:320000|24372500:5567850:350000|60935000:18364725:370000',
    married: '0:0:100000|2320000:232000:120000|9430000:1085200:220000|20105000:3433700:240000|38390000:7822100:320000|48745000:11135700:350000|73120000:19666950:370000',
    head_of_household: '0:0:100000|1655000:165500:120000|6310000:724100:220000|10050000:1546900:240000|19195000:3741700:320000|24370000:5397700:350000|60935000:18195450:370000',
    married_filing_separately: '0:0:100000|1160000:116000:120000|4715000:542600:220000|10052500:1716850:240000|19195000:3911050:320000|24372500:5567850:350000|36560000:9833475:370000',
  },
  {
    taxYear: 2025,
    source: 'IRS Publication 15-T (2025) Percentage Method Tables (Pub 15-T std ded; Form 1040 post-OBBBA is $15,750/$31,500/$23,625)',
    ssWageBaseCents: 17_610_000,
    stdDed: { single: 1_500_000, married: 3_000_000, head_of_household: 2_250_000, married_filing_separately: 1_500_000 },
    single: '0:0:100000|1192500:119250:120000|4847500:557850:220000|10335000:1765100:240000|19730000:4019900:320000|25052500:5723100:350000|62635000:18876975:370000',
    married: '0:0:100000|2385000:238500:120000|9695000:1115700:220000|20670000:3530200:240000|39460000:8039800:320000|50105000:11446200:350000|75160000:20215450:370000',
    head_of_household: '0:0:100000|1700000:170000:120000|6485000:744200:220000|10335000:1591200:240000|19730000:3846000:320000|25050000:5548400:350000|62635000:18703150:370000',
    married_filing_separately: '0:0:100000|1192500:119250:120000|4847500:557850:220000|10335000:1765100:240000|19730000:4019900:320000|25052500:5723100:350000|37580000:10107725:370000',
  },
  {
    taxYear: 2026,
    source: 'IRS Publication 15-T (2026) / Rev. Proc. 2025-32 standard deduction $16,100/$32,200/$24,150 (CPA REVIEW ITEM)',
    ssWageBaseCents: 18_450_000,
    stdDed: { single: 1_610_000, married: 3_220_000, head_of_household: 2_415_000, married_filing_separately: 1_610_000 },
    single: '0:0:100000|1240000:124000:120000|5040000:580000:220000|10570000:1796600:240000|20177500:4102400:320000|25622500:5844800:350000|64060000:19297925:370000',
    married: '0:0:100000|2480000:248000:120000|10080000:1160000:220000|21140000:3593200:240000|40355000:8204800:320000|51245000:11689600:350000|76870000:20658350:370000',
    head_of_household: '0:0:100000|1770000:177000:120000|6745000:774000:220000|10570000:1615500:240000|20175000:3920700:320000|25620000:5663100:350000|64060000:19117100:370000',
    married_filing_separately: '0:0:100000|1240000:124000:120000|5040000:580000:220000|10570000:1796600:240000|20177500:4102400:320000|25622500:5844800:350000|38435000:10329175:370000',
  },
];

const FEDERAL_TABLES: ReadonlyMap<TaxYear, FederalTaxTable> = new Map(
  RAW_SCHEDULES.map((s) => [
    s.taxYear,
    {
      taxYear: s.taxYear,
      source: s.source,
      ssWageBaseCents: s.ssWageBaseCents,
      ssRatePpm: SS_RATE_PPM,
      medicareRatePpm: MEDICARE_RATE_PPM,
      additionalMedicareThresholdCents: ADDL_MEDICARE_THRESHOLD_CENTS,
      additionalMedicareRatePpm: ADDL_MEDICARE_RATE_PPM,
      futaWageBaseCents: FUTA_WAGE_BASE_CENTS,
      futaNetRatePpm: FUTA_NET_RATE_PPM,
      standardDeductionCents: s.stdDed,
      brackets: {
        single: parseBrackets(s.single),
        married: parseBrackets(s.married),
        head_of_household: parseBrackets(s.head_of_household),
        married_filing_separately: parseBrackets(s.married_filing_separately),
      },
    },
  ]),
);

/** Looks up the deterministic federal payroll tax table for a supported tax year. */
export function getFederalTaxTable(taxYear: number): FederalTaxTable {
  const table = FEDERAL_TABLES.get(taxYear as TaxYear);
  if (!table) {
    fail('UNSUPPORTED_YEAR', `Unsupported payroll tax year: ${taxYear}. Supported: 2024, 2025, 2026.`);
  }
  return table;
}

/** Evaluates a progressive tax bracket schedule against annualized taxable wages (cents). */
export function evaluateBracketsCents(
  annualTaxableCents: number,
  brackets: readonly TaxBracket[],
): number {
  if (annualTaxableCents <= 0 || brackets.length === 0) return 0;
  const active = activeBracket(annualTaxableCents, brackets);
  if (!active) return 0;
  return active.baseTaxCents + applyRatePpm(annualTaxableCents - active.overCents, active.ratePpm);
}

/** Computes annualized federal income tax from annualized wages and filing status. */
export function computeAnnualFederalTaxCents(
  annualWagesCents: number,
  filingStatus: FilingStatus,
  table: FederalTaxTable,
): number {
  const taxable = Math.max(0, annualWagesCents - table.standardDeductionCents[filingStatus]);
  return evaluateBracketsCents(taxable, table.brackets[filingStatus]);
}
