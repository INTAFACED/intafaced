import { dec, ZERO } from '../../../data/decimal';
import { didNothing, type Found, type Held, type Told } from '../../../features/trade/plain';
import type { Draft, Hold } from '../../plug';
import { clock, coinOf, shown, type Refusal } from './words';

/** What a draft is about, in the words of the memory both fronts share: only an order can be sent twice by asking again. */
export function doesOf(draft: Draft): Held['does'] {
  if (draft.do === 'open' || draft.do === 'flip' || draft.do === 'change order') return 'open';
  return draft.do === 'close' || draft.do === 'close all' ? 'close' : 'other';
}

/**
 * It closes the whole position now and can never do more than that, so nothing unanswered stands in its way. A limit that closes may
 * rest: a second one beside it would be one too many.
 */
export const closesAll = (draft: Draft): boolean => draft.do === 'close' && draft.kind === 'market' && dec(draft.share) === dec('1');

/** Today's desk writes no words with what it sends: it says them on its own screen. */
const wordsOf = ({ market, since, words }: Held): string =>
  words || `Something sent in ${coinOf(market)} at ${clock(since)} has no answer yet. We are asking the exchange.`;

export const asHold = (held: Held): Hold => {
  const first = held.sent[0];
  return { market: held.market, since: held.since, words: wordsOf(held), ...(first?.by === 'order' ? { orderId: first.id } : {}) };
};

export const heldBack = ({ market, since }: Held): Refusal => ({
  refused: 'next.held',
  words: `Something sent in ${coinOf(market)} at ${clock(since)} has no answer yet. We are asking the exchange. Until it answers, nothing else goes out in ${coinOf(market)}.`,
});

/** What became of something that had no answer, in one sentence. */
export function became({ market }: Held, found: Exclude<Found, { is: 'waiting' }>): string {
  const coin = coinOf(market);
  if (found.is === 'refused')
    return `The exchange turned down what was sent in ${coin}${found.why ? `: ${found.why}` : ''}. Nothing was bought or sold.`;
  if (found.is === 'never') return `What was sent in ${coin} never reached the exchange, and it can't any more. You can send it again.`;
  const { order } = found;
  if (!order) return `What was sent in ${coin} did reach the exchange.`;
  if (didNothing(order)) return `Your order did reach the exchange in ${coin}, and the price had moved: nothing was bought or sold.`;
  if (order.trigger)
    return `The ${/stop/.test(order.trigger.role) ? 'stop' : 'target'} in ${coin} at ${shown(order.trigger.price)} did reach the exchange.`;
  if ((dec(order.filled) ?? ZERO) === ZERO)
    return `Your order did reach the exchange and rests there: ${shown(order.amount)} ${coin} at ${shown(order.price)}.`;
  const at = order.averagePrice ? ` at ${shown(order.averagePrice)}` : '';
  return `Your order did reach the exchange: ${order.side === 'buy' ? 'bought' : 'sold'} ${shown(order.filled)} of ${shown(order.amount)} ${coin}${at}.`;
}

/** The same, also for what today's desk found out: it keeps no words. */
export const toldWords = ({ market, since, words, reached }: Told): string =>
  words ||
  (reached
    ? `What was sent in ${coinOf(market)} at ${clock(since)} did reach the exchange.`
    : `What was sent in ${coinOf(market)} at ${clock(since)} bought and sold nothing.`);

export const arrived = (told: Told): Refusal => ({
  refused: 'next.arrived',
  words: `${toldWords(told)} Nothing was sent now. If you want another one, review it again.`,
});
