import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  applyRatePpm,
  assertNonNegativeCents,
  assertRatePpm,
  assertSafeCents,
  computeCappedWages,
  createStandaloneContext,
  encodeCsv,
  escapeCsvCell,
  formatCents,
  getPayrollModuleEnabled,
  PAYROLL_MODULE_MANIFEST,
  PayrollError,
  readJsonOrNull,
  readRegularFileUtf8,
  resolveContainedPath,
  resolvePayrollDataDir,
  setPayrollModuleEnabled,
  sha256RegularFile,
  SOVEREIGN_MODULE_CONTRACT,
  SOVEREIGN_PAYROLL_CONTRACT_TAG,
  SOVEREIGN_PAYROLL_MODULE_ID,
  sumCents,
  writeFileAtomic,
} from '../src/index.ts';

describe('core primitives & adversarial filesystem safety', () => {
  it('enforces integer-cent money math and rejects floats/NaN/negatives (FM-023, FM-029)', () => {
    assert.equal(assertSafeCents(100, 'x'), 100);
    assert.throws(() => assertSafeCents(12.34, 'x'), PayrollError);
    assert.throws(() => assertSafeCents(Number.NaN, 'x'), PayrollError);
    assert.throws(() => assertNonNegativeCents(-1, 'x'), PayrollError);
    assert.throws(() => assertRatePpm(-1, 'r'), PayrollError);
    assert.throws(() => assertRatePpm(1_000_001, 'r'), PayrollError);

    assert.equal(applyRatePpm(100_000, 62_000), 6_200);
    assert.equal(sumCents([100, 250, -50]), 300);
    assert.equal(formatCents(12345), '123.45');
    assert.equal(formatCents(-5), '-0.05');
    assert.equal(computeCappedWages(16_000_000, 2_000_000, 16_860_000), 860_000);
    assert.equal(computeCappedWages(17_000_000, 2_000_000, 16_860_000), 0);
  });

  it('neutralizes CSV spreadsheet formula injection including leading whitespace (FM-016)', () => {
    assert.equal(escapeCsvCell('=CMD()'), "'=CMD()");
    assert.equal(escapeCsvCell('  +1+1'), "'  +1+1");
    assert.equal(escapeCsvCell('-2*3'), "'-2*3");
    assert.equal(escapeCsvCell('@SUM(A1)'), "'@SUM(A1)");
    assert.equal(escapeCsvCell('Acme, "Inc."'), '"Acme, ""Inc."""');
    const csv = encodeCsv([['Name', 'Formula'], ['Alice', '=1+1']]);
    assert.ok(csv.includes("Alice,'=1+1\r\n"));
  });

  it('enforces path containment, atomic writes, and symlink rejection (FM-006, FM-008, FM-031)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spay-fs-'));
    try {
      const target = resolveContainedPath(dir, 'sub/data.txt');
      writeFileAtomic(target, 'hello-payroll');
      assert.equal(readRegularFileUtf8(target), 'hello-payroll');
      assert.equal(sha256RegularFile(target).length, 64);
      assert.equal(readJsonOrNull(join(dir, 'missing.json')), null);

      assert.throws(() => resolveContainedPath(dir, ''), PayrollError);
      assert.throws(() => resolveContainedPath(dir, '../escape.txt'), PayrollError);
      assert.throws(() => resolveContainedPath(dir, '/etc/passwd'), PayrollError);

      const linkPath = join(dir, 'evil-link.txt');
      symlinkSync(target, linkPath);
      assert.throws(() => readRegularFileUtf8(linkPath), PayrollError);
      assert.throws(() => sha256RegularFile(linkPath), PayrollError);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('sovereign.module.v1 / sovereign.payroll.v1 bolt-in contract', () => {
  it('exports the exact manifest and resolves non-destructive payroll/ storage', () => {
    assert.equal(PAYROLL_MODULE_MANIFEST.contract, SOVEREIGN_MODULE_CONTRACT);
    assert.equal(PAYROLL_MODULE_MANIFEST.moduleContractTag, SOVEREIGN_PAYROLL_CONTRACT_TAG);
    assert.equal(PAYROLL_MODULE_MANIFEST.id, SOVEREIGN_PAYROLL_MODULE_ID);
    assert.equal(PAYROLL_MODULE_MANIFEST.standaloneSupported, true);

    const root = mkdtempSync(join(tmpdir(), 'spay-mod-'));
    try {
      const ctx = createStandaloneContext({ companyName: 'Bayou LLC', dataRoot: root, taxYear: 2026 });
      const payrollDir = resolvePayrollDataDir(ctx);
      assert.ok(payrollDir.endsWith('payroll'));

      const sentinel = join(payrollDir, 'keep-me.txt');
      writeFileSync(sentinel, 'intact');
      assert.equal(getPayrollModuleEnabled(payrollDir), true);
      setPayrollModuleEnabled(payrollDir, false);
      assert.equal(getPayrollModuleEnabled(payrollDir), false);
      assert.equal(readRegularFileUtf8(sentinel), 'intact');

      assert.throws(() => resolvePayrollDataDir(null), PayrollError);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
