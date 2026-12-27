/**
 * Same-origin and CSRF checks for local UI form posts.
 */
import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';

export { loopbackOrigin, normalizeLoopbackHost } from './loopback.ts';

const TOKEN_BYTES = 32;

/** Creates a hex CSRF token for one UI server process. */
export function createCsrfToken(): string {
  return randomBytes(TOKEN_BYTES).toString('hex');
}

function headerValue(req: IncomingMessage, name: string): string | undefined {
  const raw = req.headers[name];
  return typeof raw === 'string' ? raw : undefined;
}

function originFromUrl(raw: string | undefined): string | undefined {
  if (raw === undefined || raw.length === 0) return undefined;
  try {
    return new URL(raw).origin;
  } catch {
    return undefined;
  }
}

/**
 * True when the request is same-origin with the bound loopback UI.
 * Chrome form posts can send Origin: null; those are accepted only with a
 * matching Referer or Sec-Fetch-Site: same-origin. CSRF tokens still apply.
 */
export function isSameOriginRequest(req: IncomingMessage, expectedOrigin: string): boolean {
  const origin = headerValue(req, 'origin');
  if (origin !== undefined && origin !== 'null') return origin === expectedOrigin;
  const refererOrigin = originFromUrl(headerValue(req, 'referer'));
  if (refererOrigin !== undefined) return refererOrigin === expectedOrigin;
  return headerValue(req, 'sec-fetch-site') === 'same-origin';
}

/** Constant-time comparison of the submitted CSRF token. */
export function csrfTokensMatch(expected: string, submitted: string | undefined): boolean {
  if (submitted === undefined) return false;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(submitted, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
