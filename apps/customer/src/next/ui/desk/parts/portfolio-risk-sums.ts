/**
 * What all open trades put at risk together, for the desk's Exposure box. Nothing is guessed: what one trade costs, whether its stop holds and what a move
 * does come from the engine (`dangers`, `stopRisk`, `whatIf`). Here they are only added up, and what can't be counted is named. An incomplete sum stays unknown.
 */
import { coverOf } from '../../../base/cover.ts';
import { abs, add, cmp, div, mul, neg, sub } from '../../../base/dec.ts';
import { waitingSize } from '../../../base/distance.ts';
import { stopRisk } from '../../../base/held.ts';
import { coinIn, entry, forced, guarding, movesOf, resting, withWaits } from '../../../base/if-moved.ts';
import { liquidationOf } from '../../../base/liquidation.ts';
import type { Account, Danger, Dec, Known, Market, MarketId, Order, Owned, Plug, Position, Quote } from '../../../plug';

const listOf = (market: MarketId): string => (market.includes(':') ? market.slice(0, market.indexOf(':')) : '');
/** An amount of this trade in dollars. Null: it counts in another coin, and at what rate isn't known here. */
export function inDollars(p: Pick<Position, 'market' | 'dollar'>, amount: Dec, a: Account | null): Dec | null {
  if (p.dollar === undefined) return amount;
  const rate = a?.together?.lists.find((one) => one.list === listOf(p.market))?.rate ?? null;
  return rate === null ? null : mul(amount, rate, 'half-up');
}

export type Guarded =
  /** Its stops close all of it before the liquidation. */
  | 'held'
  /** Some of it, or all, can go without a stop. */
  | 'bare'
  /** A stop stands, and nobody can promise that it closes the trade. */
  | 'unsure'
  /** Nobody may say either. */
  | 'unread';
export interface Row {
  readonly p: Position;
  readonly risk: ReturnType<typeof stopRisk>;
  readonly guarded: Guarded;
  /** What of its value no stop covers, in its own dollars. Null: `held`, or not known. */
  readonly bare: Dec | null;
  /** What it does from now where it ends: at its stops, or in the engine's own case for a trade without. Below zero is a loss. Null: not known. */
  readonly ahead: Dec | null;
  /** How far the price goes until then, with its sign. */
  readonly move: Dec | null;
  /** How far it is from its first stop, without a sign. */
  readonly toStop: Dec | null;
}
const GUARDED: Record<Row['risk']['is'], Guarded> = {
  whole: 'held',
  none: 'bare',
  late: 'bare',
  part: 'bare',
  fired: 'bare',
  unsafe: 'unsure',
  unread: 'unread',
};
const ownDanger = /^(?:no stop|late stop|stop fired)$/;

export function rowOf(p: Position, dangers: Known<readonly Danger[]>): Row {
  const risk = stopRisk(p, dangers),
    // Until the risk reader has answered, a stop that stands there isn't one that holds.
    guarded = risk.is === 'whole' && dangers.is !== 'known' ? 'unread' : GUARDED[risk.is],
    cover = coverOf(p),
    at = 'at' in cover ? cover.at : null,
    priced = cmp(p.mark, '0') > 0,
    away = at === null || !priced ? null : div(sub(at, p.mark), p.mark, 'half-up');
  const case_ =
    dangers.is === 'known' && guarded !== 'held' && guarded !== 'unread'
      ? dangers.value.find((d) => !d.draft && d.market === p.market && ownDanger.test(d.kind))
      : undefined;
  return {
    p,
    risk,
    guarded,
    bare:
      risk.is === 'part'
        ? mul(risk.bare, p.mark, 'ceil')
        : risk.is === 'fired' && p.fired
          ? mul(p.fired.left, p.mark, 'ceil')
          : guarded === 'bare'
            ? abs(p.value)
            : null,
    ahead: risk.is === 'whole' ? (risk.ahead ?? null) : case_?.cost != null ? neg(case_.cost) : null,
    move: risk.is === 'whole' ? away : (case_?.move ?? null),
    toStop: away && abs(away),
  };
}

/** What is lost for sure without a stop comes first, then what is nearest to being closed by force. A price that isn't known stands before one that is ruled out. */
export function byDanger(a: Row, b: Row): number {
  const first = (r: Row): number => (r.p.guards?.some((g) => g.kind === 'stop' && g.state === 'lost') || r.risk.is === 'fired' ? 0 : 1);
  const kind = (r: Row): number => (r.p.room !== null ? 0 : liquidationOf(r.p).is === 'none' ? 2 : 1);
  return (
    first(a) - first(b) ||
    kind(a) - kind(b) ||
    (a.p.room !== null && b.p.room !== null ? cmp(a.p.room, b.p.room) : 0) ||
    cmp(abs(b.p.value), abs(a.p.value)) ||
    (a.p.market < b.p.market ? -1 : 1)
  );
}

export interface Sums {
  readonly long: Dec | null;
  readonly short: Dec | null;
  readonly gross: Dec | null;
  /** Long less short: below zero the whole is short. */
  readonly net: Dec | null;
  /** Trades that count in a dollar of which the rate isn't known: they are in no sum here. */
  readonly apart: readonly Position[];
  readonly bare: { readonly count: number; readonly value: Dec | null };
  readonly unsure: number;
  readonly unread: number;
  /** What all trades with a whole stop do from now if each fills at it. Null: one of them isn't known. `count`: how many there are. */
  readonly atStops: { readonly count: number; readonly ahead: Dec | null };
  /** The one nearest to its liquidation. */
  readonly nearest: Position | null;
  /** How many have a liquidation price or a distance that couldn't be read. */
  readonly blind: number;
}
export function sumsOf(rows: readonly Row[], a: Account | null): Sums {
  let [long, short, bare, ahead]: [Dec, Dec, Dec | null, Dec | null] = ['0', '0', '0', '0'];
  let nearest: Position | null = null;
  const apart: Position[] = [];
  const count = { held: 0, bare: 0, unsure: 0, unread: 0 };
  let blind = 0;
  for (const r of rows) {
    const { p } = r;
    count[r.guarded] += 1;
    if (p.room === null) blind += liquidationOf(p).is === 'none' ? 0 : 1;
    else if (nearest === null || cmp(p.room, nearest.room!) < 0) nearest = p;
    const value = inDollars(p, abs(p.value), a);
    if (value === null) {
      apart.push(p);
      if (r.guarded === 'bare') bare = null;
      if (r.guarded === 'held') ahead = null;
      continue;
    }
    if (p.side === 'long') long = add(long, value);
    else short = add(short, value);
    if (bare !== null && r.bare !== null) bare = add(bare, inDollars(p, r.bare, a)!);
    if (r.guarded === 'held') ahead = ahead === null || r.ahead === null ? null : add(ahead, inDollars(p, r.ahead, a)!);
  }
  return {
    long: apart.length ? null : long,
    short: apart.length ? null : short,
    gross: apart.length ? null : add(long, short),
    net: apart.length ? null : sub(long, short),
    apart,
    bare: { count: count.bare, value: bare },
    unsure: count.unsure,
    unread: count.unread,
    atStops: { count: count.held, ahead },
    nearest,
    blind,
  };
}

/** Orders that would open a trade in futures or add to one. `value`: what they are worth at their own prices. Null: one has no price, or counts in another dollar. */
export function waitingIn(orders: readonly Order[], markets: ReadonlyMap<MarketId, Market>): { count: number; value: Dec | null } {
  let [count, value]: [number, Dec | null] = [0, '0'];
  for (const o of orders) {
    const m = markets.get(o.market),
      left = waitingSize(o);
    if (!entry(o) || m?.kind === 'spot' || cmp(left, '0') <= 0) continue;
    count += 1;
    const at = o.price ?? o.trigger;
    value = value === null || at === null || m?.quote !== 'USDC' ? null : add(value, mul(left, at, 'half-up'));
  }
  return { count, value };
}

export interface Stress {
  readonly move: Dec;
  /** What everything together makes or loses from now, before fees. Null: not known. */
  readonly change: Dec | null;
  /** Some of it is closed by force there, and the exchange may keep what was left behind it: `change` counts that. */
  readonly worst: boolean;
  /** "SOL, and more can’t be ruled out". Empty: nobody is closed by force, and that is sure. */
  readonly forced: string;
  /** Waiting orders that would open a trade on the way, and nobody can say what it makes. */
  readonly uncounted: number;
}
export interface Ground {
  readonly positions: readonly Position[];
  readonly orders: readonly Order[];
  readonly owned: readonly Owned[];
  readonly markets: ReadonlyMap<MarketId, Market>;
  readonly quotes: Readonly<Record<MarketId, Quote>>;
}
/** Every price at once, by the one sum behind "what if everything falls 10%": the trades, the coins in the trading account and the orders that fill on the way. */
export function stressOf(
  whatIf: Plug['whatIf'],
  { positions, orders, owned, markets, quotes }: Ground,
  moves: readonly Dec[],
  named: (market: MarketId) => string,
): Stress[] {
  const markOf = (market: MarketId): Dec | null => quotes[market]?.mark ?? null;
  const held = new Set(positions.map((p) => p.market));
  const opening = [...new Set(orders.filter(entry).map((o) => o.market))]
    .filter((market) => !held.has(market) && markets.get(market)?.kind !== 'spot')
    .map((market) => ({ market, mark: markOf(market) }));
  const coins = withWaits(
    owned.map((o) => ({ asset: o.asset, amount: o.size, price: null, value: o.value, where: 'trading' as const })),
    resting(orders),
    guarding(owned),
    (market) => coinIn(markets.get(market)),
    markOf,
  );
  const at = movesOf(whatIf, positions, coins, opening);
  return moves.map((move) => {
    const then = at(move),
      gone = [...then.ends, ...then.opened].filter((one) => one.ends === 'liquidation').map((one) => named(one.market));
    return {
      move,
      change: then.worst === undefined ? then.change : then.worst,
      worst: then.worst !== undefined,
      forced: forced([...new Set(gone)], then.unsure),
      uncounted: then.opened.filter((one) => one.profit === null).length,
    };
  });
}
