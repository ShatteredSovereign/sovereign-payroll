import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const bin = resolve('dist/cli/bin.js');
const tmp = mkdtempSync(join(tmpdir(), 'spay-smoke-'));
try {
  const manifestOut = execFileSync(process.execPath, [bin, 'manifest'], { encoding: 'utf8' });
  const manifest = JSON.parse(manifestOut);
  assert.equal(manifest.contract, 'sovereign.module.v1');
  assert.equal(manifest.moduleContractTag, 'sovereign.payroll.v1');
  assert.equal(manifest.id, 'local-payroll');
  assert.equal(manifest.standaloneSupported, true);

  const initOut = execFileSync(
    process.execPath,
    [bin, 'init', '--dir', tmp, '--company', 'Smoke Test LLC', '--year', '2026'],
    { encoding: 'utf8' },
  );
  const initRes = JSON.parse(initOut);
  assert.equal(initRes.initialized, true);

  const statusOut = execFileSync(process.execPath, [bin, 'status', '--dir', tmp], { encoding: 'utf8' });
  const status = JSON.parse(statusOut);
  assert.equal(status.companyName, 'Smoke Test LLC');
  assert.equal(status.taxYear, 2026);

  const packetsOut = execFileSync(process.execPath, [bin, 'packets', '--dir', tmp, '--quarter', '1'], {
    encoding: 'utf8',
  });
  const packets = JSON.parse(packetsOut);
  assert.equal(packets.eftps.jurisdiction, 'FEDERAL');
  assert.equal(packets.laTap.jurisdiction, 'LA');

  console.log('Smoke test passed: standalone CLI + sovereign.payroll.v1 contract verified.');
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
