/**
 * Strict $0.00 payroll register tie-out for imported runs and GL journal identity.
 */
import { fail } from '../core/errors.ts';
import { sumCents } from '../core/money.ts';
import type { PayRunResult, PayStub } from './types.ts';

function employeeLhs(stub: PayStub): number {
  return sumCents([
    stub.netPayCents, stub.totalPreTaxCents, stub.totalEmployeeTaxesCents,
    stub.postTaxDeductionCents, stub.garnishmentCents,
  ]);
}

function employerTaxSum(stub: PayStub): number {
  return sumCents([
    stub.taxes.employerSsCents, stub.taxes.employerMedicareCents, stub.taxes.employerFutaCents,
    stub.taxes.employerSutaCents, stub.taxes.employerSdiPfmlCents,
  ]);
}

/** Fails closed when one imported stub does not conserve gross to net. */
export function assertStubTieOut(stub: PayStub, runId: string): void {
  const lhs = employeeLhs(stub);
  if (lhs !== stub.grossPayCents) {
    fail('CONSERVATION_VIOLATION', `Register row does not tie out: ${JSON.stringify({
      runId, employeeId: stub.employeeId, grossPayCents: stub.grossPayCents, lhsCents: lhs,
      deltaCents: stub.grossPayCents - lhs,
    })}`);
  }
  if (employerTaxSum(stub) !== stub.totalEmployerTaxesCents) {
    fail('CONSERVATION_VIOLATION', `Employer tax tie-out failed: ${JSON.stringify({
      runId, employeeId: stub.employeeId, employerTaxesCents: stub.totalEmployerTaxesCents,
    })}`);
  }
}

function journalSides(run: PayRunResult): { debits: number; credits: number } {
  const t = run.totals;
  const deductions = t.totalPreTaxCents + t.totalPostTaxCents + t.totalGarnishmentsCents;
  const fed941 = t.federalIncomeTaxCents + t.employeeFicaCents + t.employerFicaCents;
  const sdi = t.employeeSdiPfmlCents + t.employerSdiPfmlCents;
  return {
    debits: sumCents([t.grossPayCents, t.totalEmployerTaxesCents]),
    credits: sumCents([
      t.totalNetPayCents, fed941, t.employerFutaCents, t.stateIncomeTaxCents, t.employerSutaCents, sdi, deductions,
    ]),
  };
}

/** Fails closed when an imported run does not tie to $0.00 or a balanced GL journal. */
export function assertRunTieOut(run: PayRunResult): void {
  for (const stub of run.stubs) assertStubTieOut(stub, run.runId);
  const t = run.totals;
  const lhs = sumCents([
    t.totalNetPayCents, t.totalPreTaxCents, t.totalEmployeeTaxesCents, t.totalPostTaxCents, t.totalGarnishmentsCents,
  ]);
  if (lhs !== t.grossPayCents) {
    fail('CONSERVATION_VIOLATION', `Register run does not tie out: ${JSON.stringify({
      runId: run.runId, grossPayCents: t.grossPayCents, lhsCents: lhs, deltaCents: t.grossPayCents - lhs,
    })}`);
  }
  const sides = journalSides(run);
  if (sides.debits !== sides.credits) {
    fail('CONSERVATION_VIOLATION', `GL journal does not tie out: ${JSON.stringify({
      runId: run.runId, totalDebitsCents: sides.debits, totalCreditsCents: sides.credits,
      deltaCents: sides.debits - sides.credits,
    })}`);
  }
}
