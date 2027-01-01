/** What was put into the field for a name and is no name. There is no wrong field: an address, a code, a link or an invoice goes on to where it is paid. */
import type { ClipboardEvent } from 'react';
import { nameIn } from './my-code.tsx';

const ADDRESS = /^0x[0-9a-f]{40}$/i,
  HANDLE = /^@?[a-z0-9_]{3,32}$/i,
  ACCOUNT = /^(?:[a-z]{2}\d{2}(?: ?[a-z0-9]){11,30}|(?:DE|GB|UK|US|ID)[: -]*\d(?:[ -]?\d){7,})$/i;
/** "123456.00" or "$1,250,000": an amount belongs where the cursor stood. */
const SUM = /^(?:\p{Sc}|[a-z]{3,4})? ?\d[\d.,]* ?(?:\p{Sc}|[a-z]{3,4})?$/iu;
export type Put =
  | { readonly is: 'address'; readonly to: string }
  /** Their own link, or the code on their phone. */
  | { readonly is: 'person'; readonly name: string }
  /** For the line of the Pay room, which reads it or says why it can't. */
  | { readonly is: 'line'; readonly text: string };
/** Null: it is a name, or the beginning of one. */
export function putAs(text: string): Put | null {
  const line = text.trim();
  if (ADDRESS.test(line)) return { is: 'address', to: line };
  const name = nameIn(line, typeof location === 'undefined' ? '' : location.origin);
  if (name) return { is: 'person', name };
  if (ACCOUNT.test(line)) return { is: 'line', text: line };
  // A part of an address is said to be one, right where it stands.
  if (HANDLE.test(line) || SUM.test(line) || /^0x[0-9a-f]*$/i.test(line)) return null;
  return /\n|:\/\//.test(line) || /\d{6}/.test(line) ? { is: 'line', text: line } : null;
}
/** A handle in the field for an address. */
export const handleIn = (text: string): string | null => {
  const line = text.trim();
  return HANDLE.test(line) && !/^0x/i.test(line) && !ACCOUNT.test(line)
    ? line.replace(/^@/, '').toLowerCase()
    : (nameIn(line, typeof location === 'undefined' ? '' : location.origin) ?? null);
};

/** For the whole form: what was pasted goes where it belongs, whichever field the cursor stood in. */
export const pastedInto =
  (hears: (text: string, field: 'name' | 'note' | 'other') => boolean) =>
  (e: ClipboardEvent): void => {
    const field = (e.target as HTMLElement).dataset['field'];
    if (hears(e.clipboardData.getData('text'), field === 'name' || field === 'note' ? field : 'other')) e.preventDefault();
  };

/** What the line of the Pay room is handed from a form. It hears it at once, or as soon as it stands there, and nobody keeps it. */
let kept: string | null = null,
  hears: ((text: string) => void) | null = null;
export function tellLine(text: string): void {
  if (hears) hears(text);
  else kept = text;
}
export function onTold(hear: (text: string) => void): () => void {
  const was = kept;
  kept = null;
  hears = hear;
  if (was !== null) hear(was);
  return () => {
    if (hears === hear) hears = null;
  };
}
