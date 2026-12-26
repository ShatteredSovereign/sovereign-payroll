/**
 * Compact pipe-delimited progressive bracket encoding shared by federal and state tables.
 * Format: overCents:baseTaxCents:ratePpm rows joined by '|'.
 */
import type { TaxBracket } from './types.ts';

/** Parses a compact bracket schedule into integer-cent TaxBracket rows. */
export function parseBrackets(encoded: string): readonly TaxBracket[] {
  return encoded.split('|').map((part) => {
    const [over, base, rate] = part.split(':');
    return { overCents: Number(over), baseTaxCents: Number(base), ratePpm: Number(rate) };
  });
}

/** Halves bracket floors and cumulative base tax for W-4 Step 2(c) checkbox schedules. */
export function halveBrackets(brackets: readonly TaxBracket[]): readonly TaxBracket[] {
  return brackets.map((b) => ({
    overCents: Math.trunc(b.overCents / 2),
    baseTaxCents: Math.trunc(b.baseTaxCents / 2),
    ratePpm: b.ratePpm,
  }));
}

/** Returns the highest bracket whose floor is at or below annual taxable wages. */
export function activeBracket(annualTaxableCents: number, brackets: readonly TaxBracket[]): TaxBracket | undefined {
  let active = brackets[0];
  for (const bracket of brackets) {
    if (annualTaxableCents >= bracket.overCents) active = bracket;
    else break;
  }
  return active;
}
