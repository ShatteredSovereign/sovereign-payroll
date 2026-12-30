/**
 * Bounded HTTP helpers for the local payroll UI.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';

const MAX_BODY_BYTES = 262_144;
const HTTP_OK = 200;
const HTTP_SEE_OTHER = 303;

export const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'SAMEORIGIN',
  'referrer-policy': 'same-origin',
  'cache-control': 'no-store',
} as const;

/** Writes a JSON response with security headers. */
export function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, { ...SECURITY_HEADERS, 'content-type': 'application/json; charset=utf-8' });
  res.end(body);
}

/** Writes an HTML response with security headers. */
export function sendHtml(res: ServerResponse, status: number, html: string): void {
  res.writeHead(status, { ...SECURITY_HEADERS, 'content-type': 'text/html; charset=utf-8' });
  res.end(html);
}

/** Writes a downloadable attachment. */
export function sendDownload(res: ServerResponse, filename: string, contentType: string, body: string): void {
  res.writeHead(HTTP_OK, {
    ...SECURITY_HEADERS,
    'content-type': contentType,
    'content-disposition': `attachment; filename="${filename}"`,
  });
  res.end(body);
}

/** Redirects to a same-origin path. */
export function sendRedirect(res: ServerResponse, location: string): void {
  res.writeHead(HTTP_SEE_OTHER, { ...SECURITY_HEADERS, location });
  res.end();
}

/** Reads a request body with a hard size cap. */
export async function readRequestBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    size += buf.length;
    if (size > MAX_BODY_BYTES) {
      throw new Error('BODY_TOO_LARGE');
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** Parses application/x-www-form-urlencoded bodies into a string map. */
export function parseFormBody(raw: string): ReadonlyMap<string, string> {
  const params = new URLSearchParams(raw);
  const out = new Map<string, string>();
  for (const [key, value] of params.entries()) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
    if (!out.has(key)) out.set(key, value);
  }
  return out;
}

/** Returns a trimmed form field or empty string. */
export function formField(form: ReadonlyMap<string, string>, name: string): string {
  return (form.get(name) ?? '').trim();
}
