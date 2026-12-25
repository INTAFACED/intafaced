import { liquidationPriceOf, maintenanceMarginOf, type DeductedMarginTier } from '@intafaced/venue-contracts';
import { SCALE, ZERO, add, dec, ratio, str, sub, times, type Scaled } from '../../../data/decimal';
import type { ProtectionView, VenueAccountMode, VenueFill, VenueMarket, VenueOrder, VenuePosition } from '../venue-api';
import { guardsNow, samePrice, stopWorth, type StopWorth } from '../screen/futures/exit-figures';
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

const EMPTY_MARKETS: ReadonlyMap<string, HurtMarket> = new Map();
const marketsBySymbolCache = new WeakMap<readonly HurtMarket[], ReadonlyMap<string, HurtMarket>>();
function marketMapOf(markets: HurtAccount['markets']): ReadonlyMap<string, HurtMarket> {
  if (!markets) return EMPTY_MARKETS;
  let by = marketsBySymbolCache.get(markets);
  if (!by) {
    const map = new Map<string, HurtMarket>();
    for (const one of markets) if (!map.has(one.symbol)) map.set(one.symbol, one);
    by = map;
    marketsBySymbolCache.set(markets, by);
  }
  return by;
}

export const marketOf = ({ markets }: Pick<HurtAccount, 'markets'>, symbol: string): HurtMarket | null =>
  marketMapOf(markets).get(symbol) ?? null;

const positionsBySymbolCache = new WeakMap<readonly VenuePosition[], ReadonlyMap<string, VenuePosition>>();
function positionBySymbol(positions: readonly VenuePosition[], symbol: string): VenuePosition | undefined {
  let by = positionsBySymbolCache.get(positions);
  if (!by) {
    const map = new Map<string, VenuePosition>();
    for (const one of positions) if (!map.has(one.symbol)) map.set(one.symbol, one);
    by = map;
    positionsBySymbolCache.set(positions, by);
  }
  return by.get(symbol);
}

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

interface PoolMeta {
  readonly pool: Pool;
  readonly memberKeeps: readonly Scaled[];
  readonly totalKeeps: Scaled;
  readonly alreadyOut: boolean;
}

interface PoolsIndex {
  readonly markets: HurtAccount['markets'];
  readonly mode: HurtAccount['mode'];
  readonly crossAvailable: HurtAccount['crossAvailable'];
  readonly pools: readonly Pool[];
  readonly metas: readonly PoolMeta[];
  readonly byPosition: ReadonlyMap<VenuePosition, PoolMeta>;
  readonly bySymbol: ReadonlyMap<string, readonly PoolMeta[]>;
  readonly alreadyOut: readonly PoolMeta[];
}

const poolsCache = new WeakMap<readonly VenuePosition[], PoolsIndex>();

function poolsIndexOf(account: HurtAccount): PoolsIndex {
  const cached = poolsCache.get(account.positions);
  if (cached && cached.markets === account.markets && cached.mode === account.mode && cached.crossAvailable === account.crossAvailable)
    return cached;
  const byKey = new Map<string, Member[]>();
  const shared: Member[] = [];
  for (const position of account.positions) {
    const market = marketOf(account, position.symbol);
    const member = memberOf(position, market);
    if (!member) continue;
    const key = poolOf(position, market, account.mode);
    let list = byKey.get(key);
    if (!list) byKey.set(key, (list = []));
    list.push(member);
    if (!key.startsWith('own:')) shared.push(member);
  }
  const known = poolsKnown(account, shared, account.markets);
  const pools: Pool[] = [];
  const metas: PoolMeta[] = [];
  const byPosition = new Map<VenuePosition, PoolMeta>();
  const bySymbol = new Map<string, PoolMeta[]>();
  const alreadyOut: PoolMeta[] = [];
  for (const [key, members] of byKey) {
    const only = members[0]!;
    const memberKeeps = members.map((member) => keeps(member, member.value));
    const totalKeeps = memberKeeps.reduce((sum, one) => add(sum, one), ZERO);
    let pool: Pool;
    let outNow: boolean;
    if (key.startsWith('own:')) {
      const posted = dec(only.position.margin);
      const result = dec(only.position.unrealisedPnl);
      const equity = posted === null || result === null ? null : add(posted, result);
      pool = { key, shared: false, members, equity };
      if (members.length === 1) {
        const own = ownLiquidation(only, equity);
        outNow = own !== null && own !== ZERO && isPast(only, own);
      } else outNow = equity !== null && equity <= totalKeeps;
    } else {
      const spare = known ? spareOf(members, key === MAIN ? dec(account.crossAvailable) : null) : null;
      const equity = spare === null ? null : add(spare, totalKeeps);
      pool = { key, shared: true, members, equity };
      if (members.length === 1) {
        const own = ownLiquidation(only, equity);
        outNow = own !== null && own !== ZERO && isPast(only, own);
      } else outNow = spare !== null && spare <= ZERO;
    }
    const meta: PoolMeta = { pool, memberKeeps, totalKeeps, alreadyOut: outNow };
    pools.push(pool);
    metas.push(meta);
    if (outNow) alreadyOut.push(meta);
    for (const member of members) {
      byPosition.set(member.position, meta);
      const sym = member.position.symbol;
      let list = bySymbol.get(sym);
      if (!list) bySymbol.set(sym, (list = []));
      if (list[list.length - 1] !== meta) list.push(meta);
    }
  }
  const index: PoolsIndex = {
    markets: account.markets,
    mode: account.mode,
    crossAvailable: account.crossAvailable,
    pools,
    metas,
    byPosition,
    bySymbol,
    alreadyOut,
  };
  poolsCache.set(account.positions, index);
  return index;
}

export function poolsOf(account: HurtAccount): Pool[] {
  return [...poolsIndexOf(account).pools];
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
  const { byPosition } = poolsIndexOf(account);
  for (const position of account.positions) {
    const away = liquidationDistance(position);
    const by = dec(away);
    if (!position.liquidationPrice.known || away === null || by === null || (first && by >= first.by)) continue;
    const pool = byPosition.get(position)?.pool;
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

interface IndexedOrders {
  readonly stops: VenueOrder[];
  readonly targets: VenueOrder[];
}
const restingOrdersCache = new WeakMap<readonly VenueOrder[], ReadonlyMap<string, IndexedOrders>>();
function restingOrdersFor(orders: readonly VenueOrder[], symbol: string, side: 'buy' | 'sell'): IndexedOrders | undefined {
  let by = restingOrdersCache.get(orders);
  if (!by) {
    const map = new Map<string, IndexedOrders>();
    for (const o of orders) {
      if (!o.reduceOnly || !guardsNow(o)) continue;
      const role = o.trigger?.role;
      if (role !== 'stop_loss' && role !== 'take_profit') continue;
      const key = `${o.symbol}\0${o.side}`;
      let bucket = map.get(key);
      if (!bucket) map.set(key, (bucket = { stops: [], targets: [] }));
      if (role === 'stop_loss') bucket.stops.push(o);
      else bucket.targets.push(o);
    }
    by = map;
    restingOrdersCache.set(orders, by);
  }
  return by.get(`${symbol}\0${side}`);
}

const followedProtectionsCache = new WeakMap<readonly ProtectionView[], ReadonlyMap<string, readonly ProtectionView[]>>();
const EMPTY_FOLLOWED: readonly ProtectionView[] = [];
function followedProtectionsFor(protections: readonly ProtectionView[], symbol: string, side: 'buy' | 'sell'): readonly ProtectionView[] {
  let by = followedProtectionsCache.get(protections);
  if (!by) {
    const map = new Map<string, ProtectionView[]>();
    for (const one of protections) {
      if (one.restsOn !== 'engine' || one.status !== 'armed') continue;
      if ((one.currentTrigger ?? one.triggerPrice) === null) continue;
      const key = `${one.symbol}\0${one.side}`;
      const list = map.get(key);
      if (list) list.push(one);
      else map.set(key, [one]);
    }
    by = map;
    followedProtectionsCache.set(protections, by);
  }
  return by.get(`${symbol}\0${side}`) ?? EMPTY_FOLLOWED;
}

interface CachedExits {
  readonly orders: HurtAccount['orders'];
  readonly protections: HurtAccount['protections'];
  readonly exits: readonly Exit[];
}
const exitsByPositionCache = new WeakMap<VenuePosition, CachedExits>();
const EMPTY_EXITS: readonly Exit[] = [];

function cachedExitsOf(position: VenuePosition, { orders, protections }: Pick<HurtAccount, 'orders' | 'protections'>): readonly Exit[] {
  if (!orders?.length && !protections?.length) return EMPTY_EXITS;
  const cached = exitsByPositionCache.get(position);
  if (cached && cached.orders === orders && cached.protections === protections) return cached.exits;
  const closing = position.side === 'long' ? 'sell' : 'buy';
  // The exchange writes a stop on the whole position, whatever its size becomes, with size 0.
  const sizeOf = (size: string) => ((dec(size) ?? ZERO) > ZERO ? size : position.size);
  const bucket = orders?.length ? restingOrdersFor(orders, position.symbol, closing) : undefined;
  const resting: Exit[] = [];
  if (bucket) {
    for (const order of bucket.stops) {
      resting.push({
        price: order.trigger!.price,
        size: sizeOf(order.remaining),
        by: 'stop',
        worth: stopWorth(position, order),
      });
    }
    for (const order of bucket.targets) {
      resting.push({
        price: order.trigger!.price,
        size: sizeOf(order.remaining),
        by: 'target',
        worth: stopWorth(position, order),
      });
    }
  }
  const followed = protections?.length
    ? followedProtectionsFor(protections, position.symbol, closing).map((one): Exit => ({
        price: (one.currentTrigger ?? one.triggerPrice)!,
        size: sizeOf(one.quantity),
        by: one.role === 'stop_loss' ? 'stop' : 'target',
        worth: 'server',
      }))
    : [];
  const exits =
    followed.length === 0
      ? resting
      : [
          ...resting,
          ...followed.filter((one) => !resting.some((other) => samePrice(other.price, one.price) && samePrice(other.size, one.size))),
        ];
  exitsByPositionCache.set(position, { orders, protections, exits });
  return exits;
}

export function exitsOf(position: VenuePosition, account: Pick<HurtAccount, 'orders' | 'protections'>): Exit[] {
  return [...cachedExitsOf(position, account)];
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
  const stops = cachedExitsOf(position, account)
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
  const held = positionBySymbol(positions, order.symbol);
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

function runPool(meta: PoolMeta, account: HurtAccount, move: Move, useStops = true, full = true) {
  const { pool, memberKeeps, totalKeeps } = meta;
  const legs: Leg[] = [];
  const moving: { readonly leg: Leg; readonly baseKeep: Scaled }[] = [];
  for (let i = 0; i < pool.members.length; i += 1) {
    const member = pool.members[i]!;
    const by = move(member.position.symbol) ?? ZERO;
    const leg: Leg = { member, by, left: member.size, result: ZERO };
    legs.push(leg);
    if (by !== ZERO) moving.push({ leg, baseKeep: memberKeeps[i]! });
  }
  const closes: Closing[] = [];
  const met: { readonly leg: Leg; readonly exit: Exit; readonly price: Scaled; readonly size: Scaled; readonly way: Scaled }[] = [];
  if (useStops && moving.length > 0) {
    for (const { leg } of moving) {
      for (const exit of cachedExitsOf(leg.member.position, account)) {
        const price = dec(exit.price);
        const size = dec(exit.size);
        const way = price === null ? null : metAt(leg, price);
        if (price !== null && size !== null && way !== null) met.push({ leg, exit, price, size, way });
      }
    }
  }
  const mayMiss = ({ by, worth }: Exit) => by === 'stop' && (worth === 'limit' || worth === 'server');
  const stops = met.filter(({ exit }) => !mayMiss(exit)).sort((a, b) => (a.way < b.way ? -1 : a.way > b.way ? 1 : 0));
  // One position alone goes by the price the exchange gives for it. Several that share a margin go together, by what is left of it.
  const alone = legs.length === 1 ? legs[0]! : null;
  let staticKeeps = totalKeeps;
  for (const { baseKeep } of moving) staticKeeps = sub(staticKeeps, baseKeep);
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
    let worth = pool.equity;
    let needed = staticKeeps;
    for (const { leg } of moving) {
      worth = add(worth, add(leg.result, openResult(leg, way)));
      needed = add(needed, keeps(leg.member, times(leg.left, priceAt(leg, way))));
    }
    return worth <= needed;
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
    if (full) closes.push({ position: leg.member.position, by: exit.by, at: exit.price, whole: leg.left === ZERO });
  }
  if (!out && standing()) out = outBy(SCALE);
  if (full && out)
    for (const leg of legs)
      if (leg.left !== ZERO)
        closes.push({
          position: leg.member.position,
          by: 'liquidation',
          at: alone && own !== null ? str(own) : null,
          whole: leg.left === leg.member.size,
        });
  const each = full
    ? legs.map((leg) => ({
        position: leg.member.position,
        change: !out ? add(leg.result, openResult(leg, SCALE)) : alone ? add(leg.result, lostWith(pool, leg)) : null,
      }))
    : [];
  let change: Scaled;
  if (out && !alone) change = -pool.equity!;
  else if (full) change = each.reduce((sum, one) => add(sum, one.change ?? ZERO), ZERO);
  else if (out && alone) change = add(alone.result, lostWith(pool, alone));
  else change = moving.reduce((sum, { leg }) => add(sum, add(leg.result, openResult(leg, SCALE))), ZERO);
  const blind = alone ? unread || (out && pool.equity === null) : pool.equity === null;
  return {
    change,
    each,
    closes,
    unknown: blind && change < ZERO ? pool.members.map((one) => one.position) : [],
    passed: full ? [...new Set(met.filter(({ exit }) => mayMiss(exit)).map(({ leg }) => leg.member.position))] : [],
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
  const index = poolsIndexOf(account);
  const pool = index.byPosition.get(position)?.pool ?? index.pools.find(({ members }) => members.some(isIt));
  if (!pool) return null;
  const legs = pool.members.map((member): Leg => ({ member, by: ZERO, left: member.size, result: ZERO }));
  const leg = legs.find(({ member }) => isIt(member))!;
  const { mark, size: held } = leg.member;
  const stops = cachedExitsOf(position, account)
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
  const orders = account.orders;
  if (!orders || orders.length === 0) return [];
  return orders.filter((order) => {
    const by = move(order.symbol);
    if (!by || !adds(order, account.positions)) return false;
    const held = positionBySymbol(account.positions, order.symbol);
    const market = marketOf(account, order.symbol);
    const mark = dec(held?.markPrice ?? (market?.mark.known ? market.mark.value : null));
    const price = dec(order.trigger?.price ?? order.price);
    if (mark === null || price === null) return false;
    const end = add(mark, times(mark, by));
    return by < ZERO ? price <= mark && price >= end : price >= mark && price <= end;
  });
}

/**
 * What moving a single symbol by `share` costs the account (before fees), evaluating only affected pools
 * (plus any pool already past liquidation, matching `moveBy`).
 */
export function moveOnly(
  account: HurtAccount,
  symbol: string,
  share: Scaled,
  stops = true,
): { readonly change: Scaled; readonly unknown: readonly VenuePosition[] } {
  const index = poolsIndexOf(account);
  const affected = share === ZERO ? [] : (index.bySymbol.get(symbol) ?? []);
  const move: Move = (s) => (s === symbol ? share : null);
  let change = ZERO;
  let unknown: VenuePosition[] | null = null;
  const evalPool = (meta: PoolMeta) => {
    const ran = runPool(meta, account, move, stops, false);
    change = add(change, ran.change);
    if (ran.unknown.length > 0) {
      unknown ??= [];
      unknown.push(...ran.unknown);
    }
  };
  for (const meta of affected) evalPool(meta);
  for (const meta of index.alreadyOut) {
    if (!affected.includes(meta)) evalPool(meta);
  }
  return { change, unknown: unknown ?? [] };
}

export function moveBy(account: HurtAccount, move: Move): MoveResult {
  const index = poolsIndexOf(account);
  const ran = index.metas.map((meta) => {
    if (!meta.alreadyOut && meta.pool.members.every((member) => (move(member.position.symbol) ?? ZERO) === ZERO)) {
      return {
        change: ZERO,
        each: meta.pool.members.map((member) => ({ position: member.position, change: ZERO as Scaled | null })),
        closes: [] as Closing[],
        unknown: [] as VenuePosition[],
        passed: [] as VenuePosition[],
      };
    }
    return runPool(meta, account, move);
  });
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
