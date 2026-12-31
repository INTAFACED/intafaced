/**
 * Whether the money behind open trades holds all the way to other prices. Trades that share a margin are one sum: two longs that each survive a
 * fall alone can be closed by force together. A trade with a margin of its own is a sum by itself. Every price goes its way at the same time,
 * each stop, target and waiting order fills at its own price, and what the exchange wants kept follows each market's own steps.
 */
import { add, dec, ratio, SCALE, str, sub, times, ZERO, type Scaled } from '../../../data/decimal';
import { nearestStep, priceStepOf } from '../../../features/trade/plain';
import {
  adds,
  exitsOf,
  isLive,
  ownLiquidation,
  poolOf,
  poolsOf,
  tiersOf,
  type HurtAccount,
  type Member,
  type Pool,
} from '../../../features/trade/risk/hurt';
import { fillOf, isOwnExit } from '../../../features/trade/screen/futures/pointed-path';
import type { VenueOrder, VenuePosition } from '../../../features/trade/venue-api';
import { maintenanceMarginOf } from '@intafaced/venue-contracts';
import { perObject } from '../store';

/** The account, with what they set for the markets where an order waits that would open a trade. One that isn't in it couldn't be read. */
export interface Risked extends HurtAccount {
  readonly set?: ReadonlyMap<string, Pick<VenuePosition, 'leverageBps' | 'marginMode'>>;
}
export interface MarginThen {
  /** `unknown`: it can't be ruled out that it runs out. */
  readonly is: 'holds' | 'runs out' | 'unknown';
  /** Where each of its markets stands when it runs out. */
  readonly at: ReadonlyMap<string, string>;
  /** What the exchange still wants kept at that moment, and may take as well. Null: not known. */
  readonly kept: Scaled | null;
}

interface Leg {
  readonly symbol: string;
  readonly member: Member | null;
  readonly mark: Scaled;
  readonly to: Scaled;
  readonly tiers: Member['tiers'];
  /** What a new part of a trade with its own margin brings along: one over the leverage. */
  readonly brings: Scaled | null;
  /** Below zero for a short. */
  left: Scaled;
  /** What fills on the way made or lost, against the price now. */
  result: Scaled;
  touched: boolean;
}
interface Fills {
  readonly leg: Leg;
  readonly way: Scaled;
  readonly price: Scaled;
  readonly buys: boolean;
  /** Null: all of the trade, whatever its size is by then. */
  readonly size: Scaled | null;
  readonly only: 'closes' | 'any';
  readonly order: VenueOrder | null;
}

const size = (value: Scaled): Scaled => (value < ZERO ? -value : value);
const priceAt = (leg: Leg, way: Scaled): Scaled =>
  way === SCALE ? leg.to : way === ZERO ? leg.mark : add(leg.mark, times(sub(leg.to, leg.mark), way));
/** When a price is met: 0 now, SCALE at the end. Null: not on this way. */
function metAt(leg: Leg, price: Scaled): Scaled | null {
  const way = ratio(sub(price, leg.mark), sub(leg.to, leg.mark));
  return way === null || way < ZERO || way > SCALE ? null : way;
}

function fillsOf(leg: Leg, account: HurtAccount, all: boolean): Fills[] {
  if (leg.to === leg.mark) return [];
  const rises = leg.to > leg.mark;
  const resting = (known(account).live.get(leg.symbol) ?? []).flatMap((order) => met(leg, order, rises, all));
  // One that waits on our server fills only while that runs.
  const ours =
    !all || !leg.member
      ? []
      : known(account)
          .exits(leg.member)
          .filter(({ worth }) => worth === 'server');
  const long = leg.left > ZERO;
  return [
    ...resting,
    ...ours.flatMap((exit): Fills[] => {
      const [price, much] = [dec(exit.price), dec(exit.size)];
      const way = price === null || (exit.by === 'stop') === (long === rises) ? null : metAt(leg, price);
      return way === null || price === null ? [] : [{ leg, way, price, buys: !long, size: much, only: 'closes', order: null }];
    }),
  ];
}
function met(leg: Leg, order: VenueOrder, rises: boolean, all: boolean): Fills[] {
  // A stop with a limit may never fill.
  if (!all && isOwnExit(order) && order.trigger?.role === 'stop_loss' && /limit/i.test(order.type)) return [];
  const fill = fillOf(order, rises);
  const way = fill && metAt(leg, fill.at);
  if (!fill || way === null || (way === ZERO && !order.reduceOnly)) return [];
  return [{ leg, way, price: fill.at, buys: order.side === 'buy', size: fill.size, only: order.reduceOnly ? 'closes' : 'any', order }];
}

/** One margin on its way. `all`: every stop fills. Without it, only the ones that can be counted on. */
function walk(pool: Pool, legs: readonly Leg[], account: HurtAccount, all: boolean): { out: Scaled | null; blind: boolean } {
  let { equity } = pool;
  let blind = false;
  let added = false;
  const moving = legs.filter((leg) => leg.to !== leg.mark);
  const only = moving.length === 1 && moving[0]!.member ? moving[0]! : null;
  /** The exchange's own price holds while only its market moves, and nothing of what shares the margin has changed. */
  const said = (): Scaled | null =>
    only && (pool.shared ? legs.every((leg) => !leg.touched) : !added) ? ownLiquidation(only.member!, pool.equity) : null;
  const made = (way: Scaled): Scaled =>
    legs.reduce((sum, leg) => add(sum, add(leg.result, times(leg.left, sub(priceAt(leg, way), leg.mark)))), ZERO);
  const isOut = (way: Scaled): boolean => {
    if (legs.every((leg) => leg.left === ZERO)) return false;
    const own = said();
    if (own !== null) {
      const price = priceAt(only!, way);
      return own !== ZERO && only!.left !== ZERO && (only!.left > ZERO ? price <= own : price >= own);
    }
    if (equity === null || legs.some((leg) => leg.left !== ZERO && leg.tiers === null)) {
      blind ||= made(way) < ZERO;
      return false;
    }
    const kept = legs.reduce((sum, leg) => add(sum, maintenanceMarginOf(leg.tiers ?? [], size(times(leg.left, priceAt(leg, way))))), ZERO);
    return add(equity, made(way)) <= kept;
  };
  /** The first moment between two at which it is out. Between two fills it only gets nearer to it. */
  const first = (from: Scaled, to: Scaled): Scaled => {
    const own = said();
    if (own !== null) return metAt(only!, own) ?? from;
    if (isOut(from)) return from;
    let [low, high] = [from, to];
    while (high - low > 1_000n) {
      const middle = (low + high) / 2n;
      if (isOut(middle)) high = middle;
      else low = middle;
    }
    return high;
  };
  const fill = ({ leg, price, buys, size: much, only: how }: Fills): void => {
    const against = leg.left !== ZERO && leg.left > ZERO !== buys;
    const held = size(leg.left);
    const closes = against ? (much === null || much > held ? held : much) : ZERO;
    const opens = how === 'closes' ? ZERO : sub(much ?? ZERO, closes);
    const sign = buys ? 1n : -1n;
    if (closes === ZERO && opens <= ZERO) return;
    leg.touched = true;
    if (closes > ZERO) {
      if (pool.shared) leg.result = sub(leg.result, times(sign * closes, sub(price, leg.mark)));
      else {
        // What a closed part had behind it leaves with it.
        const stays = ratio(sub(held, closes), held) ?? ZERO;
        equity = equity === null ? null : times(equity, stays);
        leg.result = times(leg.result, stays);
      }
      leg.left = add(leg.left, sign * closes);
    }
    if (opens > ZERO) {
      added = true;
      if (!pool.shared) equity = equity === null || leg.brings === null ? null : add(equity, times(times(opens, price), leg.brings));
      leg.result = sub(leg.result, times(sign * opens, sub(price, leg.mark)));
      leg.left = add(leg.left, sign * opens);
    }
  };
  const next = legs.flatMap((leg) => fillsOf(leg, account, all));
  let at = ZERO;
  while (next.length > 0) {
    const nearest = next.reduce((a, b) => (b.way < a.way ? b : a));
    next.splice(next.indexOf(nearest), 1);
    if (isOut(nearest.way)) return { out: first(at, nearest.way), blind };
    at = nearest.way;
    fill(nearest);
    if (isOut(at)) return { out: at, blind };
    // The stop and target of an order come with its fill. Which part they close isn't sure, so only the kinder way counts them.
    const id = nearest.order?.reduceOnly === false ? nearest.order.venueClientOrderId?.toLowerCase() : undefined;
    if (!all || !id) continue;
    for (const order of account.orders ?? [])
      if (order.waitsForEntry === true && order.parentClientOrderId?.toLowerCase() === id)
        next.push(...met(nearest.leg, order, nearest.leg.to > nearest.leg.mark, all).filter(({ way }) => way >= at));
  }
  return { out: isOut(SCALE) ? first(at, SCALE) : null, blind };
}

/** The first one of each name, or null. */
function perSymbol<T extends { readonly symbol: string }>(all: readonly T[]): (symbol: string) => T | null {
  const by = new Map<string, T>();
  for (const one of all) if (!by.has(one.symbol)) by.set(one.symbol, one);
  return (symbol) => by.get(symbol) ?? null;
}
/** What no price changes. A line of what everything would be worth asks some sixty times about one and the same account. */
const known = perObject((account: HurtAccount) => {
  const orders = account.orders ?? [];
  const live = new Map<string, VenueOrder[]>();
  for (const one of orders) if (isLive(one)) live.set(one.symbol, [...(live.get(one.symbol) ?? []), one]);
  const held = new Set(account.positions.map((one) => one.symbol));
  const exits = perObject(({ position }: Member) => exitsOf(position, account));
  const marketOf = perSymbol(account.markets ?? []);
  return {
    pools: poolsOf(account),
    live,
    exits,
    marketOf,
    /** Where an order waits that would open a trade. */
    opening: [...new Set(orders.filter((one) => adds(one, account.positions)).map((one) => one.symbol))].filter((one) => !held.has(one)),
    /** Whether something fills in this pool that nobody can count on, so that a second look has another answer to give. */
    doubtful: perObject(
      (pool: Pool): boolean =>
        pool.members.some((member) => exits(member).some(({ by, worth }) => by === 'stop' && (worth === 'limit' || worth === 'server'))) ||
        orders.some((one) => one.waitsForEntry === true),
    ),
  };
});

/** A market without a trade where an order waits that would open one. */
interface Opening {
  readonly symbol: string;
  /** Null: not known. */
  readonly mark: string | null;
  /** Where its price goes, or where the exchange closes the trade by force if that comes first. */
  readonly to: string;
  /** Null: its margin isn't its own, or nobody could read whether it is. */
  readonly margin: MarginThen | null;
}
/** Those of them that move here. */
export function opensIn(account: Risked, prices: Readonly<Record<string, string>>): Opening[] {
  const { opening, marketOf } = known(account);
  return opening.flatMap((symbol): Opening[] => {
    const to = prices[symbol],
      mark = marketOf(symbol)?.mark;
    if (to === undefined) return [];
    const margin = aloneOnTheWay(account, symbol, to);
    return [{ symbol, mark: mark?.known ? mark.value : null, to: margin?.at.get(symbol) ?? to, margin }];
  });
}
/** The margin of a trade that isn't there yet, in a market that they set apart: nothing until an order fills, and then what that order brings. */
function aloneOnTheWay(account: Risked, symbol: string, price: string): MarginThen | null {
  const set = account.set?.get(symbol);
  const market = known(account).marketOf(symbol);
  const [mark, to] = [market?.mark.known ? dec(market.mark.value) : null, dec(price)];
  if (set?.marginMode !== 'isolated' || mark === null || to === null) return null;
  const brings = ratio(dec('10000')!, BigInt(set.leverageBps) * SCALE);
  const leg: Leg = { symbol, member: null, mark, to, tiers: tiersOf(market), brings, left: ZERO, result: ZERO, touched: false };
  const { out, blind } = walk({ key: `own:${symbol}`, shared: false, members: [], equity: ZERO }, [leg], account, true);
  if (out === null) return { is: blind ? 'unknown' : 'holds', at: new Map(), kept: null };
  return { is: 'runs out', at: new Map([[symbol, stepped(market, leg, out)]]), kept: keptAt(leg, out) };
}
const keptAt = (leg: Leg, way: Scaled): Scaled => maintenanceMarginOf(leg.tiers ?? [], size(times(leg.left, priceAt(leg, way))));
/** The price at which the exchange closes it, on a step of its market. */
function stepped(market: NonNullable<HurtAccount['markets']>[number] | null, leg: Leg, way: Scaled): string {
  const price = str(priceAt(leg, way));
  return way === ZERO || way === SCALE || !market || leg.to === leg.mark ? price : nearestStep(price, priceStepOf(market, price), 'near');
}

/** The margin of every open trade on the way to these prices, by market. A market without a price here stays where it is. */
export function marginOnTheWay(account: HurtAccount, prices: Readonly<Record<string, string>>): ReadonlyMap<string, MarginThen> {
  const all = new Map<string, MarginThen>();
  const { pools, marketOf, doubtful } = known(account);
  const goes = (symbol: string, mark: Scaled): Scaled => dec(prices[symbol] ?? null) ?? mark;
  const opening = known(account).opening.filter((one) => prices[one] !== undefined);
  for (const pool of pools) {
    const legs = (): Leg[] =>
      pool.members.map((member) => ({
        symbol: member.position.symbol,
        member,
        mark: member.mark,
        to: goes(member.position.symbol, member.mark),
        tiers: member.tiers,
        brings: ratio(dec('10000')!, BigInt(member.position.leverageBps) * SCALE),
        left: member.size,
        result: ZERO,
        touched: false,
      }));
    // An order that opens a trade in a market where none is: whether that shares this margin isn't known before it is there.
    const more = (): Leg[] =>
      opening.flatMap((symbol): Leg[] => {
        const market = marketOf(symbol);
        const mark = market?.mark.known ? dec(market.mark.value) : null;
        if (mark === null || !pool.shared || poolOf({ symbol, side: 'long', marginMode: 'cross' }, market, account.mode) !== pool.key)
          return [];
        return [
          {
            symbol,
            member: null,
            mark,
            to: goes(symbol, mark),
            tiers: tiersOf(market),
            brings: null,
            left: ZERO,
            result: ZERO,
            touched: false,
          },
        ];
      });
    const mine = legs();
    const { out, blind } = walk(pool, mine, account, true);
    const others = more();
    const worse =
      out === null && !blind && (others.length > 0 || doubtful(pool)) ? walk(pool, [...legs(), ...others], account, false) : null;
    const is = out !== null ? 'runs out' : blind || (worse && (worse.out !== null || worse.blind)) ? 'unknown' : 'holds';
    const at = new Map<string, string>();
    let kept: Scaled | null = null;
    if (out !== null) {
      kept = mine.some((leg) => leg.left !== ZERO && leg.tiers === null)
        ? null
        : mine.reduce((sum, leg) => add(sum, keptAt(leg, out)), ZERO);
      for (const leg of mine) at.set(leg.symbol, stepped(marketOf(leg.symbol), leg, out));
    }
    // One and the same for all of them: whoever adds up what goes counts it once.
    const then: MarginThen = { is, at, kept };
    for (const { position } of pool.members) all.set(position.symbol, then);
  }
  return all;
}
