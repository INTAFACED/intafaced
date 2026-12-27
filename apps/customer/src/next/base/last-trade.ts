/**
 * The last finished trade of an account that somebody only looks at, as it stands in the order panel and on the chart: every fill of it, and what was
 * left after fees and funding. The amounts are the service's own sums; here they only become whole cents that come to the sum under them.
 */
import type { Dec, Fill, MarketId, Side, Time } from '../plug.ts';
import type { Before } from '../plug/copy.ts';
import { add, cmp, neg, round, sub } from './dec.ts';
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
  /** The rest of what this account did is still being read, and the funding of its newest trade with it. */
  readonly reading: boolean;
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
    reading: before.older === true && one === before.closed[0],
    count,
    fills: ownParts((before.fills ?? []).filter((f) => f.market === one.market && f.at >= openedAt && f.at <= one.at).reverse(), {
      side: one.side,
      size,
      count,
    }),
  };
}
/** One order can close a trade and open the next. Then its fill belongs to both, and here stands only the part that was in this one. */
function ownParts(fills: readonly Fill[], { side, size, count }: Pick<LastTrade, 'side' | 'size' | 'count'>): readonly Fill[] {
  if (fills.length !== count) return fills;
  const own = [...fills],
    into = side === 'long' ? 'buy' : 'sell',
    cut = (at: number, as: 'buy' | 'sell') => {
      const one = own[at],
        over = sub(
          own.reduce((sum, f) => (f.side === as ? add(sum, f.size) : sum), '0'),
          size,
        );
      if (one?.side === as && cmp(over, '0') > 0 && cmp(over, one.size) < 0) own[at] = { ...one, size: sub(one.size, over) };
    };
  cut(0, into);
  cut(own.length - 1, into === 'buy' ? 'sell' : 'buy');
  return own;
}

/** A trade that is over, and whose beginning isn't among the fills there are: so nobody can say yet what it came to. */
export interface Ended {
  readonly market: MarketId;
  readonly at: Time;
  /** Those that are there, the first one first. */
  readonly fills: readonly Fill[];
  /** What is older is on its way. */
  readonly reading: boolean;
}
/**
 * The newest fill in a future where nothing is open ended a trade. When no finished trade reaches up to it, that trade is the last one all the same, and
 * the finished one before it must not take its place. `open`: where the account held something when it was read.
 */
export function endedOf(
  before: Before | null | undefined,
  { future, open, market }: { future: (id: MarketId) => boolean; open: (id: MarketId) => boolean; market?: MarketId | undefined },
): Ended | null {
  const newest = before?.fills?.find((f) => (market === undefined || f.market === market) && future(f.market) && !open(f.market));
  if (!before?.fills || !newest) return null;
  // Another market's trade may have ended later, and that one is known.
  const since = before.closed.find((x) => x.market === newest.market)?.at ?? -Infinity,
    later = market === undefined && before.closed.some((x) => x.at >= newest.at);
  if (since >= newest.at || later) return null;
  return {
    market: newest.market,
    at: newest.at,
    fills: before.fills.filter((f) => f.market === newest.market && f.at > since).reverse(),
    reading: before.older === true,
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
