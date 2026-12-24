import { liquidationPriceOf, maintenanceMarginOf, type DeductedMarginTier } from '@intafaced/venue-contracts';
import { SCALE, ZERO, add, dec, ratio, str, sub, times, type Scaled } from '../../../data/decimal';
import type { ProtectionView, VenueAccountMode, VenueFill, VenueMarket, VenueOrder, VenuePosition } from '../venue-api';
import { restingExits, samePrice, stopWorth, type StopWorth } from '../screen/futures/exit-figures';
import { liquidationDistance } from '../screen/futures/position-urgency';
import { lostStop } from '../screen/futures/lost-stop';

/**
 * What could cost an account the most, worked out from what the exchange says about it and nothing else. A figure that can't be
 * worked out is null or named as unknown, never guessed.
 */

export type HurtMarket = Pick<
  VenueMarket,
  'symbol' | 'tickSize' | 'priceSignificantFigures' | 'marginTiers' | 'marginAccount' | 'listedBy' | 'session' | 'mark'
>;

export interface HurtAccount {
  readonly positions: readonly VenuePosition[];
  readonly orders: readonly VenueOrder[] | null;
  readonly protections: readonly ProtectionView[] | null;
  readonly markets: readonly HurtMarket[] | null;
  readonly mode: VenueAccountMode | null;
  /** What the exchange says the shared margin has left above what its positions must keep. */
  readonly crossAvailable: string | null;
}

const PERCENT = SCALE / 100n;
const BPS = SCALE / 10_000n;
const abs = (value: Scaled): Scaled => (value < ZERO ? -value : value);
const smaller = (a: Scaled, b: Scaled): Scaled => (a < b ? a : b);

/** Listed by somebody other than the exchange. The exchange names nobody for a market of its own. */
const byOperator = ({ listedBy }: HurtMarket): boolean => listedBy.known && listedBy.value.kind === 'hip3';

const marketOf = ({ markets }: Pick<HurtAccount, 'markets'>, symbol: string): HurtMarket | null =>
  markets?.find((one) => one.symbol === symbol) ?? null;

export const isLive = (order: VenueOrder): boolean =>
  (order.status === 'open' || order.status === 'partially_filled') && order.waitsForEntry !== true;

// Liquidation: one pool of margin for each isolated position, and one for each account that shares its margin.

export interface Member {
  readonly position: VenuePosition;
  /** Below zero for a short, like `value`. */
  readonly size: Scaled;
  readonly mark: Scaled;
  readonly value: Scaled;
  readonly tiers: readonly DeductedMarginTier[] | null;
  readonly step: Scaled;
}

export interface Pool {
  /** Positions with the same key share a margin. */
  readonly key: string;
  readonly shared: boolean;
  readonly members: readonly Member[];
  /** What the pool is worth now. Null when the exchange doesn't say enough to work it out. */
  readonly equity: Scaled | null;
}

const USDC = 'USDC';
/** The account that is the exchange's own, not one market operator's: the one `crossAvailable` speaks about. */
export const MAIN = `shared:${USDC}`;

export function tiersOf(market: Pick<HurtMarket, 'marginTiers'> | null): readonly DeductedMarginTier[] | null {
  const tiers = market?.marginTiers?.known ? market.marginTiers.value : [];
  const read = tiers.flatMap((tier): DeductedMarginTier[] => {
    const rate = dec(tier.maintenanceRate);
    const deduction = tier.maintenanceDeduction === undefined && tiers.length === 1 ? ZERO : dec(tier.maintenanceDeduction);
    return rate === null || deduction === null ? [] : [{ maintenanceRate: rate, maintenanceDeduction: deduction }];
  });
  return read.length > 0 && read.length === tiers.length ? read : null;
}

export function poolOf(
  position: Pick<VenuePosition, 'symbol' | 'side' | 'marginMode'>,
  market: HurtMarket | null,
  mode: VenueAccountMode | null,
): string {
  if (position.marginMode === 'isolated') return `own:${position.symbol}:${position.side}`;
  const operator = market?.listedBy.known && market.listedBy.value.kind === 'hip3' ? market.listedBy.value.name : null;
  if (mode === 'unified') return `shared:${market?.marginAccount?.known ? market.marginAccount.value.collateralAsset : USDC}`;
  return operator === null ? MAIN : `shared:${operator}:`;
}

function memberOf(position: VenuePosition, market: HurtMarket | null): Member | null {
  const size = dec(position.size);
  const mark = dec(position.markPrice);
  if (size === null || mark === null || size <= ZERO || mark <= ZERO) return null;
  const signed = position.side === 'long' ? size : -size;
  return { position, size: signed, mark, value: times(signed, mark), tiers: tiersOf(market), step: dec(market?.tickSize) ?? 1n };
}

/**
 * Whether the account's mode is enough to say which positions share a margin. The exchange's own markets share one in every mode;
 * another operator's depend on it, and in portfolio margin the margin rates don't say when the account runs out.
 */
const poolsKnown = ({ mode }: HurtAccount, members: readonly Member[], markets: HurtAccount['markets']): boolean =>
  mode === 'standard' ||
  mode === 'unified' ||
  (mode === null &&
    members.every(({ position }) => {
      const market = marketOf({ markets }, position.symbol);
      return market !== null && !byOperator(market);
    }));

const keeps = (member: Member, value: Scaled): Scaled => maintenanceMarginOf(member.tiers ?? [], abs(value));

function liquidationWith(member: Member, spare: Scaled): Scaled | null {
  const cash = sub(add(spare, keeps(member, member.value)), member.value);
  return liquidationPriceOf({ tiers: member.tiers ?? [], size: member.size, cash, step: 1n });
}

/** The spare margin under which the exchange's own liquidation price for this position is the right one. */
function spareFrom(member: Member): Scaled | null {
  const { liquidationPrice } = member.position;
  const at = liquidationPrice.known ? dec(liquidationPrice.value) : null;
  if (at === null || member.tiers === null) return null;
  const value = times(member.size, at);
  return add(sub(keeps(member, value), value), sub(member.value, keeps(member, member.value)));
}

const agrees = (member: Member, spare: Scaled): boolean => {
  const { liquidationPrice } = member.position;
  if (!liquidationPrice.known && !liquidationPrice.none) return true;
  const said = liquidationPrice.known ? dec(liquidationPrice.value) : ZERO;
  const ours = liquidationWith(member, spare);
  if (said === null || ours === null) return false;
  const most = said > member.mark ? said : member.mark;
  return abs(sub(ours, said)) * 200n <= most;
};

/** The spare margin of an account that shares it. The exchange's own prices lead, and every one of them has to fit it. */
function spareOf(members: readonly Member[], said: Scaled | null): Scaled | null {
  if (members.some((member) => member.tiers === null)) return null;
  const fromPrices = members
    .flatMap((member) => {
      const spare = spareFrom(member);
      return spare === null ? [] : [{ spare, coarse: times(abs(member.size), member.step) }];
    })
    .sort((a, b) => (a.coarse < b.coarse ? -1 : a.coarse > b.coarse ? 1 : 0));
  const spare = fromPrices[0]?.spare ?? said;
  return spare !== null && members.every((member) => agrees(member, spare)) ? spare : null;
}

export function poolsOf(account: HurtAccount): Pool[] {
  const byKey = new Map<string, Member[]>();
  for (const position of account.positions) {
    const market = marketOf(account, position.symbol);
    const member = memberOf(position, market);
    if (!member) continue;
    const key = poolOf(position, market, account.mode);
    byKey.set(key, [...(byKey.get(key) ?? []), member]);
  }
  const shared = [...byKey].flatMap(([key, members]) => (key.startsWith('own:') ? [] : members));
  const known = poolsKnown(account, shared, account.markets);
  return [...byKey].map(([key, members]): Pool => {
    const only = members[0]!;
    if (key.startsWith('own:')) {
      const posted = dec(only.position.margin);
      const result = dec(only.position.unrealisedPnl);
      return { key, shared: false, members, equity: posted === null || result === null ? null : add(posted, result) };
    }
    const spare = known ? spareOf(members, key === MAIN ? dec(account.crossAvailable) : null) : null;
    return {
      key,
      shared: true,
      members,
      equity: spare === null ? null : members.reduce((sum, member) => add(sum, keeps(member, member.value)), spare),
    };
  });
}

/** An isolated position's own liquidation price: what the exchange says, else its margin worked out. ZERO when it has none. */
export function ownLiquidation(member: Member, equity: Scaled | null): Scaled | null {
  const { liquidationPrice } = member.position;
  if (liquidationPrice.known) return dec(liquidationPrice.value);
  if (liquidationPrice.none) return ZERO;
  if (equity === null || member.tiers === null) return null;
  return liquidationWith(member, sub(equity, keeps(member, member.value)));
}

const isPast = (member: Member, liquidation: Scaled): boolean =>
  member.size > ZERO ? member.mark <= liquidation : member.mark >= liquidation;

export interface FirstOut {
  readonly position: VenuePosition;
  readonly at: string;
  /** How far the price is from it now, as a share of the price. Zero or below when the price is already there. */
  readonly away: string;
  /** Every position that goes with it because they share one margin. Null for a position with a margin of its own. */
  readonly together: readonly VenuePosition[] | null;
}

/** Which position the exchange liquidates first when each price moves alone, by the exchange's own liquidation prices. */
export function firstOut(account: HurtAccount): { first: FirstOut | null; unknown: readonly VenuePosition[] } {
  let first: (FirstOut & { by: Scaled }) | null = null;
  const pools = poolsOf(account);
  for (const position of account.positions) {
    const away = liquidationDistance(position);
    const by = dec(away);
    if (!position.liquidationPrice.known || away === null || by === null || (first && by >= first.by)) continue;
    const pool = pools.find((one) => one.members.some((member) => member.position === position));
    first = {
      position,
      at: position.liquidationPrice.value,
      away,
      by,
      together: pool?.shared ? pool.members.map((member) => member.position) : null,
    };
  }
  return { first, unknown: account.positions.filter(({ liquidationPrice }) => !liquidationPrice.known && !liquidationPrice.none) };
}

// What closes a position before the exchange does, and what only looks like it.

export interface Exit {
  readonly price: string;
  readonly size: string;
  readonly by: 'stop' | 'target';
  readonly worth: StopWorth;
}

export function exitsOf(position: VenuePosition, { orders, protections }: Pick<HurtAccount, 'orders' | 'protections'>): Exit[] {
  const closing = position.side === 'long' ? 'sell' : 'buy';
  // The exchange writes a stop on the whole position, whatever its size becomes, with size 0.
  const sizeOf = (size: string) => ((dec(size) ?? ZERO) > ZERO ? size : position.size);
  const resting = (['stop_loss', 'take_profit'] as const).flatMap((role) =>
    restingExits(position, orders ?? [], role).map((order): Exit => ({
      price: order.trigger!.price,
      size: sizeOf(order.remaining),
      by: role === 'stop_loss' ? 'stop' : 'target',
      worth: stopWorth(position, order),
    })),
  );
  const followed = (protections ?? []).flatMap((one): Exit[] => {
    const price = one.currentTrigger ?? one.triggerPrice;
    const mine = one.symbol === position.symbol && one.side === closing && one.restsOn === 'engine' && one.status === 'armed';
    return mine && price !== null
      ? [{ price, size: sizeOf(one.quantity), by: one.role === 'stop_loss' ? 'stop' : 'target', worth: 'server' }]
      : [];
  });
  return [
    ...resting,
    ...followed.filter((one) => !resting.some((other) => samePrice(other.price, one.price) && samePrice(other.size, one.size))),
  ];
}

export interface Cover {
  /** How much of the position a stop that counts would close. `unread`: the stops themselves didn't load. */
  readonly kind: 'whole' | 'part' | 'none' | 'lost' | 'unread';
  readonly covers: string;
  /** The stop that counts and is met first. */
  readonly price: string | null;
  /** The nearest stop that doesn't count, and why. */
  readonly not: { readonly price: string; readonly worth: Exclude<StopWorth, 'counts'> } | null;
}

export function coverOf(
  position: VenuePosition,
  account: Pick<HurtAccount, 'orders' | 'protections'>,
  fills: readonly VenueFill[] | null = null,
): Cover {
  const far = (exit: Exit) => abs(sub(dec(exit.price) ?? ZERO, dec(position.markPrice) ?? ZERO));
  const stops = exitsOf(position, account)
    .filter((exit) => exit.by === 'stop')
    .sort((a, b) => (far(a) < far(b) ? -1 : far(a) > far(b) ? 1 : 0));
  const counted = stops.filter((exit) => exit.worth === 'counts');
  const size = dec(position.size) ?? ZERO;
  const covers = smaller(
    size,
    counted.reduce((sum, exit) => add(sum, dec(exit.size) ?? ZERO), ZERO),
  );
  const other = stops.find((exit) => exit.worth !== 'counts');
  const { orders, protections } = account;
  const unread = orders === null || protections === null;
  return {
    kind:
      covers >= size
        ? 'whole'
        : unread
          ? 'unread'
          : covers > ZERO
            ? 'part'
            : !stops.length && lostStop(position, protections, fills, orders)
              ? 'lost'
              : 'none',
    covers: str(covers),
    price: counted[0]?.price ?? null,
    not: other && other.worth !== 'counts' ? { price: other.price, worth: other.worth } : null,
  };
}

const PERP = '-PERP';
/** Whether an order that waits would open a position or make one bigger, once it fills. */
export function adds(order: VenueOrder, positions: readonly VenuePosition[]): boolean {
  if (!isLive(order) || order.reduceOnly || !order.symbol.endsWith(PERP)) return false;
  const held = positions.find((one) => one.symbol === order.symbol);
  if (!held || (held.side === 'long') === (order.side === 'buy')) return true;
  return (dec(order.remaining) ?? ZERO) > (dec(held.size) ?? ZERO);
}

export interface Adding {
  readonly orders: readonly VenueOrder[];
  /** What they are worth at their own prices, together. Null when one of them can't be read. */
  readonly worth: string | null;
}

export function addingOrders({ orders, positions }: Pick<HurtAccount, 'orders' | 'positions'>): Adding {
  const adding = (orders ?? []).filter((order) => adds(order, positions));
  let sum: Scaled | null = ZERO;
  for (const order of adding) {
    const [price, size] = [dec(order.trigger?.price ?? order.price), dec(order.remaining)];
    sum = sum === null || price === null || size === null || price <= ZERO || size <= ZERO ? null : add(sum, times(price, size));
  }
  return { orders: adding, worth: sum === null ? null : str(sum) };
}

// A move of the price: what it costs, and what it closes on the way.

export interface Closing {
  readonly position: VenuePosition;
  readonly by: 'stop' | 'target' | 'liquidation';
  /** Null for a liquidation of a shared margin: every price has moved by then. */
  readonly at: string | null;
  readonly whole: boolean;
}

export interface MoveResult {
  /** What the move does to the account, before fees. A liquidation counts as everything that margin holds. */
  readonly change: string;
  readonly each: readonly { readonly position: VenuePosition; readonly change: string | null }[];
  readonly closes: readonly Closing[];
  /** Positions the move goes against, where the exchange doesn't say enough to know whether they would be liquidated. */
  readonly unknown: readonly VenuePosition[];
  /** Waiting orders the price would reach that open or add to a position. They are not in `change`. */
  readonly reached: readonly VenueOrder[];
  /** Stops on the way that `change` doesn't count on, because they may not fill: a limit stop, or one on our server. */
  readonly passed: readonly VenuePosition[];
}

/** How far a market's price moves, as a share of it: minus 5% is -0.05. Null for a market that stays where it is. */
export type Move = (symbol: string) => Scaled | null;
export const percentMove = (percent: string, falls: boolean): Scaled => {
  const share = (dec(percent) ?? ZERO) / 100n;
  return falls ? -share : share;
};

interface Leg {
  readonly member: Member;
  readonly by: Scaled;
  left: Scaled;
  result: Scaled;
}
const priceAt = (leg: Leg, way: Scaled): Scaled => add(leg.member.mark, times(leg.member.mark, times(leg.by, way)));
const openResult = (leg: Leg, way: Scaled): Scaled => times(leg.left, sub(priceAt(leg, way), leg.member.mark));

/** When a price is met on the way: 0 now, SCALE at the end of the move. Null when the move doesn't reach it. */
function metAt(leg: Leg, price: Scaled): Scaled | null {
  if (leg.by === ZERO) return null;
  const share = ratio(sub(price, leg.member.mark), leg.member.mark);
  const way = share === null ? null : ratio(share, leg.by);
  return way === null || way < ZERO || way > SCALE ? null : way;
}

/**
 * Where the exchange liquidates what is left of a position when only its price moves. Its own number holds for the position as it stands.
 * Once a stop has closed a part of one that shares its margin, the rest needs less of what is left, so it is worked out again. ZERO when
 * nothing liquidates it, null when the exchange doesn't say enough.
 */
function liquidationOf({ shared, equity }: Pool, legs: readonly Leg[], leg: Leg): Scaled | null {
  if (!shared || legs.every((one) => one.left === one.member.size)) return ownLiquidation(leg.member, equity);
  if (equity === null || leg.member.tiers === null) return null;
  const rest: Member = { ...leg.member, size: leg.left, value: times(leg.left, leg.member.mark) };
  const spare = legs.reduce((sum, one) => sub(add(sum, one.result), keeps(one.member, times(one.left, one.member.mark))), equity);
  return liquidationWith(rest, spare);
}

function runPool(pool: Pool, account: HurtAccount, move: Move) {
  const legs = pool.members.map((member): Leg => ({ member, by: move(member.position.symbol) ?? ZERO, left: member.size, result: ZERO }));
  const closes: Closing[] = [];
  const met = legs.flatMap((leg) =>
    exitsOf(leg.member.position, account).flatMap((exit) => {
      const price = dec(exit.price);
      const size = dec(exit.size);
      const way = price === null ? null : metAt(leg, price);
      return price === null || size === null || way === null ? [] : [{ leg, exit, price, size, way }];
    }),
  );
  const mayMiss = ({ by, worth }: Exit) => by === 'stop' && (worth === 'limit' || worth === 'server');
  const stops = met.filter(({ exit }) => !mayMiss(exit)).sort((a, b) => (a.way < b.way ? -1 : a.way > b.way ? 1 : 0));
  // One position alone goes by the price the exchange gives for it. Several that share a margin go together, by what is left of it.
  const alone = legs.length === 1 ? legs[0]! : null;
  /** Of a position alone: where what is left of it is liquidated, and whether that was ever not known on the way. */
  let own: Scaled | null = null;
  let unread = false;
  const outBy = (way: Scaled): boolean => {
    if (alone) {
      own = liquidationOf(pool, legs, alone);
      unread ||= own === null;
      const ownWay = own === null || own === ZERO ? null : isPast(alone.member, own) ? ZERO : metAt(alone, own);
      return ownWay !== null && ownWay <= way;
    }
    if (pool.equity === null) return false;
    const worth = legs.reduce((sum, leg) => add(sum, add(leg.result, openResult(leg, way))), pool.equity);
    return worth <= legs.reduce((sum, leg) => add(sum, keeps(leg.member, times(leg.left, priceAt(leg, way)))), ZERO);
  };
  const standing = () => legs.some((leg) => leg.left !== ZERO);
  let out = false;
  for (const { leg, exit, price, size, way } of stops) {
    if (outBy(way)) {
      out = true;
      break;
    }
    const part = smaller(abs(leg.left), size);
    if (part <= ZERO) continue;
    const signed = leg.left > ZERO ? part : -part;
    leg.result = add(leg.result, times(signed, sub(price, leg.member.mark)));
    leg.left = sub(leg.left, signed);
    closes.push({ position: leg.member.position, by: exit.by, at: exit.price, whole: leg.left === ZERO });
  }
  if (!out && standing()) out = outBy(SCALE);
  if (out)
    for (const leg of legs)
      if (leg.left !== ZERO)
        closes.push({
          position: leg.member.position,
          by: 'liquidation',
          at: alone && own !== null ? str(own) : null,
          whole: leg.left === leg.member.size,
        });
  const each = legs.map((leg) => ({
    position: leg.member.position,
    change: !out ? add(leg.result, openResult(leg, SCALE)) : alone ? add(leg.result, lostWith(pool, leg)) : null,
  }));
  const change = out && !alone ? -pool.equity! : each.reduce((sum, one) => add(sum, one.change ?? ZERO), ZERO);
  const blind = alone ? unread || (out && pool.equity === null) : pool.equity === null;
  return {
    change,
    each,
    closes,
    unknown: blind && change < ZERO ? pool.members.map((one) => one.position) : [],
    passed: [...new Set(met.filter(({ exit }) => mayMiss(exit)).map(({ leg }) => leg.member.position))],
  };
}

/** The margin that goes with what is still open when it is liquidated: its part of a margin of its own, or all that is left of a shared one. */
function lostWith({ shared, equity }: Pool, leg: Leg): Scaled {
  const share = ratio(abs(leg.left), abs(leg.member.size)) ?? SCALE;
  if (equity === null) return openResult(leg, SCALE);
  return shared ? -add(equity, leg.result) : -times(equity, share);
}

/**
 * Where what is left of a position is liquidated when its price alone goes there, with what its stops close on the way. `at` is null when
 * nothing is left or nothing liquidates it. Null when the exchange doesn't say enough.
 */
export function liquidationAfterStops(account: HurtAccount, position: VenuePosition): { readonly at: string | null } | null {
  const isIt = ({ position: one }: Member) => one.symbol === position.symbol && one.side === position.side;
  const pool = poolsOf(account).find(({ members }) => members.some(isIt));
  if (!pool) return null;
  const legs = pool.members.map((member): Leg => ({ member, by: ZERO, left: member.size, result: ZERO }));
  const leg = legs.find(({ member }) => isIt(member))!;
  const { mark, size: held } = leg.member;
  const stops = exitsOf(position, account)
    .flatMap(({ by, worth, ...exit }) => {
      const [price, size] = [dec(exit.price), dec(exit.size)];
      return by === 'stop' && worth !== 'limit' && worth !== 'server' && price !== null && size !== null ? [{ price, size }] : [];
    })
    .sort((a, b) => (abs(sub(a.price, mark)) < abs(sub(b.price, mark)) ? -1 : 1));
  let at = liquidationOf(pool, legs, leg);
  for (const { price, size } of stops) {
    if (at === null) return null;
    if (at !== ZERO && (held > ZERO ? price <= at : price >= at)) break;
    const part = smaller(abs(leg.left), size);
    const signed = leg.left > ZERO ? part : -part;
    leg.result = add(leg.result, times(signed, sub(price, mark)));
    leg.left = sub(leg.left, signed);
    if (leg.left === ZERO) return { at: null };
    at = liquidationOf(pool, legs, leg);
  }
  return at === null ? null : { at: at === ZERO ? null : str(at) };
}

function reachedBy(account: HurtAccount, move: Move): VenueOrder[] {
  return (account.orders ?? []).filter((order) => {
    const by = move(order.symbol);
    const held = account.positions.find((one) => one.symbol === order.symbol);
    const market = marketOf(account, order.symbol);
    const mark = dec(held?.markPrice ?? (market?.mark.known ? market.mark.value : null));
    const price = dec(order.trigger?.price ?? order.price);
    if (!adds(order, account.positions) || !by || mark === null || price === null) return false;
    const end = add(mark, times(mark, by));
    return by < ZERO ? price <= mark && price >= end : price >= mark && price <= end;
  });
}

export function moveBy(account: HurtAccount, move: Move): MoveResult {
  const ran = poolsOf(account).map((pool) => runPool(pool, account, move));
  return {
    change: str(ran.reduce((sum, one) => add(sum, one.change), ZERO)),
    each: ran.flatMap((one) => one.each.map(({ position, change }) => ({ position, change: change === null ? null : str(change) }))),
    closes: ran.flatMap((one) => one.closes),
    unknown: ran.flatMap((one) => one.unknown),
    reached: reachedBy(account, move),
    passed: ran.flatMap((one) => one.passed),
  };
}

// The time without an outside price.

export interface LongClose {
  readonly symbol: string;
  readonly closesAt: string;
  readonly reopensAt: string | null;
  readonly bandBps: number;
  readonly bandMoves: number;
}

const closeOf = (market: HurtMarket | null): LongClose | null => {
  const close = market?.session.known ? market.session.value.longClose : null;
  return market && close ? { symbol: market.symbol, ...close } : null;
};

/** Whether a market may follow an outside price: it has published hours, an operator runs it, or it isn't in the list of markets. */
const mayFollowOutside = (market: HurtMarket | null): boolean =>
  market === null || (market.session.known && Boolean(market.session.value.schedule)) || byOperator(market);

/** What a market is about, from its listing. Null when it isn't in the list of markets, or its operator doesn't say. */
export function kindOf(account: Pick<HurtAccount, 'markets'>, symbol: string): 'stocks' | 'crypto' | 'other' | null {
  const market = marketOf(account, symbol);
  if (market === null) return null;
  const covers = market.session.known ? market.session.value.schedule?.covers : undefined;
  if (covers) return covers === 'stocks' || covers === 'indices' ? 'stocks' : 'other';
  return byOperator(market) ? null : 'crypto';
}

export interface Weekend {
  readonly positions: readonly {
    readonly position: VenuePosition;
    readonly close: LongClose;
    readonly away: string | null;
    /** Whether liquidation is nearer than the price may move at first in that time. */
    readonly inside: boolean;
  }[];
  readonly orders: readonly { readonly order: VenueOrder; readonly close: LongClose }[];
  /** Held or ordered in a market whose hours nobody publishes, or that isn't in the list of markets. */
  readonly unknown: readonly string[];
}

export function weekendOf(account: HurtAccount): Weekend {
  const orders = (account.orders ?? []).filter(isLive);
  const symbols = [...new Set([...account.positions, ...orders].map((one) => one.symbol))];
  return {
    positions: account.positions.flatMap((position) => {
      const close = closeOf(marketOf(account, position.symbol));
      if (!close) return [];
      const away = liquidationDistance(position);
      const near = dec(away);
      return [{ position, close, away, inside: near !== null && near <= BigInt(close.bandBps) * BPS }];
    }),
    orders: orders.flatMap((order) => {
      const close = closeOf(marketOf(account, order.symbol));
      return close ? [{ order, close }] : [];
    }),
    unknown: symbols.filter((symbol) => {
      const market = marketOf(account, symbol);
      return mayFollowOutside(market) && closeOf(market) === null;
    }),
  };
}

// The price a missing stop is offered at.

const USUAL_STOP = 3n * PERCENT;

/** 3% from the price, or half way to the liquidation when that is nearer. The person sees it, and changes it, before it is sent. */
export function stopToOffer(position: VenuePosition): string | null {
  const mark = dec(position.markPrice);
  if (mark === null || mark <= ZERO) return null;
  const away = dec(liquidationDistance(position));
  if (away !== null && away <= ZERO) return null;
  const by = away === null ? USUAL_STOP : smaller(USUAL_STOP, away / 2n);
  return str(add(mark, times(mark, position.side === 'long' ? -by : by)));
}

/** What one percent against a position costs. */
export function percentCosts(position: VenuePosition): string | null {
  const size = dec(position.size);
  const mark = dec(position.markPrice);
  return size === null || mark === null ? null : str(times(times(size, mark), PERCENT));
}
