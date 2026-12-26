import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  ENTITY_PROFILE_SCHEMA,
  loadEntityProfile,
  parseEntityProfile,
  PayrollError,
  saveEntityProfile,
} from '../src/index.ts';
import { ENTITY_PROFILE_MAX_BYTES } from '../src/profile/types.ts';
import { readRegularFileUtf8Bounded } from '../src/storage/fs-atomic.ts';

function validProfile(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: ENTITY_PROFILE_SCHEMA,
    legalName: 'Bayou Books LLC',
    dba: 'Bayou Books',
    ein: '12-3456789',
    entityType: 'llc',
    fiscalYearEnd: '12-31',
    accountingBasis: 'cash',
    state: 'LA',
    parish: 'Orleans',
    address: '100 Main St, New Orleans, LA',
    industry: 'Accounting',
    updatedAt: '2026-12-26T00:00:00.000Z',
    ...overrides,
  };
}

describe('shared entity-profile.json', () => {
  it('round-trips a valid profile atomically and pre-fills from disk', () => {
    const root = mkdtempSync(join(tmpdir(), 'spay-profile-'));
    try {
      assert.equal(loadEntityProfile(root), null);
      const saved = saveEntityProfile(root, parseEntityProfile(validProfile()));
      assert.equal(saved.ein, '123456789');
      assert.equal(saved.legalName, 'Bayou Books LLC');
      const loaded = loadEntityProfile(root);
      assert.equal(loaded?.schemaVersion, ENTITY_PROFILE_SCHEMA);
      assert.equal(loaded?.dba, 'Bayou Books');
      assert.equal(loaded?.state, 'LA');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('fails closed on hostile, oversized, invalid, and symlink profiles', () => {
    const root = mkdtempSync(join(tmpdir(), 'spay-profile-bad-'));
    try {
      assert.throws(() => parseEntityProfile(null), PayrollError);
      assert.throws(() => parseEntityProfile([]), PayrollError);
      assert.throws(() => parseEntityProfile(validProfile({ schemaVersion: 'nope' })), /schemaVersion/);
      assert.throws(() => parseEntityProfile(validProfile({ legalName: '' })), /legalName/);
      assert.throws(() => parseEntityProfile(validProfile({ ein: '12' })), /ein/);
      assert.throws(() => parseEntityProfile(validProfile({ entityType: 'trust' })), /entityType/);
      assert.throws(() => parseEntityProfile(validProfile({ accountingBasis: 'hybrid' })), /accountingBasis/);
      assert.throws(() => parseEntityProfile(validProfile({ fiscalYearEnd: '13-01' })), /fiscalYearEnd/);
      assert.throws(() => parseEntityProfile(validProfile({ state: 'ZZ' })), /Unsupported state/);
      assert.throws(() => parseEntityProfile(validProfile({ updatedAt: 'yesterday' })), /updatedAt/);
      assert.throws(() => parseEntityProfile(validProfile({ legalName: 12 })), /must be a string/);
      const poisoned = validProfile();
      Object.defineProperty(poisoned, '__proto__', { value: { polluted: true }, enumerable: true });
      assert.throws(() => parseEntityProfile(poisoned), /reserved key/);
      writeFileSync(join(root, 'entity-profile.json'), '{not json');
      assert.throws(() => loadEntityProfile(root), /not valid JSON/);
      writeFileSync(join(root, 'entity-profile.json'), 'x'.repeat(ENTITY_PROFILE_MAX_BYTES + 8));
      assert.throws(() => loadEntityProfile(root), /byte read limit/);
      assert.throws(() => readRegularFileUtf8Bounded(join(root, 'entity-profile.json'), 0), /maxBytes/);
      if (process.platform !== 'win32') {
        const linkRoot = mkdtempSync(join(tmpdir(), 'spay-profile-link-'));
        try {
          writeFileSync(join(root, 'real.json'), JSON.stringify(validProfile()));
          symlinkSync(join(root, 'real.json'), join(linkRoot, 'entity-profile.json'));
          assert.throws(() => loadEntityProfile(linkRoot), /SYMLINK_REJECTED|symlink/i);
        } finally {
          rmSync(linkRoot, { recursive: true, force: true });
        }
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
