import { add, compare, dec, decOrNull, ratio, str, sub, sumOf, ZERO } from '../../data/decimal';
import { exitsOf, type HurtAccount } from '../../features/trade/risk/hurt';
import type { Account, Known, MarketId, Short, WhatIf } from '../plug';
import { account, atRisk, heldPositions, leaveBps, openOrders, orNull, positions, soFars } from './account';
import { standsAt, standsWith, type Standing } from './figures';
import { wholeAt } from './orders/so-far';
import { marginOnTheWay } from './risk/margin';
import { derive, type Get } from './store';

const valueOf = <T>(one: Known<T>): T | null => (one.is === 'known' || one.is === 'old' ? one.value : null);
export const standing = (): Short => {
  const now: Account | null = valueOf(account.read());
  return { equity: now?.equity ?? null, free: now?.free ?? null, marginUsed: now?.marginUsed ?? null };
};

type Row = Standing & { readonly market: MarketId; readonly mark: string; readonly profit: string };

/** The same positions once a draft has gone through, as its review shows them. */
export interface After {
  readonly account: HurtAccount;
  readonly sums: Short;
}
const rowsOf = ({ account: own }: After): Row[] =>
  own.positions.map((one) => ({
    market: one.symbol,
    side: one.side,
    size: one.size,
    entry: one.entryPrice,
    mark: one.markPrice,
    profit: one.unrealisedPnl,
    liquidation: one.liquidationPrice.known ? one.liquidationPrice.value : null,
    stop: null,
    target: null,
    guards: exitsOf(one, own).flatMap((exit) =>
      exit.worth === 'server'
        ? []
        : [{ orderId: '', kind: exit.by, trigger: exit.price, covers: exit.size, state: 'armed', rests: 'exchange' } as const],
    ),
  }));

const read: Get = (one) => one.read();
/** The same answer as long as nothing in it changed: a line asks for many moves of one account. */
const risked = derive(atRisk);

/**
 * The open positions at other prices, each up to where it ends, with the orders that fill on the way. Whether they are closed by force is
 * worked out for all that share a margin together: each one's own liquidation price only holds while nothing else moves.
 */
export function whatIf(prices: Readonly<Record<MarketId, string>>, after: After | null = null): WhatIf {
  const held: readonly Row[] = after ? rowsOf(after) : (valueOf(positions.read()) ?? []);
  const now = after?.sums ?? standing();
  const sums = valueOf(soFars.read());
  const own = after?.account ?? { positions: orNull(heldPositions(read)), orders: orNull(openOrders(read)) };
  const risk = after?.account ?? orNull(risked.read());
  const margins = risk && marginOnTheWay(risk, prices);
  const then = held.map((one) => {
    const margin = margins?.get(one.market);
    const gone = margin?.is === 'runs out';
    // Where the margin runs out every price stops there, also that of a trade whose own market never moved.
    const asked = gone ? margin.at.get(one.market) : prices[one.market];
    const held = own.positions?.find((x) => x.symbol === one.market);
    // What all of them together say goes before the price at which this one alone would be closed.
    const judged = margin !== undefined && margin.is !== 'unknown';
    const position = held && judged ? { ...held, liquidationPrice: { known: false } as const } : held;
    const met = asked === undefined || !position ? null : standsWith(position, own.orders ?? [], asked);
    const stood =
      asked === undefined
        ? { price: one.mark, profit: dec(one.profit) ?? ZERO, ends: null, parted: false }
        : (met ?? standsAt(judged ? { ...one, liquidation: null } : one, asked));
    const there = gone && stood.ends === null ? { ...stood, ends: 'liquidation' as const } : stood;
    const sum = sums?.get(one.market);
    const bps = leaveBps(read, one.market);
    // A sum that was counted for another size or entry is another trade's, and one that leaves at several prices has no one price.
    const same = sum && compare(dec(sum.size)!, dec(one.size)!) === 0 && compare(dec(sum.entry)!, dec(one.entry)!) === 0;
    const whole =
      same && bps !== null && !there.parted
        ? wholeAt({ side: one.side, size: one.size, entryPrice: one.entry }, sum, there.price, bps)
        : null;
    const stop = there.ends === null ? nearestStop(one) : null;
    const gap = stop === null ? null : ratio(distance(there.price, stop), dec(there.price) ?? ZERO);
    return { market: one.market, there, whole, toStop: decOrNull(gap), met };
  });
  const openProfit = sumOf(then.map((row) => row.there.profit));
  const change = sub(openProfit, sumOf(held.map((one) => dec(one.profit) ?? ZERO)));
  const all = [...new Set(margins?.values() ?? [])];
  const kept = all.flatMap((one) => (one.is === 'runs out' ? [one.kept] : []));
  const unsure = margins ? all.some(({ is }) => is === 'unknown') : change < ZERO;
  const [equity, free] = [now.equity, now.free].map((one) => {
    const was = dec(one);
    return was === null ? null : add(was, change);
  }) as [bigint | null, bigint | null];
  return {
    equity: decOrNull(equity),
    change: str(change),
    ...(unsure ? { unsure } : {}),
    ...(kept.length > 0
      ? { worst: kept.some((one) => one === null) ? null : str(sub(change, sumOf(kept.flatMap((one) => one ?? [])))) }
      : {}),
    free: free === null ? null : str(free < ZERO ? ZERO : free),
    openProfit: str(openProfit),
    positions: then.map(({ market, there, whole, toStop, met }) => ({
      market,
      profit: str(there.profit),
      ...(whole === null ? {} : { whole: str(whole) }),
      ...(met ? { fills: met.fills, met: met.met } : {}),
      ends: there.ends,
      price: there.price,
      toStop,
    })),
  };
}

const distance = (a: string, b: string): bigint => {
  const gap = sub(dec(a) ?? ZERO, dec(b) ?? ZERO);
  return gap < ZERO ? -gap : gap;
};
/** The stop that is met first. */
function nearestStop(one: Row): string | null {
  const stops = one.guards
    ? one.guards.filter((x) => x.kind === 'stop' && x.state === 'armed').map((x) => x.trigger)
    : [one.stop?.trigger ?? ''];
  const [first] = stops.filter(Boolean).sort((a, b) => compare(dec(a)!, dec(b)!) * (one.side === 'long' ? -1 : 1));
  return first ?? null;
}
