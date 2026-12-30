/**
 * TY2026 graduated withholding brackets for the remaining progressive jurisdictions.
 * Source: Tax Foundation, State Individual Income Tax Rates and Brackets, as of January 1, 2026.
 * CPA REVIEW ITEM. Connecticut benefit-recapture and credit phaseouts are not modeled.
 */
import { parseBrackets } from './brackets.ts';
import type { ProgressiveStateSchedule } from './states-progressive.ts';
import type { StateCode } from './types.ts';

interface RawProgressive {
  readonly code: StateCode;
  readonly singleStd: number;
  readonly marriedStd: number;
  readonly exemption: number;
  readonly credit: number;
  readonly single: string;
  readonly married: string;
}

const DE_BRACKETS = '0:0:0|200000:0:22000|500000:6600:39000|1000000:26100:48000|2000000:74100:52000|2500000:100100:55500|6000000:294350:66000';
const MO_BRACKETS = '0:0:0|134800:0:20000|269600:2696:25000|404400:6066:30000|539200:10110:35000|674000:14828:40000|808800:20220:45000|943600:26286:47000';
const RI_BRACKETS = '0:0:37500|8205000:307688:47500|18645000:803588:59900';
const SC_BRACKETS = '0:0:0|364000:0:30000|1823000:43770:60000';
const WV_BRACKETS = '0:0:22200|1000000:22200:29600|2500000:66600:33300|4000000:116550:44400|6000000:205350:48200';
const AR_BRACKETS = '0:0:20000|460000:9200:39000';

const RAW: readonly RawProgressive[] = [
  { code: 'AL', singleStd: 300_000, marriedStd: 850_000, exemption: 150_000, credit: 0,
    single: '0:0:20000|50000:1000:40000|300000:11000:50000',
    married: '0:0:20000|100000:2000:40000|600000:22000:50000' },
  { code: 'AR', singleStd: 247_000, marriedStd: 494_000, exemption: 0, credit: 2_900,
    single: AR_BRACKETS, married: AR_BRACKETS },
  { code: 'CT', singleStd: 0, marriedStd: 0, exemption: 1_500_000, credit: 0,
    single: '0:0:20000|1000000:20000:45000|5000000:200000:55000|10000000:475000:60000|20000000:1075000:65000|25000000:1400000:69000|50000000:3125000:69900',
    married: '0:0:20000|2000000:40000:45000|10000000:400000:55000|20000000:950000:60000|40000000:2150000:65000|50000000:2800000:69000|100000000:6250000:69900' },
  { code: 'DE', singleStd: 325_000, marriedStd: 650_000, exemption: 0, credit: 11_000,
    single: DE_BRACKETS, married: DE_BRACKETS },
  { code: 'HI', singleStd: 440_000, marriedStd: 880_000, exemption: 114_400, credit: 0,
    single: '0:0:14000|960000:13440:32000|1440000:28800:55000|1920000:55200:64000|2400000:85920:68000|3600000:167520:72000|4800000:253920:76000|12500000:839120:79000|17500000:1234120:82500|22500000:1646620:90000|27500000:2096620:100000|32500000:2596620:110000',
    married: '0:0:14000|1920000:26880:32000|2880000:57600:55000|3840000:110400:64000|4800000:171840:68000|7200000:335040:72000|9600000:507840:76000|25000000:1678240:79000|35000000:2468240:82500|45000000:3293240:90000|55000000:4193240:100000|65000000:5193240:110000' },
  { code: 'KS', singleStd: 360_500, marriedStd: 824_000, exemption: 916_000, credit: 0,
    single: '0:0:52000|2300000:119600:55800', married: '0:0:52000|4600000:239200:55800' },
  { code: 'ME', singleStd: 835_000, marriedStd: 1_670_000, exemption: 530_000, credit: 0,
    single: '0:0:58000|2739900:158914:67500|6484900:411702:71500',
    married: '0:0:58000|5484900:318124:67500|12974900:823699:71500' },
  { code: 'MO', singleStd: 1_610_000, marriedStd: 3_220_000, exemption: 0, credit: 0,
    single: MO_BRACKETS, married: MO_BRACKETS },
  { code: 'MT', singleStd: 1_610_000, marriedStd: 3_220_000, exemption: 0, credit: 0,
    single: '0:0:47000|4750000:223250:56500', married: '0:0:47000|9500000:446500:56500' },
  { code: 'NE', singleStd: 885_000, marriedStd: 1_770_000, exemption: 0, credit: 17_600,
    single: '0:0:24600|413000:10160:35100|2476000:82571:45500',
    married: '0:0:24600|825000:20295:35100|4953000:165188:45500' },
  { code: 'NM', singleStd: 1_610_000, marriedStd: 3_220_000, exemption: 0, credit: 0,
    single: '0:0:15000|550000:8250:32000|1650000:43450:43000|3350000:116550:47000|6650000:271650:49000|21000000:974800:59000',
    married: '0:0:15000|800000:12000:32000|2500000:66400:43000|5000000:173900:47000|10000000:408900:49000|31500000:1462400:59000' },
  { code: 'ND', singleStd: 1_610_000, marriedStd: 3_220_000, exemption: 0, credit: 0,
    single: '0:0:0|4847500:0:19500|24482500:382883:25000',
    married: '0:0:0|8097500:0:19500|29807500:423345:25000' },
  { code: 'OK', singleStd: 635_000, marriedStd: 1_270_000, exemption: 100_000, credit: 0,
    single: '0:0:0|375000:0:25000|490000:2875:35000|720000:10925:45000',
    married: '0:0:0|750000:0:25000|980000:5750:35000|1440000:21850:45000' },
  { code: 'RI', singleStd: 1_120_000, marriedStd: 2_240_000, exemption: 525_000, credit: 0,
    single: RI_BRACKETS, married: RI_BRACKETS },
  { code: 'SC', singleStd: 835_000, marriedStd: 1_670_000, exemption: 0, credit: 0,
    single: SC_BRACKETS, married: SC_BRACKETS },
  { code: 'VT', singleStd: 765_000, marriedStd: 1_530_000, exemption: 530_000, credit: 0,
    single: '0:0:33500|4940000:165490:66000|11970000:629470:76000|24970000:1617470:87500',
    married: '0:0:33500|8250000:276375:66000|19945000:1048245:76000|30400000:1842825:87500' },
  { code: 'WV', singleStd: 0, marriedStd: 0, exemption: 200_000, credit: 0,
    single: WV_BRACKETS, married: WV_BRACKETS },
];

function toSchedule(row: RawProgressive): ProgressiveStateSchedule {
  return {
    code: row.code,
    singleStdDeductionCents: row.singleStd,
    marriedStdDeductionCents: row.marriedStd,
    personalExemptionCents: row.exemption,
    taxCreditSingleCents: row.credit,
    bracketsSingle: parseBrackets(row.single),
    bracketsMarried: parseBrackets(row.married),
    status: 'VERIFIED_TAX_FOUNDATION_2026',
  };
}

/** TY2026 graduated schedules for jurisdictions that previously used a flattened rate. */
export const REST_PROGRESSIVE_2026: ReadonlyMap<StateCode, ProgressiveStateSchedule> = new Map(
  RAW.map((row) => [row.code, toSchedule(row)]),
);
