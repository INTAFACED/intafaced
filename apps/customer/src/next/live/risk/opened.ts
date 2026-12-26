/**
 * What an order makes that waits in a market where no trade is open, once the price has gone through it. It opens a trade at its own price, and
 * from there that is a trade like any other: its stop and its target close it, and other orders add to it or take from it. Before fees.
 */
import { dec, str, sumOf } from '../../../data/decimal';
import { adds, type HurtAccount } from '../../../features/trade/risk/hurt';
import { fillOf } from '../../../features/trade/screen/futures/pointed-path';
import type { VenueOrder, VenuePosition } from '../../../features/trade/venue-api';
import type { Dec, MarketId, WhatIf } from '../../plug';
import { after } from '../figures';
import { perObject } from '../store';

type There = WhatIf['positions'][number];
/** Where the price stands now, and where it goes. */
interface Way {
  readonly mark: Dec;
  readonly to: Dec;
}
const NONE: readonly VenueOrder[] = [];

interface Waiting {
  /** Those that open the trade, or go on with it. */
  readonly entries: readonly VenueOrder[];
  /** Its stops and targets: each closes nothing before its own order has filled. */
  readonly exits: readonly VenueOrder[];
}
const waitingIn = perObject((account: HurtAccount): ReadonlyMap<MarketId, Waiting> => {
  const by = new Map<MarketId, { entries: VenueOrder[]; exits: VenueOrder[] }>();
  const held = new Set(account.positions.map((one) => one.symbol));
  for (const one of account.orders ?? NONE)
    if (!held.has(one.symbol) && adds(one, account.positions)) {
      const there = by.get(one.symbol) ?? { entries: [], exits: [] };
      there.entries.push(one);
      by.set(one.symbol, there);
    }
  for (const one of account.orders ?? NONE) if (one.waitsForEntry === true) by.get(one.symbol)?.exits.push(one);
  return by;
});
/** The markets where an order waits that would open a trade. */
export const opensIn = (account: HurtAccount): readonly MarketId[] => [...waitingIn(account).keys()];

const idOf = (order: VenueOrder): string | null => order.venueClientOrderId?.toLowerCase() ?? null;
const parentOf = (order: VenueOrder): string | null => order.parentClientOrderId?.toLowerCase() ?? null;

/** Null: nothing fills on this way. `unknown`: something does, and nobody can say what it makes. */
export function opened(account: HurtAccount, market: MarketId, { mark, to }: Way): There | 'unknown' | null {
  const waits = waitingIn(account).get(market);
  const [from, price] = [dec(mark), dec(to)];
  if (!waits || from === null || price === null || from === price) return null;
  const rises = price > from;
  // One that rests a little beyond the price of now fills all the same: that price is an index, and not what somebody pays there.
  const met = waits.entries.flatMap((order) => {
    const fill = fillOf(order, rises);
    return fill && fill.size !== null && (rises ? fill.at <= price : fill.at >= price) ? [{ order, at: fill.at, size: fill.size }] : [];
  });
  if (met.length === 0) return null;
  const at = met.reduce((near, one) => (rises === one.at < near ? one.at : near), met[0]!.at);
  const first = met.filter((one) => one.at === at);
  const { side } = first[0]!.order;
  if (first.some((one) => one.order.side !== side)) return 'unknown';
  // The exchange doesn't always say to which order a stop belongs. It is sure only where there is just one that it can belong to.
  const nameless = waits.entries.filter((one) => idOf(one) === null);
  const only = waits.entries.length === 1 ? waits.entries[0]! : nameless.length === 1 ? nameless[0]! : null;
  if (!only && waits.exits.some((one) => parentOf(one) === null && fillOf(one, rises) !== null)) return 'unknown';
  const owner = (exit: VenueOrder): VenueOrder | undefined => {
    const parent = parentOf(exit);
    return parent === null ? (only ?? undefined) : waits.entries.find((one) => idOf(one) === parent);
  };
  const opening = new Set(first.map((one) => one.order));
  const now: VenuePosition = {
    symbol: market,
    side: side === 'buy' ? 'long' : 'short',
    size: str(sumOf(first.map((one) => one.size))),
    entryPrice: str(at),
    markPrice: str(at),
    unrealisedPnl: '0',
    marginMode: 'cross',
    margin: '0',
    leverageBps: 10_000,
    liquidationPrice: { known: false },
  };
  const then = after(
    now,
    [
      ...waits.entries.filter((one) => !opening.has(one)),
      ...waits.exits.flatMap((exit): VenueOrder[] => {
        const mine = owner(exit);
        if (!mine) return [];
        if (opening.has(mine)) return [{ ...exit, waitsForEntry: false }];
        return [{ ...exit, parentClientOrderId: mine.venueClientOrderId }];
      }),
    ],
    to,
  );
  if (!then) return 'unknown';
  return {
    market,
    opens: true,
    profit: str(then.profit),
    fills: first.length + then.fills,
    met: [...first.map(() => ({ what: side, price: str(at) })), ...then.met],
    ends: then.ends,
    price: then.price,
    toStop: null,
  };
}
