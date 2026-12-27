/**
 * The last finished trade of an account that somebody only looks at, as it stands in the order panel and on the chart: every fill of it, and what was
 * left after fees and funding. The amounts are the service's own sums; here they only become whole cents that come to the sum under them.
 */
import type { Dec, Fill, MarketId, Side, Time } from '../plug.ts';
import type { Before } from '../plug/copy.ts';
import { add, cmp, neg, round } from './dec.ts';
import { centsTo } from './total.ts';

export interface LastTrade {
  readonly id: string;
  /** The last one of its market. */
  readonly newest: boolean;
  readonly market: MarketId;
  readonly side: Side;
  readonly size: Dec;
  readonly entry: Dec;
  readonly exit: Dec;
  readonly openedAt: Time;
  readonly closedAt: Time;
  /** What was left, in cents. While `funding` is null, before funding, and the words beside it say so. */
  readonly left: Dec;
  readonly made: Dec;
  /** Below zero: it was paid. */
  readonly fees: Dec;
  /** Null: not known to the last hour. Never shown as nothing. */
  readonly funding: Dec | null;
  /** How many fills it had, also those the list no longer holds. */
  readonly count: number;
  /** The first one first. */
  readonly fills: readonly Fill[];
}
/** `market`: only one of this market. `known`: whether this app has the market at all, or its chart could not be opened. `id`: the one they chose. */
export function lastTradeOf(
  before: Before | null | undefined,
  known: (id: MarketId) => boolean,
  market?: MarketId,
  id?: string | null,
): LastTrade | null {
  const all = before?.closed.filter((x) => x.trade && known(x.market) && (market === undefined || x.market === market)),
    one = all?.find((x) => x.id === id) ?? all?.[0];
  if (!before || !one?.trade) return null;
  const { openedAt, size, entry, exit, made, fees, fills: count, funding } = one.trade,
    exact = funding === null ? one.result : add(one.result, funding),
    left = round(exact, 2, 'half-up'),
    [inMade, inFees, inFunding] = centsTo([made, neg(fees), funding ?? '0'], left);
  return {
    id: one.id,
    newest: one === all![0],
    market: one.market,
    side: one.side,
    size,
    entry,
    exit,
    openedAt,
    closedAt: one.at,
    left,
    made: inMade!,
    fees: inFees!,
    funding: funding === null ? null : inFunding!,
    count,
    fills: (before.fills ?? []).filter((f) => f.market === one.market && f.at >= openedAt && f.at <= one.at).reverse(),
  };
}

/** One line of the list: fills one after the other at the same price, in the same minute, are one for whoever reads them. */
export interface FillLine {
  readonly key: string;
  readonly at: Time;
  readonly side: 'buy' | 'sell';
  readonly size: Dec;
  readonly price: Dec;
}
const MINUTE_MS = 60_000;
export function fillLines(fills: readonly Fill[]): FillLine[] {
  const out: FillLine[] = [];
  for (const { id, at, side, size, price } of fills) {
    const last = out.at(-1);
    if (last?.side === side && cmp(last.price, price) === 0 && Math.floor(last.at / MINUTE_MS) === Math.floor(at / MINUTE_MS))
      out[out.length - 1] = { ...last, size: add(last.size, size) };
    else out.push({ key: id, at, side, size, price });
  }
  return out;
}
/** "after fees and funding", or what of it isn't known. */
export const leftWords = ({ funding }: Pick<LastTrade, 'funding'>): string =>
  funding === null ? 'after fees, before funding' : 'after fees and funding';
