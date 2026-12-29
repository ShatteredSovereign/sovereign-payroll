import assert from 'node:assert/strict';
import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { runCli } from '../src/cli/main.ts';
import {
  activateLicenseKey,
  EMBEDDED_LICENSE_PUBLIC_KEY,
  getActiveLicenseStatus,
  licenseKeyFingerprint,
  payrollGateFailure,
  readVerifiedLicenseMeta,
  resolveLicensePublicKey,
  resolvePayrollDataDir,
  skuCoversPayroll,
  startPayrollUiServer,
  updateWindowThrough,
  verifyLicenseEntitlement,
} from '../src/index.ts';

const pair = generateKeyPairSync('ed25519');
const PUBLIC_RAW = String(pair.publicKey.export({ format: 'jwk' }).x);
const other = generateKeyPairSync('ed25519');

function b64u(value: string | Buffer): string {
  return Buffer.from(value).toString('base64url');
}

function makeKey(payload: Record<string, unknown>, privateKey: KeyObject = pair.privateKey): string {
  const body = `SOV1.${b64u(JSON.stringify(payload))}`;
  return `${body}.${sign(null, Buffer.from(body, 'ascii'), privateKey).toString('base64url')}`;
}

const BASE = {
  licenseId: 'lic_payroll_1',
  accountEmail: 'buyer@example.com',
  productSku: 'sovereign-payroll',
  tier: 'standard',
  seats: 1,
  issuedAt: 1_766_707_200,
  expiresAt: null,
  kind: 'paid',
  note: 'offline fixture',
  license_type: 'perpetual_snapshot',
  entitled_through: '2025-12-26',
  snapshot_branch: '0.1',
};

function tmpDir(): string {
  return mkdtempSync(join(tmpdir(), 'spay-license-'));
}

function capture(env: Record<string, string | undefined> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  return {
    out,
    err,
    io: {
      stdout: (text: string) => { out.push(text); },
      stderr: (text: string) => { err.push(text); },
      facts: { stdoutIsTty: false, stdinIsTty: false, env, argv: [] },
      isStderrTty: false,
    },
  };
}

describe('license public key resolution', () => {
  it('embeds the production key and honors file then env overrides', () => {
    assert.equal(EMBEDDED_LICENSE_PUBLIC_KEY, '_iYZmfKxGXABBr_iJ0CnDiTjaQaJOW7SZn9J50yg6LQ');
    assert.equal(resolveLicensePublicKey(), EMBEDDED_LICENSE_PUBLIC_KEY);
    assert.equal(resolveLicensePublicKey(undefined, PUBLIC_RAW), PUBLIC_RAW);
    assert.equal(resolveLicensePublicKey(undefined, '  '), EMBEDDED_LICENSE_PUBLIC_KEY);
    const dir = tmpDir();
    try {
      const file = join(dir, 'pub.txt');
      writeFileSync(file, `  ${PUBLIC_RAW}\n`);
      assert.equal(resolveLicensePublicKey(file, 'env-should-lose'), PUBLIC_RAW);
      assert.equal(resolveLicensePublicKey(join(dir, 'missing.txt'), PUBLIC_RAW), PUBLIC_RAW);
      writeFileSync(join(dir, 'empty.txt'), '   \n');
      assert.equal(resolveLicensePublicKey(join(dir, 'empty.txt')), EMBEDDED_LICENSE_PUBLIC_KEY);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('payroll SKU gating and 2-year update window', () => {
  it('accepts payroll and bundle SKUs and computes the early-adopter window', () => {
    assert.equal(skuCoversPayroll('sovereign-payroll'), true);
    assert.equal(skuCoversPayroll('sovereign-suite'), true);
    assert.equal(skuCoversPayroll('sovereign-sales-tax'), false);
    const key = makeKey(BASE);
    const meta = readVerifiedLicenseMeta(key);
    const verified = verifyLicenseEntitlement(key, PUBLIC_RAW);
    assert.equal(verified.ok, true);
    if (!verified.ok || meta === null) return;
    assert.equal(payrollGateFailure(meta, verified.entitlement), null);
    assert.equal(updateWindowThrough(verified.entitlement, meta), '2027-12-26');
    const sales = makeKey({ ...BASE, productSku: 'sovereign-sales-tax' });
    const salesMeta = readVerifiedLicenseMeta(sales);
    const salesEnt = verifyLicenseEntitlement(sales, PUBLIC_RAW);
    assert.equal(salesEnt.ok && salesMeta !== null && payrollGateFailure(salesMeta, salesEnt.entitlement), 'sku_not_entitled');
    const free = makeKey({ ...BASE, tier: 'free' });
    const freeMeta = readVerifiedLicenseMeta(free);
    const freeEnt = verifyLicenseEntitlement(free, PUBLIC_RAW);
    assert.equal(freeEnt.ok && freeMeta !== null && payrollGateFailure(freeMeta, freeEnt.entitlement), 'tier_not_entitled');
    const subKey = makeKey({ ...BASE, license_type: 'subscription', entitled_through: '2026-06-30' });
    const sub = verifyLicenseEntitlement(subKey, PUBLIC_RAW);
    const subMeta = readVerifiedLicenseMeta(subKey);
    assert.equal(sub.ok && subMeta !== null && updateWindowThrough(sub.entitlement, subMeta), '2026-06-30');
    assert.equal(readVerifiedLicenseMeta('SOV1.@@@.sig'), null);
  });
});

describe('license activation store', () => {
  it('activates a key, stores no email, and falls back after the update window', () => {
    const dir = tmpDir();
    try {
      const status = activateLicenseKey(dir, makeKey(BASE), PUBLIC_RAW);
      assert.equal(status.status, 'active');
      assert.equal(status.productSku, 'sovereign-payroll');
      assert.equal(JSON.stringify(status).includes('buyer@example.com'), false);
      assert.equal(JSON.stringify(status).includes(makeKey(BASE)), false);
      const onDisk = readFileSync(join(dir, 'license-activation.json'), 'utf8');
      assert.equal(onDisk.includes('buyer@example.com'), false);
      assert.equal(getActiveLicenseStatus(dir, PUBLIC_RAW, '2027-12-26').status, 'active');
      const lapsed = getActiveLicenseStatus(dir, PUBLIC_RAW, '2027-12-27');
      assert.equal(lapsed.status, 'perpetual-fallback');
      assert.equal(lapsed.perpetualFallbackGuaranteed, true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('fails closed on invalid, wrong-SKU, and tampered activations', () => {
    const dir = tmpDir();
    try {
      assert.equal(getActiveLicenseStatus(dir, PUBLIC_RAW).status, 'community');
      assert.throws(() => activateLicenseKey(dir, 'SOV1.bad.sig', PUBLIC_RAW));
      assert.throws(() => activateLicenseKey(dir, '   ', PUBLIC_RAW));
      assert.throws(() => activateLicenseKey(dir, makeKey({ ...BASE, productSku: 'sovereign-sales-tax' }), PUBLIC_RAW));
      assert.throws(() => activateLicenseKey(dir, makeKey(BASE, other.privateKey), PUBLIC_RAW));
      activateLicenseKey(dir, makeKey(BASE), PUBLIC_RAW);
      writeFileSync(join(dir, 'license-activation.json'), JSON.stringify({ licenseKey: 'SOV1.tampered.sig' }));
      assert.equal(getActiveLicenseStatus(dir, PUBLIC_RAW).status, 'tampered');
      writeFileSync(join(dir, 'license-activation.json'), '{');
      assert.equal(getActiveLicenseStatus(dir, PUBLIC_RAW).status, 'tampered');
      writeFileSync(join(dir, 'license-activation.json'), JSON.stringify({ nope: true }));
      assert.equal(getActiveLicenseStatus(dir, PUBLIC_RAW).status, 'tampered');
      activateLicenseKey(dir, makeKey(BASE), PUBLIC_RAW);
      assert.equal(getActiveLicenseStatus(dir, null).status, 'tampered');
      writeFileSync(join(dir, 'license-activation.json'), JSON.stringify({
        licenseKey: makeKey(BASE), keyFingerprint: 'deadbeefdeadbeef',
      }));
      assert.equal(getActiveLicenseStatus(dir, PUBLIC_RAW).status, 'tampered');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('spay license CLI and UI', () => {
  it('prints community status and activates without echoing secrets', async () => {
    const root = tmpDir();
    const dir = resolvePayrollDataDir(null, root);
    const pub = join(root, 'pub.txt');
    writeFileSync(pub, PUBLIC_RAW);
    try {
      const status = capture();
      assert.equal(await runCli(['license', 'status', '--dir', root, '--json'], status.io), 0);
      assert.equal((JSON.parse(status.out.join('\n')) as { status: string }).status, 'community');
      const key = makeKey(BASE);
      const activated = capture();
      assert.equal(await runCli(['license', 'activate', key, '--dir', root, '--public-key-file', pub, '--json'], activated.io), 0);
      const body = activated.out.join('\n');
      assert.equal(body.includes(key), false);
      assert.equal(body.includes('buyer@example.com'), false);
      assert.match(body, /"status": "active"/);
      const text = capture();
      assert.equal(await runCli(['license', 'status', '--dir', root, '--public-key-file', pub, '--as-of', '2027-12-27'], text.io), 0);
      assert.match(text.out.join('\n'), /perpetual-fallback/);
      const missing = capture();
      assert.equal(await runCli(['license', 'activate', '--dir', root, '--public-key-file', pub], missing.io), 2);
      const unknown = capture();
      assert.equal(await runCli(['license', 'revoke', '--dir', root], unknown.io), 2);
      const envAct = capture({ SOVEREIGN_LICENSE_PUBLIC_KEY: PUBLIC_RAW });
      assert.equal(await runCli(['license', 'activate', key, '--dir', root, '--json'], envAct.io), 0);
      assert.equal(readFileSync(join(dir, 'license-activation.json'), 'utf8').includes('buyer@example.com'), false);
      const embedded = capture();
      assert.equal(await runCli(['license', 'activate', key, '--dir', root], embedded.io), 2);
      assert.match(embedded.err.join('\n'), /bad_signature/);
      assert.equal(embedded.err.join('\n').includes(key), false);
      writeFileSync(join(dir, 'license-activation.json'), '{');
      const tampered = capture();
      assert.equal(await runCli(['license', 'status', '--dir', root, '--public-key-file', pub, '--json'], tampered.io), 1);
      assert.equal((JSON.parse(tampered.out.join('\n')) as { status: string }).status, 'tampered');
      assert.equal(licenseKeyFingerprint(key).length, 16);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('serves license status and the activation form without returning the raw key', async () => {
    const root = tmpDir();
    const payrollDataDir = resolvePayrollDataDir(null, root);
    const server = await startPayrollUiServer({ payrollDataDir, workspaceRoot: root, licensePublicKey: PUBLIC_RAW });
    try {
      const html = await (await fetch(server.url)).text();
      assert.match(html, /License &amp; Updates/);
      assert.match(html, /name="licenseKey"/);
      assert.match(html, /Check for Updates/);
      assert.equal(html.includes(PUBLIC_RAW), false);
      assert.match(html, /Checked on this computer/);
      const before = await (await fetch(`${server.url}api/license`)).json() as { status: string };
      assert.equal(before.status, 'community');
      const csrf = /name="csrf" value="([0-9a-f]+)"/.exec(html)?.[1] ?? '';
      const key = makeKey(BASE);
      const act = await fetch(new URL('/license/activate', server.url), {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', origin: new URL(server.url).origin },
        body: new URLSearchParams({ csrf, licenseKey: key }),
        redirect: 'manual',
      });
      assert.equal(act.status, 303);
      const afterHtml = await (await fetch(server.url)).text();
      assert.equal(afterHtml.includes(key), false);
      assert.equal(afterHtml.includes('buyer@example.com'), false);
      assert.match(afterHtml, /Key fingerprint/);
      const after = await (await fetch(`${server.url}api/license`)).json() as { status: string; keyFingerprint: string };
      assert.equal(after.status, 'active');
      assert.equal(JSON.stringify(after).includes(key), false);
    } finally {
      await server.close();
      rmSync(root, { recursive: true, force: true });
    }
  });
});
