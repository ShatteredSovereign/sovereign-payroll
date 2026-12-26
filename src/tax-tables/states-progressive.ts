/**
 * TY2026 exact progressive withholding brackets for the 10 priority jurisdictions
 * (CA, NY, NJ, OR, MN, WI, VA, MD, MA, DC). CPA REVIEW ITEM.
 * Source: Spec A statutory-truth-pack-2025-2026.json states2026.priorityProgressiveStates2026.
 */
import { parseBrackets } from './brackets.ts';
import type { StateCode, TaxBracket } from './types.ts';

/** Priority progressive state schedule used for TY2026 withholding. */
export interface ProgressiveStateSchedule {
  readonly code: StateCode;
  readonly singleStdDeductionCents: number;
  readonly marriedStdDeductionCents: number;
  readonly personalExemptionCents: number;
  readonly taxCreditSingleCents: number;
  readonly bracketsSingle: readonly TaxBracket[];
  readonly bracketsMarried: readonly TaxBracket[];
  readonly status: string;
}

interface RawProgressive {
  readonly code: StateCode;
  readonly singleStd: number;
  readonly marriedStd: number;
  readonly exemption: number;
  readonly credit: number;
  readonly single: string;
  readonly married: string;
}

const RAW: readonly RawProgressive[] = [
  {
    code: 'CA', singleStd: 554_000, marriedStd: 1_108_000, exemption: 0, credit: 15_300,
    single: '0:0:10000|1107900:11079:20000|2626400:41449:40000|4145200:102201:60000|5754200:198741:80000|7272400:320197:93000|37147900:3098619:103000|44577100:3863827:113000|74295300:7221984:123000|100000000:10383662:133000',
    married: '0:0:10000|2215800:22158:20000|5252800:82898:40000|8290400:204402:60000|11508400:397482:80000|14544800:640394:93000|74295800:6197237:103000|89154200:7727652:113000|100000000:8953227:123000|148590600:14929871:133000',
  },
  {
    code: 'NY', singleStd: 800_000, marriedStd: 1_605_000, exemption: 0, credit: 0,
    single: '0:0:39000|850000:33150:44000|1170000:47230:51500|1390000:58560:54000|8065000:419010:59000|21540000:1214035:68500|107755000:7119763:96500|500000000:44971406:103000|2500000000:250971406:109000',
    married: '0:0:39000|1715000:66885:44000|2360000:95265:51500|2790000:117410:54000|16155000:839120:59000|32320000:1792855:68500|215535000:14343083:96500|500000000:41793956:103000|2500000000:247793956:109000',
  },
  {
    code: 'NJ', singleStd: 0, marriedStd: 0, exemption: 100_000, credit: 0,
    single: '0:0:14000|2000000:28000:17500|3500000:54250:35000|4000000:71750:55300|7500000:265300:63700|50000000:2972550:89700|100000000:7457550:107500',
    married: '0:0:14000|2000000:28000:17500|5000000:80500:24500|7000000:129500:35000|8000000:164500:55300|15000000:551600:63700|50000000:2781100:89700|100000000:7266100:107500',
  },
  {
    code: 'OR', singleStd: 291_000, marriedStd: 582_000, exemption: 0, credit: 25_600,
    single: '0:0:47500|455000:21613:67500|1140000:67851:87500|12500000:1061851:99000',
    married: '0:0:47500|910000:43225:67500|2280000:135700:87500|25000000:2123700:99000',
  },
  {
    code: 'MN', singleStd: 1_530_000, marriedStd: 3_060_000, exemption: 0, credit: 0,
    single: '0:0:53500|3331000:178209:68000|10943000:695825:78500|20315000:1431527:98500',
    married: '0:0:53500|4870000:260545:68000|19348000:1245049:78500|33793000:2378982:98500',
  },
  {
    code: 'WI', singleStd: 1_396_000, marriedStd: 2_584_000, exemption: 70_000, credit: 0,
    single: '0:0:35000|1511000:52885:44000|5195000:214981:53000|33272000:1703062:76500',
    married: '0:0:35000|2015000:70525:44000|6926000:286609:53000|44363000:2270770:76500',
  },
  {
    code: 'VA', singleStd: 875_000, marriedStd: 1_750_000, exemption: 93_000, credit: 0,
    single: '0:0:20000|300000:6000:30000|500000:12000:50000|1700000:72000:57500',
    married: '0:0:20000|300000:6000:30000|500000:12000:50000|1700000:72000:57500',
  },
  {
    code: 'MD', singleStd: 335_000, marriedStd: 670_000, exemption: 320_000, credit: 0,
    single: '0:0:20000|100000:2000:30000|200000:5000:40000|300000:9000:47500|10000000:469750:50000|12500000:594750:52500|15000000:726000:55000|25000000:1276000:57500|50000000:2713500:62500|100000000:5838500:65000',
    married: '0:0:20000|100000:2000:30000|200000:5000:40000|300000:9000:47500|15000000:707250:50000|17500000:832250:52500|22500000:1094750:55000|30000000:1507250:57500|60000000:3232250:62500|120000000:6982250:65000',
  },
  {
    code: 'MA', singleStd: 0, marriedStd: 0, exemption: 440_000, credit: 0,
    single: '0:0:50000|108315000:5415750:90000',
    married: '0:0:50000|108315000:5415750:90000',
  },
  {
    code: 'DC', singleStd: 1_610_000, marriedStd: 3_220_000, exemption: 0, credit: 0,
    single: '0:0:40000|1000000:40000:60000|4000000:220000:65000|6000000:350000:85000|25000000:1965000:92500|50000000:4277500:97500|100000000:9152500:107500',
    married: '0:0:40000|1000000:40000:60000|4000000:220000:65000|6000000:350000:85000|25000000:1965000:92500|50000000:4277500:97500|100000000:9152500:107500',
  },
];

/** TY2026 priority progressive schedules keyed by state code. */
export const PRIORITY_PROGRESSIVE_2026: ReadonlyMap<StateCode, ProgressiveStateSchedule> = new Map(
  RAW.map((r) => [
    r.code,
    {
      code: r.code,
      singleStdDeductionCents: r.singleStd,
      marriedStdDeductionCents: r.marriedStd,
      personalExemptionCents: r.exemption,
      taxCreditSingleCents: r.credit,
      bracketsSingle: parseBrackets(r.single),
      bracketsMarried: parseBrackets(r.married),
      status: 'VERIFIED_TAX_FOUNDATION_2026',
    },
  ]),
);

/** Remaining progressive jurisdictions whose full computerized formulas are Wave 2 pending. */
export const PENDING_PROGRESSIVE_2026: ReadonlySet<StateCode> = new Set([
  'AL', 'AR', 'CT', 'DE', 'HI', 'KS', 'ME', 'MO', 'MT', 'NE', 'NM', 'ND', 'OK', 'RI', 'SC', 'VT', 'WV',
]);
