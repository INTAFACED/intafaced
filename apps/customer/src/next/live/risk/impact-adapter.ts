/**
 * Bridges INTAFACED's live account/market/money state (`HurtAccount`, `VenueMarket`, `Have`, `Place`, `Bill`)
 * to the pure BigInt `draft-impact.ts` engine and projects post-draft cross-margin liquidations for `suppose.ts`.
 *
 * Caching strategy: what a trial in any market shares (orders, positions, bills, markets) is worked out once for each live read. Each
 * market tried on top of it keeps an immutable `ImpactAccount` of its own for as long as its book is the same, so that
 * `assessDraftImpact`'s `WeakMap` caches stay warm across keystrokes, market switches and rows that each try another market.
 */
import { coinName } from '@intafaced/contracts/coin-name';
import { add, dec, str, ZERO } from '../../../data/decimal';
import { PAR_ASSETS } from '../../../features/money/screen/standing';
import { MAIN, poolOf, type HurtAccount, type HurtMarket } from '../../../features/trade/risk/hurt';
import type { VenueMarket, VenuePosition } from '../../../features/trade/venue-api';
import type { Bill, Draft, DraftImpact, Known, Preview } from '../../plug';
import type { Gap, Place } from '../../plug/money';
import type { SafePot } from '../../plug/safe-money';
import type { Have } from '../money/have';
import type { Depth } from '../orders/cost';
import { isVenueOrderWorking } from '../orders/order-status';
import { isFree, resolveSafeTarget } from '../lines/safe/target';
import { toImpactBills } from './bills';
import {
  assessDraftImpact,
  formatDec,
  mmOf,
  parseDec,
  SCALE,
  type ImpactAccount,
  type ImpactDraft,
  type ImpactMarket,
  type ImpactOrder,
  type ImpactPosition,
  type MarginTier,
  type WhatKillsMeResult,
} from './draft-impact';

type Open = Extract<Draft, { do: 'open' }>;
type Setting = Pick<VenuePosition, 'leverageBps' | 'marginMode'>;
export type ImpactVenueMarket = Pick<
  VenueMarket,
  | 'symbol'
  | 'kind'
  | 'quoteAsset'
  | 'mark'
  | 'tickSize'
  | 'lotSize'
  | 'minOrderNotional'
  | 'maxLeverageBps'
  | 'marginTiers'
  | 'takerFeeBps'
  | 'makerFeeBps'
  | 'funding'
  | 'listedBy'
  | 'marginAccount'
>;

const BPS_DIV = 10_000n;
const HOUR_SECONDS = 3_600n;
const MAIN_USDC_POOL = 'shared:USDC';

/** Exact decimal `(venueBps + platformBps) / 10_000`, rounding UP conservatively for fees. */
function bpsToRateUp(venueBpsStr: string | null | undefined, platformBpsStr: string | null | undefined = null): string | null {
  const venueScaled = parseDec(venueBpsStr);
  if (venueScaled === null || venueScaled < 0n) return null;
  let total = venueScaled;
  if (platformBpsStr !== null && platformBpsStr !== undefined) {
    const platScaled = parseDec(platformBpsStr);
    if (platScaled === null || platScaled < 0n) return null;
    total += platScaled;
  }
  if (total === 0n) return '0';
  return formatDec((total + BPS_DIV - 1n) / BPS_DIV);
}

/** Exact conservative max of two optional decimal rates (null if both missing). */
function maxRate(a: string | null, b: string | null): string | null {
  if (a === null) return b;
  if (b === null) return a;
  const av = parseDec(a);
  const bv = parseDec(b);
  if (av === null) return b;
  if (bv === null) return a;
  return av >= bv ? a : b;
}

/** Exact hourly funding rate from venue intervalSeconds (`rate * 3600 / intervalSeconds`), zero floats. */
function hourlyFundingOf(market: ImpactVenueMarket): string | null {
  if (market.kind === 'spot') return null;
  if (!market.funding.known) return null;
  const { rate, intervalSeconds } = market.funding.value;
  if (!Number.isFinite(intervalSeconds) || intervalSeconds <= 0) return null;
  const r = parseDec(rate);
  if (r === null) return null;
  if (r === 0n) return '0';
  const secs = BigInt(Math.round(intervalSeconds));
  const num = r * HOUR_SECONDS;
  return formatDec(num / secs);
}

function tiersFromVenue(market: Pick<HurtMarket, 'marginTiers'>): readonly MarginTier[] | null {
  const raw = market.marginTiers?.known ? market.marginTiers.value : null;
  if (!raw || raw.length === 0) return null;
  const out: MarginTier[] = [];
  for (const t of raw) {
    const rate = parseDec(t.maintenanceRate);
    const ded = t.maintenanceDeduction === undefined && raw.length === 1 ? 0n : parseDec(t.maintenanceDeduction);
    if (rate === null || ded === null) return null;
    out.push({
      lowerBound: t.fromNotional,
      maxLeverage: Math.max(1, Math.floor(t.maxLeverageBps / 10_000)),
      maintenanceRate: formatDec(rate),
      maintenanceDeduction: formatDec(ded),
    });
  }
  return out;
}

function dexOf(market: Pick<HurtMarket, 'listedBy'>): string {
  return market.listedBy.known && market.listedBy.value.kind === 'hip3' ? market.listedBy.value.name : '';
}

function collateralOf(market: Pick<HurtMarket, 'marginAccount'>): string {
  return market.marginAccount?.known ? market.marginAccount.value.collateralAsset : 'USDC';
}

function mapVenueMarket(m: ImpactVenueMarket, platformFeeBps: string | null): ImpactMarket {
  const dex = dexOf(m);
  const isSpot = m.kind === 'spot';
  return {
    symbol: m.symbol,
    kind: isSpot ? 'spot' : 'perp',
    dex,
    collateralAsset: isSpot ? m.quoteAsset : collateralOf(m),
    mark: m.mark.known ? m.mark.value : null,
    tickSize: m.tickSize,
    lotSize: m.lotSize,
    minOrderNotional: m.minOrderNotional ?? null,
    maxLeverage: isSpot ? 1 : m.maxLeverageBps !== null ? Math.max(1, Math.floor(m.maxLeverageBps / 10_000)) : null,
    tiers: isSpot ? null : tiersFromVenue(m),
    takerFeeRate: m.takerFeeBps.known ? bpsToRateUp(m.takerFeeBps.value, platformFeeBps) : null,
    makerFeeRate: m.makerFeeBps.known ? bpsToRateUp(m.makerFeeBps.value, platformFeeBps) : null,
    hourlyFundingRate: hourlyFundingOf(m),
    crossWithdrawalFloorRate: !isSpot && dex === '' ? '0.1' : '0',
    book: null,
  };
}

const mapped = new WeakMap<ImpactVenueMarket, { readonly fee: string | null; readonly market: ImpactMarket }>();
/**
 * A market as it came is worked out once for as long as it stays the same and our fee does. Five rows that each try a trade in a market of their own
 * would otherwise work out every market there is five times at every price. Its book belongs to one trial and is never kept here.
 */
function impactMarketOf(m: ImpactVenueMarket, platformFeeBps: string | null): ImpactMarket {
  let had = mapped.get(m);
  if (!had || had.fee !== platformFeeBps) mapped.set(m, (had = { fee: platformFeeBps, market: mapVenueMarket(m, platformFeeBps) }));
  return had.market;
}

function mapHurtMarket(m: HurtMarket, fallbackSymbol?: string): ImpactMarket {
  const dex = dexOf(m);
  const isSpot = !m.symbol.endsWith('-PERP');
  return {
    symbol: fallbackSymbol ?? m.symbol,
    kind: isSpot ? 'spot' : 'perp',
    dex,
    collateralAsset: collateralOf(m),
    mark: m.mark.known ? m.mark.value : null,
    tickSize: m.tickSize,
    lotSize: '0.000001',
    minOrderNotional: null,
    maxLeverage: null,
    tiers: isSpot ? null : tiersFromVenue(m),
    takerFeeRate: null,
    makerFeeRate: null,
    hourlyFundingRate: null,
    crossWithdrawalFloorRate: !isSpot && dex === '' ? '0.1' : '0',
    book: null,
  };
}

function mapPositions(positions: readonly VenuePosition[]): readonly ImpactPosition[] {
  return positions.map((p): ImpactPosition => ({
    symbol: p.symbol,
    side: p.side,
    size: p.size,
    entryPrice: p.entryPrice,
    markPrice: p.markPrice,
    marginMode: p.marginMode,
    leverage: Math.max(1, Math.floor(p.leverageBps / 10_000)),
    margin: p.margin,
    unrealisedPnl: p.unrealisedPnl,
    isolatedEquity: null,
    liquidationPrice: p.liquidationPrice.known
      ? { known: true, value: p.liquidationPrice.value }
      : p.liquidationPrice.none
        ? { known: false, none: true }
        : { known: false },
  }));
}

type VenueOrder = NonNullable<HurtAccount['orders']>[number];
type Protection = NonNullable<HurtAccount['protections']>[number];

/** Null: it no longer rests. `positionSize`: what is held in its market, which is the size of a stop on the whole position. */
function mapOrder(o: VenueOrder, positionSize: string | undefined): ImpactOrder | null {
  if (!isVenueOrderWorking(o.status)) return null;
  const trig = o.trigger ?? null;
  // Already-triggered or failed triggers are no longer resting protection.
  if (trig && trig.state !== 'waiting') return null;
  const isTrig = trig !== null;
  const kind: ImpactOrder['kind'] = isTrig ? (trig.role === 'take_profit' ? 'target' : 'stop') : 'limit';
  const reliability: ImpactOrder['reliability'] = isTrig && o.type === 'limit' ? 'exchange_limit' : 'exchange_market';
  const remaining = isTrig && o.reduceOnly && parseDec(o.remaining) === 0n ? (positionSize ?? o.remaining) : o.remaining;
  // Only pass USD-denominated locks as dollar margin (never pass a locked spot coin quantity such as BTC as dollars).
  const lockedIsUsd = o.lockedAsset === '' || PAR_ASSETS.has(coinName(o.lockedAsset));
  return {
    id: o.venueClientOrderId ?? o.venueOrderId ?? `${o.symbol}:${o.side}:${o.price}`,
    symbol: o.symbol,
    side: o.side,
    kind,
    remaining,
    price: o.price,
    triggerPrice: trig ? trig.price : null,
    reduceOnly: o.reduceOnly,
    reliability,
    lockedMargin: lockedIsUsd && o.locked && o.locked !== '0' ? o.locked : null,
    ...(o.waitsForEntry ? { waitsForEntry: true } : {}),
  };
}

function mapProtection(p: Protection): ImpactOrder | null {
  if (p.restsOn !== 'engine' || p.status !== 'armed') return null;
  const trigPx = p.currentTrigger ?? p.triggerPrice;
  if (trigPx === null) return null;
  return {
    id: `server:${p.id}`,
    symbol: p.symbol,
    side: p.side,
    kind: p.role === 'take_profit' ? 'target' : 'stop',
    remaining: p.quantity,
    price: p.limitPrice ?? trigPx,
    triggerPrice: trigPx,
    reduceOnly: true,
    reliability: 'server',
    lockedMargin: '0',
  };
}

const mappedOrders = new WeakMap<VenueOrder, { readonly positionSize: string | undefined; readonly order: ImpactOrder | null }>();
const mappedProtections = new WeakMap<Protection, { readonly order: ImpactOrder | null }>();
const mappedLists = new WeakMap<readonly VenueOrder[], readonly ImpactOrder[]>();

/**
 * Each order is mapped once for as long as it is the same one, and the list stays the same list while all in it do. A new price makes a new
 * account around the same orders: what `draft-impact.ts` read of them then still counts.
 */
function mapOrders(account: HurtAccount): readonly ImpactOrder[] {
  const out: ImpactOrder[] = [];
  const posSizeBySymbol = new Map(account.positions.map((p) => [p.symbol, p.size]));
  for (const o of account.orders ?? []) {
    const positionSize = posSizeBySymbol.get(o.symbol);
    let had = mappedOrders.get(o);
    if (!had || had.positionSize !== positionSize) mappedOrders.set(o, (had = { positionSize, order: mapOrder(o, positionSize) }));
    if (had.order) out.push(had.order);
  }
  for (const p of account.protections ?? []) {
    let had = mappedProtections.get(p);
    if (!had) mappedProtections.set(p, (had = { order: mapProtection(p) }));
    if (had.order) out.push(had.order);
  }
  if (!account.orders) return out;
  const before = mappedLists.get(account.orders);
  if (before && before.length === out.length && before.every((one, i) => one === out[i])) return before;
  mappedLists.set(account.orders, out);
  return out;
}

/** Whether a cross position in this market stands on the account's main USDC. */
const standsOnMain = (mode: ImpactAccount['mode'], market: ImpactMarket | undefined): boolean =>
  mode === 'unified' ? (market?.collateralAsset ?? 'USDC') === 'USDC' : (market?.dex ?? '') === '';

/**
 * Reconstruct exact `shared:USDC` pool cross equity from Hyperliquid's `crossAvailable` (`E_pool - sumCrossMM`).
 * Returns `null` if `crossAvailable` is unknown or any main-USDC cross position lacks tiers/mark.
 */
function mainPoolCrossEquityOf(account: HurtAccount, marketsBySymbol: ReadonlyMap<string, ImpactMarket>): string | null {
  if (account.mode !== 'standard' && account.mode !== 'unified') return null;
  const avail = parseDec(account.crossAvailable);
  if (avail === null) return null;
  let mmSum = 0n;
  for (const p of account.positions) {
    if (p.marginMode !== 'cross') continue;
    const mkt = marketsBySymbol.get(p.symbol);
    if (!standsOnMain(account.mode, mkt)) continue;
    const sz = parseDec(p.size);
    const mk = parseDec(p.markPrice) ?? (mkt?.mark ? parseDec(mkt.mark) : null);
    if (sz === null || sz <= 0n || mk === null || mk <= 0n || !mkt?.tiers || mkt.tiers.length === 0) {
      return null;
    }
    const ntl = (sz * mk + SCALE - 1n) / SCALE;
    mmSum += mmOf(mkt.tiers, ntl);
  }
  return formatDec(avail + mmSum);
}

/** Whether a gap leaves outside cash (wallet/spending dollars) uncertain. Ignores unpriced volatile altcoins. */
function blocksOutsideCash(g: Gap): boolean {
  if (g.aside || (g.where !== null && !isFree(g.where))) return false;
  if (g.id === 'spending' || g.id.startsWith('wallet') || g.id.startsWith('leaves-')) return true;
  if (g.asset !== null && PAR_ASSETS.has(coinName(g.asset))) return true;
  return false;
}

/**
 * Fresh, exact, cash-only outside balance from the unrounded `Have` snapshot (wallet + spending par dollars only).
 * Rejects stale (`old`), silent (`stands`), unread places, and volatile non-par coins (e.g. ETH).
 */
export function safeOutsideCashFromHave(have: Known<Have> | null): string | null {
  if (!have || have.is !== 'known' || have.value.stands) return null;
  const { places, holdings, gaps } = have.value;
  if (gaps.some(blocksOutsideCash)) return null;

  const mayLeaveByWhere = new Map<'wallet' | 'spending', bigint>();
  for (const p of places) {
    if (p.aside || !isFree(p.where)) continue;
    if (p.read !== 'known') return null;
    const leaves = dec(p.mayLeave);
    if (leaves === null) return null;
    mayLeaveByWhere.set(p.where, add(mayLeaveByWhere.get(p.where) ?? ZERO, leaves));
  }

  const parByWhere = new Map<'wallet' | 'spending', bigint>();
  for (const h of holdings) {
    if (h.aside || h.onItsWay || !isFree(h.where)) continue;
    if (!PAR_ASSETS.has(coinName(h.asset))) continue;
    const v = dec(h.value);
    if (v === null) return null;
    parByWhere.set(h.where, add(parByWhere.get(h.where) ?? ZERO, v));
  }

  let total = ZERO;
  for (const [where, mayLeave] of mayLeaveByWhere) {
    const par = parByWhere.get(where) ?? ZERO;
    const usable = par < mayLeave ? par : mayLeave;
    if (usable > ZERO) total = add(total, usable);
  }
  return str(total);
}

/**
 * Fallback outside cash helper when only `places` and `gaps` are supplied (e.g. unit tests).
 * Returns `null` when places or gaps are unread, any non-trading place is not `known` (`old`/`unknown`), or a cash gap exists.
 */
export function safeOutsideCashOf(places: readonly Place[] | null, gaps: readonly Gap[] | null): string | null {
  if (places === null || gaps === null) return null;
  if (gaps.some(blocksOutsideCash)) return null;
  let total = ZERO;
  for (const p of places) {
    if (p.aside || !isFree(p.where)) continue;
    if (p.read !== 'known') return null;
    const v = dec(p.mayLeave);
    if (v === null) return null;
    total = add(total, v);
  }
  return str(total);
}

/** Extract aggregate open-orders margin hold from the `trading` place when fresh and known (`stuck` with `why: 'orders'`). */
export function openOrdersMarginHoldOf(places: readonly Place[] | null): string | null {
  if (places === null) return null;
  const trading = places.find((p) => p.where === 'trading' && !p.aside);
  if (!trading || trading.read !== 'known') return null;
  const ordersStuck = trading.stuck.find((s) => s.why === 'orders');
  return ordersStuck ? ordersStuck.amount : null;
}

/** Structural comparison for order-book snapshots so fresh `depth()` wrappers still hit the WeakMap memo. */
function sameBook(a: Depth | null, b: Depth | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  if (a.bids.length !== b.bids.length || a.asks.length !== b.asks.length) return false;
  for (let i = 0; i < a.bids.length; i += 1) {
    if (a.bids[i]!.price !== b.bids[i]!.price || a.bids[i]!.size !== b.bids[i]!.size) return false;
  }
  for (let i = 0; i < a.asks.length; i += 1) {
    if (a.asks[i]!.price !== b.asks[i]!.price || a.asks[i]!.size !== b.asks[i]!.size) return false;
  }
  return true;
}

export interface LiveImpactInputs {
  readonly account: HurtAccount;
  readonly venueMarkets: readonly ImpactVenueMarket[] | null;
  readonly tradingWithdrawable: string | null;
  readonly openOrdersMarginHold?: string | null;
  readonly safeOutsideCash: string | null;
  readonly platformFeeBps?: string | null;
  readonly bills: readonly Bill[];
  /** Unified safe-money target (active when `one-line` is on). Protects safe money and upcoming bills in one calculation. */
  readonly safeMoneyTarget?: string | null;
  readonly safePots?: readonly SafePot[] | undefined;
  /** True when safe money or upcoming bills could not be read from the account service (never act as if unset). */
  readonly safeMoneyUnread?: boolean;
  readonly draftBook: Depth | null;
  readonly draftMarketId: string;
  readonly now: number;
}

/** What a trial in any market shares, and the accounts that markets were tried on. */
interface SharedMemo {
  readonly account: HurtAccount;
  readonly venueMarkets: readonly ImpactVenueMarket[] | null;
  readonly tradingWithdrawable: string | null;
  readonly openOrdersMarginHold: string | null;
  readonly safeOutsideCash: string | null;
  readonly platformFeeBps: string | null;
  readonly bills: readonly Bill[];
  readonly safeMoneyTarget: string | null;
  readonly safePots: readonly SafePot[] | undefined;
  readonly safeMoneyUnread: boolean;
  readonly dayBucket: number;
  /** The account without the book of any market. */
  readonly shared: ImpactAccount;
  /** Where each market of the venue's listing stands in `shared.markets`. */
  readonly listedAt: ReadonlyMap<string, number>;
  readonly tried: Map<string, { readonly book: Depth; readonly built: ImpactAccount }>;
}

let lastShared: SharedMemo | null = null;

/** More markets than any page tries at once. */
const MOST_TRIED = 32;
/** Keeps it for this market, and lets go of the one that was kept first once there are too many. */
function keepFor<T>(all: Map<string, T>, symbol: string, one: T): T {
  all.delete(symbol);
  if (all.size >= MOST_TRIED) all.delete(all.keys().next().value!);
  all.set(symbol, one);
  return one;
}
/** What was worked out on top of an account, one for each market. */
function perMarket<T>(of: WeakMap<ImpactAccount, Map<string, T>>, base: ImpactAccount): Map<string, T> {
  let had = of.get(base);
  if (!had) of.set(base, (had = new Map()));
  return had;
}

/** Build (or reuse) an `ImpactAccount` so `draft-impact.ts`'s `WeakMap` caches hit on every keystroke and in every market that is tried. */
export function buildImpactAccount(inputs: LiveImpactInputs): ImpactAccount {
  const { shared, listedAt, tried } = sharedOf(inputs);
  const book = inputs.draftBook;
  const at = listedAt.get(inputs.draftMarketId);
  if (!book || at === undefined) return shared;
  const had = tried.get(inputs.draftMarketId);
  if (had && sameBook(had.book, book)) return had.built;
  const markets = [...shared.markets];
  markets[at] = { ...markets[at]!, book: { bids: book.bids, asks: book.asks } };
  return keepFor(tried, inputs.draftMarketId, { book, built: { ...shared, markets } }).built;
}

function sharedOf(inputs: LiveImpactInputs): SharedMemo {
  const dayBucket = Math.floor(inputs.now / 60_000);
  const aggHold = inputs.openOrdersMarginHold ?? null;
  const platBps = inputs.platformFeeBps ?? null;
  const safeTarget = inputs.safeMoneyTarget ?? null;
  const safeUnread = inputs.safeMoneyUnread === true;
  if (
    lastShared &&
    lastShared.account === inputs.account &&
    lastShared.venueMarkets === inputs.venueMarkets &&
    lastShared.tradingWithdrawable === inputs.tradingWithdrawable &&
    lastShared.openOrdersMarginHold === aggHold &&
    lastShared.safeOutsideCash === inputs.safeOutsideCash &&
    lastShared.platformFeeBps === platBps &&
    lastShared.bills === inputs.bills &&
    lastShared.safeMoneyTarget === safeTarget &&
    lastShared.safePots === inputs.safePots &&
    lastShared.safeMoneyUnread === safeUnread &&
    lastShared.dayBucket === dayBucket
  ) {
    return lastShared;
  }

  const marketsBySymbol = new Map<string, ImpactMarket>();
  if (inputs.venueMarkets) {
    for (const vm of inputs.venueMarkets) marketsBySymbol.set(vm.symbol, impactMarketOf(vm, platBps));
  }
  const listedAt = new Map([...marketsBySymbol.keys()].map((symbol, i) => [symbol, i]));
  for (const hm of inputs.account.markets ?? []) {
    if (!marketsBySymbol.has(hm.symbol)) {
      marketsBySymbol.set(hm.symbol, mapHurtMarket(hm));
    }
  }

  const mainEq = mainPoolCrossEquityOf(inputs.account, marketsBySymbol);
  const poolCrossEquity: Record<string, string | null> = {};
  if (mainEq !== null) poolCrossEquity[MAIN_USDC_POOL] = mainEq;

  let impactBills = toImpactBills(inputs.bills, inputs.now);
  let cashReserve = '0';
  if (safeUnread) {
    cashReserve = 'invalid';
  } else if (safeTarget !== null) {
    const resolved = resolveSafeTarget(safeTarget, inputs.bills, inputs.now, inputs.safePots);
    if (resolved.status === 'unknown') {
      cashReserve = 'invalid';
    } else if (resolved.extraCushion > 0n) {
      const hasUnlockedBill = impactBills.some((b) => !b.locked);
      if (hasUnlockedBill) {
        cashReserve = formatDec(resolved.extraCushion);
      } else {
        impactBills = [...impactBills, { id: 'safe-money', name: 'safe money', amount: formatDec(resolved.extraCushion), dueDays: 0 }];
      }
    }
  }

  const shared: ImpactAccount = {
    mode: inputs.account.mode,
    poolCrossEquity,
    tradingWithdrawable: inputs.tradingWithdrawable,
    ...(aggHold !== null ? { openOrdersMarginHold: aggHold } : {}),
    safeOutsideCash: inputs.safeOutsideCash,
    cashReserve,
    positions: mapPositions(inputs.account.positions),
    orders: mapOrders(inputs.account),
    markets: [...marketsBySymbol.values()],
    bills: impactBills,
  };
  lastShared = {
    account: inputs.account,
    venueMarkets: inputs.venueMarkets,
    tradingWithdrawable: inputs.tradingWithdrawable,
    openOrdersMarginHold: aggHold,
    safeOutsideCash: inputs.safeOutsideCash,
    platformFeeBps: platBps,
    bills: inputs.bills,
    safeMoneyTarget: safeTarget,
    safePots: inputs.safePots,
    safeMoneyUnread: safeUnread,
    dayBucket,
    shared,
    listedAt,
    tried: new Map(),
  };
  return lastShared;
}

interface FeeOverrideMemo {
  readonly taker: string | null;
  readonly maker: string | null;
  readonly built: ImpactAccount;
}
const feeOverrides = new WeakMap<ImpactAccount, Map<string, FeeOverrideMemo>>();

function withDraftFeeRates(base: ImpactAccount, symbol: string, taker: string | null, maker: string | null): ImpactAccount {
  const cur = base.markets.find((m) => m.symbol === symbol);
  if (!cur || (cur.takerFeeRate === taker && cur.makerFeeRate === maker)) return base;
  const kept = perMarket(feeOverrides, base);
  const had = kept.get(symbol);
  if (had && had.taker === taker && had.maker === maker) return had.built;
  const built: ImpactAccount = {
    ...base,
    markets: base.markets.map((m) => (m.symbol === symbol ? { ...m, takerFeeRate: taker, makerFeeRate: maker } : m)),
  };
  return keepFor(kept, symbol, { taker, maker, built }).built;
}

interface WaitsMemo {
  readonly more: string;
  readonly leverage: number;
  readonly built: ImpactAccount;
}
const waitsAt = new WeakMap<ImpactAccount, Map<string, WaitsMemo>>();

/**
 * The same account once the draft has set its leverage: own orders that wait in that market then keep `more` (`Preview.waits`), each at its own price, and
 * that much less may leave.
 */
function withWaitsAt(base: ImpactAccount, symbol: string, more: string, leverage: number): ImpactAccount {
  const made = perMarket(waitsAt, base);
  const had = made.get(symbol);
  if (had && had.more === more && had.leverage === leverage) return had.built;
  const [by, free, hold] = [parseDec(more), parseDec(base.tradingWithdrawable), parseDec(base.openOrdersMarginHold ?? null)];
  if (by === null || !Number.isInteger(leverage) || leverage < 1) return base;
  const noLower = (amount: bigint): string => formatDec(amount > 0n ? amount : 0n);
  /** The same order, where it keeps what it kept. */
  const at = (o: ImpactOrder): ImpactOrder => {
    if (o.symbol !== symbol || o.lockedMargin === null || o.triggerPrice !== null) return o;
    const [left, price] = [parseDec(o.remaining), parseDec(o.price)];
    if (left === null || price === null) return o;
    const lockedMargin = formatDec((up(left, price) + BigInt(leverage) - 1n) / BigInt(leverage));
    return lockedMargin === o.lockedMargin ? o : { ...o, lockedMargin };
  };
  const orders = base.orders.map(at);
  const built: ImpactAccount = {
    ...base,
    ...(free === null ? {} : { tradingWithdrawable: noLower(free - by) }),
    ...(hold === null ? {} : { openOrdersMarginHold: noLower(hold + by) }),
    orders: orders.every((o, i) => o === base.orders[i]) ? base.orders : orders,
  };
  return keepFor(made, symbol, { more, leverage, built }).built;
}

/** What the smaller order leaves room for: every open trade a hundredth against the person, and a thousandth more to get into this one. */
const ROOM_MOVE = SCALE / 100n;
const ROOM_ENTRY = SCALE / 1_000n;
const up = (a: bigint, b: bigint): bigint => (a * b + SCALE - 1n) / SCALE;
const plus = (amount: string | null, by: bigint): string | null => {
  const was = parseDec(amount);
  return was === null ? amount : formatDec(was + by);
};

const moved = new WeakMap<ImpactAccount, Map<string, ImpactAccount>>();
/** The same account once that has happened, for an order in `symbol`. Each amount rounds against the person. */
function afterMove(base: ImpactAccount, symbol: string): ImpactAccount {
  const kept = perMarket(moved, base);
  const had = kept.get(symbol);
  if (had) return had;
  let lost = 0n;
  let held = 0n;
  const positions = base.positions.map((p): ImpactPosition => {
    const market = base.markets.find((m) => m.symbol === p.symbol);
    const size = parseDec(p.size);
    const mark = parseDec(p.markPrice) ?? parseDec(market?.mark);
    if (size === null || size <= 0n || mark === null || mark <= 0n) return p;
    const by = up(mark, ROOM_MOVE);
    const loss = up(size, by);
    if (p.marginMode === 'cross' && standsOnMain(base.mode, market)) {
      lost += loss;
      // A short that goes against somebody is worth more, and so it holds more margin too.
      if (p.side === 'short') held += (loss + BigInt(p.leverage) - 1n) / BigInt(p.leverage);
    }
    return {
      ...p,
      markPrice: formatDec(p.side === 'long' ? mark - by : mark + by),
      unrealisedPnl: plus(p.unrealisedPnl, -loss)!,
      isolatedEquity: plus(p.isolatedEquity ?? null, -loss),
    };
  });
  const free = parseDec(base.tradingWithdrawable);
  const left = free === null ? null : free - lost - held;
  const pool = base.poolCrossEquity[MAIN_USDC_POOL] ?? null;
  const account: ImpactAccount = {
    ...base,
    positions,
    markets: base.markets.map((m) =>
      m.symbol === symbol ? { ...m, takerFeeRate: plus(m.takerFeeRate, ROOM_ENTRY), makerFeeRate: plus(m.makerFeeRate, ROOM_ENTRY) } : m,
    ),
    poolCrossEquity: pool === null ? base.poolCrossEquity : { ...base.poolCrossEquity, [MAIN_USDC_POOL]: plus(pool, -lost)! },
    tradingWithdrawable: left === null ? base.tradingWithdrawable : formatDec(left > 0n ? left : 0n),
  };
  return keepFor(kept, symbol, account);
}

/**
 * The largest size that is safe now, and still is once the prices have gone a little against the person. At the very edge the next price
 * brings the warning back for a few cents. The warning itself is never judged with this room: it says what is true now.
 */
function cutWithRoom(account: ImpactAccount, draft: ImpactDraft, exact: WhatKillsMeResult): WhatKillsMeResult['smallestCut'] {
  const now = exact.smallestCut;
  if (now.is !== 'cut' || now.maxSafeSize === null) return now;
  const then = assessDraftImpact(afterMove(account, draft.symbol), draft).smallestCut;
  if (then.is === 'unknown') return now;
  const most = parseDec(now.maxSafeSize)!;
  // Nothing left to protect after that move: then no size of this order has room.
  const size = then.is === 'none_needed' ? 0n : (parseDec(then.maxSafeSize) ?? 0n);
  if (size >= most) return now;
  if (size > 0n && assessDraftImpact(account, { ...draft, size: formatDec(size) }).status !== 'safe') return now;
  const whole = parseDec(draft.size)!;
  return then.is === 'cut'
    ? then
    : {
        is: 'skip_order',
        maxSafeSize: '0',
        minCutBase: formatDec(whole),
        minCutQuote: exact.draftFillPrice === null ? null : formatDec(up(whole, parseDec(exact.draftFillPrice)!)),
        belowMinOrder: false,
      };
}

function unknownImpact(reason: string, withdrawableBefore: string | null): DraftImpact {
  return {
    status: 'unknown',
    unknownReasons: [reason],
    withdrawableBefore,
    withdrawableAfter: null,
    tradesInDanger: [],
    billsInDanger: [],
    smallestCut: {
      is: 'unknown',
      maxSafeSize: null,
      minCutBase: null,
      minCutQuote: null,
      belowMinOrder: false,
      why: reason,
    },
  };
}

const billRow = (b: WhatKillsMeResult['bills'][number]): DraftImpact['billsInDanger'][number] => ({
  id: b.id,
  name: b.name,
  amount: b.amount,
  dueDays: b.dueDays,
  cumulativeNeeded: b.cumulativeNeeded,
  availableAfter: b.availableAfter,
  shortfallBefore: b.shortfallBefore,
  shortfallAfter: b.shortfallAfter,
  beforeLiquidation: b.beforeLiquidation,
});

function toPlugImpact(res: WhatKillsMeResult, outsideCash: string | null, reserve: string | null): DraftImpact {
  return {
    status: res.status,
    unknownReasons: res.unknownReasons,
    withdrawableBefore: res.withdrawableBefore,
    withdrawableAfter: res.withdrawableAfter,
    outsideCash,
    ...(reserve !== null ? { reserve } : {}),
    tradesInDanger: res.tradesInDanger.map((t) => ({
      market: t.symbol,
      side: t.side,
      liqBefore: t.liqBefore.is === 'price' ? t.liqBefore.price : null,
      liqAfter: t.liqAfter.is === 'price' ? t.liqAfter.price : null,
      roomBefore: t.roomBefore,
      roomAfter: t.roomAfter,
      reasons: t.reasons,
    })),
    billsInDanger: res.billsInDanger.map(billRow),
    bills: res.bills.map((b) => ({ ...billRow(b), after: b.statusAfter })),
    smallestCut: res.smallestCut,
  };
}

/** Run `assessDraftImpact` for a live `open` draft and return `DraftImpact` to attach to `Preview`. */
export function assessLiveDraft(inputs: LiveImpactInputs, draft: Open, preview: Preview, setting: Setting | null): DraftImpact | undefined {
  const size = parseDec(preview.size);
  if (size === null || size <= 0n) return undefined;

  const held = inputs.account.positions.find((p) => p.symbol === draft.market) ?? null;
  const venueMarket = inputs.venueMarkets?.find((m) => m.symbol === draft.market) ?? null;
  const isSpot = venueMarket ? venueMarket.kind === 'spot' : !draft.market.endsWith('-PERP');
  if (!isSpot && !held && !setting) {
    return unknownImpact('Margin mode is unread for this market.', inputs.tradingWithdrawable);
  }
  const marginMode: 'cross' | 'isolated' = isSpot ? 'cross' : (held?.marginMode ?? setting!.marginMode);
  const rawLev =
    draft.leverage !== undefined
      ? Number(draft.leverage)
      : held
        ? Math.floor(held.leverageBps / 10_000)
        : setting
          ? Math.floor(setting.leverageBps / 10_000)
          : Number.NaN;
  const leverage = isSpot ? 1 : rawLev;

  // Market preview.fee is reckoned at preview.worst when valid on the order's side; divide by that notional to recover exact fee rate.
  const worstScaled = draft.kind === 'market' ? parseDec(preview.worst) : null;
  const priceScaled = parseDec(preview.price);
  const validWorst =
    worstScaled !== null &&
    worstScaled > 0n &&
    (priceScaled === null || (draft.side === 'long' ? worstScaled >= priceScaled : worstScaled <= priceScaled));

  const asItIs = buildImpactAccount(inputs);
  let impactAccount = preview.waits === undefined ? asItIs : withWaitsAt(asItIs, draft.market, preview.waits, leverage);
  const draftMktInAcc = impactAccount.markets.find((m) => m.symbol === draft.market);
  if (draftMktInAcc) {
    // On spot buys where the fee is paid in the received base coin, or isolated perps where Hyperliquid takes the fee out of
    // the isolated margin itself (rules.ts afterOpen), free cash outflow is the margin alone without charging the fee twice.
    const spotBuyFeeInBase =
      isSpot && draft.side === 'long' && preview.arrives !== undefined && !PAR_ASSETS.has(coinName(preview.arrives.asset));
    const isoFeeFromMargin = !isSpot && marginMode === 'isolated' && preview.fee !== null && draftMktInAcc.takerFeeRate !== null;
    if (spotBuyFeeInBase || isoFeeFromMargin) {
      impactAccount = withDraftFeeRates(impactAccount, draft.market, '0', '0');
    } else {
      const feeDec = dec(preview.fee);
      const valDec = validWorst && worstScaled !== null ? (size * worstScaled + SCALE - 1n) / SCALE : dec(preview.value);
      const previewRate = feeDec !== null && valDec !== null && valDec > ZERO ? str((feeDec * SCALE + valDec - 1n) / valDec) : null;
      if (previewRate !== null) {
        // Reconcile with Preview's total fee (includes platform/builder fee and taker/maker classification even without depth).
        const nextTaker = maxRate(draftMktInAcc.takerFeeRate, previewRate);
        const nextMaker = maxRate(draftMktInAcc.makerFeeRate, previewRate);
        impactAccount = withDraftFeeRates(impactAccount, draft.market, nextTaker, nextMaker);
      }
    }
  }

  // Evaluate filled consequences for both market orders and limit orders so impact agrees with dangersAfter and catches crossing limits without depth.
  const impactDraft: ImpactDraft = {
    symbol: draft.market,
    side: draft.side,
    size: preview.size!,
    // One that waits for a breakout takes nothing until it fires, and nobody is asked again then. So it counts as the trade it becomes, at the price it gets there.
    kind: draft.when === undefined ? draft.kind : 'limit',
    limitPrice: draft.when !== undefined ? preview.price : draft.kind === 'limit' ? (draft.price ?? preview.price ?? null) : null,
    leverage,
    marginMode,
    stop: draft.stop === 'none' ? null : draft.stop,
    target: draft.target === 'none' ? null : draft.target,
    assumeFilled: true,
  };

  const exact = assessDraftImpact(impactAccount, impactDraft);
  const raw = { ...exact, smallestCut: cutWithRoom(impactAccount, impactDraft, exact) };
  const reserve = parseDec(impactAccount.cashReserve);
  const out = toPlugImpact(raw, inputs.safeOutsideCash, reserve !== null && reserve > 0n ? formatDec(reserve) : null);
  if (inputs.account.orders === null) {
    const reason = 'Open orders could not be read.';
    return {
      ...out,
      status: out.status === 'danger' ? 'danger' : 'unknown',
      unknownReasons: out.unknownReasons.includes(reason) ? out.unknownReasons : [...out.unknownReasons, reason],
      smallestCut:
        out.smallestCut.is === 'unknown'
          ? out.smallestCut
          : { is: 'unknown', maxSafeSize: null, minCutBase: null, minCutQuote: null, belowMinOrder: false, why: reason },
    };
  }
  return out;
}

interface CrossProjResult {
  readonly liqsBySymbol: ReadonlyMap<string, VenuePosition['liquidationPrice']>;
  readonly crossAvailable: string | null;
}

interface CrossProjMemo {
  readonly account: HurtAccount;
  readonly market: string;
  readonly side: Open['side'];
  readonly size: string | null;
  readonly price: string | null;
  readonly fee: string | null;
  readonly value: string | null;
  readonly margin: string | null;
  readonly marginMode: Setting['marginMode'];
  readonly leverageBps: number;
  readonly result: CrossProjResult;
}
let lastCrossProj: CrossProjMemo | null = null;

/**
 * Project exact post-draft liquidation prices for every OTHER open cross-margin position in the same shared pool,
 * plus exact post-draft `crossAvailable` (`spareAfter`), for `suppose.ts`.
 * Works for BOTH cross AND isolated drafts (an isolated open/add also draws its initial margin + fee from shared USDC).
 */
export function projectCrossAfter(account: HurtAccount, draft: Open, then: Preview, mine: Setting): CrossProjResult {
  if (
    lastCrossProj &&
    lastCrossProj.account === account &&
    lastCrossProj.market === draft.market &&
    lastCrossProj.side === draft.side &&
    lastCrossProj.size === then.size &&
    lastCrossProj.price === then.price &&
    lastCrossProj.fee === then.fee &&
    lastCrossProj.value === then.value &&
    lastCrossProj.margin === then.margin &&
    lastCrossProj.marginMode === mine.marginMode &&
    lastCrossProj.leverageBps === mine.leverageBps
  ) {
    return lastCrossProj.result;
  }

  const liqsBySymbol = new Map<string, VenuePosition['liquidationPrice']>();
  const marketsBySymbol = new Map<string, ImpactMarket>();
  for (const hm of account.markets ?? []) {
    marketsBySymbol.set(hm.symbol, mapHurtMarket(hm));
  }
  const mainEq = mainPoolCrossEquityOf(account, marketsBySymbol);
  const poolCrossEquity: Record<string, string | null> = {};
  if (mainEq !== null) poolCrossEquity[MAIN_USDC_POOL] = mainEq;

  const draftMkt = marketsBySymbol.get(draft.market);
  const feeDec = dec(then.fee);
  const valDec = dec(then.value);
  const feeRate = feeDec !== null && valDec !== null && valDec > ZERO ? str((feeDec * SCALE + valDec - 1n) / valDec) : null;
  if (draftMkt) {
    const sharedFeeRate = mine.marginMode === 'isolated' && feeRate !== null ? '0' : feeRate;
    marketsBySymbol.set(draft.market, {
      ...draftMkt,
      takerFeeRate: sharedFeeRate,
      makerFeeRate: sharedFeeRate,
    });
  }

  const impactAccount: ImpactAccount = {
    mode: account.mode,
    poolCrossEquity,
    tradingWithdrawable: null,
    safeOutsideCash: null,
    cashReserve: '0',
    positions: mapPositions(account.positions),
    orders: mapOrders(account),
    markets: [...marketsBySymbol.values()],
    bills: [],
  };

  const leverage = Math.max(1, Math.floor(mine.leverageBps / 10_000));
  const impactDraft: ImpactDraft = {
    symbol: draft.market,
    side: draft.side,
    size: then.size!,
    kind: 'limit',
    limitPrice: then.price!,
    leverage,
    marginMode: mine.marginMode,
    assumeFilled: true,
  };

  const res = assessDraftImpact(impactAccount, impactDraft);
  for (const t of res.otherTrades) {
    if (t.marginMode !== 'cross') continue;
    if (t.liqAfter.is === 'price') {
      liqsBySymbol.set(t.symbol, { known: true, value: t.liqAfter.price });
    } else if (t.liqAfter.is === 'none') {
      liqsBySymbol.set(t.symbol, { known: false, none: true });
    } else {
      liqsBySymbol.set(t.symbol, { known: false });
    }
  }

  // Recompute exact post-draft crossAvailable (main pool spare after fee + adverse fill + deltaMM or isolated margin draw).
  let crossAvailable: string | null = null;
  const draftHurtMkt = account.markets?.find((m) => m.symbol === draft.market) ?? null;
  const draftPool = poolOf({ symbol: draft.market, side: draft.side, marginMode: 'cross' }, draftHurtMkt, account.mode);
  if (draftPool !== MAIN) {
    crossAvailable = account.crossAvailable;
  } else if (account.crossAvailable !== null) {
    const availBefore = parseDec(account.crossAvailable);
    const held = account.positions.find((p) => p.symbol === draft.market) ?? null;
    const sizeAdded = parseDec(then.size);
    const fillPx = parseDec(then.price);
    const fee = parseDec(then.fee);
    if (availBefore !== null && sizeAdded !== null && fillPx !== null && fee !== null) {
      if (mine.marginMode === 'isolated') {
        const isoMargin = parseDec(then.margin) ?? ((sizeAdded * fillPx + SCALE - 1n) / SCALE + BigInt(leverage) - 1n) / BigInt(leverage);
        crossAvailable = formatDec(availBefore - isoMargin);
      } else if (draftMkt?.tiers && draftMkt.tiers.length > 0) {
        const markPx = parseDec(held?.markPrice ?? (draftHurtMkt?.mark.known ? draftHurtMkt.mark.value : null));
        if (markPx !== null && markPx > 0n) {
          const oldAbs = held ? (parseDec(held.size) ?? 0n) : 0n;
          const newAbs = oldAbs + sizeAdded;
          const ds = draft.side === 'long' ? sizeAdded : -sizeAdded;
          const num = ds * (markPx - fillPx);
          const rawFill = num >= 0n ? num / SCALE : -((-num + SCALE - 1n) / SCALE);
          const fillDelta = rawFill < 0n ? rawFill : 0n;
          const oldMM = oldAbs > 0n ? mmOf(draftMkt.tiers, (oldAbs * markPx + SCALE - 1n) / SCALE) : 0n;
          const newMM = mmOf(draftMkt.tiers, (newAbs * markPx + SCALE - 1n) / SCALE);
          crossAvailable = formatDec(availBefore - fee + fillDelta - (newMM - oldMM));
        }
      }
    }
  }

  const result: CrossProjResult = { liqsBySymbol, crossAvailable };
  lastCrossProj = {
    account,
    market: draft.market,
    side: draft.side,
    size: then.size,
    price: then.price,
    fee: then.fee,
    value: then.value,
    margin: then.margin,
    marginMode: mine.marginMode,
    leverageBps: mine.leverageBps,
    result,
  };
  return result;
}
