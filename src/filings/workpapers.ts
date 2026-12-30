/**
 * Federal Form 941 (quarterly), Form 940 (annual FUTA), W-2/W-3, and 1099-NEC workpapers.
 */
import { sumCents } from '../core/money.ts';
import { federalTaxableWagesCents, SCORP_HEALTH_BOX14_LABEL } from '../engine/scorp-health.ts';
import type { ContractorPaymentResult, EmployeeRecord, PayRunResult, PayStub } from '../engine/types.ts';
import type { TaxYear } from '../tax-tables/types.ts';

export {
  buildForm940Workpaper,
  type Form940ScheduleARow,
  type Form940Workpaper,
  type Form940WorkpaperOptions,
} from './futa-workpaper.ts';
export { buildForm941Workpaper, type Form941Workpaper } from './form-941.ts';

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
  readonly box7SsTipsCents: number;
  readonly box8AllocatedTipsCents: number;
  readonly box10DependentCareCents: number;
  readonly box11NonqualifiedCents: number;
  readonly box12CodeDCents: number;
  readonly box12CodeWCents: number;
  readonly box12CodeDdCents: number;
  readonly box13RetirementPlan: boolean;
  readonly box14Label: string;
  readonly box14SCorpHealthCents: number;
  readonly box14SdiPfmlCents: number;
  readonly box18LocalWagesCents: number;
  readonly box19LocalTaxCents: number;
  readonly ssnLast4?: string;
  readonly streetAddress?: string;
  readonly city?: string;
  readonly zipCode?: string;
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
  readonly w3Box7TotalSsTipsCents: number;
  readonly w3Box8TotalAllocatedTipsCents: number;
  readonly w3Box10TotalDependentCareCents: number;
  readonly w3Box11TotalNonqualifiedCents: number;
  readonly w3Box12TotalDeferredCents: number;
  readonly w3Box14TotalOtherCents: number;
  readonly w3Box16TotalStateWagesCents: number;
  readonly w3Box17TotalStateTaxCents: number;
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
    box7SsTipsCents: 0,
    box8AllocatedTipsCents: 0,
    box10DependentCareCents: 0,
    box11NonqualifiedCents: 0,
    box12CodeDCents: 0,
    box12CodeWCents: 0,
    box12CodeDdCents: 0,
    box13RetirementPlan: false,
    box14Label: SCORP_HEALTH_BOX14_LABEL,
    box14SCorpHealthCents: 0,
    box14SdiPfmlCents: 0,
    box18LocalWagesCents: 0,
    box19LocalTaxCents: 0,
  };
}

function mergeStubIntoW2(prev: W2SummaryBox, stub: PayStub): W2SummaryBox {
  const fitWages = federalTaxableWagesCents(stub);
  const stateWages = stub.grossPayCents - stub.totalPreTaxCents;
  const medTax = stub.taxes.employeeMedicareCents + stub.taxes.additionalMedicareCents;
  return {
    ...prev,
    box1WagesCents: prev.box1WagesCents + fitWages,
    box2FedWithheldCents: prev.box2FedWithheldCents + stub.taxes.federalIncomeTaxCents,
    box3SsWagesCents: prev.box3SsWagesCents + stub.taxes.ssTaxableWagesCents,
    box4SsTaxCents: prev.box4SsTaxCents + stub.taxes.employeeSsCents,
    box5MedicareWagesCents: prev.box5MedicareWagesCents + stub.taxes.medicareTaxableWagesCents,
    box6MedicareTaxCents: prev.box6MedicareTaxCents + medTax,
    box16StateWagesCents: prev.box16StateWagesCents + stateWages + (stub.sCorpHealthInsuranceCents ?? 0),
    box17StateTaxCents: prev.box17StateTaxCents + stub.taxes.stateIncomeTaxCents,
    box10DependentCareCents: prev.box10DependentCareCents + stub.preTaxDependentCareFsaCents,
    box12CodeDCents: prev.box12CodeDCents + stub.preTax401kCents,
    box12CodeWCents: prev.box12CodeWCents + stub.preTaxHsaCents,
    box12CodeDdCents: prev.box12CodeDdCents,
    box13RetirementPlan: prev.box13RetirementPlan || stub.preTax401kCents > 0,
    box14Label: SCORP_HEALTH_BOX14_LABEL,
    box14SCorpHealthCents: prev.box14SCorpHealthCents + (stub.sCorpHealthInsuranceCents ?? 0),
    box14SdiPfmlCents: prev.box14SdiPfmlCents + stub.taxes.employeeSdiPfmlCents,
  };
}

function withEmployeeIdentity(box: W2SummaryBox, emp: EmployeeRecord | undefined): W2SummaryBox {
  if (emp === undefined) return box;
  return {
    ...box,
    ssnLast4: emp.ssnLast4,
    ...(emp.streetAddress !== undefined ? { streetAddress: emp.streetAddress } : {}),
    ...(emp.city !== undefined ? { city: emp.city } : {}),
    ...(emp.zipCode !== undefined ? { zipCode: emp.zipCode } : {}),
  };
}

/** Aggregates annual W-2 boxes per employee and W-3 totals. */
export function buildW2W3Workpaper(
  taxYear: TaxYear,
  runs: readonly PayRunResult[],
  employees: readonly EmployeeRecord[] = [],
): W3SummaryWorkpaper {
  const byId = new Map(employees.map((e) => [e.id, e]));
  const byEmp = new Map<string, W2SummaryBox>();
  for (const stub of runs.flatMap((r) => r.stubs)) {
    const base = byEmp.get(stub.employeeId) ?? emptyW2Box(stub);
    byEmp.set(stub.employeeId, mergeStubIntoW2(base, stub));
  }
  const w2s = [...byEmp.values()].map((box) => withEmployeeIdentity(box, byId.get(box.employeeId)));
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
    w3Box7TotalSsTipsCents: sumCents(w2s.map((w) => w.box7SsTipsCents)),
    w3Box8TotalAllocatedTipsCents: sumCents(w2s.map((w) => w.box8AllocatedTipsCents)),
    w3Box10TotalDependentCareCents: sumCents(w2s.map((w) => w.box10DependentCareCents)),
    w3Box11TotalNonqualifiedCents: sumCents(w2s.map((w) => w.box11NonqualifiedCents)),
    w3Box12TotalDeferredCents: sumCents(w2s.map((w) => w.box12CodeDCents + w.box12CodeWCents)),
    w3Box14TotalOtherCents: sumCents(w2s.map((w) => w.box14SCorpHealthCents + w.box14SdiPfmlCents)),
    w3Box16TotalStateWagesCents: sumCents(w2s.map((w) => w.box16StateWagesCents)),
    w3Box17TotalStateTaxCents: sumCents(w2s.map((w) => w.box17StateTaxCents)),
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
