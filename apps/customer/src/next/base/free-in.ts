import type { Account, Dec, Market, MarketId, Order, Position, Setting } from '../plug';
import { add, div, max, mul, sign, sub } from './dec';

type Free = Pick<Account, 'free' | 'freeIsolated' | 'freeOn' | 'heldAt'>;
export type Spendable = Free & Partial<Pick<Account, 'forCoins' | 'buysCoins' | 'withdrawable' | 'unread'>>;
type Mode = Setting['marginMode'];
type Side = Position['side'];

/**
 * What a new trade in this market may use. The exchange lets some use less of the same account: one with margin of its own, one in a list of
 * markets beside its own ("xyz:TSLA-PERP"), and one where own orders already wait against an open trade. Null: it isn't known, also while the
 * first two differ and nobody knows which margin the trade gets. `side`: a trade on it, which can have less than one on the other.
 */
export function freeIn(now: Free, market: MarketId, mode: Mode | null | undefined, side?: Side): Dec | null {
  const own = side && (side === 'long' ? 'buy' : 'sell');
  const here = (now.heldAt ?? []).filter((one) => one.symbol === market && (one.side === undefined || one.side === own));
  return here.reduce<Dec | null>(
    (free, { heldMore: more }) => {
      // Where nothing is free the exchange no longer says how much is held back too much.
      if (free === null || more === null || (sign(free) === 0 && sign(more) < 0)) return null;
      return max(sub(free, more), '0');
    },
    beforeOwnOrders(now, market, mode),
  );
}

function beforeOwnOrders(now: Free, market: MarketId, mode: Mode | null | undefined): Dec | null {
  const list = /^([^:]+):/.exec(market)?.[1];
  if (list && now.freeOn) return now.freeOn.find((one) => one.dex === list)?.free ?? null;
  if (now.freeIsolated === undefined || mode === 'cross') return now.free;
  return mode === 'isolated' ? now.freeIsolated : null;
}

/** An order that waits to open something: the size the exchange reckons it with (`reckoned`), at its own price. */
export interface Waiting {
  readonly side: 'buy' | 'sell';
  readonly size: Dec;
  readonly price: Dec;
}
/**
 * How much more own orders that wait keep once their market is set to another leverage, or less where it is below zero. External: Hyperliquid
 * reckons each at its own price and at the leverage the market is set to now, whatever it was when the order was placed (its test network,
 * 27 December 2026), and where buys and sells both wait it counts the larger side (`heldApart` in `venue-hyperliquid`). `adds`: the practice
 * exchange counts both sides.
 */
export function heldMore(waits: readonly Waiting[], { from, to, adds }: { from: Dec; to: Dec; adds: boolean }): Dec {
  return waits.length === 0 ? '0' : sub(heldAll(waits, to, adds), heldAll(waits, from, adds));
}
function heldAll(waits: readonly Waiting[], leverage: Dec, adds: boolean): Dec {
  const [buys, sells] = (['buy', 'sell'] as const).map((side) =>
    waits.reduce((sum, one) => (one.side === side ? add(sum, div(mul(one.size, one.price, 'ceil'), leverage, 'ceil')) : sum), '0'),
  ) as [Dec, Dec];
  return adds ? add(buys, sells) : max(buys, sells);
}
/** What is free once own orders keep that much more. Below zero: it isn't enough. Null: nothing was free, and how far below that it was nobody says. */
export const freeOnce = (free: Dec | null, more: Dec): Dec | null =>
  free === null || (sign(free) === 0 && sign(more) < 0) ? null : sub(free, more);

export type Rests = Pick<Order, 'market' | 'side' | 'kind' | 'size' | 'filled' | 'price' | 'trigger' | 'closesOnly' | 'waitsFor'>;
/** What is left of an order: the practice exchange reckons with that. The other one with all it was sent with. */
const leftOf = ({ size, filled }: Rests): Dec => (typeof filled === 'string' ? sub(size, filled) : filled.remaining);
/** Those of a person's orders in this market that wait to open something. One that only closes or waits for its trigger keeps nothing. */
const waitingIn = (orders: readonly Rests[], market: MarketId, practice: boolean): Waiting[] =>
  orders.flatMap((one) =>
    one.market !== market || one.closesOnly || one.kind !== 'limit' || one.trigger !== null || one.price === null || one.waitsFor
      ? []
      : [{ side: one.side, size: practice ? leftOf(one) : one.size, price: one.price }],
  );
/** What a new trade may use when it sets this leverage first: `free`, less what own orders that wait there then keep more. Null: it isn't known. */
export function freeAt(
  free: Dec | null,
  market: MarketId,
  {
    orders,
    set,
    picked,
    adds,
    side,
    rate,
  }: {
    orders: readonly Rests[] | null;
    set: Dec | null;
    picked: Dec;
    adds: boolean;
    side: Side;
    /** What one of the coin this market counts in is worth (`rateOf`): `free` is in dollars, and the prices of those orders are in that coin. Null: not known. */
    rate: Dec | null;
  },
): Dec | null {
  const same = set !== null && sign(sub(set, picked)) === 0;
  if (orders === null) return same ? free : null;
  const coins = waitingIn(orders, market, adds);
  if (coins.length === 0) return free;
  if (rate === null) return same ? free : null;
  const waits = rate === '1' ? coins : coins.map((one) => ({ ...one, price: mul(one.price, rate, 'half-up') }));
  const then = set === null ? null : same ? free : freeOnce(free, heldMore(waits, { from: set, to: picked, adds }));
  if (then === null || sign(then) < 0) return then && '0';
  return adds ? then : freeOnce(then, sub('0', spareOf(waits, side, picked)));
}
/** What waits on the other side keeps more than this side does. The larger one is held for both, so a new order here may use it (`spareFor`). */
function spareOf(waits: readonly Waiting[], side: Side, leverage: Dec): Dec {
  const by = (own: boolean): Dec => {
    const those = waits.filter((one) => (one.side === (side === 'long' ? 'buy' : 'sell')) === own);
    return heldAll(those, leverage, true);
  };
  return max(sub(by(false), by(true)), '0');
}

/** The margin a new trade in this market gets: that of the open one, the only one there is, or what is set. */
export const modeIn = (market: Pick<Market, 'isolatedOnly'> | null | undefined, open: Mode | undefined, set: Mode | null | undefined) =>
  open ?? (market?.isolatedOnly ? 'isolated' : set);

/**
 * What can buy a coin: `buysCoins`, which a purchase is judged by too, so that no form offers dollars that it then refuses. Until the balances are
 * read, or where they never are: where the exchange keeps the dollars for coins apart from those behind futures, only they can, and on one balance
 * it is what may leave, because what is kept back for open trades buys no coin.
 */
export function buysWith(a: Spendable | null | undefined): Dec | null {
  if (!a) return null;
  if (a.buysCoins !== undefined) return a.buysCoins;
  if (a.forCoins) return a.forCoins.free;
  if (!a.freeOn) return a.free;
  return a.unread?.includes('withdrawable') ? null : (a.withdrawable ?? null);
}
