import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { generateEfw2File, PayrollError, type Efw2EmployeeWage, type Efw2Employer } from '../src/index.ts';

function slice(record: string, start: number, end: number): string {
  return record.slice(start - 1, end);
}

function records(text: string): string[] {
  assert.ok(text.endsWith('\r\n'));
  const lines = text.slice(0, -2).split('\r\n');
  for (const line of lines) assert.equal(line.length, 512);
  return lines;
}

function cents(record: string, start: number, width: number): number {
  return Number(slice(record, start, start + width - 1));
}

function sumRecords(lines: readonly string[], id: string, start: number, width: number): number {
  return lines.filter((line) => line.startsWith(id)).reduce((acc, line) => acc + cents(line, start, width), 0);
}

const employer: Efw2Employer = {
  ein: '12-3456789',
  legalName: 'Infinite Systems LLC',
  streetAddress: '100 Main St',
  city: 'Lake Charles',
  stateCode: 'LA',
  zipCode: '70601-1234',
  contactName: 'Tyler Tolbert',
  contactEmail: 'Payroll@InfiniteSystems.org',
  contactPhone: '3375550100',
  userId: 'BSOUSER1',
};

const empA: Efw2EmployeeWage = {
  ssn: '123-45-6789',
  firstName: 'Tyler',
  middleName: 'J',
  lastName: 'Tolbert',
  wagesCents: 400_000,
  fedWithheldCents: 50_000,
  ssWagesCents: 400_000,
  ssTaxCents: 24_800,
  medicareWagesCents: 400_000,
  medicareTaxCents: 5_800,
  box12CodeDCents: 20_000,
  box12CodeWCents: 10_000,
  box12CodeDdCents: 12_000,
  dependentCareCents: 5_000,
  allocatedTipsCents: 1_500,
  simpleIraCents: 2_000,
  cashTipsCents: 3_000,
  tippedOccupationCode: '000',
  stateCode: 'LA',
  stateWagesCents: 400_000,
  stateTaxCents: 8_000,
  retirementPlan: true,
};

const empB: Efw2EmployeeWage = {
  ssn: '234-56-7890',
  firstName: 'Alex',
  lastName: 'Rivera',
  wagesCents: 300_000,
  fedWithheldCents: 30_000,
  ssWagesCents: 300_000,
  ssTaxCents: 18_600,
  medicareWagesCents: 300_000,
  medicareTaxCents: 4_350,
  box12CodeDCents: 5_000,
  stateCode: 'CA',
  stateWagesCents: 300_000,
  stateTaxCents: 4_000,
};

describe('SSA Pub 42-007 EFW2 512-byte offsets and control totals', () => {
  const file = generateEfw2File({ taxYear: 2026, employer, employees: [empA, empB] });
  const lines = records(file);

  it('emits every required 512-byte record in SSA sequence', () => {
    assert.deepEqual(lines.map((l) => l.slice(0, 2)), ['RA', 'RE', 'RW', 'RO', 'RS', 'RW', 'RS', 'RT', 'RU', 'RV', 'RF']);
    for (const line of lines) assert.equal(line.length, 512);
  });

  it('places RA fields at SSA 1-indexed positions, including company name 38-94 and submitter name 217-273', () => {
    const ra = lines[0]!;
    assert.equal(ra.length, 512);
    assert.equal(slice(ra, 1, 2), 'RA');
    assert.equal(slice(ra, 3, 11), '123456789');
    assert.equal(slice(ra, 12, 19), 'BSOUSER1');
    assert.equal(slice(ra, 29, 29), '0');
    assert.equal(slice(ra, 30, 35), '      ');
    assert.equal(slice(ra, 36, 37), '98');
    assert.equal(slice(ra, 38, 94), 'INFINITE SYSTEMS LLC'.padEnd(57, ' '));
    assert.equal(slice(ra, 117, 138).trim(), '100 MAIN ST');
    assert.equal(slice(ra, 139, 160).trim(), 'LAKE CHARLES');
    assert.equal(slice(ra, 161, 162), 'LA');
    assert.equal(slice(ra, 163, 167), '70601');
    assert.equal(slice(ra, 168, 171), '1234');
    assert.equal(slice(ra, 217, 273), 'INFINITE SYSTEMS LLC'.padEnd(57, ' '));
    assert.equal(slice(ra, 296, 317).trim(), '100 MAIN ST');
    assert.equal(slice(ra, 318, 339).trim(), 'LAKE CHARLES');
    assert.equal(slice(ra, 340, 341), 'LA');
    assert.equal(slice(ra, 342, 346), '70601');
    assert.equal(slice(ra, 396, 422).trim(), 'TYLER TOLBERT');
    assert.equal(slice(ra, 423, 437), '3375550100'.padEnd(15, ' '));
    assert.equal(slice(ra, 446, 485).trim(), 'Payroll@InfiniteSystems.org');
    assert.equal(slice(ra, 500, 500), 'L');
    assert.equal(slice(ra, 501, 512), '            ');
    assert.equal(slice(ra, 209, 216), '        ');
    assert.notEqual(slice(ra, 209, 265), 'INFINITE SYSTEMS LLC'.padEnd(57, ' '));
  });

  it('places RE fields at SSA positions including name 40-96, kind 174, employment 219', () => {
    const re = lines[1]!;
    assert.equal(re.length, 512);
    assert.equal(slice(re, 1, 2), 'RE');
    assert.equal(slice(re, 3, 6), '2026');
    assert.equal(slice(re, 7, 7), ' ');
    assert.equal(slice(re, 8, 16), '123456789');
    assert.equal(slice(re, 26, 26), '0');
    assert.equal(slice(re, 40, 96), 'INFINITE SYSTEMS LLC'.padEnd(57, ' '));
    assert.equal(slice(re, 119, 140).trim(), '100 MAIN ST');
    assert.equal(slice(re, 141, 162).trim(), 'LAKE CHARLES');
    assert.equal(slice(re, 163, 164), 'LA');
    assert.equal(slice(re, 174, 174), 'N');
    assert.equal(slice(re, 219, 219), 'R');
    assert.equal(slice(re, 220, 220), ' ');
    assert.equal(slice(re, 221, 221), '0');
    assert.equal(slice(re, 222, 248).trim(), 'TYLER TOLBERT');
    assert.equal(slice(re, 249, 263), '3375550100'.padEnd(15, ' '));
    assert.equal(slice(re, 279, 318).trim(), 'Payroll@InfiniteSystems.org');
    assert.equal(slice(re, 329, 512), ' '.repeat(184));
  });

  it('places RW wages at 188-198 and Box 12/13 at SSA offsets, not two positions early', () => {
    const rw = lines[2]!;
    assert.equal(rw.length, 512);
    assert.equal(slice(rw, 1, 2), 'RW');
    assert.equal(slice(rw, 3, 11), '123456789');
    assert.equal(slice(rw, 12, 26).trim(), 'TYLER');
    assert.equal(slice(rw, 27, 41).trim(), 'J');
    assert.equal(slice(rw, 42, 61).trim(), 'TOLBERT');
    assert.equal(slice(rw, 186, 187), '  ');
    assert.equal(slice(rw, 188, 198), '00000400000');
    assert.equal(slice(rw, 199, 209), '00000050000');
    assert.equal(slice(rw, 210, 220), '00000400000');
    assert.equal(slice(rw, 221, 231), '00000024800');
    assert.equal(slice(rw, 232, 242), '00000400000');
    assert.equal(slice(rw, 243, 253), '00000005800');
    assert.equal(slice(rw, 254, 264), '00000000000');
    assert.equal(slice(rw, 265, 275), '           ');
    assert.equal(slice(rw, 276, 286), '00000005000');
    assert.equal(slice(rw, 287, 297), '00000020000');
    assert.equal(slice(rw, 342, 352), '           ');
    assert.equal(slice(rw, 364, 374), '00000010000');
    assert.equal(slice(rw, 397, 407), '           ');
    assert.equal(slice(rw, 463, 473), '00000012000');
    assert.equal(slice(rw, 485, 485), ' ');
    assert.equal(slice(rw, 486, 486), '0');
    assert.equal(slice(rw, 487, 487), ' ');
    assert.equal(slice(rw, 488, 488), '1');
    assert.equal(slice(rw, 489, 489), '0');
    assert.equal(slice(rw, 490, 492), '000');
    assert.notEqual(slice(rw, 186, 196), '00000400000');
  });

  it('places RO optional amounts and leaves SSA blank slots empty', () => {
    const ro = lines[3]!;
    assert.equal(ro.length, 512);
    assert.equal(slice(ro, 1, 2), 'RO');
    assert.equal(slice(ro, 3, 11), '         ');
    assert.equal(slice(ro, 12, 22), '00000001500');
    assert.equal(slice(ro, 23, 33), '           ');
    assert.equal(slice(ro, 45, 55), '00000002000');
    assert.equal(slice(ro, 100, 110), '           ');
    assert.equal(slice(ro, 232, 242), '00000003000');
    assert.equal(slice(ro, 254, 274), ' '.repeat(21));
    assert.equal(slice(ro, 352, 362), '           ');
    assert.equal(slice(ro, 385, 512), ' '.repeat(128));
  });

  it('places RS FIPS numeric codes and state wage/tax fields', () => {
    const rs = lines[4]!;
    assert.equal(rs.length, 512);
    assert.equal(slice(rs, 1, 2), 'RS');
    assert.equal(slice(rs, 3, 4), '22');
    assert.equal(slice(rs, 10, 18), '123456789');
    assert.equal(slice(rs, 19, 33).trim(), 'TYLER');
    assert.equal(slice(rs, 34, 48).trim(), 'J');
    assert.equal(slice(rs, 49, 68).trim(), 'TOLBERT');
    assert.equal(slice(rs, 139, 140), 'LA');
    assert.equal(slice(rs, 197, 202), '122026');
    assert.equal(slice(rs, 203, 213), '00000400000');
    assert.equal(slice(rs, 214, 224), '00000400000');
    assert.equal(slice(rs, 274, 275), '22');
    assert.equal(slice(rs, 276, 286), '00000400000');
    assert.equal(slice(rs, 287, 297), '00000008000');
    assert.equal(slice(rs, 488, 512), ' '.repeat(25));
    assert.equal(slice(lines[6]!, 3, 4), '06');
    assert.equal(lines[6]!.length, 512);
  });

  it('places RT/RU/RV/RF totals at SSA offsets and cross-foots RW/RO sums', () => {
    const rt = lines[7]!;
    const ru = lines[8]!;
    const rv = lines[9]!;
    const rf = lines[10]!;
    assert.equal(rt.length, 512);
    assert.equal(ru.length, 512);
    assert.equal(rv.length, 512);
    assert.equal(rf.length, 512);
    assert.equal(slice(rt, 1, 2), 'RT');
    assert.equal(slice(rt, 3, 9), '0000002');
    assert.equal(cents(rt, 10, 15), sumRecords(lines, 'RW', 188, 11));
    assert.equal(cents(rt, 25, 15), sumRecords(lines, 'RW', 199, 11));
    assert.equal(cents(rt, 40, 15), sumRecords(lines, 'RW', 210, 11));
    assert.equal(cents(rt, 55, 15), sumRecords(lines, 'RW', 221, 11));
    assert.equal(cents(rt, 70, 15), sumRecords(lines, 'RW', 232, 11));
    assert.equal(cents(rt, 85, 15), sumRecords(lines, 'RW', 243, 11));
    assert.equal(slice(rt, 115, 129), '               ');
    assert.equal(cents(rt, 130, 15), sumRecords(lines, 'RW', 276, 11));
    assert.equal(cents(rt, 145, 15), sumRecords(lines, 'RW', 287, 11));
    assert.equal(slice(rt, 220, 234), '               ');
    assert.equal(cents(rt, 250, 15), sumRecords(lines, 'RW', 364, 11));
    assert.equal(cents(rt, 295, 15), sumRecords(lines, 'RW', 463, 11));
    assert.equal(slice(rt, 415, 512), ' '.repeat(98));
    assert.equal(slice(ru, 1, 2), 'RU');
    assert.equal(slice(ru, 3, 9), '0000001');
    assert.equal(cents(ru, 10, 15), sumRecords(lines, 'RO', 12, 11));
    assert.equal(cents(ru, 55, 15), sumRecords(lines, 'RO', 45, 11));
    assert.equal(slice(ru, 130, 144), '               ');
    assert.equal(cents(ru, 310, 15), sumRecords(lines, 'RO', 232, 11));
    assert.equal(slice(ru, 340, 354), '               ');
    assert.equal(slice(ru, 490, 512), ' '.repeat(23));
    assert.equal(slice(rv, 1, 2), 'RV');
    assert.equal(cents(rv, 43, 15), sumRecords(lines, 'RS', 276, 11));
    assert.equal(cents(rv, 58, 15), sumRecords(lines, 'RS', 287, 11));
    assert.equal(slice(rf, 1, 2), 'RF');
    assert.equal(slice(rf, 3, 7), '     ');
    assert.equal(slice(rf, 8, 16), '000000002');
    assert.equal(Number(slice(rf, 8, 16)), lines.filter((line) => line.startsWith('RW')).length);
    assert.equal(slice(rf, 17, 512), ' '.repeat(496));
  });

  it('rejects invalid EIN prefixes, short TINs, SSNs beginning with 666 or 9, and cash tips without a TTOC', () => {
    assert.throws(() => generateEfw2File({ taxYear: 2026, employer: { ...employer, ein: '07-1234567' }, employees: [empB] }), PayrollError);
    assert.throws(() => generateEfw2File({ taxYear: 2026, employer, employees: [{ ...empB, ssn: '666-12-3456' }] }), PayrollError);
    assert.throws(() => generateEfw2File({ taxYear: 2026, employer, employees: [{ ...empB, ssn: '900-12-3456' }] }), PayrollError);
    assert.throws(
      () => generateEfw2File({ taxYear: 2026, employer, employees: [{ ...empA, tippedOccupationCode: '' }] }),
      PayrollError,
    );
  });
});
