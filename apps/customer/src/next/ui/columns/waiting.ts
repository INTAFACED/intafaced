/** The orders that can still open a trade: what a close leaves at the exchange, said on its receipt with the way to cancel it. */
import { waitingSize } from '../../base/waiting-size.ts';
import { useKnown, usePlug } from './kit.tsx';
import { many, priced } from './figure.ts';
import { trades } from './landed.ts';
import { baseOf } from './trail.ts';
import type { Draft, Market, Order, Outcome, Plug, Position, Preview } from '../../plug.ts';

/** An order to buy or sell a coin opens no trade, and neither does a stop or a target. */
const opens = (o: Order): boolean => trades(o.market) && !o.closesOnly && o.role !== 'stop' && o.role !== 'target' && !o.waitsFor;

export interface Waiting {
  /** Nothing but what this press itself sent can open a trade. False too while the orders aren't read: nobody may promise it then. */
  none: boolean;
  /** The press closed the last trade, or the one in their market, and these still wait. Null: there is nothing to say. */
  left: { words: string; name: string; cancel: Extract<Draft, { do: 'cancel' }> } | null;
}
export function useWaiting(draft: Draft, out: Outcome): Waiting {
  const plug = usePlug();
  return waitingAfter(plug, draft, out, useKnown(plug.orders), useKnown(plug.positions), useKnown(plug.markets));
}
/** The same for the desk, which reads the account by itself. Null: that list isn't read. */
export function waitingAfter(
  plug: Plug,
  draft: Draft,
  out: Outcome,
  orders: readonly Order[] | null,
  open: readonly Position[] | null,
  markets: readonly Market[] | null,
): Waiting {
  if (!orders || out.result !== 'accepted') return { none: false, left: null };
  const mine = new Set(out.orders.map((x) => x.toLowerCase())),
    others = orders.filter((o) => opens(o) && !mine.has(o.id.toLowerCase())),
    closes = draft.do === 'close all' || draft.do === 'close',
    // The close cancels these itself and says so. The list only hears of it a moment later.
    taken = (o: Order): boolean =>
      draft.do === 'close all'
        ? !!out.parts?.some((x) => x.market === o.market && x.state === 'done')
        : draft.do === 'close' && draft.orders === 'cancel' && draft.market === o.market,
    // Closing several can leave one open. What waits where another one closed is still said: a close whose answer was lost cancels nothing after it.
    over = (o: Order): boolean =>
      open?.length === 0 ||
      (draft.do === 'close all' && !!open && !!out.parts?.some((x) => x.market === o.market) && !open.some((x) => x.market === o.market)),
    stay = closes ? others.filter((o) => over(o) && !taken(o)) : [],
    [first] = stay;
  if (!first) return { none: others.length === 0, left: null };
  const at = first.trigger ?? first.price,
    coins = [...new Set(stay.map((o) => baseOf(plug, o.market)))],
    only = stay.every((o) => o.market === first.market) ? { market: first.market } : {};
  return {
    none: false,
    left: {
      words:
        stay.length === 1
          ? `Your order to ${first.side} ${many(waitingSize(first), 8)} ${coins[0]}${at ? ` at ${priced(markets?.find((x) => x.id === first.market) ?? null, at)}` : ''} still waits, and can open a new trade.`
          : `${stay.length} orders still wait in ${coins.length > 3 ? `${coins.length} markets` : coins.join(', ').replace(/, ([^,]*)$/, ' and $1')}, and can open new trades.`,
      name: stay.length === 1 ? `Cancel the ${coins[0]} order` : `Cancel these ${stay.length} orders`,
      cancel: { do: 'cancel', orders: stay.map((o) => o.id), ...only },
    },
  };
}

/** What goes with it, on a review. A close says that in its own sentence, for one trade as for several, so nothing repeats it. */
export const takesAway = (v: Pick<Preview, 'removes' | 'closes' | 'effect'> | undefined): string | null =>
  v?.removes?.length && !v.closes && v.effect !== 'closes'
    ? `This removes your ${v.removes.map((one) => (one === 'stop' ? 'stop loss' : 'take profit')).join(' and ')}.`
    : null;
