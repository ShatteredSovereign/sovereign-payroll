/**
 * HTML form field helpers with strict escaping. Secret values are never prefilled.
 */
import { maskEin, maskSsn } from '../client/mask.ts';
import { maskSensitiveDigits } from '../storage/vault-crypto.ts';
import { escapeHtml } from './brand.ts';

/** Masks an employee SSN for on-screen display. */
export function displaySsn(ssn: string | undefined, last4: string): string {
  return maskSsn(ssn, last4) ?? '***-**-****';
}

/** Masks a contractor TIN for on-screen display. */
export function displayTin(tin: string | undefined, last4: string): string {
  return maskSsn(tin, last4) ?? '***-**-****';
}

/** Masks an EIN for on-screen display. */
export function displayEin(ein: string | undefined): string {
  return maskEin(ein) ?? '';
}

/** Masks a bank routing or account number to last-4. */
export function displayBank(value: string | undefined): string {
  return maskSensitiveDigits(value) ?? '';
}

/** Hidden CSRF field. */
export function csrfField(token: string): string {
  return `<input type="hidden" name="csrf" value="${escapeHtml(token)}"/>`;
}

/** Labeled text input. */
export function textInput(name: string, label: string, value: string, extra = ''): string {
  return `<label>${escapeHtml(label)}<input name="${escapeHtml(name)}" value="${escapeHtml(value)}" ${extra}/></label>`;
}

/** Password-style secret input that never echoes the stored value. */
export function secretInput(name: string, label: string, maskedHint: string): string {
  const hint = maskedHint.length > 0 ? `Leave blank to keep ${maskedHint}` : label;
  return `<label>${escapeHtml(label)}<input name="${escapeHtml(name)}" type="password" autocomplete="off" placeholder="${escapeHtml(hint)}"/></label>`;
}

/** Select input from option pairs. */
export function selectInput(name: string, label: string, value: string, options: readonly (readonly [string, string])[]): string {
  const opts = options.map(([v, t]) => {
    const sel = v === value ? ' selected' : '';
    return `<option value="${escapeHtml(v)}"${sel}>${escapeHtml(t)}</option>`;
  }).join('');
  return `<label>${escapeHtml(label)}<select name="${escapeHtml(name)}">${opts}</select></label>`;
}

/** Checkbox input. */
export function checkInput(name: string, label: string, checked: boolean): string {
  const on = checked ? ' checked' : '';
  return `<label class="check"><input type="checkbox" name="${escapeHtml(name)}"${on}/> ${escapeHtml(label)}</label>`;
}
