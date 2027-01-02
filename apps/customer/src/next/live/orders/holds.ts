import { dec, ZERO } from '../../../data/decimal';
import { didNothing, FORMER_EXCHANGE, type Found, type Held, type Told, type VenueOrder } from '../../../features/trade/plain';
import { round } from '../../base/dec';
import { LOOK_ON_DESK } from '../../base/where-orders';
import type { Draft, Hold } from '../../plug';
import { isExit } from './guards';
import { rungName, type Step } from './plan';
import { isVenueOrderWorking } from './order-status';
import { clock, coinOf, shown, tradesCoins, type Refusal } from './words';

/**
 * What a draft is about, in the words of the memory both fronts share: only an order can be sent twice by asking again. Selling a coin
 * is one of those: nothing keeps a second sale from selling more, as a position does that is already closed. Margin is one too: asked for
 * again, the same amount goes in twice.
 */
export function doesOf(draft: Draft): Held['does'] {
  if (draft.do === 'close' && tradesCoins(draft.market)) return 'open';
  if (draft.do === 'open' || draft.do === 'ladder' || draft.do === 'flip') return 'open';
  if (draft.do === 'change order' || draft.do === 'move orders' || draft.do === 'margin') return 'open';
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
  return {
    market: held.market,
    since: held.since,
    review: held.review,
    words: wordsOf(held),
    ...(first?.by === 'order' ? { orderId: first.id } : {}),
  };
};

export const heldBack = ({ market, since }: Held): Refusal => ({
  refused: 'next.held',
  words: `Something sent in ${coinOf(market)} at ${clock(since)} has no answer yet. We are asking the exchange. Until it answers, nothing else goes out in ${coinOf(market)}.`,
});

/** Said of the order that was asked for when something before it stopped: true while that is on its way, after a reload and for good. */
export const UNSENT = 'Your order has not been sent.';
export const before = (went: readonly string[]): string[] => (went.length > 0 ? ['This did go through before it:', ...went] : []);
/** A refusal says "that order", so it is kept apart from the one that has no answer. */
export const notBefore = (failed: readonly string[]): string[] =>
  failed.length > 0 ? ["This didn't go through before it:", ...failed] : [];

/** Some of the orders that one press cancels, where the exchange takes only so many at once. */
const cancelOf = (many: number, market: string, other = ''): string =>
  `The cancel of ${many} ${other}${coinOf(market)} order${many === 1 ? '' : 's'}`;
const asksCancel = (step: Step): number => (step.do === 'act' && step.asked ? step.gone.length : 0);
/** Said of the cancels that were still to come: each is a signature of its own, and none of them goes out by itself. */
export function uncancelled(later: readonly Step[], market: string): string[] {
  const many = later.reduce((sum, step) => sum + asksCancel(step), 0);
  return many > 0 ? [`${cancelOf(many, market, 'other ')} wasn't sent.`] : [];
}
/** Said after the name of a cancel of several orders. */
const SOME_GONE = 'did reach the exchange, but not every order was gone when we looked. Check your open orders.';
/** What was cancelled may have filled a moment before. `name`: how that step was called while it had no answer. */
function goneWords(name: string, market: string): string {
  const what = /^The cancel of (.+)$/s.exec(name)?.[1]?.replace(/^y/, 'Y');
  return what && /^\d+ .+ orders$/.test(what)
    ? `${what} no longer wait at the exchange. Each of them was cancelled, or it filled first.`
    : `${what ?? `What was to be cancelled in ${coinOf(market)}`} no longer waits at the exchange. It was cancelled, or it filled first.`;
}

/** One step by a name of its own. `steps`: all of its press. */
export function nameOf(step: Step, market: string, steps: readonly Step[] = []): string {
  if (asksCancel(step) > 0 && steps.filter((one) => asksCancel(one) > 0).length > 1) return cancelOf(asksCancel(step), market);
  const coin = coinOf(market);
  if (step.rung) return rungName(step.rung);
  if (step.moves && step.do !== 'keep')
    return step.do === 'order' ? `The new order to ${step.moves.fresh}` : `The cancel of your order to ${step.moves.name}`;
  if (step.do === 'order') return `The order in ${coin}`;
  if (step.do === 'exit' || step.do === 'move' || step.do === 'keep') {
    const role = step.do === 'move' ? (step.order.trigger?.role ?? '') : step.role;
    return `The new ${/stop/.test(role) ? 'stop loss' : 'take profit'} in ${coin} at ${shown(step.at)}`;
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
/** The same words, taken apart again after a reload: a hold keeps nothing else. An order of a ladder goes by its number in it. */
const BESIDE = /^((?:The|Order \d+ of \d+) .+?) was sent at .+? and has no answer yet: we are asking the exchange\.(.*)$/s;
export const isBeside = (words: string): boolean => BESIDE.test(words);
/** An entry that filled, whose stop or target can't be read back yet. */
export const filledWords = (
  market: string,
  did: { readonly side: 'buy' | 'sell'; readonly filled: string; readonly price: string | null; readonly exits: string },
): string =>
  `${did.side === 'buy' ? 'Bought' : 'Sold'} ${shown(did.filled)} ${coinOf(market)}${did.price ? ` at ${averaged(did.price)}` : ''}. The ${did.exits} ${did.exits.includes(' and the ') ? "aren't" : "isn't"} confirmed yet: we are asking the exchange. Don't send it again.`;
/** Of a ladder, one after its first: those before it were all taken, or it would never have left. */
const LATER = /^Order (\d+) of \d+ /;
/**
 * Whether something of that press is at the exchange for sure, whatever became of the one without an answer. Whoever wants the same again hears that
 * first: a second ladder would place the ones that arrived twice.
 */
export const someArrived = ({ words }: Pick<Held, 'words'>): boolean => BESIDE.test(words) && Number(LATER.exec(words)?.[1] ?? 1) > 1;

/** Said while the new stop or target, or taking off the old one, has no answer. */
export const BOTH_MAY_REST = 'Until then the old one may still rest beside the new one.';

/** The exchange has a word of its own for one that is pending or of which a part filled: the rest of it waits like any other. */
export const stillWaits = ({ status }: Pick<VenueOrder, 'status'>): boolean => isVenueOrderWorking(status);
/** How an order stands whose answer came late (`as-it-stands.ts`). */
export type Stands =
  | { readonly is: 'as answered' | 'not known' }
  | {
      readonly is: 'open' | 'over';
      readonly order: Pick<VenueOrder, 'amount' | 'price' | 'filled' | 'fillUnverified' | 'averagePrice' | 'status' | 'trigger'>;
    }
  /** It is no longer among those that wait. `asked`: the list that says how it ended doesn't have it yet. */
  | { readonly is: 'gone'; readonly asked: boolean };
type Sent = NonNullable<Told['order']>;

const roleOf = ({ role }: { readonly role: string }): 'stop' | 'target' => (/stop/.test(role) ? 'stop' : 'target');
const roleSaid = (of: { readonly role: string }): string => (roleOf(of) === 'stop' ? 'stop loss' : 'take profit');
/** The words for one that ended before all of it filled. */
const ENDED: Readonly<Record<string, string>> = { canceled: 'was cancelled', expired: 'expired', rejected: 'was turned down' };

/** An average is a division, so it can have eighteen decimals. Six figures are one more than any price at the exchange has. */
function averaged(price: string): string {
  const [whole = '0', fraction = ''] = price.split('.');
  const places = /[1-9]/.test(whole) ? Math.max(0, 6 - whole.length) : fraction.search(/[1-9]|$/) + 6;
  return shown(round(price, places, 'half-up'));
}

/** What is known of an order that did reach the exchange, as it stands. */
export function orderWords(market: string, sent: Pick<Sent, 'side' | 'amount' | 'price' | 'trigger'>, stands: Stands): string {
  const coin = coinOf(market);
  const ended = stands.is === 'over' ? (ENDED[stands.order.status] ?? null) : null;
  const checked = 'How it stands now is being checked.';
  if (sent.trigger?.enters && (stands.is !== 'over' || (!stands.order.fillUnverified && (dec(stands.order.filled) ?? ZERO) === ZERO))) {
    const says = `Your order to ${sent.side} ${shown(sent.amount)} ${coin} once the price ${sent.side === 'buy' ? 'rises' : 'falls'} to ${shown(sent.trigger.price)} did reach the exchange`;
    if (stands.is === 'over') return `${says}, and ${ended ?? 'is over'} since. Nothing was ${sent.side === 'buy' ? 'bought' : 'sold'}.`;
    if (stands.is === 'gone') return `${says}. It no longer waits there.${stands.asked ? ' How it ended is being checked.' : ''}`;
    return stands.is === 'not known' ? `${says}. ${checked}` : `${says} and waits there.`;
  }
  if (sent.trigger && !sent.trigger.enters) {
    const says = `The ${roleSaid(sent.trigger)} in ${coin} at ${shown(sent.trigger.price)} did reach the exchange`;
    if (stands.is === 'open') return `${says} and stands there.`;
    if (stands.is === 'over') return `${says}, and ${ended ?? 'has gone off'} since.`;
    return `${says}.${stands.is === 'gone' ? ' It no longer stands there.' : stands.is === 'not known' ? ` ${checked}` : ''}`;
  }
  const lead = 'Your order did reach the exchange';
  if (stands.is === 'open' || stands.is === 'over') {
    if (stands.order.fillUnverified) {
      const state = stands.is === 'open' ? 'still waits there' : (ended ?? 'is over');
      return `${lead} and ${state}. How much of it was filled isn't known yet.`;
    }
    const { amount, price, averagePrice, filled } = stands.order;
    const what = `${shown(amount)} ${coin} at ${shown(price)}`;
    const did = sent.side === 'buy' ? 'bought' : 'sold';
    if ((dec(filled) ?? ZERO) === ZERO)
      return stands.is === 'open' ? `${lead} and rests there: ${what}.` : `${lead} and ${ended ?? 'is over'}: ${what}. Nothing was ${did}.`;
    const part = dec(filled) !== dec(amount);
    const rest = !part ? '' : stands.is === 'open' ? ' The rest still waits there.' : ended ? ` The rest ${ended}.` : '';
    return `${lead}: ${did} ${shown(filled)} of ${shown(amount)} ${coin}${averagePrice ? ` at ${averaged(averagePrice)}` : ''}.${rest}`;
  }
  const says = `${lead}: ${shown(sent.amount)} ${coin} at ${shown(sent.price)}.`;
  return stands.is === 'gone'
    ? `${says} It no longer waits there.${stands.asked ? ' How it ended is being checked.' : ''}`
    : `${says} ${checked}`;
}

/**
 * What became of something that had no answer. `stays`: the order it was to take the place of, which still rests. `lacks`: what isn't there of the stop and
 * the target that were signed with it, each as a sentence.
 */
export function became(
  held: Held,
  found: Exclude<Found, { is: 'waiting' }>,
  stays: VenueOrder | null = null,
  lacks: readonly string[] = [],
): Pick<Told, 'words' | 'order' | 'beside'> {
  const says = endOf(held, found, lacks);
  const order = found.is === 'reached' ? found.order : null;
  const id = order?.venueClientOrderId ?? order?.venueOrderId;
  const { after = [] } = held;
  // one that is over already is told for good, and of a single step around an order only that step is told
  const waits = order && stillWaits(order) && id && !BESIDE.test(held.words);
  const { side, amount, price, trigger } = order ?? {};
  const kept: Pick<Told, 'order'> =
    waits && side && amount && price
      ? {
          order: {
            id,
            side,
            amount,
            price,
            ...(trigger ? { trigger: triggerOf({ trigger, reduceOnly: order.reduceOnly }) } : {}),
            unsent: [...lacks, ...after].join(' '),
          },
        }
      : {};
  const old = stays?.venueClientOrderId ?? stays?.venueOrderId;
  if (!stays?.trigger || !old) return { words: says, ...kept };
  const words = `The old ${roleSaid(stays.trigger)} at ${shown(stays.trigger.price)} is still open too. Cancel it if only the new one should stay.`;
  return { words: `${says} ${words}`, ...kept, beside: { id: old, words } };
}

const triggerOf = ({ trigger, reduceOnly }: { readonly trigger: NonNullable<VenueOrder['trigger']>; readonly reduceOnly: boolean }) => ({
  role: trigger.role,
  price: trigger.price,
  ...(reduceOnly ? {} : { enters: true as const }),
});

/** The order itself is there, with nothing left to send or to cancel: whoever sent it has nothing to do. */
export const nothingLeft = (held: Held, found: Exclude<Found, { is: 'waiting' }>, stays: VenueOrder | null): boolean =>
  found.is === 'reached' &&
  !!found.order &&
  !isExit(found.order) &&
  !didNothing(found.order) &&
  !stays &&
  held.after?.length === 0 &&
  !BESIDE.test(held.words);

function endOf(
  { market, does, since, words, sent, after = [] }: Held,
  found: Exclude<Found, { is: 'waiting' }>,
  lacks: readonly string[],
): string {
  const coin = coinOf(market);
  const [, name, said = ''] = BESIDE.exec(words) ?? [];
  const rest = said.replace(` ${BOTH_MAY_REST}`, '');
  if (name) {
    if (found.is === 'refused')
      return `The exchange turned down ${name.replace(/^[TO]/, (one) => one.toLowerCase())}${found.why ? `: ${found.why}` : ''}.${rest}`;
    // One of a ladder that arrived may be over already. What is there is never said to wait, and nothing is said to be bought.
    if (found.is === 'reached' && !name.startsWith('The') && didNothing(found.order))
      return `${name} did reach the exchange and is over since: nothing of it was bought or sold.${rest}`;
    // A cancel that never arrived looks just like this once its order has filled. Whoever believes it was cancelled places another one, and holds both.
    if (found.is === 'reached' && found.gone && name.startsWith('The cancel')) return `${goneWords(name, market)}${rest}`;
    if (found.is === 'reached' && found.some) return `${name} ${SOME_GONE}${rest}`;
    // An order that is there without its stop is never told as one that simply arrived.
    if (found.is === 'reached') return `${[`${name} did reach the exchange.`, ...lacks].join(' ')}${rest}`;
    if (found.is === 'elsewhere') return `${name} ${FORMER_EXCHANGE}${rest}`;
    return `${name} never reached the exchange, and it can't any more.${rest}`;
  }
  if (found.is === 'refused')
    return `The exchange turned down what was sent in ${coin}${found.why ? `: ${found.why}` : ''}. Nothing was bought or sold.`;
  if (found.is === 'elsewhere') return `What was sent in ${coin} ${FORMER_EXCHANGE}`;
  if (found.is === 'never' && does === 'other' && sent.length === 1 && sent[0]?.by === 'gone')
    return `Your cancellation in ${coin} at ${clock(since)} never reached the exchange. ${LOOK_ON_DESK}`;
  // A lost order is no longer told once one like it was taken. Of a change nobody can tell that, so it says which one it was.
  if (found.is === 'never')
    return does === 'other'
      ? `Your change in ${coin} at ${clock(since)} never reached the exchange. Check the current settings before making another change.`
      : `What was sent in ${coin} never reached the exchange, and it can't any more. You can send it again.`;
  const { order } = found;
  // What was to follow it never goes out by itself. That is said whatever is known of the order: also when only our service can say it arrived.
  const unsent = [...lacks, ...after].map((one) => ` ${one}`).join('');
  // A cancel that never arrived looks just like this once its order has filled, so it is told by what is known: that nothing waits any more.
  if (!order && found.gone)
    return `What you cancelled in ${coin} no longer waits at the exchange. It was cancelled, or it filled first.${unsent}`;
  if (!order && found.some) return `What you cancelled in ${coin} ${SOME_GONE}${unsent}`;
  if (!order) return `What was sent in ${coin} did reach the exchange.${unsent}`;
  // One that may wait doesn't end because the price moved: it was cancelled, such as by the press itself when the exchange turned its stop down.
  if (didNothing(order) && !(order.status === 'canceled' && order.timeInForce !== 'IOC'))
    return `Your order did reach the exchange in ${coin}, and the price had moved: nothing was bought or sold.`;
  const trigger = order.trigger ? triggerOf({ trigger: order.trigger, reduceOnly: order.reduceOnly }) : undefined;
  const stands: Stands = trigger && !trigger.enters ? { is: 'as answered' } : { is: stillWaits(order) ? 'open' : 'over', order };
  return `${orderWords(market, { ...order, trigger }, stands)}${unsent}`;
}

/** Words that were kept before an average had six figures still hold all its decimals. */
const shorter = (words: string): string =>
  words.replace(/ at ([\d,]+\.\d{7,})/g, (_, price: string) => ` at ${averaged(price.replace(/,/g, ''))}`);
/** The same, also for what today's desk found out: it keeps no words. One from before its order was kept can't be looked up, so it never says "rests". */
export const toldWords = ({ market, since, words, reached, order }: Told): string =>
  shorter(order ? words : words.replace(/^(Your order did reach the exchange) and rests there:/, '$1:')) ||
  (reached
    ? `What was sent in ${coinOf(market)} at ${clock(since)} did reach the exchange.`
    : `What was sent in ${coinOf(market)} at ${clock(since)} bought and sold nothing.`);

export const arrived = (told: Told): Refusal => ({
  refused: 'next.arrived',
  words: `${toldWords(told)} Nothing was sent now. If you want another one, review it again.`,
});
