/**
 * California EDD Method B exact-calculation withholding for TY2025 and TY2026.
 * Annualized per EDD Method B Examples E/F. CPA REVIEW ITEM.
 */
import { parseBrackets } from './brackets.ts';
import { evaluateBracketsCents } from './federal.ts';
import type { FilingStatus, TaxBracket, TaxYear } from './types.ts';

interface CaYearTables {
  readonly singleStdCents: number;
  readonly marriedStdCents: number;
  readonly exemptionCreditCents: number;
  readonly lowIncomeSingleCents: number;
  readonly lowIncomeMarried2Cents: number;
  readonly single: readonly TaxBracket[];
  readonly married: readonly TaxBracket[];
  readonly hoh: readonly TaxBracket[];
}

const CA_2025: CaYearTables = {
  singleStdCents: 554_000, marriedStdCents: 1_108_000, exemptionCreditCents: 16_390,
  lowIncomeSingleCents: 1_836_800, lowIncomeMarried2Cents: 3_673_600,
  single: parseBrackets('0:0:11000|1075600:11832:22000|2549900:44267:44000|4024500:109149:66000|5586600:212248:88000|7060600:341960:102300|36065900:3309202:113300|43278700:4126412:124300|72131400:7712803:135300|100000000:11483425:146300'),
  married: parseBrackets('0:0:11000|2151200:23663:22000|5099800:88532:44000|8049000:218297:66000|11173200:424494:88000|14121200:683918:102300|72131800:6618402:113300|86557400:8252822:124300|100000000:9923737:135300|144262800:15912494:146300'),
  hoh: parseBrackets('0:0:11000|2152700:23680:22000|5100000:88521:44000|6574400:153395:66000|8136400:256487:88000|9610700:386225:102300|49049300:4420794:113300|58859300:5532267:124300|98098700:10409724:135300|100000000:10666970:146300'),
};

const CA_2026: CaYearTables = {
  singleStdCents: 570_600, marriedStdCents: 1_141_200, exemptionCreditCents: 16_830,
  lowIncomeSingleCents: 1_889_600, lowIncomeMarried2Cents: 3_779_100,
  single: parseBrackets('0:0:11000|1107900:12187:22000|2626400:45594:44000|4145200:112421:66000|5754200:218615:88000|7272400:352217:102300|37147900:3408481:113300|44577100:4250209:124300|74295300:7944181:135300|100000000:11422027:146300'),
  married: parseBrackets('0:0:11000|2215800:24374:22000|5252800:91188:44000|8290400:224842:66000|11508400:437230:88000|14544800:704433:102300|74295800:6816960:113300|89154200:8500417:124300|100000000:9848550:135300|148590600:16422858:146300'),
  hoh: parseBrackets('0:0:11000|2217300:24390:22000|5253000:91175:44000|6771600:157993:66000|8380500:264180:88000|9899000:397808:102300|50520800:4553418:113300|60625100:5698235:124300|100000000:10592535:135300|101041700:10733477:146300'),
};

const CA_TABLES: ReadonlyMap<TaxYear, CaYearTables> = new Map([
  [2025, CA_2025],
  [2026, CA_2026],
]);

function caYearTables(taxYear: TaxYear): CaYearTables {
  return CA_TABLES.get(taxYear) ?? CA_2026;
}

function marriedTwoPlus(status: FilingStatus, allowances: number): boolean {
  return status === 'head_of_household' || (status === 'married' && allowances >= 2);
}

function caStdDeduction(tables: CaYearTables, status: FilingStatus, allowances: number): number {
  return marriedTwoPlus(status, allowances) ? tables.marriedStdCents : tables.singleStdCents;
}

function caLowIncome(tables: CaYearTables, status: FilingStatus, allowances: number): number {
  return marriedTwoPlus(status, allowances) ? tables.lowIncomeMarried2Cents : tables.lowIncomeSingleCents;
}

function caBrackets(tables: CaYearTables, status: FilingStatus): readonly TaxBracket[] {
  if (status === 'head_of_household') return tables.hoh;
  if (status === 'married') return tables.married;
  return tables.single;
}

/** Annualized CA Method B withholding for one pay period, in cents. */
export function computeCaMethodBPeriodCents(options: {
  readonly periodWagesCents: number;
  readonly periods: number;
  readonly filingStatus: FilingStatus;
  readonly taxYear: TaxYear;
  readonly allowances: number;
}): number {
  const tables = caYearTables(options.taxYear);
  const annualWages = options.periodWagesCents * options.periods;
  if (annualWages <= caLowIncome(tables, options.filingStatus, options.allowances)) return 0;
  const taxable = Math.max(0, annualWages - caStdDeduction(tables, options.filingStatus, options.allowances));
  const annualTax = Math.max(
    0,
    evaluateBracketsCents(taxable, caBrackets(tables, options.filingStatus))
      - options.allowances * tables.exemptionCreditCents,
  );
  return Math.round(annualTax / options.periods);
}

/** Annual CA Method B tax treating the wages as one annual payroll period. */
export function computeCaMethodBAnnualCents(
  annualWagesCents: number,
  filingStatus: FilingStatus,
  taxYear: TaxYear,
  allowances: number,
): number {
  return computeCaMethodBPeriodCents({
    periodWagesCents: annualWagesCents, periods: 1, filingStatus, taxYear, allowances,
  });
}
