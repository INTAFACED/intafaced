import { isPushAllowedKind, isToldEverywhere } from '../channels/channel.js';
import { renderInboxCopy } from '../channels/render.js';
import { tagOf } from '../dispatch.js';
import type { Notification } from '../store.js';
import type { TelegramNews } from './desk.js';

/** A chat hears what a phone hears, and of margin that runs low. Its codes, sign-ins and every other notice stay in the app. */
const tells = (kind: string): boolean => (isPushAllowedKind(kind) && kind !== 'notify.channel.verify') || kind === 'trade.margin_use';

/** A notice of the inbox as a chat is told it, in the same words. */
export function toldOnTelegram(one: Notification): TelegramNews | null {
  if (!tells(one.kind)) return null;
  const { title, body } = renderInboxCopy(one, 'en');
  // An order over time fills every half minute for hours: a chat hears of the first piece and of the end, like a phone.
  const piece = one.kind === 'trade.fill' && one.params['ofTotal'] !== undefined && one.params['done'] !== true;
  const everywhere = isToldEverywhere(one.kind) ? { everywhere: true as const } : {};
  return { key: (piece && tagOf(one).tag) || one.id, text: `${title}\n${body}`, at: one.createdAt, ...everywhere };
}
