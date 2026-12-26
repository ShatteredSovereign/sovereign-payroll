/**
 * Schema-driven 50-state + DC + VI withholding & SUTA wage-base registry (52 jurisdictions).
 * Compact pipe-delimited table keeps all 52 jurisdictions declarative and auditable.
 * CPA REVIEW ITEM. LA payroll withholding is 3.09% (LDR formula); 3.00% is the IT-540 income-tax rate.
 */
import type { StateCode, StateTaxRule, StateYearOverride, TaxYear } from './types.ts';

/** Format: CODE|Name|HasTax(1/0)|RatePpm|StdDedCents|SutaBaseCents|SutaRatePpm|WhPortal|WhForm|SutaPortal */
const RAW_STATE_ROWS: readonly string[] = [
  'AK|Alaska|0|0|0|4710000|10000|None (No State Income Tax)|N/A|MyAlaska Employer Services',
  'AL|Alabama|1|50000|300000|800000|27000|My Alabama Taxes (MAT)|Form A-1|ADOL eGov UI Portal',
  'AR|Arkansas|1|39000|234000|700000|29000|ATAP (Arkansas Taxpayer Access Point)|Form AR941M|ADWS Employer Portal',
  'AZ|Arizona|1|25000|835000|800000|20000|AZTaxes.gov|Form A1-QRT|AZ DES Tax & Wage System',
  'CA|California|1|60000|554000|700000|34000|EDD e-Services for Business|Form DE 9 / DE 9C|EDD e-Services for Business',
  'CO|Colorado|1|44000|1610000|2720000|17000|Revenue Online (Colorado DOR)|Form DR 1094|MyUI Employer+',
  'CT|Connecticut|1|50000|1500000|2500000|22000|myconneCT|Form CT-941|ReEmployCT',
  'DC|District of Columbia|1|65000|1610000|900000|27000|MyTax.DC.gov|Form FR-900Q|DC DOES ESSP',
  'DE|Delaware|1|52000|325000|1250000|12000|Delaware Taxpayer Portal|Form W1Q|Delaware UI Employer Portal',
  'FL|Florida|0|0|0|700000|27000|None (No State Income Tax)|N/A|Florida Reemployment Tax (RT-6)',
  'GA|Georgia|1|51900|1200000|950000|27000|Georgia Tax Center (GTC)|Form G-7|GDOL Employer Portal',
  'HI|Hawaii|1|72500|440000|6200000|24000|Hawaii Tax Online|Form HW-14|HUI Express',
  'IA|Iowa|1|38000|1610000|3950000|10000|GovConnectIowa|Withholding Quarterly|MyIowaUI',
  'ID|Idaho|1|53000|1610000|5530000|10000|Idaho TAP|Form 910|Idaho DOL Employer Portal',
  'IL|Illinois|1|49500|0|1391600|31750|MyTax Illinois|Form IL-941|MyTax Illinois (UI-3/40)',
  'IN|Indiana|1|29500|0|950000|25000|INTIME (Indiana DOR)|Form WH-1|DWD Uplink ESS',
  'KS|Kansas|1|52000|350000|1400000|27000|KS Customer Service Center|Form KW-5|KansasEmployer.gov',
  'KY|Kentucky|1|35000|336000|1170000|27000|Kentucky One Stop|Form K-1|KEWES UI Employer Portal',
  'LA|Louisiana|1|30900|1287500|770000|18500|Louisiana LaTAP|Form L-1 (Quarterly) / L-3 (Annual)|LWC HiRE Wage Portal',
  'MA|Massachusetts|1|50000|0|1500000|24200|MassTaxConnect|Form M-941|MassTaxConnect / DUA QUEST',
  'MD|Maryland|1|47500|335000|850000|26000|Maryland Tax Connect|Form MW506|BEACON Employer Portal',
  'ME|Maine|1|67500|1500000|1200000|22000|Maine Tax Portal|Form 941ME|ReEmployME',
  'MI|Michigan|1|42500|0|950000|27000|Michigan Treasury Online (MTO)|Form 5080|MiWAM Employer Portal',
  'MN|Minnesota|1|68000|1530000|4300000|10000|e-Services (Minnesota DOR)|Withholding Return|Minnesota UI Employer Self-Service',
  'MO|Missouri|1|47000|1500000|950000|23760|MyTax Missouri|Form MO-941|UInteract',
  'MS|Mississippi|1|40000|230000|1400000|12000|Mississippi TAP|Form 89-105|MDES ReEmployMS',
  'MT|Montana|1|59000|1500000|4510000|13000|TransAction Portal (TAP)|Form MW-1|MontanaWorks UI eServices',
  'NC|North Carolina|1|39900|1275000|3260000|10000|NCDOR eServices|Form NC-5Q|NCSUITS Employer Portal',
  'ND|North Dakota|1|19500|1500000|4510000|10900|ND TAP|Form 306|Job Service ND UI ICE',
  'NE|Nebraska|1|52000|860000|900000|12500|NebFile for Business|Form 941N|NEworks UI Connect',
  'NH|New Hampshire|0|0|0|1400000|27000|None (No State Income Tax)|N/A|NHES WebTax',
  'NJ|New Jersey|1|55250|0|4480000|28000|NJ Premier Business Services|Form NJ-927|NJ Employer Access (WR-30)',
  'NM|New Mexico|1|49000|1500000|3320000|10000|NM TAP|Form TRD-41414|NM Workforce Connection',
  'NV|Nevada|0|0|0|4180000|29500|None (No State Income Tax)|N/A|DETR ESS (NUCS 4072)',
  'NY|New York|1|58500|800000|1280000|41000|NY Online Services (NYS-45)|Form NYS-45|NY Online Services (NYS-45)',
  'OH|Ohio|1|27500|0|900000|27000|Ohio Business Gateway|Form IT 501|The SOURCE (Ohio ODJFS)',
  'OK|Oklahoma|1|47500|635000|2820000|15000|OkTAP|Form WTH10001|EZ Tax Express (OESC)',
  'OR|Oregon|1|87500|291000|5430000|24000|Frances Online|Form OQ|Frances Online',
  'PA|Pennsylvania|1|30700|0|1000000|38220|myPATH (Pennsylvania DOR)|Form REV-1667|UCMS Employer Portal',
  'RI|Rhode Island|1|47500|1090000|2980000|10900|RI Tax Portal|Form RI-941|RI Tax Portal (TX-17)',
  'SC|South Carolina|1|62000|1500000|1400000|5500|MyDORWAY|Form WH-1605|SUITS (SCDEW)',
  'SD|South Dakota|0|0|0|1500000|12000|None (No State Income Tax)|N/A|SD UI Tax Portal',
  'TN|Tennessee|0|0|0|700000|27000|None (No State Income Tax)|N/A|TNPAWS',
  'TX|Texas|0|0|0|900000|27000|None (No State Income Tax)|N/A|TWC Unemployment Tax Services',
  'UT|Utah|1|45000|0|4890000|11000|Utah TAP|Form TC-941E|Utah DWS UI Employer Portal',
  'VA|Virginia|1|57500|875000|800000|25100|Virginia Tax Online Services|Form VA-5|VEC Employer Self-Service',
  'VT|Vermont|1|66000|740000|1480000|10000|myVTax|Form WHT-436|Vermont DOL Employer Portal',
  'WA|Washington|0|0|0|7280000|10000|None (No State Income Tax)|N/A|EAMS (WA ESD)',
  'WI|Wisconsin|1|53000|1396000|1400000|30500|My Tax Account (WI DOR)|Form WT-6|DWD UI Employer Portal',
  'WV|West Virginia|1|48200|200000|952100|27000|MyTaxes (WV Tax Division)|Form WV/IT-101Q|WorkForce WV Employer Portal',
  'WY|Wyoming|0|0|0|3240000|15000|None (No State Income Tax)|N/A|WYUI Employer Portal',
  'VI|U.S. Virgin Islands|0|0|0|3210000|20000|None (Mirror-code territory; FUTA Schedule A)|N/A|VIDOL Employer Portal',
];

const YEAR_2024: TaxYear = 2024;
const YEAR_2025: TaxYear = 2025;
const YEAR_2026: TaxYear = 2026;

const LA_OVERRIDES: NonNullable<StateTaxRule['yearOverrides']> = {
  [YEAR_2024]: {
    withholdingRatePpm: 42_500,
    singleStdDeductionCents: 450_000,
    brackets: [
      { overCents: 0, baseTaxCents: 0, ratePpm: 18_500 },
      { overCents: 1_250_000, baseTaxCents: 23_125, ratePpm: 35_000 },
      { overCents: 5_000_000, baseTaxCents: 154_375, ratePpm: 42_500 },
    ],
  },
  [YEAR_2025]: { withholdingRatePpm: 30_900, singleStdDeductionCents: 1_250_000, marriedStdDeductionCents: 2_500_000 },
  [YEAR_2026]: { withholdingRatePpm: 30_900, singleStdDeductionCents: 1_287_500, marriedStdDeductionCents: 2_575_000 },
};

const YEAR_2026_EXTRAS: ReadonlyMap<StateCode, Partial<StateYearOverride>> = new Map<StateCode, Partial<StateYearOverride>>([
  ['AZ', { marriedStdDeductionCents: 1_670_000 }],
  ['CO', { marriedStdDeductionCents: 3_220_000 }],
  ['GA', { marriedStdDeductionCents: 2_400_000 }],
  ['IA', { marriedStdDeductionCents: 3_220_000 }],
  ['ID', { marriedStdDeductionCents: 3_220_000, taxableThresholdSingleCents: 481_100, taxableThresholdMarriedCents: 962_200 }],
  ['IL', { personalExemptionCents: 292_500 }],
  ['IN', { personalExemptionCents: 100_000 }],
  ['KY', { marriedStdDeductionCents: 336_000 }],
  ['MI', { personalExemptionCents: 590_000 }],
  ['MS', { marriedStdDeductionCents: 460_000, taxableThresholdSingleCents: 1_000_000, taxableThresholdMarriedCents: 1_000_000 }],
  ['NC', { marriedStdDeductionCents: 2_550_000 }],
  ['OH', { personalExemptionCents: 240_000, taxableThresholdSingleCents: 2_605_000, taxableThresholdMarriedCents: 2_605_000 }],
  ['UT', { taxCreditSingleCents: 96_600 }],
]);

function extrasOverride(code: StateCode, ratePpm: number, singleStd: number): StateTaxRule['yearOverrides'] {
  const extra = YEAR_2026_EXTRAS.get(code);
  if (!extra) return undefined;
  return {
    [YEAR_2026]: {
      withholdingRatePpm: ratePpm,
      singleStdDeductionCents: singleStd,
      ...extra,
    },
  };
}

function col(fields: readonly string[], index: number): string {
  return fields[index] ?? '';
}

function withYearOverrides(rule: StateTaxRule, overrides: StateTaxRule['yearOverrides']): StateTaxRule {
  if (rule.code === 'LA') return { ...rule, marriedStdDeductionCents: 2_575_000, yearOverrides: LA_OVERRIDES };
  if (overrides !== undefined) return { ...rule, yearOverrides: overrides };
  return rule;
}

function parseStateRow(row: string): StateTaxRule {
  const f = row.split('|');
  const code = col(f, 0) as StateCode;
  const ratePpm = Number(col(f, 3));
  const singleStd = Number(col(f, 4));
  const rule: StateTaxRule = {
    code,
    name: col(f, 1),
    hasIncomeTax: col(f, 2) === '1',
    withholdingRatePpm: ratePpm,
    singleStdDeductionCents: singleStd,
    sutaWageBaseCents: Number(col(f, 5)),
    defaultSutaRatePpm: Number(col(f, 6)),
    withholdingPortal: col(f, 7),
    withholdingForm: col(f, 8),
    sutaPortal: col(f, 9),
  };
  return withYearOverrides(rule, extrasOverride(code, ratePpm, singleStd));
}

/** Complete 50-state + DC + VI payroll tax registry (52 jurisdictions). */
export const STATE_TAX_REGISTRY: ReadonlyMap<StateCode, StateTaxRule> = new Map(
  RAW_STATE_ROWS.map((r) => {
    const rule = parseStateRow(r);
    return [rule.code, rule] as const;
  }),
);
