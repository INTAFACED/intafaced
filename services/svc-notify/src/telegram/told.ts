import { isDanger, isNeverMuted, isPushAllowedKind } from '../channels/channel.js';
import { outside } from '../channels/outside.js';
import { renderInboxCopy } from '../channels/render.js';
import { tagOf } from '../dispatch.js';
import type { Notification } from '../store.js';
import type { TelegramNews } from './desk.js';

/** A chat hears what a phone hears, and of margin that runs low. Its codes, sign-ins and every other notice stay in the app. */
const tells = (kind: string): boolean => (isPushAllowedKind(kind) && kind !== 'notify.channel.verify') || kind === 'trade.margin_use';

/** A notice of the inbox as a chat is told it, in the words for outside the app. What they may have to stop comes with the page that stops it. `origin`: where the app is. */
export function toldOnTelegram(one: Notification, origin: string | null = null): TelegramNews | null {
  if (!tells(one.kind)) return null;
  const { title, body } = renderInboxCopy(outside(one), 'en');
  // An order over time fills every half minute for hours: a chat hears of the first piece and of the end, like a phone.
  const piece = one.kind === 'trade.fill' && one.params['ofTotal'] !== undefined && one.params['done'] !== true;
  const page = origin !== null && one.href && isNeverMuted(one.kind) ? `\n${new URL(one.href, origin).href}` : '';
  return { key: (piece && tagOf(one).tag) || one.id, text: `${title}\n${body}${page}`, at: one.createdAt, danger: isDanger(one.kind) };
}
