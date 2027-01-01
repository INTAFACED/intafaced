import { abs, add, compare, div, max, min, mul, parseAmount, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import {
  liquidationPriceOf,
  maintenanceMarginOf,
  type LiquidationPrice,
  type UserVenueAgent,
  type UserVenueLiquidationPart,
  type UserVenueOrder,
  type UserVenueReferral,
  type VenueMarginMode,
  type OrderBuilderFee,
} from '@intafaced/venue-contracts';
import { coinOf, heldOf } from './coins.js';
import { firstSetting, type PracticeMarket } from './market.js';
import type { Loan } from './loans.js';

export const HOUR_MS = 3_600_000;
export const hourOf = (ms: number): number => Math.floor(ms / HOUR_MS) * HOUR_MS;
/** The midnight (UTC) before it. */
export const midnightOf = (ms: number): number => Math.floor(ms / (24 * HOUR_MS)) * 24 * HOUR_MS;

/**
 * `size` and `cost` are signed: above zero for a long, below for a short. `cost` is what the open size was traded for, so no
 * average price is ever rounded into the money.
 */
export interface Position {
  /** Sizes immediately before consecutive spread fills. An unrelated trade resets this. */
  beforePieces?: readonly Amount[];
  size: Amount;
  cost: Amount;
  /** The position's own money on isolated margin; zero on cross. */
  margin: Amount;
  /** The last hour whose funding this position has been counted for. */
  fundedThrough: number;
}

export interface TriggerRevision {
  readonly atMs: number;
  readonly triggerPrice: Amount;
  readonly price: Amount;
}

export interface AmountRevision {
  readonly atMs: number;
  readonly amount: Amount;
}

export interface PlacedOrder {
  order: UserVenueOrder;
  readonly seq: number;
  readonly placedAt: Date;
  readonly builderFee: OrderBuilderFee | null;
  /** The entry this exit was signed with. A live entry may still receive more fills. */
  parent: { readonly cloid: string; live: boolean } | null;
  /** On an entry signed with protection for each fill. Older entries keep their original handover. */
  protectEachFill?: true;
  /** On a target signed for a part of its entry: how much of that part it still has to close. It never grows into the other targets' parts. */
  part?: Amount;
  /** The entry this order closes a filled part of. Unlike an exit with a parent it never waits. */
  readonly closes?: string;
  /** On an entry: what the orders that belong to it have closed so far. */
  closed?: Amount;
  /** When this order left the live book (filled, canceled, or rejected). Absent on older rows saved before this field existed. */
  endedAt?: Date;
  /** Historical trigger prices before each move, oldest first, so replay can restore the trigger that stood at an earlier minute. */
  triggerHistory?: readonly TriggerRevision[];
  /** Historical order amounts before each engine rewrite (e.g. firing after partial close or fitClosing), oldest first. */
  amountHistory?: readonly AmountRevision[];
}

export interface OwedFunding {
  readonly symbol: string;
  readonly hour: number;
  readonly size: Amount;
  /** The oracle price at that hour. Null when nobody was reading it then: it is looked up before the hour is paid. */
  readonly price: Amount | null;
  /** The rate the exchange itself expected as the hour struck. It only counts until the published one is read. Null: not known. */
  readonly expected: Amount | null;
  /**
   * What an isolated position had behind it as the hour struck. Its mark is null when nobody was reading it then: the hour's price stands for it.
   * All of it null: the position was on cross margin, so the account's dollars pay.
   */
  readonly own: { readonly size: Amount; readonly margin: Amount; readonly cost: Amount; readonly mark: Amount | null } | null;
  /** How much of `sinceOwed` had happened before it. */
  readonly after: number;
}

/** A part of an isolated position that is closed, with all that decides what of its own money comes back. */
export interface OwnPart {
  /** Before the close. */
  readonly margin: Amount;
  readonly held: Amount;
  readonly closes: Amount;
  /** What this part made or lost at its exact cost. */
  readonly made: Amount;
  readonly fees: Amount;
}

/**
 * What has happened with a floor to it while an hour is owed. An hour that is paid later is worked out through these, so that it comes to the
 * same for the account as if it had been paid when it struck. `taken`: the exchange took the position over, with what was left of its money.
 */
export type SinceOwed =
  | { readonly is: 'closed'; readonly atMs: number; readonly symbol: string; readonly part: OwnPart; readonly taken: boolean }
  | { readonly is: 'emptied'; readonly atMs: number };

export interface OpenLiquidation {
  readonly liquidationId: string;
  readonly symbol: string;
  readonly side: 'long' | 'short';
  readonly startedAt: Date;
  readonly parts: UserVenueLiquidationPart[];
  /** A large position closes a fifth first; from this moment on it closes whole. */
  wholeFrom: number | null;
}

export interface AccountState {
  readonly no: number;
  readonly owner: string;
  readonly createdAt: Date;
  cash: Amount;
  /** Every entry ever written on this account, added up. It must always equal the cash and the margins together. */
  booked: Amount;
  granted: Amount;
  /**
   * Dollars that came in from outside, less those that went out, with what coins cost and brought. No futures trade made them, so they
   * are no profit and no loss (`madeOf`).
   */
  putIn: Amount;
  /** The coins the person owns here, beside the dollars. No order stands behind them, and none of them is margin. */
  readonly coins: Map<string, Amount>;
  /** Dollars borrowed on some of these coins. They lie in `cash` and are no money of theirs. Kept in a table of its own (`store.ts`). */
  loan?: Loan;
  /** The person placed, moved or cancelled something here, or moved money. A leverage or a trading key alone doesn't count. */
  used: boolean;
  seq: number;
  spreadClosedThrough?: Map<string, number>;
  readonly positions: Map<string, Position>;
  readonly orders: Map<string, PlacedOrder>;
  readonly settings: Map<string, { x: number; mode: VenueMarginMode }>;
  readonly builderApprovals: Map<string, Amount>;
  /** Who brought this person here, as they said themselves. It stands for good, also on an account that takes the place of this one. */
  referredBy?: UserVenueReferral['referredBy'];
  readonly agents: Map<string, UserVenueAgent>;
  readonly retiredAgents: Set<string>;
  owed: OwedFunding[];
  /** Oldest first, and empty while no hour is owed. */
  sinceOwed: SinceOwed[];
  readonly volume: Map<string, Amount>;
  readonly liquidating: Map<string, OpenLiquidation>;
  cancelsAt: Date | null;
  lastFired: { readonly firedAt: Date; readonly canceled: number } | null;
}

export function newAccount(no: number, owner: string, createdAt: Date): AccountState {
  return {
    no,
    owner,
    createdAt,
    cash: ZERO,
    booked: ZERO,
    granted: ZERO,
    putIn: ZERO,
    coins: new Map(),
    used: false,
    seq: 0,
    positions: new Map(),
    orders: new Map(),
    settings: new Map(),
    builderApprovals: new Map(),
    agents: new Map(),
    retiredAgents: new Set(),
    owed: [],
    sinceOwed: [],
    volume: new Map(),
    liquidating: new Map(),
    cancelsAt: null,
    lastFired: null,
  };
}

export const settingOf = (s: AccountState, m: PracticeMarket): { x: number; mode: VenueMarginMode } =>
  s.settings.get(m.symbol) ?? firstSetting(m);

/** What futures have made on this account, with everything the open ones would bring now. */
export const madeOf = (s: AccountState, equity: Amount): Amount => sub(sub(equity, s.granted), s.putIn);
/** What of it is theirs: borrowed dollars stand behind trades like any other, and are owed. */
export const ownOf = (s: AccountState, equity: Amount): Amount => sub(equity, s.loan?.owed ?? ZERO);

export const isWaiting = (o: PlacedOrder): boolean => o.order.trigger?.state === 'waiting';

const times = (x: number): Amount => parseAmount(String(x));

const MILLIONTH = parseAmount('0.000001');
/** Cut toward zero, never rounded up: what is owned or owed is not made larger by a step. */
const cutTo = (a: Amount, step: Amount): Amount => (a / step) * step;

export interface Fill {
  readonly side: 'buy' | 'sell';
  readonly size: Amount;
  readonly price: Amount;
  readonly fees: Amount;
  readonly at: Date;
  /** The mark price of that moment: what a position on isolated margin is given is counted from it. */
  readonly mark: Amount;
}

export interface BookedFill {
  /**
   * What the exchange says this fill made; null when it only opened. External: Hyperliquid counts it from the entry price it shows,
   * which it cuts (`entryPriceOf`), so it can differ from the money (its test network, 25 Dec 2026). No balance is
   * counted from it: the money that moves is `change`, from the exact cost.
   */
  readonly pnl: Amount | null;
  /** Gross result at the exact cost, before fees and any separate cover of an isolated loss. */
  readonly settledPnl: Amount;
  readonly before: Amount;
  /** What an isolated position lost beyond its own margin, which is never taken from the rest of the account. */
  readonly covered: Amount;
  /** The change in the account's money. */
  readonly change: Amount;
}

/**
 * External: on isolated margin the fee comes out of the position's own margin first, and what stays open keeps its share of what is left of
 * that, cut to a millionth (Hyperliquid's test network, 25 Dec 2026). What a part lost beyond its own money is covered.
 */
export function closeOwn({ margin, held, closes, made, fees }: OwnPart): { stays: Amount; back: Amount; covered: Amount } {
  // Keep negative posted margin (profit withdrawn while open) proportional on partial closes; clamping it to zero dumps the full
  // negative margin into `back` and fabricates `covered` play money.
  const left = sub(margin, fees);
  const stays = cutTo(((margin < ZERO ? left : atLeastZero(left)) * sub(held, closes)) / held, MILLIONTH);
  const back = sub(add(sub(margin, stays), made), fees);
  return back < ZERO ? { stays, back: ZERO, covered: -back } : { stays, back, covered: ZERO };
}

export function bookFill(s: AccountState, m: PracticeMarket, f: Fill): BookedFill {
  const { x, mode } = settingOf(s, m);
  s.settings.set(m.symbol, { x, mode });
  const p: Position = s.positions.get(m.symbol) ?? { size: ZERO, cost: ZERO, margin: ZERO, fundedThrough: hourOf(f.at.getTime()) };
  const before = p.size;
  const bought = f.side === 'buy';
  const held = abs(before);
  const closes = before !== ZERO && before > ZERO !== bought ? min(held, f.size) : ZERO;
  const opens = sub(f.size, closes);
  const openFees = closes === ZERO ? f.fees : opens === ZERO ? ZERO : (f.fees * opens) / f.size;
  const closeFees = sub(f.fees, openFees);
  let pnl: Amount | null = null;
  let covered = ZERO;
  let made = ZERO;
  if (closes !== ZERO) {
    const value = mul(closes, f.price);
    const asShown = mul(closes, entryPriceOf(p, m.tick));
    pnl = before > ZERO ? sub(value, asShown) : sub(asShown, value);
    // External: what stays open keeps its share of the cost, cut to a millionth.
    const cost = cutTo((p.cost * sub(held, closes)) / held, MILLIONTH);
    // The money stays exact: what the cut takes off the cost that stays is counted in what this part made, so nothing is lost or gained.
    made = sub(before > ZERO ? value : -value, sub(p.cost, cost));
    let back = sub(add(p.margin, made), closeFees);
    let margin = ZERO;
    if (mode === 'isolated') {
      const part = { margin: p.margin, held, closes, made, fees: closeFees };
      ({ stays: margin, back, covered } = closeOwn(part));
      if (s.owed.some((o) => o.symbol === m.symbol))
        s.sinceOwed.push({ is: 'closed', atMs: f.at.getTime(), symbol: m.symbol, part, taken: false });
    }
    p.size = before > ZERO ? sub(p.size, closes) : add(p.size, closes);
    p.cost = cost;
    p.margin = margin;
    s.cash = add(s.cash, back);
  }
  if (opens !== ZERO) {
    const value = mul(opens, f.price);
    p.size = bought ? add(p.size, opens) : sub(p.size, opens);
    p.cost = bought ? add(p.cost, value) : sub(p.cost, value);
    if (mode === 'isolated') {
      // External: the position is given what its value at the mark price needs, and what the fill is ahead or behind of that price is
      // counted in. The fee then comes out of it (Hyperliquid's test network, 25 Dec 2026: two fills, right to the millionth).
      const worth = mul(opens, f.mark);
      const ahead = bought ? sub(worth, value) : sub(value, worth);
      const posted = atLeastZero(cutTo(sub(div(worth, times(x)), ahead), MILLIONTH));
      s.cash = sub(s.cash, posted);
      p.margin = add(p.margin, sub(posted, openFees));
    } else s.cash = sub(s.cash, openFees);
  }
  delete p.beforePieces;
  if (before !== ZERO && (p.size === ZERO || before > ZERO !== p.size > ZERO))
    (s.spreadClosedThrough ??= new Map()).set(m.symbol, f.at.getTime());
  if (p.size === ZERO) s.positions.delete(m.symbol);
  else s.positions.set(m.symbol, p);
  return { pnl, settledPnl: made, before, covered, change: add(sub(made, f.fees), covered) };
}

export function moneyIn(s: AccountState): Amount {
  let total = s.cash;
  for (const p of s.positions.values()) total = add(total, p.margin);
  return total;
}

export interface PositionRisk {
  readonly symbol: string;
  readonly position: Position;
  readonly mode: VenueMarginMode;
  readonly x: number;
  readonly mark: Amount;
  readonly value: Amount;
  readonly unrealised: Amount;
  readonly initial: Amount;
  readonly maintenance: Amount;
  readonly liquidation: LiquidationPrice;
}

export interface Risk {
  readonly positions: readonly PositionRisk[];
  readonly crossValue: Amount;
  readonly crossMaintenance: Amount;
  readonly crossInitial: Amount;
  readonly isolatedValue: Amount;
  readonly equity: Amount;
  readonly holds: ReadonlyMap<string, Amount>;
  readonly held: Amount;
  /** What a new order may still use. Below zero while the open positions already need more than the account has. */
  readonly free: Amount;
  /**
   * What may leave the account or buy a coin. External: behind trades on cross margin at least a tenth of their value stays, however
   * high their leverage is (Hyperliquid's `hold` on its test network, 25 Dec 2026: a withdrawal just above it was refused).
   */
  readonly leaves: Amount;
}

type MarketOf = (symbol: string) => PracticeMarket;

/** An order for a coin itself, and not for its future. */
export const isForCoin = ({ order }: Pick<PlacedOrder, 'order'>): boolean => coinOf(order.symbol) !== null;

/** What each resting sale of a coin keeps aside, in that coin: what is still to be sold (Hyperliquid's spot `hold`, read 24 Dec 2026). */
export function coinHoldsOf(s: AccountState): Map<string, Amount> {
  const holds = new Map<string, Amount>();
  for (const [cloid, o] of s.orders) if (o.order.side === 'sell' && isForCoin(o)) holds.set(cloid, o.order.remaining);
  return holds;
}

/** How much of a coin no resting sale stands on, and no loan. */
export function freeCoin(s: AccountState, coin: string): Amount {
  let free = sub(heldOf(s.coins, coin), s.loan?.pledged.get(coin) ?? ZERO);
  for (const { order } of s.orders.values()) if (order.side === 'sell' && coinOf(order.symbol) === coin) free = sub(free, order.remaining);
  return free;
}

/**
 * The dollars each resting order keeps aside. For a future that is the margin of the part that would open, never of the part that closes.
 * External: a purchase of a coin holds its whole price, and a sale holds the coin and no dollars (Hyperliquid's spot `hold`).
 */
export function holdsOf(s: AccountState, marketOf: MarketOf): Map<string, Amount> {
  const holds = new Map<string, Amount>();
  const closable = new Map<string, Amount>();
  for (const [cloid, o] of [...s.orders].sort((a, b) => a[1].seq - b[1].seq)) {
    const { symbol, side, reduceOnly, remaining, price } = o.order;
    if (reduceOnly || isWaiting(o)) continue;
    if (isForCoin(o)) {
      if (side === 'buy') holds.set(cloid, mul(remaining, price, 'ceil'));
      continue;
    }
    const size = s.positions.get(symbol)?.size ?? ZERO;
    const opposes = size !== ZERO && size > ZERO === (side === 'sell');
    const left = closable.get(symbol) ?? abs(size);
    const closes = opposes ? min(left, remaining) : ZERO;
    if (opposes) closable.set(symbol, sub(left, closes));
    holds.set(cloid, div(mul(sub(remaining, closes), price, 'ceil'), times(settingOf(s, marketOf(symbol)).x), 'ceil'));
  }
  return holds;
}

/** Null while one of the account's positions has no price yet: nothing about it may be guessed. */
export function riskOf(s: AccountState, markOf: (symbol: string) => Amount | null, marketOf: MarketOf): Risk | null {
  const list: Omit<PositionRisk, 'liquidation'>[] = [];
  let crossValue = s.cash;
  let crossMaintenance = ZERO;
  let crossInitial = ZERO;
  let crossSize = ZERO;
  let isolatedValue = ZERO;
  for (const [symbol, position] of s.positions) {
    const mark = markOf(symbol);
    if (mark === null) return null;
    const market = marketOf(symbol);
    const { x, mode } = settingOf(s, market);
    const value = mul(position.size, mark);
    const unrealised = sub(value, position.cost);
    const initial = div(abs(value), times(x), 'ceil');
    const maintenance = maintenanceMarginOf(market.tiers, abs(value));
    if (mode === 'cross') {
      crossValue = add(crossValue, unrealised);
      crossMaintenance = add(crossMaintenance, maintenance);
      crossInitial = add(crossInitial, initial);
      crossSize = add(crossSize, abs(value));
    } else isolatedValue = add(isolatedValue, add(position.margin, unrealised));
    list.push({ symbol, position, mode, x, mark, value, unrealised, initial, maintenance });
  }
  const positions = list.map((r): PositionRisk => {
    const { tiers, tick } = marketOf(r.symbol);
    const cash =
      r.mode === 'isolated' ? sub(r.position.margin, r.position.cost) : sub(sub(crossValue, sub(crossMaintenance, r.maintenance)), r.value);
    const price = liquidationPriceOf({ tiers, size: r.position.size, cash, step: tick });
    return {
      ...r,
      liquidation: price === null ? { known: false } : price === ZERO ? { known: false, none: true } : { known: true, value: price },
    };
  });
  const holds = holdsOf(s, marketOf);
  const held = [...holds.values()].reduce(add, ZERO);
  return {
    positions,
    crossValue,
    crossMaintenance,
    crossInitial,
    isolatedValue,
    equity: add(crossValue, isolatedValue),
    holds,
    held,
    free: sub(sub(crossValue, crossInitial), held),
    leaves: sub(sub(crossValue, max(crossInitial, div(crossSize, times(10), 'ceil'))), held),
  };
}

/**
 * External: Hyperliquid shows an average entry price on the market's own price step, and cuts what is finer: BTC to 49,744.6, a price of
 * 0.0039667 to 0.003966, long and short alike (its test network, 25 Dec 2026).
 */
export const entryPriceOf = (p: Position, tick: Amount): Amount => cutTo(div(abs(p.cost), abs(p.size)), tick);

export const atLeastZero = (a: Amount): Amount => max(ZERO, a);

export interface Level {
  readonly price: Amount;
  readonly size: Amount;
}

export const takenKey = (side: 'buy' | 'sell', price: Amount): string => `${side}:${price}`;

/** Walks the real book from its best price to `limit`. `taken` is what this account has already had from this same book. */
/** The real book joined in wide steps. */
export interface FarBook {
  readonly bids: readonly Level[];
  readonly asks: readonly Level[];
}
/** By market, the finer book first. */
export type FarBooks = ReadonlyMap<string, readonly FarBook[]>;

/**
 * What of a book joined in wide steps lies behind the deepest price known so far. The first joined step there may still hold that price, so it is
 * left out: no size counts twice. Each step stands at its worse end (the exchange rounds joined bids down and asks up), so nobody gets a better
 * price here than there.
 */
export function behind(near: readonly Level[], joined: readonly Level[], side: 'buy' | 'sell'): readonly Level[] {
  const last = near.at(-1)?.price;
  if (last === undefined) return [];
  return joined.filter(({ price }) => (side === 'buy' ? compare(price, last) >= 0 : compare(price, last) <= 0)).slice(1);
}

export function walkBook(
  levels: readonly Level[],
  want: { readonly side: 'buy' | 'sell'; readonly limit: Amount | null; readonly size: Amount },
  taken: ReadonlyMap<string, Amount>,
): Level[] {
  const takes: Level[] = [];
  let left = want.size;
  for (const level of levels) {
    if (left <= ZERO) break;
    if (want.limit !== null && (want.side === 'buy' ? compare(level.price, want.limit) > 0 : compare(level.price, want.limit) < 0)) break;
    const size = min(left, atLeastZero(sub(level.size, taken.get(takenKey(want.side, level.price)) ?? ZERO)));
    if (size === ZERO) continue;
    takes.push({ price: level.price, size });
    left = sub(left, size);
  }
  return takes;
}
