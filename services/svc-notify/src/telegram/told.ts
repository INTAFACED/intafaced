import { isDanger, isNeverMuted, isPushAllowedKind } from '../channels/channel.js';
import { phoneWords, renderInboxCopy } from '../channels/render.js';
import { tagOf } from '../dispatch.js';
import type { Notification } from '../store.js';
import type { TelegramNews } from './desk.js';

/** A chat hears what a phone hears, and of margin that runs low. Its codes, sign-ins and every other notice stay in the app. */
const tells = (kind: string): boolean => (isPushAllowedKind(kind) && kind !== 'notify.channel.verify') || kind === 'trade.margin_use';

/** What somebody wrote themselves, a name or a note. */
const WRITTEN = new Set('name message sentence scan condition cashier payeeHandle payerHandle'.split(' '));
/** The only thing to press in our messages is our own page, so an address in what somebody wrote is text like the rest. */
function plain(written: string): string {
  return written
    .normalize('NFKC')
    .replace(/[\p{Cf}\p{Cc}]+/gu, ' ')
    .replace(/:\/\//g, ': ')
    .replace(/(?<![\p{L}\p{N}])[@#/](?=[\p{L}\p{N}_])/gu, '$& ')
    .replace(/@(?=[\p{L}\p{N}_])/gu, '@ ')
    .replace(/[.。](?=[\p{L}\p{M}_-])/gu, '. ')
    .replace(/\d+(?:\.\d+){3,}/g, (numbers) => numbers.replaceAll('.', '. '));
}

/** A notice of the inbox as a chat is told it, in the same words, or in a phone's where somebody else may have chosen the name in it. What they may have to stop comes with the page that stops it. `origin`: where the app is. */
export function toldOnTelegram(one: Notification, origin: string | null = null): TelegramNews | null {
  if (!tells(one.kind)) return null;
  const params = Object.fromEntries(
    Object.entries(one.params).map(([key, value]) => [key, WRITTEN.has(key) && typeof value === 'string' ? plain(value) : value]),
  );
  const keys = isNeverMuted(one.kind) ? { titleKey: phoneWords(one.titleKey), bodyKey: phoneWords(one.bodyKey) } : {};
  const { title, body } = renderInboxCopy({ ...one, ...keys, params }, 'en');
  // An order over time fills every half minute for hours: a chat hears of the first piece and of the end, like a phone.
  const piece = one.kind === 'trade.fill' && one.params['ofTotal'] !== undefined && one.params['done'] !== true;
  const page = origin !== null && one.href && isNeverMuted(one.kind) ? `\n${new URL(one.href, origin).href}` : '';
  return { key: (piece && tagOf(one).tag) || one.id, text: `${title}\n${body}${page}`, at: one.createdAt, danger: isDanger(one.kind) };
}
