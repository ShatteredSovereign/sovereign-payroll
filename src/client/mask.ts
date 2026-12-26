/**
 * Default SSN / TIN masking for CPA client-binder archives.
 * Raw employee SSNs and employer EINs are never written to binder payloads.
 */

const LAST4 = 4;

function digitsOnly(value: string): string {
  return value.replace(/\D/g, '');
}

/** Masks an SSN or SSN last-4 as ***-**-1234. */
export function maskSsn(value: string | undefined, last4Fallback?: string): string | undefined {
  const digits = digitsOnly(value ?? '');
  if (digits.length >= LAST4) return `***-**-${digits.slice(-LAST4)}`;
  const fallback = digitsOnly(last4Fallback ?? '');
  if (fallback.length === LAST4) return `***-**-${fallback}`;
  if (value === undefined && last4Fallback === undefined) return undefined;
  return '***-**-****';
}

/** Masks an EIN / TIN as **-***6789. */
export function maskEin(value: string | undefined, last4Fallback?: string): string | undefined {
  const digits = digitsOnly(value ?? '');
  if (digits.length >= LAST4) return `**-***${digits.slice(-LAST4)}`;
  const fallback = digitsOnly(last4Fallback ?? '');
  if (fallback.length === LAST4) return `**-***${fallback}`;
  if (value === undefined && last4Fallback === undefined) return undefined;
  return '**-******';
}

const RAW_SSN = /\b\d{3}-\d{2}-\d{4}\b/;
const RAW_EIN = /\b\d{2}-\d{7}\b/;
const RAW_NINE = /\b\d{9}\b/;

/** True when serialized text still contains an unmasked SSN or EIN. */
export function containsRawTin(text: string): boolean {
  if (RAW_SSN.test(text) || RAW_EIN.test(text)) return true;
  return RAW_NINE.test(text);
}
