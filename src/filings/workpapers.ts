/**
 * Federal Form 941 (quarterly), Form 940 (annual FUTA), W-2/W-3, and 1099-NEC workpapers.
 */
import { applyRatePpm, sumCents } from '../core/money.ts';
import type { ContractorPaymentResult, PayRunResult, PayStub } from '../engine/types.ts';
import { listFutaCreditReductionStates } from '../tax-tables/federal-limits.ts';
import type { TaxYear } from '../tax-tables/types.ts';

/** Quarterly IRS Form 941 employer federal tax return workpaper. */
export interface Form941Workpaper {
  readonly form: '941';
  readonly taxYear: TaxYear;
  readonly quarter: 1 | 2 | 3 | 4;
  readonly clientId?: string;
  readonly engagementId?: string;
  readonly line1EmployeeCount: number;
  readonly line2WagesTipsCents: number;
  readonly line3FederalIncomeTaxWithheldCents: number;
  readonly line5aTaxableSsWagesCents: number;
  readonly line5aSsTaxBothSidesCents: number;
  readonly line5cTaxableMedicareWagesCents: number;
  readonly line5cMedicareTaxBothSidesCents: number;
  readonly line5dAdditionalMedicareTaxCents: number;
  readonly line6TotalTaxesCents: number;
}

/** Form 940 Schedule A credit-reduction row. */
export interface Form940ScheduleARow {
  readonly stateCode: string;
  readonly futaTaxableWagesCents: number;
  readonly reductionRatePpm: number;
  readonly creditReductionCents: number;
}

/** Annual IRS Form 940 FUTA tax return workpaper. */
export interface Form940Workpaper {
  readonly form: '940';
  readonly taxYear: TaxYear;
  readonly clientId?: string;
  readonly engagementId?: string;
  readonly part2Line3TotalPaymentsCents: number;
  readonly part2Line7TotalTaxableFutaWagesCents: number;
  readonly part2Line8FutaTaxBeforeAdjustmentsCents: number;
  readonly scheduleA: readonly Form940ScheduleARow[];
  readonly scheduleATotalCreditReductionCents: number;
}

/** Annual W-2 box summary for a single W-2 employee. */
export interface W2SummaryBox {
  readonly employeeId: string;
  readonly fullName: string;
  readonly stateCode: string;
  readonly box1WagesCents: number;
  readonly box2FedWithheldCents: number;
  readonly box3SsWagesCents: number;
  readonly box4SsTaxCents: number;
  readonly box5MedicareWagesCents: number;
  readonly box6MedicareTaxCents: number;
  readonly box16StateWagesCents: number;
  readonly box17StateTaxCents: number;
  readonly box12CodeDCents: number;
  readonly box12CodeWCents: number;
  readonly box12CodeDdCents: number;
}

/** Annual Form W-3 transmittal summary aggregating all employee W-2s. */
export interface W3SummaryWorkpaper {
  readonly form: 'W-2/W-3';
  readonly taxYear: TaxYear;
  readonly clientId?: string;
  readonly engagementId?: string;
  readonly employeeCount: number;
  readonly w2s: readonly W2SummaryBox[];
  readonly w3Box1TotalWagesCents: number;
  readonly w3Box2TotalFedWithheldCents: number;
  readonly w3Box3TotalSsWagesCents: number;
  readonly w3Box4TotalSsTaxCents: number;
  readonly w3Box5TotalMedicareWagesCents: number;
  readonly w3Box6TotalMedicareTaxCents: number;
}

/** Annual Form 1099-NEC contractor compensation summary workpaper. */
export interface Form1099NecWorkpaper {
  readonly form: '1099-NEC';
  readonly taxYear: TaxYear;
  readonly filingThresholdCents: number;
  readonly recipients: readonly {
    readonly contractorId: string;
    readonly fullName: string;
    readonly stateCode: string;
    readonly box1NonEmployeeCompCents: number;
    readonly meetsFilingThreshold: boolean;
  }[];
  readonly totalReportedCents: number;
}

/** Builds a quarterly Form 941 workpaper from pay runs in that quarter. */
export function buildForm941Workpaper(
  taxYear: TaxYear,
  quarter: 1 | 2 | 3 | 4,
  runs: readonly PayRunResult[],
): Form941Workpaper {
  const stubs = runs.flatMap((r) => r.stubs);
  const empIds = new Set(stubs.map((s) => s.employeeId));
  const line2WagesTipsCents = sumCents(stubs.map((s) => s.grossPayCents - s.totalPreTaxCents));
  const line3FederalIncomeTaxWithheldCents = sumCents(stubs.map((s) => s.taxes.federalIncomeTaxCents));
  const line5aTaxableSsWagesCents = sumCents(stubs.map((s) => s.taxes.ssTaxableWagesCents));
  const line5aSsTaxBothSidesCents = sumCents(stubs.map((s) => s.taxes.employeeSsCents + s.taxes.employerSsCents));
  const line5cTaxableMedicareWagesCents = sumCents(stubs.map((s) => s.taxes.medicareTaxableWagesCents));
  const line5cMedicareTaxBothSidesCents = sumCents(
    stubs.map((s) => s.taxes.employeeMedicareCents + s.taxes.employerMedicareCents),
  );
  const line5dAdditionalMedicareTaxCents = sumCents(stubs.map((s) => s.taxes.additionalMedicareCents));
  return {
    form: '941',
    taxYear,
    quarter,
    line1EmployeeCount: empIds.size,
    line2WagesTipsCents,
    line3FederalIncomeTaxWithheldCents,
    line5aTaxableSsWagesCents,
    line5aSsTaxBothSidesCents,
    line5cTaxableMedicareWagesCents,
    line5cMedicareTaxBothSidesCents,
    line5dAdditionalMedicareTaxCents,
    line6TotalTaxesCents:
      line3FederalIncomeTaxWithheldCents +
      line5aSsTaxBothSidesCents +
      line5cMedicareTaxBothSidesCents +
      line5dAdditionalMedicareTaxCents,
  };
}

function scheduleARows(taxYear: TaxYear, stubs: readonly PayStub[]): readonly Form940ScheduleARow[] {
  return listFutaCreditReductionStates(taxYear).map((row) => {
    const wages = sumCents(stubs.filter((s) => s.stateCode === row.code).map((s) => s.taxes.futaTaxableWagesCents));
    return {
      stateCode: row.code,
      futaTaxableWagesCents: wages,
      reductionRatePpm: row.reductionRatePpm,
      creditReductionCents: applyRatePpm(wages, row.reductionRatePpm),
    };
  });
}

/** Builds an annual Form 940 FUTA workpaper from all pay runs in a tax year. */
export function buildForm940Workpaper(taxYear: TaxYear, runs: readonly PayRunResult[]): Form940Workpaper {
  const stubs = runs.flatMap((r) => r.stubs);
  const scheduleA = scheduleARows(taxYear, stubs);
  return {
    form: '940',
    taxYear,
    part2Line3TotalPaymentsCents: sumCents(stubs.map((s) => s.grossPayCents)),
    part2Line7TotalTaxableFutaWagesCents: sumCents(stubs.map((s) => s.taxes.futaTaxableWagesCents)),
    part2Line8FutaTaxBeforeAdjustmentsCents: sumCents(stubs.map((s) => s.taxes.employerFutaCents)),
    scheduleA,
    scheduleATotalCreditReductionCents: sumCents(scheduleA.map((r) => r.creditReductionCents)),
  };
}

function emptyW2Box(stub: PayStub): W2SummaryBox {
  return {
    employeeId: stub.employeeId,
    fullName: stub.fullName,
    stateCode: stub.stateCode,
    box1WagesCents: 0,
    box2FedWithheldCents: 0,
    box3SsWagesCents: 0,
    box4SsTaxCents: 0,
    box5MedicareWagesCents: 0,
    box6MedicareTaxCents: 0,
    box16StateWagesCents: 0,
    box17StateTaxCents: 0,
    box12CodeDCents: 0,
    box12CodeWCents: 0,
    box12CodeDdCents: 0,
  };
}

function mergeStubIntoW2(prev: W2SummaryBox, stub: PayStub): W2SummaryBox {
  const fitWages = stub.grossPayCents - stub.totalPreTaxCents;
  const medTax = stub.taxes.employeeMedicareCents + stub.taxes.additionalMedicareCents;
  return {
    ...prev,
    box1WagesCents: prev.box1WagesCents + fitWages,
    box2FedWithheldCents: prev.box2FedWithheldCents + stub.taxes.federalIncomeTaxCents,
    box3SsWagesCents: prev.box3SsWagesCents + stub.taxes.ssTaxableWagesCents,
    box4SsTaxCents: prev.box4SsTaxCents + stub.taxes.employeeSsCents,
    box5MedicareWagesCents: prev.box5MedicareWagesCents + stub.taxes.medicareTaxableWagesCents,
    box6MedicareTaxCents: prev.box6MedicareTaxCents + medTax,
    box16StateWagesCents: prev.box16StateWagesCents + fitWages,
    box17StateTaxCents: prev.box17StateTaxCents + stub.taxes.stateIncomeTaxCents,
    box12CodeDCents: prev.box12CodeDCents + stub.preTax401kCents,
    box12CodeWCents: prev.box12CodeWCents + stub.preTaxHsaCents,
    box12CodeDdCents: prev.box12CodeDdCents,
  };
}

/** Aggregates annual W-2 boxes per employee and W-3 totals. */
export function buildW2W3Workpaper(taxYear: TaxYear, runs: readonly PayRunResult[]): W3SummaryWorkpaper {
  const byEmp = new Map<string, W2SummaryBox>();
  for (const stub of runs.flatMap((r) => r.stubs)) {
    const base = byEmp.get(stub.employeeId) ?? emptyW2Box(stub);
    byEmp.set(stub.employeeId, mergeStubIntoW2(base, stub));
  }
  const w2s = [...byEmp.values()];
  return {
    form: 'W-2/W-3',
    taxYear,
    employeeCount: w2s.length,
    w2s,
    w3Box1TotalWagesCents: sumCents(w2s.map((w) => w.box1WagesCents)),
    w3Box2TotalFedWithheldCents: sumCents(w2s.map((w) => w.box2FedWithheldCents)),
    w3Box3TotalSsWagesCents: sumCents(w2s.map((w) => w.box3SsWagesCents)),
    w3Box4TotalSsTaxCents: sumCents(w2s.map((w) => w.box4SsTaxCents)),
    w3Box5TotalMedicareWagesCents: sumCents(w2s.map((w) => w.box5MedicareWagesCents)),
    w3Box6TotalMedicareTaxCents: sumCents(w2s.map((w) => w.box6MedicareTaxCents)),
  };
}

/** Aggregates annual Form 1099-NEC boxes from contractor payment batches. */
export function build1099NecWorkpaper(
  taxYear: TaxYear,
  batches: readonly ContractorPaymentResult[],
): Form1099NecWorkpaper {
  const thresholdCents = 60_000;
  const byContractor = new Map<string, { fullName: string; stateCode: string; cents: number }>();
  for (const item of batches.flatMap((b) => b.items)) {
    const prev = byContractor.get(item.contractorId);
    byContractor.set(item.contractorId, {
      fullName: item.fullName,
      stateCode: item.stateCode,
      cents: (prev?.cents ?? 0) + item.amountCents,
    });
  }
  const recipients = [...byContractor.entries()].map(([contractorId, v]) => ({
    contractorId,
    fullName: v.fullName,
    stateCode: v.stateCode,
    box1NonEmployeeCompCents: v.cents,
    meetsFilingThreshold: v.cents >= thresholdCents,
  }));
  return {
    form: '1099-NEC',
    taxYear,
    filingThresholdCents: thresholdCents,
    recipients,
    totalReportedCents: sumCents(
      recipients.filter((r) => r.meetsFilingThreshold).map((r) => r.box1NonEmployeeCompCents),
    ),
  };
}
