import { dec, ZERO } from '../../../data/decimal';
import { didNothing, type Found, type Held, type Told, type VenueOrder } from '../../../features/trade/plain';
import type { Draft, Hold } from '../../plug';
import type { Step } from './plan';
import { clock, coinOf, shown, tradesCoins, type Refusal } from './words';

/**
 * What a draft is about, in the words of the memory both fronts share: only an order can be sent twice by asking again. Selling a coin
 * is one of those: nothing keeps a second sale from selling more, as a position does that is already closed. Margin is one too: asked for
 * again, the same amount goes in twice.
 */
export function doesOf(draft: Draft): Held['does'] {
  if (draft.do === 'close' && tradesCoins(draft.market)) return 'open';
  if (draft.do === 'open' || draft.do === 'flip' || draft.do === 'change order' || draft.do === 'move orders' || draft.do === 'margin')
    return 'open';
  return draft.do === 'close' || draft.do === 'close all' ? 'close' : 'other';
}

/**
 * It closes the whole position now and can never do more than that, so nothing unanswered stands in its way. A limit that closes may
 * rest: a second one beside it would be one too many.
 */
export const closesAll = (draft: Draft): boolean =>
  draft.do === 'close' && draft.kind === 'market' && dec(draft.share) === dec('1') && !tradesCoins(draft.market);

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

/** Said of the order that was asked for when something before it stopped: true while that is on its way, after a reload and for good. */
export const UNSENT = 'Your order has not been sent.';
export const before = (went: readonly string[]): string[] => (went.length > 0 ? ['This did go through before it:', ...went] : []);

/** One step by a name of its own. */
export function nameOf(step: Step, market: string): string {
  const coin = coinOf(market);
  if (step.moves && step.do !== 'keep')
    return step.do === 'order' ? `The new order to ${step.moves.fresh}` : `The cancel of your order to ${step.moves.name}`;
  if (step.do === 'order') return `The order in ${coin}`;
  if (step.do === 'exit' || step.do === 'move' || step.do === 'keep') {
    const role = step.do === 'move' ? (step.order.trigger?.role ?? '') : step.role;
    return `The new ${/stop/.test(role) ? 'stop' : 'target'} in ${coin} at ${shown(step.at)}`;
  }
  if (step.do !== 'act') return `The cancel in ${coin}`;
  const { kind } = step.intent;
  return kind === 'update_leverage'
    ? `The new leverage in ${coin}`
    : kind === 'update_isolated_margin'
      ? `The change of margin in ${coin}`
      : `The cancel in ${coin}`;
}
/** What is known while one step around an order has no answer: about that step, and about the order. */
export const besideWords = (name: string, since: number, undone: readonly string[], went: readonly string[]): string =>
  [`${name} was sent at ${clock(since)} and has no answer yet: we are asking the exchange.`, ...undone, ...before(went)].join(' ');
/** The same words, taken apart again after a reload: a hold keeps nothing else. */
const BESIDE = /^(The .+?) was sent at .+? and has no answer yet: we are asking the exchange\.(.*)$/s;

/** Said while the new stop or target, or taking off the old one, has no answer. */
export const BOTH_MAY_REST = 'Until then the old one may still rest beside the new one.';

/** What became of something that had no answer. `stays`: the order it was to take the place of, which still rests. */
export function became(held: Held, found: Exclude<Found, { is: 'waiting' }>, stays: VenueOrder | null = null): string {
  const says = endOf(held, found);
  if (!stays?.trigger) return says;
  const role = /stop/.test(stays.trigger.role) ? 'stop' : 'target';
  return `${says} The old ${role} at ${shown(stays.trigger.price)} still rests beside it. Cancel that one if only the new one should stay.`;
}

/** The order itself is there, with nothing left to send or to cancel: whoever sent it has nothing to do. */
export const nothingLeft = (held: Held, found: Exclude<Found, { is: 'waiting' }>, stays: VenueOrder | null): boolean =>
  found.is === 'reached' &&
  !!found.order &&
  !found.order.trigger &&
  !didNothing(found.order) &&
  !stays &&
  held.after?.length === 0 &&
  !BESIDE.test(held.words);

function endOf({ market, words, after = [] }: Held, found: Exclude<Found, { is: 'waiting' }>): string {
  const coin = coinOf(market);
  const [, name, said = ''] = BESIDE.exec(words) ?? [];
  const rest = said.replace(` ${BOTH_MAY_REST}`, '');
  if (name) {
    if (found.is === 'refused') return `The exchange turned down ${name.replace(/^T/, 't')}${found.why ? `: ${found.why}` : ''}.${rest}`;
    return `${name} ${found.is === 'never' ? "never reached the exchange, and it can't any more" : 'did reach the exchange'}.${rest}`;
  }
  if (found.is === 'refused')
    return `The exchange turned down what was sent in ${coin}${found.why ? `: ${found.why}` : ''}. Nothing was bought or sold.`;
  if (found.is === 'never') return `What was sent in ${coin} never reached the exchange, and it can't any more. You can send it again.`;
  const { order } = found;
  // What was to follow it never goes out by itself. That is said whatever is known of the order: also when only our service can say it arrived.
  const unsent = after.map((one) => ` ${one}`).join('');
  if (!order) return `What was sent in ${coin} did reach the exchange.${unsent}`;
  if (didNothing(order)) return `Your order did reach the exchange in ${coin}, and the price had moved: nothing was bought or sold.`;
  if (order.trigger)
    return `The ${/stop/.test(order.trigger.role) ? 'stop' : 'target'} in ${coin} at ${shown(order.trigger.price)} did reach the exchange.${unsent}`;
  if ((dec(order.filled) ?? ZERO) === ZERO)
    return `Your order did reach the exchange and rests there: ${shown(order.amount)} ${coin} at ${shown(order.price)}.${unsent}`;
  const at = order.averagePrice ? ` at ${shown(order.averagePrice)}` : '';
  return `Your order did reach the exchange: ${order.side === 'buy' ? 'bought' : 'sold'} ${shown(order.filled)} of ${shown(order.amount)} ${coin}${at}.${unsent}`;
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
