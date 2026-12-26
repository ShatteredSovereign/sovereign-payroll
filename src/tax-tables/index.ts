/** Year-indexed Federal and 50-state + DC payroll tax tables. */
export {
  PAY_PERIODS_PER_YEAR,
  type FederalTaxTable,
  type FilingStatus,
  type PayFrequency,
  type StateCode,
  type StateTaxRule,
  type TaxBracket,
  type TaxYear,
} from './types.ts';
export {
  computeAnnualFederalTaxCents,
  evaluateBracketsCents,
  getFederalTaxTable,
} from './federal.ts';
export { STATE_TAX_REGISTRY } from './states-data.ts';
export {
  computeAnnualStateTaxCents,
  computePeriodSutaCents,
  getStateTaxRule,
  listSupportedStates,
} from './states.ts';
