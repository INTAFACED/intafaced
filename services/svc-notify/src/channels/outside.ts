import type { Notification } from '../store.js';
import { isNeverMuted } from './channel.js';
import { phoneWords } from './render.js';

/** Ours, and the only ones with an address in them: the link of a mail we send, and what our own staff writes. */
const OURS = new Set(['link', 'staffText']);

/** Without anything a mail program, a phone or a chat would make pressable. What it says can still be read. */
export function plain(written: string): string {
  return written
    .replace(/[\p{Cf}\p{Cc}]+/gu, ' ')
    .replace(/[.．。｡․](?=[\p{L}\p{M}_-])/gu, '. ')
    .replace(/\d+(?:[.．。｡․]\d+){3,}/gu, (numbers) => numbers.replace(/[.．。｡․]/gu, '. '))
    .replace(/[:：][/／]{2}/gu, ': ')
    .replace(/[@＠](?=[\p{L}\p{N}_])/gu, '@ ')
    .replace(/(?<![\p{L}\p{N}])[#/](?=[\p{L}_])/gu, '$& ');
}

/** What people choose or write themselves. Each other text of a notice is ours. */
const TYPED = new Set('name message sentence scan condition cashier payeeHandle payerHandle'.split(' '));
/** Mail programs and phones make these pressable too. None is needed in a name or a note. */
const NUMBER = /(?<![\p{L}\p{N}.,])(?:tel:)?(?:\+\d|00\d|0\d|\(\d|\d{3}[\s-]\d{3}|\d{8})[\d\s()./-]{4,}\d/giu;
const typed = (written: string): string => plain(written.normalize('NFKC').replace(NUMBER, '(number)'));

/**
 * A notice as it is told outside the app: by mail, on a phone and in a chat. Whoever is in an account, and whoever pays or is paid, picks names and
 * writes notes that our messages repeat. So the only thing to press in one is our own page, and a bill's name isn't said at all.
 */
export function outside<T extends Pick<Notification, 'kind' | 'titleKey' | 'bodyKey' | 'params'>>(one: T): T {
  const params = Object.fromEntries(
    Object.entries(one.params).map(([key, value]) => [
      key,
      typeof value !== 'string' || OURS.has(key) ? value : TYPED.has(key) ? typed(value) : plain(value),
    ]),
  );
  const words = isNeverMuted(one.kind) ? { titleKey: phoneWords(one.titleKey), bodyKey: phoneWords(one.bodyKey) } : {};
  return { ...one, ...words, params };
}
