/**
 * Cross-platform browser open for `spay ui --open`.
 * Safe no-op in CI, headless sessions, or when the opener is missing.
 */
import { spawn } from 'node:child_process';

const CI_VARS = ['CI', 'CONTINUOUS_INTEGRATION', 'GITHUB_ACTIONS', 'BUILD_NUMBER', 'TF_BUILD'] as const;

function isCi(env: NodeJS.ProcessEnv): boolean {
  return CI_VARS.some((k) => {
    const v = env[k];
    return v !== undefined && v !== '' && v.toLowerCase() !== 'false' && v !== '0';
  });
}

function missingDisplay(env: NodeJS.ProcessEnv): boolean {
  const display = env['DISPLAY'] ?? '';
  const wayland = env['WAYLAND_DISPLAY'] ?? '';
  return display.length === 0 && wayland.length === 0;
}

function isHeadless(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): boolean {
  if (env['SOVEREIGN_NO_OPEN'] === '1') return true;
  return platform === 'linux' && missingDisplay(env);
}

function opener(platform: NodeJS.Platform): { cmd: string; args: (url: string) => string[] } {
  if (platform === 'darwin') return { cmd: 'open', args: (url) => [url] };
  if (platform === 'win32') return { cmd: 'cmd', args: (url) => ['/c', 'start', '', url] };
  return { cmd: 'xdg-open', args: (url) => [url] };
}

function shouldSkipOpen(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): boolean {
  return isCi(env) || isHeadless(env, platform);
}

/** Opens a URL in the default browser, or no-ops when headless or in CI. */
export function openBrowserUrl(url: string, options: {
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  spawnFn?: typeof spawn;
} = {}): boolean {
  const env = options.env ?? {};
  const platform = options.platform ?? 'linux';
  const launch = options.spawnFn ?? spawn;
  if (shouldSkipOpen(env, platform)) return false;
  return launchOpener(launch, platform, url);
}

function launchOpener(launch: typeof spawn, platform: NodeJS.Platform, url: string): boolean {
  const spec = opener(platform);
  try {
    const child = launch(spec.cmd, spec.args(url), { detached: true, stdio: 'ignore' });
    child.unref();
    return true;
  } catch (err) {
    // intentional-fallback: a missing opener must not stop the local UI.
    if (err instanceof Error) return false;
    return false;
  }
}
