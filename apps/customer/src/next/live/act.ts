import { add, compare, dec, decOrNull, ratio, str, sub, sumOf, times, ZERO } from '../../data/decimal';
import { wholeOnTheWay } from '../../features/trade/screen/futures/pointed-path';
import { exitsOf } from '../../features/trade/risk/hurt';
import type { VenueOrder, VenuePosition } from '../../features/trade/venue-api';
import type { Known, MarketId, Short, WhatIf } from '../plug';
import { account, heldPositions, leaveBps, openOrders, orNull, positions, risked, soFars, summary } from './account';
import { opensWith, standsAt, standsWith, type Standing } from './figures';
import { behindMarket, liesApart, setAside } from './orders/aside';
import { wholeAt, type SoFar } from './orders/so-far';
import { marginOnTheWay, opensIn, type MarginThen, type Risked } from './risk/margin';
import { venueStatus } from './services';
import { derive, perObject, type Get } from './store';

const read: Get = (one) => one.read();
const valueOf = <T>(one: Known<T>): T | null => (one.is === 'known' || one.is === 'old' ? one.value : null);
const NOTHING: Short = { equity: null, free: null, marginUsed: null };
/** The account in front of this market, or of several: where money lies apart those have no one figure. What orders that wait keep is set aside too, and it stands in none of the account's own figures. */
export function standing(market: MarketId | null): Short {
  const [now, orders, open, { up }] = [valueOf(account.read()), orNull(openOrders(read)), orNull(heldPositions(read)), venueStatus.read()];
  const all = orNull(summary(read));
  if (all && market === null && liesApart(all)) return NOTHING;
  const own = all && behindMarket(all, market ?? '');
  const apart = own?.part !== undefined;
  return {
    equity: (apart ? own.equity : now?.equity) ?? null,
    free: (apart ? own.free : now?.free) ?? null,
    marginUsed: orders && open && up ? setAside({ summary: own, orders, positions: open, status: up }) : null,
    ...(apart ? { apart } : {}),
  };
}
type Sums = Pick<Short, 'equity' | 'free'>;
/** The whole account. Where each list of markets has money of its own, a price that moves changes one of them, and nobody says how much is free then in all. */
function sumsOf(get: Get): Sums {
  const now = valueOf(get(account));
  return now?.together ? { equity: now.together.equity, free: null } : { equity: now?.equity ?? null, free: now?.free ?? null };
}

type Row = Standing & { readonly market: MarketId; readonly mark: string; readonly profit: string };

/** The same positions once a draft has gone through, as its review shows them. */
export interface After {
  readonly account: Risked;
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

const positionsBySymbol = perObject<readonly VenuePosition[], ReadonlyMap<MarketId, VenuePosition>>((list) => {
  const by = new Map<MarketId, VenuePosition>();
  for (const x of list) if (!by.has(x.symbol)) by.set(x.symbol, x);
  return by;
});

/** What an account is made of, in one piece. A class, so that nobody looks through it for what changed: each part was looked through already. */
class Ground {
  readonly ownByMarket: ReadonlyMap<MarketId, VenuePosition> | null;
  constructor(
    readonly held: readonly Row[],
    readonly sums: Sums,
    readonly soFars: ReadonlyMap<MarketId, SoFar> | null,
    readonly own: { readonly positions: readonly VenuePosition[] | null; readonly orders: readonly VenueOrder[] | null },
    readonly risk: Risked | null,
    readonly bps: ReadonlyMap<MarketId, { close: bigint | null; resting: bigint | null }>,
  ) {
    this.ownByMarket = own.positions ? positionsBySymbol(own.positions) : null;
  }
}
/** The account as it stands. One look at everything for each move: a line asks for some sixty moves of one account. */
const ground = derive((get) => {
  const held = valueOf(get(positions)) ?? [];
  return new Ground(
    held,
    sumsOf(get),
    valueOf(get(soFars)),
    { positions: orNull(heldPositions(get)), orders: orNull(openOrders(get)) },
    orNull(get(risked)),
    new Map(held.map((one) => [one.market, { close: leaveBps(get, one.market), resting: leaveBps(get, one.market, true) }])),
  );
});
/** The same once a draft has gone through. */
function groundAfter(after: After): Ground {
  const held = rowsOf(after);
  return new Ground(
    held,
    after.sums,
    valueOf(soFars.read()),
    after.account,
    after.account,
    new Map(held.map((one) => [one.market, { close: leaveBps(read, one.market), resting: leaveBps(read, one.market, true) }])),
  );
}

/**
 * The exchange says to the last digit what a position makes now, and its entry only rounded: $30 on a large one. What it makes at another price
 * is counted from that entry, so this comes on top, and what a move adds is the move alone.
 */
function roundedOff({ side, size, entry, mark, profit }: Row): bigint {
  const all = dec(size) ?? ZERO;
  return sub(dec(profit) ?? ZERO, times(sub(dec(mark) ?? ZERO, dec(entry) ?? ZERO), side === 'long' ? all : -all));
}
/**
 * The open positions at other prices, each up to where it ends, with the orders that fill on the way. Whether they are closed by force is
 * worked out for all that share a margin together: each one's own liquidation price only holds while nothing else moves.
 */
export function whatIf(prices: Readonly<Record<MarketId, string>>, after: After | null = null): WhatIf {
  const { held, sums: now, soFars: sums, own, ownByMarket, risk, bps: rates } = after ? groundAfter(after) : ground.read();
  const margins = risk && marginOnTheWay(risk, prices);
  const then = held.map((one) => {
    const margin = margins?.get(one.market);
    const gone = margin?.is === 'runs out';
    // Where the margin runs out every price stops there, also that of a trade whose own market never moved.
    const asked = gone ? margin.at.get(one.market) : prices[one.market];
    const heldPosition = ownByMarket?.get(one.market);
    // What all of them together say goes before the price at which this one alone would be closed.
    const judged = margin !== undefined && margin.is !== 'unknown';
    const position = heldPosition && judged ? { ...heldPosition, liquidationPrice: { known: false } as const } : heldPosition;
    const still = asked === undefined || compare(dec(asked) ?? ZERO, dec(one.mark) ?? ZERO) === 0;
    const met = still || !position ? null : standsWith(position, own.orders ?? [], asked);
    const counted = still ? null : (met ?? standsAt(judged ? { ...one, liquidation: null } : one, asked));
    const stood = counted
      ? { ...counted, profit: add(counted.profit, roundedOff(one)) }
      : { price: one.mark, profit: dec(one.profit) ?? ZERO, ends: null, parted: false };
    const there = gone && stood.ends === null ? { ...stood, ends: 'liquidation' as const } : stood;
    const sum = sums?.get(one.market);
    const bps = rates.get(one.market)?.close ?? null;
    // A sum that was counted for another size or entry is another trade's, and one that leaves at several prices has no one price.
    const same = sum && compare(dec(sum.size)!, dec(one.size)!) === 0 && compare(dec(sum.entry)!, dec(one.entry)!) === 0;
    let whole: bigint | null = null;
    if (same && bps !== null) {
      if (!there.parted) whole = wholeAt({ side: one.side, size: one.size, entryPrice: one.entry }, sum, there.price, bps);
      else if (position && own.orders) {
        // Keep the price-only projection above. The whole trade also pays for each execution on the way.
        const maker = rates.get(one.market)?.resting ?? null;
        if (maker !== null || !met) {
          const path = wholeOnTheWay({
            position,
            mark: position.markPrice,
            to: there.price,
            orders: own.orders,
            basis: { ok: true, openingFees: ZERO, closeFeeBps: bps, restingFeeBps: maker ?? bps, trade: null },
          });
          const net = dec(path.net);
          if (net !== null && path.met.length) whole = add(dec(sum.net)!, net);
        }
      }
    }
    const stop = there.ends === null ? nearestStop(one) : null;
    const gap = stop === null ? null : ratio(distance(there.price, stop), dec(there.price) ?? ZERO);
    return { market: one.market, there, whole, toStop: decOrNull(gap), met };
  });
  const fresh: MarginThen[] = [];
  const opened = (risk ? opensIn(risk, prices) : []).flatMap(({ symbol, mark, to, margin }) => {
    const one = opensWith(symbol, own.orders ?? [], mark, to);
    if (!one || one.profit === null || !margin) return one ?? [];
    fresh.push(margin);
    const ends = 'liquidation' as const;
    return margin.is === 'runs out' ? { ...one, met: [...one.met, { what: ends, price: to }], ends } : one;
  });
  const openProfit = sumOf([...then.map((row) => row.there.profit), ...opened.map((one) => dec(one.profit) ?? ZERO)]);
  const change = sub(openProfit, sumOf(held.map((one) => dec(one.profit) ?? ZERO)));
  const all = [...new Set(margins?.values() ?? []), ...fresh];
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
    ...(opened.length > 0 ? { opened } : {}),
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
