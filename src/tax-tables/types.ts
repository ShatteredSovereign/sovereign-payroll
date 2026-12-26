/**
 * Year-indexed Federal and 50-state + DC payroll tax table types.
 */

export type TaxYear = 2024 | 2025 | 2026;

export type FilingStatus = 'single' | 'married' | 'head_of_household' | 'married_filing_separately';

export type PayFrequency = 'weekly' | 'biweekly' | 'semimonthly' | 'monthly';

export const PAY_PERIODS_PER_YEAR: ReadonlyMap<PayFrequency, number> = new Map<PayFrequency, number>([
  ['weekly', 52],
  ['biweekly', 26],
  ['semimonthly', 24],
  ['monthly', 12],
]);

/** Single progressive tax bracket row in integer cents and ppm rate. */
export interface TaxBracket {
  /** Annualized taxable wage floor in cents. */
  readonly overCents: number;
  /** Cumulative base tax at floor in cents. */
  readonly baseTaxCents: number;
  /** Marginal rate in parts-per-million (e.g. 220_000 = 22.0%). */
  readonly ratePpm: number;
}

/** Year-indexed IRS Pub 15-T federal withholding, FICA, and FUTA schedule. */
export interface FederalTaxTable {
  readonly taxYear: TaxYear;
  readonly source: string;
  readonly ssWageBaseCents: number;
  readonly ssRatePpm: number;
  readonly medicareRatePpm: number;
  readonly additionalMedicareThresholdCents: number;
  readonly additionalMedicareRatePpm: number;
  readonly futaWageBaseCents: number;
  readonly futaNetRatePpm: number;
  readonly standardDeductionCents: Readonly<Record<FilingStatus, number>>;
  readonly brackets: Readonly<Record<FilingStatus, readonly TaxBracket[]>>;
}

export type StateCode =
  | 'AL' | 'AK' | 'AZ' | 'AR' | 'CA' | 'CO' | 'CT' | 'DE' | 'DC' | 'FL'
  | 'GA' | 'HI' | 'ID' | 'IL' | 'IN' | 'IA' | 'KS' | 'KY' | 'LA' | 'ME'
  | 'MD' | 'MA' | 'MI' | 'MN' | 'MS' | 'MO' | 'MT' | 'NE' | 'NV' | 'NH'
  | 'NJ' | 'NM' | 'NY' | 'NC' | 'ND' | 'OH' | 'OK' | 'OR' | 'PA' | 'RI'
  | 'SC' | 'SD' | 'TN' | 'TX' | 'UT' | 'VT' | 'VA' | 'WA' | 'WV' | 'WI'
  | 'WY' | 'VI';

/** Year-specific state withholding override (CPA REVIEW ITEM). */
export interface StateYearOverride {
  readonly withholdingRatePpm: number;
  readonly singleStdDeductionCents: number;
  readonly marriedStdDeductionCents?: number;
  readonly personalExemptionCents?: number;
  readonly taxableThresholdSingleCents?: number;
  readonly taxableThresholdMarriedCents?: number;
  readonly taxCreditSingleCents?: number;
  readonly brackets?: readonly TaxBracket[];
  readonly bracketsMarried?: readonly TaxBracket[];
  readonly status?: string;
}

/** Schema-driven state withholding, SUTA wage base, and portal metadata rule. */
export interface StateTaxRule {
  readonly code: StateCode;
  readonly name: string;
  readonly hasIncomeTax: boolean;
  /** Default withholding rate in ppm (2026 flat or representative remaining-progressive rate). */
  readonly withholdingRatePpm: number;
  /** Annual standard deduction in cents for single filer. */
  readonly singleStdDeductionCents: number;
  /** Annual standard deduction in cents for married filing jointly, when not 2x single. */
  readonly marriedStdDeductionCents?: number;
  readonly personalExemptionCents?: number;
  readonly taxableThresholdSingleCents?: number;
  readonly taxableThresholdMarriedCents?: number;
  readonly taxCreditSingleCents?: number;
  /** SUTA taxable wage base in cents. */
  readonly sutaWageBaseCents: number;
  /** Default new-employer SUTA rate in ppm (employers supply their assigned rate). */
  readonly defaultSutaRatePpm: number;
  /** Primary state withholding portal name & form label. */
  readonly withholdingPortal: string;
  readonly withholdingForm: string;
  /** Primary state SUTA portal name. */
  readonly sutaPortal: string;
  /** Optional year-specific override (e.g. Louisiana 2024 vs 2025/2026 reform). */
  readonly yearOverrides?: Readonly<Partial<Record<TaxYear, StateYearOverride>>>;
}
