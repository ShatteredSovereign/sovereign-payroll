import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { handleUiCommand } from '../src/cli/ui-command.ts';
import { isLoopbackHost, normalizeLoopbackHost, openBrowserUrl, startPayrollUiServer } from '../src/ui/index.ts';
import { resolvePayrollDataDir } from '../src/index.ts';

async function uiCli(argv: string[]): Promise<{ code: number; err: string }> {
  const err: string[] = [];
  const code = await handleUiCommand(argv, { stdout: () => undefined, stderr: (t) => err.push(t) });
  return { code, err: err.join('\n') };
}

describe('spay ui loopback launcher hardening', () => {
  it('refuses non-loopback hosts, unknown flags, and bad ports with exit 2', async () => {
    const host = await uiCli(['--host', '0.0.0.0']);
    assert.equal(host.code, 2);
    assert.match(host.err, /loopback/);
    const lan = await uiCli(['--host', '192.168.1.9']);
    assert.equal(lan.code, 2);
    const unknown = await uiCli(['--dir', '.', '--expose']);
    assert.equal(unknown.code, 2);
    assert.match(unknown.err, /Unknown flag/);
    const port = await uiCli(['--port', '99999']);
    assert.equal(port.code, 2);
    assert.equal(isLoopbackHost('127.0.0.1'), true);
    assert.equal(normalizeLoopbackHost('localhost'), '127.0.0.1');
    await assert.rejects(() => startPayrollUiServer({ payrollDataDir: resolvePayrollDataDir(null, mkdtempSync(join(tmpdir(), 'spay-host-'))), host: '0.0.0.0' }));
  });

  it('treats --open as a safe no-op in CI and headless environments', () => {
    assert.equal(openBrowserUrl('http://127.0.0.1:9/', { env: { CI: 'true' }, platform: 'linux' }), false);
    assert.equal(openBrowserUrl('http://127.0.0.1:9/', { env: {}, platform: 'linux' }), false);
    let spawned = '';
    const fakeSpawn = ((cmd: string) => {
      spawned = cmd;
      return { unref() { return undefined; } };
    }) as unknown as typeof spawn;
    assert.equal(openBrowserUrl('http://127.0.0.1:9/', { env: { DISPLAY: ':0' }, platform: 'linux', spawnFn: fakeSpawn }), true);
    assert.equal(spawned, 'xdg-open');
    assert.equal(openBrowserUrl('http://127.0.0.1:9/', { env: {}, platform: 'darwin', spawnFn: fakeSpawn }), true);
    assert.equal(spawned, 'open');
    assert.equal(openBrowserUrl('http://127.0.0.1:9/', { env: {}, platform: 'win32', spawnFn: fakeSpawn }), true);
    assert.equal(spawned, 'cmd');
  });

  it('writes CLI errors to stderr and exits nonzero from the bin entry', async () => {
    const child = spawn(process.execPath, ['--experimental-strip-types', 'src/cli/bin.ts', 'not-a-command'], {
      cwd: process.cwd(),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let err = '';
    child.stderr.on('data', (chunk: Buffer) => { err += chunk.toString('utf8'); });
    const exitCode = await new Promise<number | null>((resolveExit) => child.on('exit', resolveExit));
    assert.equal(exitCode, 2);
    assert.match(err, /Unknown command/);
  });

  it('keeps serving after stdin is closed and stops on SIGTERM', async () => {
    const root = mkdtempSync(join(tmpdir(), 'spay-ui-detach-'));
    const child = spawn(process.execPath, ['--experimental-strip-types', 'src/cli/bin.ts', 'ui', '--dir', root, '--port', '0', '--open'], {
      cwd: process.cwd(),
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, CI: 'true', SOVEREIGN_NO_OPEN: '1' },
    });
    try {
      const url = await new Promise<string>((resolveUrl, rejectUrl) => {
        let out = '';
        child.stdout.on('data', (chunk: Buffer) => {
          out += chunk.toString('utf8');
          const match = /https?:\/\/[^\s]+/.exec(out);
          if (match) resolveUrl(match[0]);
        });
        child.on('exit', (code) => {
          rejectUrl(new Error(`UI exited early: ${code} ${out}`));
        });
      });
      const home = await fetch(url);
      assert.equal(home.status, 200);
      assert.ok((await home.text()).includes('Company Setup'));
      child.kill('SIGTERM');
      const exit = await new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolveExit) => {
        child.on('exit', (code, signal) => resolveExit({ code, signal }));
      });
      if (process.platform === 'win32') {
        assert.ok(exit.code === 0 || exit.code === null || exit.signal === 'SIGTERM');
      } else {
        assert.equal(exit.code, 0);
      }
    } finally {
      if (!child.killed) child.kill('SIGKILL');
      rmSync(root, { recursive: true, force: true });
    }
  });
});
