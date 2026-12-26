/** Core money, error, and CSV primitives. */
export { fail, PayrollError, type PayrollErrorCode } from './errors.ts';
export {
  applyRatePpm,
  assertNonNegativeCents,
  assertRatePpm,
  assertSafeCents,
  computeCappedWages,
  encodeCsv,
  escapeCsvCell,
  formatCents,
  formatCentsGrouped,
  RATE_SCALE_PPM,
  sumCents,
} from './money.ts';
