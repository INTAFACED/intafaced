/**
 * Real-time order danger engine ("WHAT KILLS ME"):
 * While typing an order, computes in exact BigInt arithmetic (zero floats):
 *   1. Exact post-draft liquidation price, distance, and stop invalidation of every OTHER open position
 *      (including cross-margin contagion across standard and unified Hyperliquid accounts), plus immediate
 *      self-liquidation of the drafted order itself.
 *   2. Exact 45-day bill safety (Due Line) using Hyperliquid's real withdrawal-hold rules (10% floor on
 *      main DEX, IM floor elsewhere, unclamped deficit math, open-order margin holds, and conservative
 *      live funding carry over each bill's horizon), catching bill breaches long before liquidation.
 *   3. Simultaneous multi-market crash walk with reliable market stops/targets (filled at trigger price
 *      charging taker fee, without invented future book slippage), resting limits (charging maker fee and
 *      releasing their locked margin upon fill), and funding carry.
 *   4. Smallest cut to the drafted order (in whole lotSize steps) that keeps every trade and bill safe.
 *
 * All rounding is conservative (never rounded to the platform's or user's advantage):
 *   - Fees, initial margin, maintenance margin, withdrawal holds, long liquidations, and min cut round UP.
 *   - Short liquidations, room-to-liquidation, funding carry, hold releases, and maxSafeSize round DOWN.
 *   - Anything that cannot be determined (portfolio margin, missing tiers/marks/withdrawable/outside cash,
 *     empty or thin order book, malformed inputs, mixed margin modes) is reported honestly as `unknown`,
 *     never guessed, while never masking concrete known dangers.
 */

import type { CrashWalk } from './crash-walk';

export type Dec = string;

export interface MarginTier {
  readonly lowerBound: Dec;
  readonly maxLeverage: number;
  readonly maintenanceRate: Dec;
  readonly maintenanceDeduction: Dec;
}

export interface BookLevel {
  readonly price: Dec;
  readonly size: Dec;
}

export interface ImpactMarket {
  readonly symbol: string;
  readonly kind: 'perp' | 'spot';
  readonly dex: string;
  readonly collateralAsset: string;
  readonly mark: Dec | null;
  readonly tickSize: Dec;
  readonly lotSize: Dec;
  readonly minOrderNotional: Dec | null;
  readonly maxLeverage: number | null;
  readonly tiers: readonly MarginTier[] | null;
  readonly takerFeeRate: Dec | null;
  readonly makerFeeRate: Dec | null;
  readonly hourlyFundingRate: Dec | null;
  readonly crossWithdrawalFloorRate: Dec;
  readonly book?: {
    readonly bids: readonly BookLevel[];
    readonly asks: readonly BookLevel[];
  } | null;
}

export interface ImpactOrder {
  readonly id: string;
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly kind: 'limit' | 'stop' | 'target';
  readonly remaining: Dec;
  readonly price: Dec;
  readonly triggerPrice: Dec | null;
  readonly reduceOnly: boolean;
  readonly reliability: 'exchange_market' | 'exchange_limit' | 'server';
  readonly lockedMargin: Dec | null;
  readonly waitsForEntry?: boolean;
}

export interface ImpactPosition {
  readonly symbol: string;
  readonly side: 'long' | 'short';
  readonly size: Dec;
  readonly entryPrice: Dec;
  readonly markPrice: Dec | null;
  readonly marginMode: 'cross' | 'isolated';
  readonly leverage: number;
  /** Initial posted margin (excluding unrealised PnL). */
  readonly margin: Dec;
  readonly unrealisedPnl: Dec;
  /** Total isolated equity (`posted + uPnL`). Used when non-null; else `margin + unrealisedPnl`. */
  readonly isolatedEquity?: Dec | null;
  readonly liquidationPrice: { readonly known: true; readonly value: Dec } | { readonly known: false; readonly none?: true };
}

export interface ImpactBill {
  readonly id: string;
  readonly name: string;
  readonly amount: Dec;
  readonly dueDays: number;
  readonly locked?: boolean;
}

export interface ImpactAccount {
  readonly mode: 'standard' | 'unified' | 'portfolio_margin' | null;
  readonly poolCrossEquity: Readonly<Record<string, Dec | null>>;
  readonly tradingWithdrawable: Dec | null;
  readonly openOrdersMarginHold?: Dec | null;
  readonly safeOutsideCash: Dec | null;
  readonly cashReserve?: Dec;
  readonly positions: readonly ImpactPosition[];
  readonly orders: readonly ImpactOrder[];
  readonly markets: readonly ImpactMarket[];
  readonly bills: readonly ImpactBill[];
}

export interface ImpactDraft {
  readonly symbol: string;
  readonly side: 'long' | 'short';
  readonly size: Dec;
  readonly kind: 'market' | 'limit';
  readonly limitPrice?: Dec | null;
  readonly leverage: number;
  readonly marginMode: 'cross' | 'isolated';
  readonly stop?: Dec | null;
  readonly target?: Dec | null;
  readonly assumeFilled?: boolean;
}

export interface CrashScenario {
  readonly prices: Readonly<Record<string, Dec>>;
  readonly horizonDays: number;
  readonly includeCarry?: boolean;
  readonly checkBillsAtCrashDayOnly?: boolean;
}

/** A crash and what walks an account through it. No page asks for one, so the walk is a file of its own (`crash-walk.ts`) that no page downloads. */
export interface Crash extends CrashScenario {
  readonly walk: CrashWalk;
}

export type LiqState = { readonly is: 'price'; readonly price: Dec } | { readonly is: 'none' } | { readonly is: 'unknown' };

export type TradeDangerReason = 'liquidated_now' | 'stop_invalidated' | 'near_liquidation' | 'liquidated_in_crash' | 'unknown';

export interface TradeImpact {
  readonly symbol: string;
  readonly side: 'long' | 'short';
  readonly marginMode: 'cross' | 'isolated';
  readonly poolKey: string;
  readonly liqBefore: LiqState;
  readonly liqAfter: LiqState;
  readonly roomBefore: Dec | null;
  readonly roomAfter: Dec | null;
  readonly reasons: readonly TradeDangerReason[];
  readonly preExisting: readonly TradeDangerReason[];
  readonly putInDanger: boolean;
  readonly uncertain: boolean;
}

export interface BillImpact {
  readonly id: string;
  readonly name: string;
  readonly amount: Dec;
  readonly dueDays: number;
  readonly cumulativeNeeded: Dec;
  readonly availableBefore: Dec | null;
  readonly availableAfter: Dec | null;
  readonly shortfallBefore: Dec | null;
  readonly shortfallAfter: Dec | null;
  readonly statusBefore: 'covered' | 'breached' | 'unknown';
  readonly statusAfter: 'covered' | 'breached' | 'unknown';
  readonly putInDanger: boolean;
  readonly beforeLiquidation: boolean;
  readonly uncertain: boolean;
}

export interface SmallestCutResult {
  readonly is: 'none_needed' | 'cut' | 'skip_order' | 'unknown';
  readonly maxSafeSize: Dec | null;
  readonly minCutBase: Dec | null;
  readonly minCutQuote: Dec | null;
  readonly belowMinOrder: boolean;
  readonly why?: string;
}

export interface WhatKillsMeResult {
  readonly status: 'safe' | 'danger' | 'unknown';
  readonly unknownReasons: readonly string[];
  readonly draftFillPrice: Dec | null;
  readonly draftFee: Dec | null;
  readonly draftNotional: Dec | null;
  readonly withdrawableBefore: Dec | null;
  readonly withdrawableAfter: Dec | null;
  readonly otherTrades: readonly TradeImpact[];
  readonly bills: readonly BillImpact[];
  readonly tradesInDanger: readonly TradeImpact[];
  readonly billsInDanger: readonly BillImpact[];
  readonly smallestCut: SmallestCutResult;
}

// ---------------------------------------------------------------- exact BigInt math

export const SCALE = 10n ** 18n;
const NEAR_LIQ_THRESHOLD = 10n ** 17n; // 0.10 (10%)
const HOURS_PER_DAY = 24n;
const MAX_BILL_DAYS = 45;
const MAX_EXACT_SCAN_STEPS = 1000n;
export const MAIN_USDC_POOL = 'shared:USDC';

export function parseDec(raw: Dec | null | undefined): bigint | null {
  if (raw === null || raw === undefined || typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s) return null;
  const neg = s.startsWith('-');
  const u = neg ? s.slice(1) : s.startsWith('+') ? s.slice(1) : s;
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(u)) return null;
  const dot = u.indexOf('.');
  const whole = dot === -1 ? u : u.slice(0, dot) || '0';
  const frac = dot === -1 ? '' : u.slice(dot + 1);
  if (frac.length > 18) {
    // Preserve truncation only beyond 1e-18 (sub-attodollar); exact for all <=18 dp inputs.
    const scaled = BigInt(whole) * SCALE + BigInt(frac.slice(0, 18));
    return neg && scaled !== 0n ? -scaled : scaled;
  }
  const scaled = BigInt(whole) * SCALE + BigInt(frac.padEnd(18, '0'));
  return neg && scaled !== 0n ? -scaled : scaled;
}

function isValidLev(lev: number): boolean {
  return typeof lev === 'number' && Number.isFinite(lev) && Number.isInteger(lev) && lev >= 1;
}

export function formatDec(v: bigint): Dec {
  if (v === 0n) return '0';
  const neg = v < 0n;
  const a = neg ? -v : v;
  const w = a / SCALE;
  const r = a % SCALE;
  if (r === 0n) return `${neg ? '-' : ''}${w}`;
  const f = r.toString().padStart(18, '0').replace(/0+$/, '');
  return `${neg ? '-' : ''}${w}.${f}`;
}

export function divCeil(a: bigint, b: bigint): bigint {
  // b > 0n
  if (a >= 0n) return (a + b - 1n) / b;
  return a / b;
}

export function divFloor(a: bigint, b: bigint): bigint {
  // b > 0n
  if (a >= 0n) return a / b;
  return -((-a + b - 1n) / b);
}

export function mulCeil(a: bigint, b: bigint): bigint {
  return divCeil(a * b, SCALE);
}

function mulFloor(a: bigint, b: bigint): bigint {
  return divFloor(a * b, SCALE);
}

export function divScaledFloor(a: bigint, b: bigint): bigint {
  return divFloor(a * SCALE, b);
}

export function absBig(v: bigint): bigint {
  return v < 0n ? -v : v;
}

function maxBig(a: bigint, b: bigint): bigint {
  return a > b ? a : b;
}

export function minBig(a: bigint, b: bigint): bigint {
  return a < b ? a : b;
}

// ---------------------------------------------------------------- parsed internal structures

interface ParsedTier {
  readonly rate: bigint;
  readonly deduction: bigint;
}

interface ParsedBookLevel {
  readonly price: bigint;
  readonly size: bigint;
}

export interface ParsedMarket {
  readonly raw: ImpactMarket;
  readonly symbol: string;
  readonly kind: 'perp' | 'spot';
  readonly dex: string;
  readonly collateralAsset: string;
  readonly mark: bigint | null;
  readonly tickSize: bigint | null;
  readonly lotSize: bigint | null;
  readonly minOrderNotional: bigint | null;
  readonly maxLeverage: number | null;
  readonly tiers: readonly ParsedTier[] | null;
  readonly takerFeeRate: bigint | null;
  readonly makerFeeRate: bigint | null;
  readonly hourlyFundingRate: bigint | null;
  readonly crossWithdrawalFloorRate: bigint | null;
  readonly hasBook: boolean;
  readonly bookMalformed: boolean;
  readonly bids: readonly ParsedBookLevel[] | null;
  readonly asks: readonly ParsedBookLevel[] | null;
}

export interface ParsedOrder {
  readonly id: string;
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly kind: 'limit' | 'stop' | 'target';
  readonly remaining: bigint;
  readonly price: bigint;
  readonly triggerPrice: bigint | null;
  readonly reduceOnly: boolean;
  readonly reliability: 'exchange_market' | 'exchange_limit' | 'server';
  readonly lockedMargin: bigint | null;
  readonly waitsForEntry: boolean;
}

export interface ParsedPosition {
  readonly index: number;
  readonly raw: ImpactPosition;
  readonly symbol: string;
  readonly side: 'long' | 'short';
  readonly signedSize: bigint;
  readonly absSize: bigint;
  readonly entryPrice: bigint;
  readonly mark: bigint | null;
  readonly marginMode: 'cross' | 'isolated';
  readonly leverage: number;
  readonly margin: bigint;
  readonly unrealisedPnl: bigint;
  readonly isolatedEquity: bigint | null;
  readonly liqKnown: bigint | null;
  readonly liqNone: boolean;
  readonly market: ParsedMarket | null;
  readonly poolKey: string;
  readonly reliableStops: readonly bigint[]; // valid-side armed reliable stop prices for this position
}

interface ParsedBill {
  readonly id: string;
  readonly name: string;
  readonly amount: bigint;
  readonly dueDays: number;
  readonly checkDay: number;
  readonly cumAmount: bigint;
  readonly cumulativeNeeded: bigint | null;
}

interface LiqCalc {
  readonly state: LiqState;
  readonly price: bigint | null;
  readonly liquidatedNow: boolean;
  readonly room: bigint | null;
}

export function mmOf(tiers: readonly MarginTier[] | readonly ParsedTier[], notional: bigint): bigint {
  if (notional <= 0n || tiers.length === 0) return 0n;
  let best = 0n;
  for (let i = 0; i < tiers.length; i += 1) {
    const t = tiers[i]!;
    const rate = 'rate' in t ? t.rate : (parseDec(t.maintenanceRate) ?? 0n);
    const ded = 'deduction' in t ? t.deduction : (parseDec(t.maintenanceDeduction) ?? 0n);
    const val = mulCeil(notional, rate) - ded;
    if (val > best) best = val;
  }
  return best;
}

export function mmOfParsed(tiers: readonly ParsedTier[], notional: bigint): bigint {
  if (notional <= 0n || tiers.length === 0) return 0n;
  let best = 0n;
  for (let i = 0; i < tiers.length; i += 1) {
    const t = tiers[i]!;
    const val = mulCeil(notional, t.rate) - t.deduction;
    if (val > best) best = val;
  }
  return best;
}

export function singleMarketLiqPrice(
  tiers: readonly MarginTier[],
  signedSize: bigint,
  mark: bigint,
  step: bigint,
  poolEquity: bigint | null,
  totalPoolMM: bigint,
): LiqState {
  const parsed: ParsedTier[] = [];
  for (const t of tiers) {
    const r = parseDec(t.maintenanceRate);
    const d = parseDec(t.maintenanceDeduction);
    if (r === null || d === null) return { is: 'unknown' };
    parsed.push({ rate: r, deduction: d });
  }
  return calcLiq(parsed, signedSize, mark, step, poolEquity, totalPoolMM).state;
}

function calcLiq(
  tiers: readonly ParsedTier[] | null,
  signedSize: bigint,
  mark: bigint | null,
  step: bigint | null,
  poolEquity: bigint | null,
  totalPoolMM: bigint,
): LiqCalc {
  if (
    poolEquity === null ||
    !tiers ||
    tiers.length === 0 ||
    mark === null ||
    mark <= 0n ||
    signedSize === 0n ||
    step === null ||
    step <= 0n
  ) {
    return { state: { is: 'unknown' }, price: null, liquidatedNow: false, room: null };
  }
  const spare = poolEquity - totalPoolMM;
  if (spare <= 0n) {
    return {
      state: { is: 'price', price: formatDec(mark) },
      price: mark,
      liquidatedNow: true,
      room: 0n,
    };
  }
  const long = signedSize > 0n;
  const q = long ? signedSize : -signedSize;
  const mmSelf = mmOfParsed(tiers, mulCeil(q, mark));
  const avail = spare + mmSelf; // E_pool - MM_others

  let raw: bigint | null = null;
  if (long) {
    for (let i = 0; i < tiers.length; i += 1) {
      const t = tiers[i]!;
      const den = q * (SCALE - t.rate);
      if (den <= 0n) return { state: { is: 'unknown' }, price: null, liquidatedNow: false, room: null };
      const num = q * mark * SCALE - (avail + t.deduction) * SCALE * SCALE;
      const cand = divCeil(num, den);
      if (raw === null || cand > raw) raw = cand;
    }
    if (raw === null || raw <= 0n) {
      return { state: { is: 'none' }, price: null, liquidatedNow: false, room: null };
    }
    const tickPx = divCeil(raw, step) * step;
    const room = tickPx >= mark ? 0n : divScaledFloor(mark - tickPx, mark);
    return {
      state: { is: 'price', price: formatDec(tickPx) },
      price: tickPx,
      liquidatedNow: false,
      room,
    };
  } else {
    for (let i = 0; i < tiers.length; i += 1) {
      const t = tiers[i]!;
      const den = q * (SCALE + t.rate);
      const num = q * mark * SCALE + (avail + t.deduction) * SCALE * SCALE;
      const cand = divFloor(num, den);
      if (raw === null || cand < raw) raw = cand;
    }
    if (raw === null || raw <= 0n) {
      return {
        state: { is: 'price', price: formatDec(mark) },
        price: mark,
        liquidatedNow: true,
        room: 0n,
      };
    }
    const tickPx = divFloor(raw, step) * step;
    if (tickPx <= 0n) {
      return {
        state: { is: 'price', price: formatDec(mark) },
        price: mark,
        liquidatedNow: true,
        room: 0n,
      };
    }
    const room = tickPx <= mark ? 0n : divScaledFloor(tickPx - mark, mark);
    return {
      state: { is: 'price', price: formatDec(tickPx) },
      price: tickPx,
      liquidatedNow: false,
      room,
    };
  }
}

export function poolKeyFor(
  mode: ImpactAccount['mode'],
  marginMode: 'cross' | 'isolated',
  symbol: string,
  side: 'long' | 'short',
  market: ParsedMarket | null,
): string {
  if (marginMode === 'isolated') return `own:${symbol}:${side}`;
  if (mode === 'standard') {
    const dex = market?.dex ?? '';
    return dex === '' ? MAIN_USDC_POOL : `shared:dex:${dex}`;
  }
  return `shared:${market?.collateralAsset ?? 'USDC'}`;
}

function collateralPoolForDraft(mode: ImpactAccount['mode'], market: ParsedMarket): string | null {
  if (market.kind === 'spot') {
    if (mode === 'standard') return null; // standard spot does not share perp cross pools
    return `shared:${market.collateralAsset}`;
  }
  if (mode === 'standard') {
    return market.dex === '' ? MAIN_USDC_POOL : `shared:dex:${market.dex}`;
  }
  return `shared:${market.collateralAsset}`;
}

export function affectsMainUsdcWithdrawable(mode: ImpactAccount['mode'], market: ParsedMarket): boolean {
  if (market.kind === 'spot') return market.collateralAsset === 'USDC';
  if (mode === 'unified') return market.collateralAsset === 'USDC';
  return market.dex === '';
}

export function posHoldAt(absSize: bigint, price: bigint, leverage: number, floorRate: bigint): bigint {
  if (absSize <= 0n || price <= 0n) return 0n;
  const ntl = mulCeil(absSize, price);
  const im = divCeil(ntl, BigInt(Math.max(1, Math.trunc(leverage))));
  const fl = mulCeil(ntl, floorRate);
  return im > fl ? im : fl;
}

function stopInvalidatedAt(side: 'long' | 'short', liq: LiqCalc, stops: readonly bigint[]): boolean {
  if (stops.length === 0) return false;
  if (liq.liquidatedNow) return true;
  if (liq.state.is !== 'price' || liq.price === null) return false;
  for (let i = 0; i < stops.length; i += 1) {
    const sp = stops[i]!;
    if (side === 'long' ? liq.price >= sp : liq.price <= sp) return true;
  }
  return false;
}

function anyStopNewlyInvalidated(side: 'long' | 'short', liqBefore: LiqCalc, liqAfter: LiqCalc, stops: readonly bigint[]): boolean {
  if (stops.length === 0) return false;
  if (liqBefore.state.is === 'unknown' || liqAfter.state.is === 'unknown') return false;
  for (let i = 0; i < stops.length; i += 1) {
    const sp = stops[i]!;
    const validBefore =
      !liqBefore.liquidatedNow &&
      (liqBefore.state.is === 'none' || (liqBefore.price !== null && (side === 'long' ? liqBefore.price < sp : liqBefore.price > sp)));
    const invalidAfter =
      liqAfter.liquidatedNow || (liqAfter.price !== null && (side === 'long' ? liqAfter.price >= sp : liqAfter.price <= sp));
    if (validBefore && invalidAfter) return true;
  }
  return false;
}

// ---------------------------------------------------------------- account preparation & WeakMap cache

export interface BaselinePool {
  readonly key: string;
  readonly shared: boolean;
  readonly members: readonly ParsedPosition[];
  readonly equity: bigint | null;
  readonly explicitEquity: bigint | null;
  readonly missingDataCount: number;
  readonly totalMM: bigint;
  readonly unknownEquity: boolean;
}

interface WithdrawableBase {
  readonly known: boolean;
  readonly w0: bigint; // reported >= 0
  readonly eqBefore: bigint | null;
  readonly sumPosHoldBefore: bigint;
  readonly orderHold: bigint;
  readonly extraHold: bigint;
  readonly cappedAtZeroUnexplained: boolean;
  readonly hasUnknownMarkInPool: boolean;
}

export interface AccountPrep {
  readonly mode: ImpactAccount['mode'];
  readonly marketsBySymbol: ReadonlyMap<string, ParsedMarket>;
  readonly positions: readonly ParsedPosition[];
  readonly posBySymbol: ReadonlyMap<string, ParsedPosition>;
  readonly orders: readonly ParsedOrder[];
  readonly ordersBySymbol: ReadonlyMap<string, readonly ParsedOrder[]>;
  readonly bills: readonly ParsedBill[];
  readonly reserve: bigint | null;
  readonly safeOutsideCash: bigint | null;
  readonly pools: ReadonlyMap<string, BaselinePool>;
  readonly liqBeforeByIndex: readonly LiqCalc[];
  readonly wBase: WithdrawableBase;
  readonly modeUnknownReason: string | null;
  readonly inputUnknownReasons: readonly string[];
  readonly malformedBillReasons: readonly string[];
}

const parsedMarkets = new WeakMap<ImpactMarket, ParsedMarket>();
/** The figures of a market, read once for as long as it is the same market. Several trials ask about all of them at every price. */
function parsedMarket(m: ImpactMarket): ParsedMarket {
  const had = parsedMarkets.get(m);
  if (had) return had;
  let tiers: ParsedTier[] | null = null;
  if (m.tiers && m.tiers.length > 0) {
    const parsed: ParsedTier[] = [];
    let ok = true;
    for (const t of m.tiers) {
      const rate = parseDec(t.maintenanceRate);
      const deduction = parseDec(t.maintenanceDeduction);
      if (rate === null || deduction === null || rate < 0n || rate >= SCALE) {
        ok = false;
        break;
      }
      parsed.push({ rate, deduction });
    }
    if (ok) tiers = parsed;
  }
  let bookMalformed = false;
  const parseLevels = (levels: readonly BookLevel[] | undefined): ParsedBookLevel[] | null => {
    if (!levels) return null;
    const out: ParsedBookLevel[] = [];
    for (const lv of levels) {
      const p = parseDec(lv.price);
      const s = parseDec(lv.size);
      if (p === null || p <= 0n || s === null || s <= 0n) {
        bookMalformed = true;
      } else {
        out.push({ price: p, size: s });
      }
    }
    return out;
  };
  const hasBook = m.book !== null && m.book !== undefined;
  const bids = hasBook ? parseLevels(m.book!.bids) : null;
  const asks = hasBook ? parseLevels(m.book!.asks) : null;
  const rawTick = parseDec(m.tickSize);
  const rawLot = parseDec(m.lotSize);
  const rawFloor = parseDec(m.crossWithdrawalFloorRate);
  const rawMark = parseDec(m.mark);
  const made: ParsedMarket = {
    raw: m,
    symbol: m.symbol,
    kind: m.kind,
    dex: m.dex,
    collateralAsset: m.collateralAsset,
    mark: rawMark !== null && rawMark > 0n ? rawMark : null,
    tickSize: rawTick !== null && rawTick > 0n ? rawTick : null,
    lotSize: rawLot !== null && rawLot > 0n ? rawLot : null,
    minOrderNotional: parseDec(m.minOrderNotional),
    maxLeverage: m.maxLeverage,
    tiers,
    takerFeeRate: parseDec(m.takerFeeRate),
    makerFeeRate: parseDec(m.makerFeeRate),
    hourlyFundingRate: parseDec(m.hourlyFundingRate),
    crossWithdrawalFloorRate: rawFloor !== null && rawFloor >= 0n ? rawFloor : null,
    hasBook,
    bookMalformed,
    bids,
    asks,
  };
  parsedMarkets.set(m, made);
  return made;
}

interface ReadOrder {
  /** Null: its size or price can't be read, and then it counts for nothing but the reason. */
  readonly order: ParsedOrder | null;
  readonly unreadable: string | null;
}

const readOrders = new WeakMap<ImpactOrder, ReadOrder>();
/** The figures of an order, read once for as long as it is the same order. */
function readOrder(o: ImpactOrder): ReadOrder {
  const had = readOrders.get(o);
  if (had) return had;
  const remParsed = parseDec(o.remaining);
  const pxParsed = parseDec(o.price);
  const lockParsed = o.lockedMargin !== null ? parseDec(o.lockedMargin) : null;
  const noFigures = remParsed === null || remParsed < 0n || pxParsed === null || pxParsed < 0n;
  const noLock = o.lockedMargin !== null && (lockParsed === null || lockParsed < 0n);
  let made: ReadOrder;
  if (!o.waitsForEntry && noFigures) {
    made = { order: null, unreadable: `Working order ${o.id} on ${o.symbol} has unreadable size or price.` };
  } else {
    made = {
      order: {
        id: o.id,
        symbol: o.symbol,
        side: o.side,
        kind: o.kind,
        remaining: remParsed !== null && remParsed >= 0n ? remParsed : 0n,
        price: pxParsed !== null && pxParsed >= 0n ? pxParsed : 0n,
        triggerPrice: o.triggerPrice !== null ? parseDec(o.triggerPrice) : null,
        reduceOnly: o.reduceOnly,
        reliability: o.reliability,
        lockedMargin: lockParsed !== null && lockParsed >= 0n ? lockParsed : null,
        waitsForEntry: o.waitsForEntry === true,
      },
      unreadable: !o.waitsForEntry && noLock ? `Working order ${o.id} on ${o.symbol} has unreadable locked margin.` : null,
    };
  }
  readOrders.set(o, made);
  return made;
}

interface ParsedOrders {
  readonly orders: readonly ParsedOrder[];
  readonly bySymbol: ReadonlyMap<string, readonly ParsedOrder[]>;
  /** What the resting orders of each market keep locked together. */
  readonly lockedBySymbol: ReadonlyMap<string, bigint>;
  readonly unreadable: readonly string[];
}

const parsedOrders = new WeakMap<readonly ImpactOrder[], ParsedOrders>();
/** All orders of an account, sorted out once: a trial in another market, at another fee or after a price move asks about the same ones. */
function parsedOrdersOf(from: readonly ImpactOrder[]): ParsedOrders {
  const had = parsedOrders.get(from);
  if (had) return had;
  const orders: ParsedOrder[] = [];
  const bySymbol = new Map<string, ParsedOrder[]>();
  const lockedBySymbol = new Map<string, bigint>();
  const unreadable: string[] = [];
  for (const o of from) {
    const read = readOrder(o);
    if (read.unreadable !== null) unreadable.push(read.unreadable);
    const po = read.order;
    if (!po) continue;
    orders.push(po);
    const list = bySymbol.get(po.symbol);
    if (list) list.push(po);
    else bySymbol.set(po.symbol, [po]);
    if (!po.waitsForEntry && po.lockedMargin !== null && po.lockedMargin > 0n) {
      lockedBySymbol.set(po.symbol, (lockedBySymbol.get(po.symbol) ?? 0n) + po.lockedMargin);
    }
  }
  const made: ParsedOrders = { orders, bySymbol, lockedBySymbol, unreadable };
  parsedOrders.set(from, made);
  return made;
}

const prepCache = new WeakMap<ImpactAccount, AccountPrep>();

function prepareAccount(account: ImpactAccount): AccountPrep {
  const cached = prepCache.get(account);
  if (cached) return cached;

  const inputUnknownReasons: string[] = [];
  const malformedBillReasons: string[] = [];
  const invalidPosPools = new Set<string>();
  let anyInvalidCrossPosPool = false;

  const marketsBySymbol = new Map<string, ParsedMarket>();
  for (const m of account.markets) marketsBySymbol.set(m.symbol, parsedMarket(m));

  const { orders, bySymbol: ordersBySymbol, lockedBySymbol, unreadable } = parsedOrdersOf(account.orders);
  inputUnknownReasons.push(...unreadable);

  const positions: ParsedPosition[] = [];
  const posBySymbol = new Map<string, ParsedPosition>();
  for (let i = 0; i < account.positions.length; i += 1) {
    const p = account.positions[i]!;
    const market = marketsBySymbol.get(p.symbol) ?? null;
    const poolKey = poolKeyFor(account.mode, p.marginMode, p.symbol, p.side, market);
    const parsedSize = parseDec(p.size);
    if (parsedSize === null || parsedSize < 0n) {
      inputUnknownReasons.push(`Position size for ${p.symbol} is unreadable.`);
      invalidPosPools.add(poolKey);
      if (p.marginMode === 'cross' && !market) anyInvalidCrossPosPool = true;
      continue;
    }
    if (parsedSize === 0n) continue;
    if (!isValidLev(p.leverage)) {
      inputUnknownReasons.push(`Position leverage for ${p.symbol} is invalid.`);
      invalidPosPools.add(poolKey);
      if (p.marginMode === 'cross' && !market) anyInvalidCrossPosPool = true;
    }
    const rawPosMark = parseDec(p.markPrice);
    const mark = (rawPosMark !== null && rawPosMark > 0n ? rawPosMark : null) ?? market?.mark ?? null;

    let isoEqParsed: bigint | null = null;
    let marginParsed = parseDec(p.margin);
    let upnlParsed = parseDec(p.unrealisedPnl);
    if (p.marginMode === 'isolated') {
      if (p.isolatedEquity !== undefined && p.isolatedEquity !== null) {
        isoEqParsed = parseDec(p.isolatedEquity);
        if (isoEqParsed === null) {
          inputUnknownReasons.push(`Isolated equity for ${p.symbol} is unreadable.`);
          invalidPosPools.add(poolKey);
        }
      } else if (marginParsed === null || upnlParsed === null) {
        inputUnknownReasons.push(`Isolated margin or P&L for ${p.symbol} is unreadable.`);
        invalidPosPools.add(poolKey);
      } else {
        isoEqParsed = marginParsed + upnlParsed;
      }
    } else {
      if (p.isolatedEquity !== undefined && p.isolatedEquity !== null) isoEqParsed = parseDec(p.isolatedEquity);
    }
    if (marginParsed === null) marginParsed = 0n;
    if (upnlParsed === null) upnlParsed = 0n;

    // Collect valid-side armed reliable stops for this position
    const symOrders = ordersBySymbol.get(p.symbol) ?? [];
    const closingSide = p.side === 'long' ? 'sell' : 'buy';
    const reliableStops: bigint[] = [];
    if (mark !== null && mark > 0n) {
      for (const o of symOrders) {
        if (o.waitsForEntry || !o.reduceOnly || o.kind !== 'stop' || o.reliability !== 'exchange_market' || o.side !== closingSide)
          continue;
        const sp = o.triggerPrice ?? o.price;
        if (sp <= 0n) continue;
        if (p.side === 'long' ? sp < mark : sp > mark) reliableStops.push(sp);
      }
    }

    const pp: ParsedPosition = {
      index: positions.length,
      raw: p,
      symbol: p.symbol,
      side: p.side,
      signedSize: p.side === 'long' ? parsedSize : -parsedSize,
      absSize: parsedSize,
      entryPrice: parseDec(p.entryPrice) ?? mark ?? 0n,
      mark,
      marginMode: p.marginMode,
      leverage: isValidLev(p.leverage) ? p.leverage : 1,
      margin: marginParsed,
      unrealisedPnl: upnlParsed,
      isolatedEquity: isoEqParsed,
      liqKnown: p.liquidationPrice.known ? parseDec(p.liquidationPrice.value) : null,
      liqNone: !p.liquidationPrice.known && p.liquidationPrice.none === true,
      market,
      poolKey,
      reliableStops,
    };
    positions.push(pp);
    posBySymbol.set(p.symbol, pp);
  }

  // Group into pools
  const membersByPool = new Map<string, ParsedPosition[]>();
  for (const p of positions) {
    let list = membersByPool.get(p.poolKey);
    if (!list) {
      list = [];
      membersByPool.set(p.poolKey, list);
    }
    list.push(p);
  }

  const modeSupported = account.mode === 'standard' || account.mode === 'unified';
  const modeUnknownReason =
    account.mode === 'portfolio_margin'
      ? 'Portfolio margin cross-collateral cannot be modeled from USDC alone.'
      : account.mode === null
        ? 'Account margin mode is unknown.'
        : null;

  const pools = new Map<string, BaselinePool>();
  for (const [key, members] of membersByPool) {
    const shared = !key.startsWith('own:');
    const poolHasInvalid = invalidPosPools.has(key) || (shared && anyInvalidCrossPosPool);
    let totalMM = 0n;
    let missingDataCount = poolHasInvalid ? 1 : 0;
    for (const m of members) {
      if (!m.market || !m.market.tiers || m.mark === null || m.mark <= 0n || m.market.tickSize === null) {
        missingDataCount += 1;
      } else {
        totalMM += mmOfParsed(m.market.tiers, mulCeil(m.absSize, m.mark));
      }
    }
    const allHaveData = missingDataCount === 0;
    const explicit = shared && modeSupported && key in account.poolCrossEquity ? parseDec(account.poolCrossEquity[key]) : null;
    let equity: bigint | null = null;
    if (!shared) {
      const m = members[0]!;
      equity = poolHasInvalid ? null : m.isolatedEquity;
    } else if (modeSupported && allHaveData) {
      if (explicit !== null) {
        equity = explicit;
      } else {
        // Fallback: derive consistent spare from exchange liquidation prices
        const candidates: { spare: bigint; coarse: bigint }[] = [];
        for (const m of members) {
          if (m.liqKnown === null || m.mark === null || !m.market?.tiers || m.market.tickSize === null) continue;
          const mmAt = mmOfParsed(m.market.tiers, mulCeil(m.absSize, m.liqKnown));
          const mmSelf = mmOfParsed(m.market.tiers, mulCeil(m.absSize, m.mark));
          const pnlToAt = divFloor(m.signedSize * (m.liqKnown - m.mark), SCALE);
          const impliedSpare = mmAt - pnlToAt - mmSelf;
          candidates.push({ spare: impliedSpare, coarse: m.absSize * m.market.tickSize });
        }
        candidates.sort((a, b) => (a.coarse < b.coarse ? -1 : a.coarse > b.coarse ? 1 : 0));
        if (candidates.length > 0) {
          const spare = candidates[0]!.spare;
          const trialEq = spare + totalMM;
          let consistent = true;
          for (const m of members) {
            if (m.liqKnown === null && !m.liqNone) continue;
            const calc = calcLiq(m.market!.tiers, m.signedSize, m.mark, m.market!.tickSize, trialEq, totalMM);
            if (m.liqNone) {
              if (calc.state.is !== 'none') {
                consistent = false;
                break;
              }
            } else if (m.liqKnown !== null) {
              if (calc.price === null) {
                consistent = false;
                break;
              }
              const most = m.liqKnown > m.mark! ? m.liqKnown : m.mark!;
              if (absBig(calc.price - m.liqKnown) * 200n > most) {
                consistent = false;
                break;
              }
            }
          }
          if (consistent) equity = trialEq;
        }
      }
    }
    pools.set(key, {
      key,
      shared,
      members,
      equity: allHaveData ? equity : null,
      explicitEquity: poolHasInvalid ? null : explicit,
      missingDataCount,
      totalMM,
      unknownEquity: !allHaveData || equity === null,
    });
  }

  // Ensure any explicitly provided cross pool equities exist even if empty
  if (modeSupported) {
    for (const [key, val] of Object.entries(account.poolCrossEquity)) {
      if (!pools.has(key) && key.startsWith('shared:')) {
        const poolHasInvalid = invalidPosPools.has(key) || anyInvalidCrossPosPool;
        const eq = parseDec(val);
        pools.set(key, {
          key,
          shared: true,
          members: [],
          equity: poolHasInvalid ? null : eq,
          explicitEquity: poolHasInvalid ? null : eq,
          missingDataCount: poolHasInvalid ? 1 : 0,
          totalMM: 0n,
          unknownEquity: poolHasInvalid || eq === null,
        });
      }
    }
  }

  const liqBeforeByIndex: LiqCalc[] = positions.map((p) => {
    const pool = pools.get(p.poolKey)!;
    if (pool.unknownEquity || !p.market || !p.market.tiers || p.mark === null || p.market.tickSize === null) {
      return { state: { is: 'unknown' }, price: null, liquidatedNow: false, room: null };
    }
    return calcLiq(p.market.tiers, p.signedSize, p.mark, p.market.tickSize, pool.equity, pool.totalMM);
  });

  // Withdrawable base reconciliation (unclamped raw withdrawable + openOrdersMarginHold!)
  const w0 = parseDec(account.tradingWithdrawable);
  if (account.tradingWithdrawable !== null && w0 === null) {
    inputUnknownReasons.push('Trading withdrawable cash is unreadable.');
  }
  let sumPosHoldBefore = 0n;
  let hasUnknownMarkInPool = invalidPosPools.has(MAIN_USDC_POOL) || anyInvalidCrossPosPool;
  for (const p of positions) {
    if (p.marginMode !== 'cross') continue;
    if (p.poolKey !== MAIN_USDC_POOL) continue;
    if (!p.market || p.mark === null || p.mark <= 0n || p.market.crossWithdrawalFloorRate === null) {
      hasUnknownMarkInPool = true;
    } else {
      sumPosHoldBefore += posHoldAt(p.absSize, p.mark, p.leverage, p.market.crossWithdrawalFloorRate);
    }
  }
  let sumOrderLocks = 0n;
  for (const [symbol, locked] of lockedBySymbol) {
    const m = marketsBySymbol.get(symbol);
    if (m && affectsMainUsdcWithdrawable(account.mode, m)) sumOrderLocks += locked;
  }
  let orderHold = sumOrderLocks;
  if (account.openOrdersMarginHold !== undefined && account.openOrdersMarginHold !== null) {
    const aggHold = parseDec(account.openOrdersMarginHold);
    if (aggHold === null || aggHold < 0n) {
      inputUnknownReasons.push('Open orders margin hold is unreadable.');
      hasUnknownMarkInPool = true;
    } else {
      orderHold = maxBig(sumOrderLocks, aggHold);
    }
  }
  const mainPool = pools.get(MAIN_USDC_POOL);
  const eqBefore =
    modeSupported && mainPool && !mainPool.unknownEquity
      ? mainPool.equity
      : modeSupported && !invalidPosPools.has(MAIN_USDC_POOL) && !anyInvalidCrossPosPool && MAIN_USDC_POOL in account.poolCrossEquity
        ? parseDec(account.poolCrossEquity[MAIN_USDC_POOL])
        : null;

  let extraHold = 0n;
  let cappedAtZeroUnexplained = false;
  if (w0 !== null && eqBefore !== null && !hasUnknownMarkInPool) {
    const modelRawBefore = eqBefore - sumPosHoldBefore - orderHold;
    if (w0 > 0n) {
      extraHold = modelRawBefore - w0;
    } else if (modelRawBefore <= 0n) {
      extraHold = 0n; // real deficit: rawWBefore = modelRawBefore <= 0
    } else {
      extraHold = modelRawBefore;
      cappedAtZeroUnexplained = true; // unknown extra hold >= modelRawBefore kept w0 at 0
    }
  }

  const wBase: WithdrawableBase = {
    known: w0 !== null,
    w0: w0 ?? 0n,
    eqBefore,
    sumPosHoldBefore,
    orderHold,
    extraHold,
    cappedAtZeroUnexplained,
    hasUnknownMarkInPool,
  };

  // Validate cashReserve and safeOutsideCash
  let reserve: bigint | null = 0n;
  if (account.cashReserve !== undefined) {
    const r = parseDec(account.cashReserve);
    if (r === null || r < 0n) {
      inputUnknownReasons.push('Cash reserve is unreadable.');
      reserve = null;
    } else {
      reserve = r;
    }
  }
  let safeOutsideCash: bigint | null = null;
  if (account.safeOutsideCash !== null) {
    const s = parseDec(account.safeOutsideCash);
    if (s === null || s < 0n) {
      inputUnknownReasons.push('Safe outside cash is unreadable.');
    } else {
      safeOutsideCash = s;
    }
  }

  // Exposed bills sorted by (dueDays asc, amount asc, id asc); overdue (< 0) checked at day 0, malformed flagged!
  const exposedRaw: { id: string; name: string; amount: bigint; dueDays: number; checkDay: number }[] = [];
  for (const b of account.bills) {
    if (b.locked) continue;
    if (typeof b.dueDays !== 'number' || !Number.isFinite(b.dueDays)) {
      malformedBillReasons.push(`Bill "${b.name || b.id}" has an unreadable due date.`);
      continue;
    }
    const rawDueDays = Math.trunc(b.dueDays);
    if (rawDueDays > MAX_BILL_DAYS) continue;
    const amt = parseDec(b.amount);
    if (amt === null || amt <= 0n) {
      malformedBillReasons.push(`Bill "${b.name || b.id}" has an unreadable amount.`);
      continue;
    }
    exposedRaw.push({
      id: b.id,
      name: b.name,
      amount: amt,
      dueDays: rawDueDays,
      checkDay: rawDueDays < 0 ? 0 : rawDueDays,
    });
  }
  exposedRaw.sort((a, b) => {
    if (a.dueDays !== b.dueDays) return a.dueDays - b.dueDays;
    if (a.amount !== b.amount) return a.amount < b.amount ? -1 : 1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  const bills: ParsedBill[] = [];
  let cum = 0n;
  for (const b of exposedRaw) {
    cum += b.amount;
    bills.push({ ...b, cumAmount: cum, cumulativeNeeded: reserve !== null ? cum + reserve : null });
  }

  const prep: AccountPrep = {
    mode: account.mode,
    marketsBySymbol,
    positions,
    posBySymbol,
    orders,
    ordersBySymbol,
    bills,
    reserve,
    safeOutsideCash,
    pools,
    liqBeforeByIndex,
    wBase,
    modeUnknownReason,
    inputUnknownReasons,
    malformedBillReasons,
  };
  prepCache.set(account, prep);
  return prep;
}

// ---------------------------------------------------------------- draft execution & pricing

export interface PricedDraft {
  readonly ok: boolean;
  readonly reason: string | null;
  readonly fillPrice: bigint | null;
  readonly notional: bigint | null;
  readonly fee: bigint | null;
  readonly executesNow: boolean;
  readonly crossing: boolean;
}

function priceDraft(market: ParsedMarket, draft: ImpactDraft, q: bigint): PricedDraft {
  if (q === 0n) {
    const px = draft.kind === 'limit' ? parseDec(draft.limitPrice) : market.mark;
    return {
      ok: true,
      reason: null,
      fillPrice: px ?? 0n,
      notional: 0n,
      fee: 0n,
      executesNow: draft.kind === 'market' ? true : (draft.assumeFilled ?? false),
      crossing: false,
    };
  }
  const buys = draft.side === 'long';
  if (draft.kind === 'limit') {
    const lp = parseDec(draft.limitPrice);
    if (lp === null || lp <= 0n) {
      return {
        ok: false,
        reason: 'Limit price is missing or invalid.',
        fillPrice: null,
        notional: null,
        fee: null,
        executesNow: false,
        crossing: false,
      };
    }
    if (market.hasBook && market.bookMalformed) {
      return {
        ok: false,
        reason: 'Order book contains unreadable levels.',
        fillPrice: null,
        notional: null,
        fee: null,
        executesNow: false,
        crossing: false,
      };
    }
    let crossing = false;
    if (buys && market.asks && market.asks.length > 0 && lp >= market.asks[0]!.price) crossing = true;
    if (!buys && market.bids && market.bids.length > 0 && lp <= market.bids[0]!.price) crossing = true;
    const notional = mulCeil(q, lp);
    const executesNow = draft.assumeFilled ?? crossing;
    const feeRate = crossing ? market.takerFeeRate : market.makerFeeRate;
    if (feeRate === null) {
      return { ok: false, reason: 'Order fee rate is unknown.', fillPrice: lp, notional, fee: null, executesNow, crossing };
    }
    const fee = mulCeil(notional, feeRate);
    return { ok: true, reason: null, fillPrice: lp, notional, fee, executesNow, crossing };
  } else {
    let fillPrice: bigint | null = null;
    if (market.hasBook) {
      if (market.bookMalformed) {
        return {
          ok: false,
          reason: 'Order book contains unreadable levels.',
          fillPrice: null,
          notional: null,
          fee: null,
          executesNow: true,
          crossing: true,
        };
      }
      const sideBook = buys ? market.asks : market.bids;
      if (!sideBook || sideBook.length === 0) {
        return {
          ok: false,
          reason: 'Order book side is empty.',
          fillPrice: null,
          notional: null,
          fee: null,
          executesNow: true,
          crossing: true,
        };
      }
      let rem = q;
      let quoteSum = 0n;
      for (let i = 0; i < sideBook.length && rem > 0n; i += 1) {
        const lv = sideBook[i]!;
        const take = lv.size < rem ? lv.size : rem;
        quoteSum += take * lv.price;
        rem -= take;
      }
      if (rem > 0n) {
        return {
          ok: false,
          reason: 'Order book depth does not cover order size.',
          fillPrice: null,
          notional: null,
          fee: null,
          executesNow: true,
          crossing: true,
        };
      }
      fillPrice = buys ? divCeil(quoteSum, q) : divFloor(quoteSum, q);
    } else if (market.mark !== null && market.mark > 0n) {
      fillPrice = market.mark;
    } else {
      return {
        ok: false,
        reason: 'Market mark price is unknown.',
        fillPrice: null,
        notional: null,
        fee: null,
        executesNow: true,
        crossing: true,
      };
    }
    const notional = mulCeil(q, fillPrice);
    if (market.takerFeeRate === null) {
      return { ok: false, reason: 'Taker fee rate is unknown.', fillPrice, notional, fee: null, executesNow: true, crossing: true };
    }
    const fee = mulCeil(notional, market.takerFeeRate);
    return { ok: true, reason: null, fillPrice, notional, fee, executesNow: true, crossing: true };
  }
}

// ---------------------------------------------------------------- post-draft state & crash walk

export interface SimLeg {
  readonly symbol: string;
  readonly market: ParsedMarket;
  readonly mark: bigint;
  readonly to: bigint;
  readonly marginMode: 'cross' | 'isolated';
  leverage: number;
  left: bigint; // signed size
  result: bigint; // realized PnL relative to mark
}

export interface PoolCrashOutcome {
  readonly liquidatedInMove: boolean;
  readonly liquidatedSymbols: ReadonlySet<string>; // symbols liquidated during tau in [0, 1]
  readonly survivingSymbols: ReadonlySet<string>; // symbols still open (left !== 0) at tau = 1
  readonly equityAtCrashEnd: bigint | null;
  readonly mmAtCrashEnd: bigint;
  readonly holdAtCrashEnd: bigint; // USDC withdrawal hold at crash end (for MAIN_USDC_POOL)
  readonly holdUnknown: boolean;
  readonly preExistingHoldReleased: bigint;
  readonly draftHoldReleased: bigint;
  readonly dailyCarry: bigint | null; // null if unknown funding on surviving open position
  readonly hasOpenSurviving: boolean;
  /** True when walked with initialEquity = 0n solely for isolated drains/hold releases on an empty cross pool. */
  readonly deltaOnly?: boolean;
  /** True ONLY when crash move itself could not be evaluated (missing equity, tiers, or fill fee rate). */
  readonly moveUnknown: boolean;
  /** True when carry over horizonDays > 0 could not be evaluated due to unknown funding rate on a surviving position. */
  readonly carryUnknown: boolean;
  readonly liquidatedByHorizon: boolean;
}

export interface CrashEvent {
  readonly tau: bigint;
  readonly symbol: string;
  readonly id: string;
  readonly kind: 'limit' | 'stop' | 'target';
  readonly price: bigint;
  readonly buys: boolean;
  readonly size: bigint; // 0n means whole position for reduceOnly
  readonly origSize: bigint;
  readonly lockedMargin: bigint;
  readonly reduceOnly: boolean;
  /** Optional draft-limit overrides when a resting draft order fills during a crash. */
  readonly draftLeverage?: number;
  /** True if this order belongs to an isolated market funded by this shared pool (tracks isoLeft, drains IM+fee on opens). */
  readonly isolatedDrainOnly?: boolean;
  readonly isDraftResting?: boolean;
  readonly isDraftStop?: boolean;
}

export function dailyCarryOf(signedSize: bigint, price: bigint, hourlyRate: bigint): bigint {
  // dailyCarry = -(signedSize * price / SCALE) * hourlyRate * 24, rounded conservatively DOWN!
  // Exact numerator: -signedSize * price * hourlyRate * 24, denominator: SCALE * SCALE
  if (signedSize === 0n || hourlyRate === 0n) return 0n;
  return divFloor(-signedSize * price * hourlyRate * HOURS_PER_DAY, SCALE * SCALE);
}

export interface ExtraCrashOrder {
  readonly order: ParsedOrder;
  readonly draftLeverage?: number;
  readonly isolatedDrainOnly?: boolean;
  readonly isDraftResting?: boolean;
}

// ---------------------------------------------------------------- full state evaluation (baseline + post-draft)

export interface ScenarioPrep {
  readonly scenario: Crash | null;
  readonly horizonDays: number;
  readonly includeCarry: boolean;
  readonly checkBillsAtCrashDayOnly: boolean;
  readonly shockedPrices: ReadonlyMap<string, bigint>;
  readonly baselinePoolCrashes: ReadonlyMap<string, PoolCrashOutcome>;
  readonly baselineBillOutcomes: readonly {
    readonly available: bigint | null;
    readonly shortfall: bigint | null;
    readonly status: 'covered' | 'breached' | 'unknown';
  }[];
  readonly baselineDailyCarryMain: bigint | null;
}

function buildBaselineScenario(prep: AccountPrep, scenario: Crash | null): ScenarioPrep {
  const horizonDays = scenario ? Math.max(0, Math.min(MAX_BILL_DAYS, Math.trunc(scenario.horizonDays))) : 0;
  // Without a crash scenario, still apply conservative live funding carry over each bill's horizon (Spec v2 #5).
  const includeCarry = scenario === null ? true : scenario.includeCarry === true;
  const checkBillsAtCrashDayOnly = scenario?.checkBillsAtCrashDayOnly === true;
  const shockedPrices = new Map<string, bigint>();
  if (scenario) {
    for (const [sym, pxStr] of Object.entries(scenario.prices)) {
      const p = parseDec(pxStr);
      if (p !== null && p > 0n) shockedPrices.set(sym, p);
    }
  }

  const baselinePoolCrashes = scenario
    ? scenario.walk.baseline(prep, horizonDays, includeCarry, shockedPrices)
    : new Map<string, PoolCrashOutcome>();

  // Baseline live daily carry on main USDC cross pool (raw signed sum; capped at <= 0 when applied without a scenario!)
  let baselineDailyCarryMain: bigint | null = 0n;
  if (includeCarry && !scenario) {
    const mainPool = prep.pools.get(MAIN_USDC_POOL);
    if (mainPool) {
      for (const m of mainPool.members) {
        if (!m.market || m.mark === null || m.market.hourlyFundingRate === null) {
          baselineDailyCarryMain = null;
          break;
        }
        baselineDailyCarryMain += dailyCarryOf(m.signedSize, m.mark, m.market.hourlyFundingRate);
      }
    }
  }

  // Baseline bill outcomes
  const activeBills = checkBillsAtCrashDayOnly ? prep.bills.filter((b) => b.checkDay <= horizonDays) : prep.bills;
  const baselineBillOutcomes = activeBills.map((bill) => {
    const day = checkBillsAtCrashDayOnly ? horizonDays : bill.checkDay;
    const wAtDay = computeBaselineWithdrawableAtDay(prep, scenario, baselinePoolCrashes, baselineDailyCarryMain, includeCarry, day);
    return evalSingleBill(bill.cumulativeNeeded, prep.safeOutsideCash, wAtDay);
  });

  return {
    scenario,
    horizonDays,
    includeCarry,
    checkBillsAtCrashDayOnly,
    shockedPrices,
    baselinePoolCrashes,
    baselineBillOutcomes,
    baselineDailyCarryMain,
  };
}

function computeBaselineWithdrawableAtDay(
  prep: AccountPrep,
  scenario: Crash | null,
  poolCrashes: ReadonlyMap<string, PoolCrashOutcome>,
  dailyCarryMain: bigint | null,
  includeCarry: boolean,
  day: number,
): bigint | null {
  const modeSupported = prep.mode === 'standard' || prep.mode === 'unified';
  if (!scenario) {
    if (modeSupported) {
      const mainPool = prep.pools.get(MAIN_USDC_POOL);
      if (mainPool && mainPool.members.length > 0 && !mainPool.unknownEquity && mainPool.equity !== null) {
        if (mainPool.equity <= mainPool.totalMM) return 0n;
        if (includeCarry && day > 0 && dailyCarryMain !== null) {
          const effCarry = dailyCarryMain < 0n ? dailyCarryMain : 0n;
          if (mainPool.equity + effCarry * BigInt(day) <= mainPool.totalMM) return 0n;
        }
      }
    }
    if (!prep.wBase.known) return null;
    if (!includeCarry || day === 0) return prep.wBase.w0;
    if (!modeSupported) {
      return prep.positions.some((p) => p.marginMode === 'cross') ? null : prep.wBase.w0;
    }
    const mainPool = prep.pools.get(MAIN_USDC_POOL);
    const hasOpenMain = mainPool !== undefined && mainPool.members.length > 0;
    if (!hasOpenMain) return prep.wBase.w0;
    if (dailyCarryMain === null) return null;
    // Never credit speculative positive funding income to cover a future bill when no scenario is given.
    const effCarry = dailyCarryMain < 0n ? dailyCarryMain : 0n;
    const raw = prep.wBase.w0 + effCarry * BigInt(day);
    return raw > 0n ? raw : 0n;
  }
  return scenario.walk.withdrawableBefore(prep, poolCrashes, includeCarry, day);
}

function evalSingleBill(
  cumulativeNeeded: bigint | null,
  safeOutsideCash: bigint | null,
  tradingWithdrawable: bigint | null,
): { available: bigint | null; shortfall: bigint | null; status: 'covered' | 'breached' | 'unknown' } {
  if (cumulativeNeeded === null) {
    return { available: null, shortfall: null, status: 'unknown' };
  }
  if (safeOutsideCash !== null && tradingWithdrawable !== null) {
    const avail = safeOutsideCash + tradingWithdrawable;
    const shortfall = avail >= cumulativeNeeded ? 0n : cumulativeNeeded - avail;
    return { available: avail, shortfall, status: shortfall > 0n ? 'breached' : 'covered' };
  }
  // Enough safeOutsideCash covers the bill even if tradingWithdrawable is null (since tradingWithdrawable >= 0)!
  if (safeOutsideCash !== null && tradingWithdrawable === null) {
    if (safeOutsideCash >= cumulativeNeeded) {
      return { available: null, shortfall: 0n, status: 'covered' };
    }
    return { available: null, shortfall: null, status: 'unknown' };
  }
  // Symmetric: enough tradingWithdrawable covers the bill even if safeOutsideCash is null (since safeOutsideCash >= 0)!
  if (safeOutsideCash === null && tradingWithdrawable !== null) {
    if (tradingWithdrawable >= cumulativeNeeded) {
      return { available: tradingWithdrawable, shortfall: 0n, status: 'covered' };
    }
    return { available: null, shortfall: null, status: 'unknown' };
  }
  return { available: null, shortfall: null, status: 'unknown' };
}

interface EvalCoreResult {
  readonly status: 'safe' | 'danger' | 'unknown';
  readonly hasUnknown: boolean;
  readonly unknownReasons: readonly string[];
  readonly fillPrice: bigint | null;
  readonly fee: bigint | null;
  readonly notional: bigint | null;
  readonly wBefore: bigint | null;
  readonly wAfter: bigint | null;
  readonly otherTrades: readonly TradeImpact[];
  readonly bills: readonly BillImpact[];
  readonly tradesInDanger: readonly TradeImpact[];
  readonly billsInDanger: readonly BillImpact[];
}

export interface StaticCrashCheckpoint {
  readonly tau: bigint;
  readonly beforeDeltaEq: bigint;
  readonly beforeMM: bigint;
  readonly beforeHasOpen: boolean;
  readonly beforeMissingTiers: boolean;
  readonly beforeHasNonBaseLiq: boolean;
  readonly afterDeltaEq: bigint;
  readonly afterMM: bigint;
  readonly afterHasOpen: boolean;
  readonly afterMissingTiers: boolean;
  readonly afterHasNonBaseLiq: boolean;
  /** Non-null for dynamic events on draftSymbol (pre-existing cross orders on draftSymbol, __draft_limit__, or __draft_stop__). */
  readonly dynamicEvent: CrashEvent | null;
}

export interface StaticPoolCrashCache {
  readonly poolKey: string;
  readonly hasIsoBaseOrders: boolean;
  readonly hasDynamicDraftEvents: boolean;
  readonly staticMoveUnknown: boolean;
  readonly draftTriggerTau: bigint | null;
  readonly draftStopTau: bigint | null;
  readonly startDeltaEq: bigint;
  readonly startMM: bigint;
  readonly startHasOpen: boolean;
  readonly startMissingTiers: boolean;
  readonly startHasNonBaseLiq: boolean;
  readonly checkpoints: readonly StaticCrashCheckpoint[];
  readonly endDeltaEq: bigint;
  readonly endMM: bigint;
  readonly endHasOpen: boolean;
  readonly endMissingTiers: boolean;
  readonly endHasNonBaseLiq: boolean;
  readonly endHold: bigint;
  readonly endHoldUnknown: boolean;
  readonly endPreExistingHoldReleased: bigint;
  readonly endDailyCarry: bigint | null;
  readonly endHasNonBaseSurviving: boolean;
  readonly endAnyOpenSurviving: boolean;
}

interface ProbeCache {
  minSafeSpare: bigint | null;
  maxUnsafeSpare: bigint | null;
  readonly staticCrash: StaticPoolCrashCache | null;
}

export interface FastCrashSummary {
  readonly liquidatedInMove: boolean;
  readonly causedOtherTradeCrashLiq: boolean;
  readonly equityAtCrashEnd: bigint | null;
  readonly mmAtCrashEnd: bigint;
  readonly holdAtCrashEnd: bigint;
  readonly holdUnknown: boolean;
  readonly preExistingHoldReleased: bigint;
  readonly draftHoldReleased: bigint;
  readonly dailyCarry: bigint | null;
  readonly hasOpenSurviving: boolean;
  readonly moveUnknown: boolean;
  readonly carryUnknownForOther: boolean;
}

export interface FastRestingDraftFill {
  readonly market: ParsedMarket;
  readonly mark: bigint;
  readonly to: bigint;
  readonly price: bigint;
  readonly buys: boolean;
  readonly size: bigint;
  readonly lockedMargin: bigint;
  readonly draftLeverage: number;
  readonly isolatedDrainOnly: boolean;
  readonly heldIsoLeft: bigint;
  readonly heldIsoLev: number;
}

export interface FastDraftStopFill {
  readonly buys: boolean;
  readonly size: bigint;
  readonly price: bigint;
}

/** What the draft makes of the pool it changes, for the walk that begins there. */
export interface DraftInCrash {
  readonly prep: AccountPrep;
  readonly scenPrep: ScenarioPrep;
  readonly draftMarket: ParsedMarket;
  readonly draft: ImpactDraft;
  readonly affectedCrossPoolKey: string;
  readonly affectedPoolUnknown: boolean;
  readonly affectedPoolEquityAfter: bigint | null;
  readonly newDraftPos: { signedSize: bigint; absSize: bigint; leverage: number; mark: bigint; isCross: boolean } | null;
  readonly draftStopOrder: ParsedOrder | null;
  readonly draftOrderResting: ExtraCrashOrder | null;
  readonly priced: PricedDraft;
}

export interface PostDraftCashContext {
  readonly prep: AccountPrep;
  readonly scenPrep: ScenarioPrep;
  readonly modeSupported: boolean;
  readonly q: bigint;
  readonly isSpot: boolean;
  readonly draftTouchesMainUsdc: boolean;
  readonly directCashDeltaMain: bigint;
  readonly restingImLock: bigint;
  readonly wAfter: bigint | null;
  readonly afterDailyCarryMain: bigint | null;
  readonly affectedCrossPoolKey: string | null;
  readonly affectedPoolEquityAfter: bigint | null;
  readonly affectedPoolTotalMMAfter: bigint;
  readonly mainHasOpenAfter: boolean;
  readonly mainCrashAfter: {
    readonly liquidatedInMove: boolean;
    readonly moveUnknown: boolean;
    readonly holdUnknown: boolean;
    readonly equityAtCrashEnd: bigint | null;
    readonly mmAtCrashEnd: bigint;
    readonly holdAtCrashEnd: bigint;
    readonly preExistingHoldReleased: bigint;
    readonly draftHoldReleased: bigint;
    readonly dailyCarry: bigint | null;
    readonly hasOpenSurviving: boolean;
    readonly deltaOnly?: boolean;
  } | null;
}

function computePostDraftWithdrawableAtDay(ctx: PostDraftCashContext, day: number): bigint | null {
  const { prep, scenPrep } = ctx;
  if (!scenPrep.scenario) {
    // If the main USDC cross pool is liquidated at t = 0 or by day via live funding bleed,
    // trading withdrawable is proven 0n even when tradingWithdrawable or hourlyFundingRate is unknown.
    if (ctx.modeSupported && ctx.mainHasOpenAfter) {
      const mainPool = prep.pools.get(MAIN_USDC_POOL);
      const eqMain = ctx.affectedCrossPoolKey === MAIN_USDC_POOL ? ctx.affectedPoolEquityAfter : (mainPool?.equity ?? null);
      const mmMain = ctx.affectedCrossPoolKey === MAIN_USDC_POOL ? ctx.affectedPoolTotalMMAfter : (mainPool?.totalMM ?? 0n);
      if (eqMain !== null) {
        if (eqMain <= mmMain) return 0n;
        if (scenPrep.includeCarry && day > 0 && ctx.afterDailyCarryMain !== null) {
          const effCarry = ctx.afterDailyCarryMain < 0n ? ctx.afterDailyCarryMain : 0n;
          if (eqMain + effCarry * BigInt(day) <= mmMain) return 0n;
        }
      }
    }
    if (!prep.wBase.known || (!ctx.modeSupported && ctx.q > 0n && ctx.draftTouchesMainUsdc)) {
      return null;
    }
    if (!scenPrep.includeCarry || day === 0) return ctx.wAfter;
    if (!ctx.modeSupported) {
      return prep.positions.some((p) => p.marginMode === 'cross') ? null : ctx.wAfter;
    }
    if (!ctx.mainHasOpenAfter) return ctx.wAfter;
    if (ctx.afterDailyCarryMain === null) return null;
    // Never credit speculative positive funding income to cover a future bill when no scenario is given.
    const effCarry = ctx.afterDailyCarryMain < 0n ? ctx.afterDailyCarryMain : 0n;
    if (ctx.wAfter === null) return null;
    const raw = ctx.wAfter + effCarry * BigInt(day);
    return raw > 0n ? raw : 0n;
  }
  return scenPrep.scenario.walk.withdrawableAfter(ctx, day);
}

function evaluateAtSize(
  prep: AccountPrep,
  scenPrep: ScenarioPrep,
  draftMarket: ParsedMarket,
  draft: ImpactDraft,
  q: bigint,
  fastSafeOnly: boolean,
  probeCache?: ProbeCache,
): EvalCoreResult {
  const unknownReasons: string[] = [];
  if (prep.modeUnknownReason) unknownReasons.push(prep.modeUnknownReason);
  for (let i = 0; i < prep.inputUnknownReasons.length; i += 1) unknownReasons.push(prep.inputUnknownReasons[i]!);
  for (let i = 0; i < prep.malformedBillReasons.length; i += 1) unknownReasons.push(prep.malformedBillReasons[i]!);

  const held = prep.posBySymbol.get(draft.symbol) ?? null;
  const priced = priceDraft(draftMarket, draft, q);
  const wBefore = prep.wBase.known ? prep.wBase.w0 : null;
  const isSpot = draftMarket.kind === 'spot';
  const modeSupported = prep.mode === 'standard' || prep.mode === 'unified';

  const colPoolKey = collateralPoolForDraft(prep.mode, draftMarket);
  const isIsolatedReduceOnly =
    !isSpot &&
    draft.marginMode === 'isolated' &&
    held !== null &&
    held.marginMode === 'isolated' &&
    held.side !== draft.side &&
    q <= held.absSize;
  const draftTouchesMainUsdc = affectsMainUsdcWithdrawable(prep.mode, draftMarket) && !isIsolatedReduceOnly;
  const affectedPoolForUnknown = isIsolatedReduceOnly ? null : colPoolKey;

  if (!priced.ok) {
    unknownReasons.push(priced.reason ?? 'Draft pricing is unknown.');
    return buildUnknownResult(
      prep,
      scenPrep,
      draft.symbol,
      colPoolKey,
      affectsMainUsdcWithdrawable(prep.mode, draftMarket),
      unknownReasons,
      priced.fillPrice,
      priced.fee,
      priced.notional,
      wBefore,
      null,
    );
  }

  // Check mixed margin mode for perps
  if (!isSpot && q > 0n && held && held.marginMode !== draft.marginMode) {
    unknownReasons.push('Draft margin mode differs from existing position margin mode.');
    return buildUnknownResult(
      prep,
      scenPrep,
      draft.symbol,
      affectedPoolForUnknown,
      draftTouchesMainUsdc,
      unknownReasons,
      priced.fillPrice,
      priced.fee,
      priced.notional,
      wBefore,
      null,
    );
  }

  // Check draft market mark for executing cross perp (isolated orders with book fillPrice don't need mark for other trades/bills!)
  const mark = draftMarket.mark ?? held?.mark ?? null;
  if (!isSpot && q > 0n && draft.marginMode === 'cross' && priced.executesNow && (mark === null || mark <= 0n)) {
    unknownReasons.push(`Mark price unknown for ${draftMarket.symbol}.`);
    return buildUnknownResult(
      prep,
      scenPrep,
      draft.symbol,
      affectedPoolForUnknown,
      draftTouchesMainUsdc,
      unknownReasons,
      priced.fillPrice,
      priced.fee,
      priced.notional,
      wBefore,
      null,
    );
  }

  const fillPriceVal = priced.fillPrice!;
  const notionalVal = priced.notional!;
  const feeVal = priced.fee!;

  let poolEquityDelta = 0n;
  let newDraftPos: { signedSize: bigint; absSize: bigint; leverage: number; mark: bigint; isCross: boolean } | null = null;
  let draftOrderResting: ExtraCrashOrder | null = null;
  let draftStopOrder: ParsedOrder | null = null;
  let restingImLock = 0n;
  let isoEquityAfter: bigint | null = null;
  let posHoldDeltaMain = 0n;
  let draftHoldUnknown = false;
  let directCashDeltaMain = 0n; // for spot buy/sell or isolated transfer

  if (q > 0n) {
    if (isSpot) {
      const buys = draft.side === 'long';
      if (buys) {
        const cost = notionalVal + feeVal;
        directCashDeltaMain = draftTouchesMainUsdc ? -cost : 0n;
        if (prep.mode === 'unified' && colPoolKey) poolEquityDelta = -cost;
      } else {
        const rawProceeds = mulFloor(q, fillPriceVal) - feeVal;
        const proceeds = rawProceeds > 0n ? rawProceeds : 0n;
        if (priced.executesNow) {
          directCashDeltaMain = draftTouchesMainUsdc ? proceeds : 0n;
          if (prep.mode === 'unified' && colPoolKey) poolEquityDelta = proceeds;
        }
      }
    } else {
      // Perp order
      const ds = draft.side === 'long' ? q : -q;
      const s0 = held ? held.signedSize : 0n;
      const s1 = s0 + ds;
      const absS1 = absBig(s1);

      if (!priced.executesNow) {
        // Resting limit order: does not alter positions at day 0, locks IM for non-reducing portion using effLev!
        const openQty = held && held.side !== draft.side ? maxBig(0n, q - held.absSize) : q;
        const lockLev = held && held.side === draft.side ? held.leverage : draft.leverage;
        if (openQty > 0n) {
          restingImLock = divCeil(mulCeil(openQty, fillPriceVal), BigInt(lockLev));
        }
        const restingOrder: ParsedOrder = {
          id: '__draft_limit__',
          symbol: draft.symbol,
          side: draft.side === 'long' ? 'buy' : 'sell',
          kind: 'limit',
          remaining: q,
          price: fillPriceVal,
          triggerPrice: null,
          reduceOnly: false,
          reliability: 'exchange_market',
          lockedMargin: restingImLock,
          waitsForEntry: false,
        };
        if (draft.marginMode === 'cross' || openQty > 0n) {
          draftOrderResting = {
            order: restingOrder,
            draftLeverage: draft.leverage,
            isolatedDrainOnly: draft.marginMode === 'isolated',
            isDraftResting: true,
          };
        }
        // An attached bracket stop on a resting cross limit arms once the entry fills during a crash!
        const stopPx = parseDec(draft.stop);
        if (
          draft.marginMode === 'cross' &&
          stopPx !== null &&
          stopPx > 0n &&
          (draft.side === 'long' ? stopPx <= fillPriceVal : stopPx >= fillPriceVal) &&
          scenPrep.scenario !== null &&
          scenPrep.scenario.walk.restingTrigger(scenPrep, draftMarket, draft, held, priced) !== null
        ) {
          draftStopOrder = {
            id: '__draft_stop__',
            symbol: draft.symbol,
            side: draft.side === 'long' ? 'sell' : 'buy',
            kind: 'stop',
            remaining: q,
            price: stopPx,
            triggerPrice: stopPx,
            reduceOnly: true,
            reliability: 'exchange_market',
            lockedMargin: 0n,
            waitsForEntry: false,
          };
        }
      } else if (draft.marginMode === 'isolated' || (mark !== null && mark > 0n)) {
        // Executes now
        const refMark = mark ?? fillPriceVal;
        const rawFillPnl = divFloor(ds * (refMark - fillPriceVal), SCALE);
        const fillDelta = rawFillPnl < 0n ? rawFillPnl : 0n;

        // Keep existing position leverage on same-side add OR partial close; use draft.leverage only on open or flip!
        const sameSide = held !== null && held.side === draft.side;
        const partialClose = held !== null && held.side !== draft.side && q < held.absSize;
        const effLev = held && (sameSide || partialClose) ? held.leverage : draft.leverage;

        if (draft.marginMode === 'cross') {
          const dE = -feeVal + fillDelta;
          poolEquityDelta = dE;
          if (draftTouchesMainUsdc) {
            directCashDeltaMain = dE;
            if (draftMarket.crossWithdrawalFloorRate === null) {
              draftHoldUnknown = true;
            } else {
              const holdBefore = held ? posHoldAt(held.absSize, refMark, held.leverage, draftMarket.crossWithdrawalFloorRate) : 0n;
              const holdAfter = absS1 > 0n ? posHoldAt(absS1, refMark, effLev, draftMarket.crossWithdrawalFloorRate) : 0n;
              posHoldDeltaMain = holdAfter - holdBefore;
            }
          }
          newDraftPos = { signedSize: s1, absSize: absS1, leverage: effLev, mark: refMark, isCross: true };
        } else {
          // Isolated perp
          const opensOrAdds = !held || held.side === draft.side;
          const flips = held !== null && held.side !== draft.side && q > held.absSize;
          if (opensOrAdds) {
            // Same-side add keeps existing leverage (effLev); only a new position takes draft.leverage!
            const addIM = divCeil(notionalVal, BigInt(effLev));
            const drain = addIM + feeVal;
            poolEquityDelta = -drain;
            if (draftTouchesMainUsdc) directCashDeltaMain = -drain;
            const prevIsoEq = held ? held.isolatedEquity : 0n;
            isoEquityAfter = prevIsoEq !== null ? prevIsoEq + addIM + fillDelta : null;
          } else if (flips) {
            const flipQty = absS1;
            const flipNotional = mulCeil(flipQty, fillPriceVal);
            const flipIM = divCeil(flipNotional, BigInt(draft.leverage));
            const feeRate =
              draft.kind === 'limit'
                ? priced.crossing
                  ? (draftMarket.takerFeeRate ?? 0n)
                  : (draftMarket.makerFeeRate ?? 0n)
                : (draftMarket.takerFeeRate ?? 0n);
            const flipFee = mulCeil(flipNotional, feeRate);
            const drain = flipIM + flipFee;
            poolEquityDelta = -drain;
            if (draftTouchesMainUsdc) directCashDeltaMain = -drain;
            isoEquityAfter = flipIM + fillDelta;
          } else {
            // Reducing isolated position: no collateral pool drain
            poolEquityDelta = 0n;
            const prevIsoEq = held!.isolatedEquity;
            isoEquityAfter = absS1 === 0n ? 0n : prevIsoEq !== null ? divFloor(prevIsoEq * absS1, held!.absSize) : null;
          }
          newDraftPos = { signedSize: s1, absSize: absS1, leverage: effLev, mark: refMark, isCross: false };
        }

        // Attach draft stop if provided and resulting position non-zero
        const stopPx = parseDec(draft.stop);
        if (absS1 > 0n && stopPx !== null && stopPx > 0n) {
          draftStopOrder = {
            id: '__draft_stop__',
            symbol: draft.symbol,
            side: s1 > 0n ? 'sell' : 'buy',
            kind: 'stop',
            remaining: q,
            price: stopPx,
            triggerPrice: stopPx,
            reduceOnly: true,
            reliability: 'exchange_market',
            lockedMargin: 0n,
            waitsForEntry: false,
          };
        }
      }
    }
  }

  // Flag missing tiers on active perp draft (never silently safe when draft creates/keeps a position without tiers!)
  const draftNeedsTiers =
    !isSpot && q > 0n && ((newDraftPos !== null && newDraftPos.absSize > 0n) || (draftOrderResting !== null && scenPrep.scenario !== null));
  if (draftNeedsTiers && (!draftMarket.tiers || draftMarket.tiers.length === 0)) {
    unknownReasons.push(`Maintenance margin tiers unknown for ${draftMarket.symbol}.`);
  }
  if (draftHoldUnknown) {
    unknownReasons.push(`Cross withdrawal floor rate is unknown for ${draftMarket.symbol}.`);
  }

  // Compute post-draft day-0 equity & MM for the affected cross pool (only 1 pool can change!)
  const affectedCrossPoolKey = !isIsolatedReduceOnly && modeSupported && colPoolKey && colPoolKey.startsWith('shared:') ? colPoolKey : null;
  let affectedPoolEquityAfter: bigint | null = null;
  let affectedPoolTotalMMAfter = 0n;
  let affectedPoolUnknown = false;

  if (affectedCrossPoolKey) {
    const basePool = prep.pools.get(affectedCrossPoolKey);
    const heldWasMissingData =
      held !== null && held.marginMode === 'cross' && (!held.market || !held.market.tiers || held.mark === null || held.mark <= 0n);
    const closedOnlyMissingMember =
      newDraftPos !== null &&
      newDraftPos.isCross &&
      newDraftPos.absSize === 0n &&
      basePool !== undefined &&
      basePool.explicitEquity !== null &&
      basePool.missingDataCount === 1 &&
      heldWasMissingData;
    const baseEq = closedOnlyMissingMember ? basePool.explicitEquity : basePool ? (basePool.unknownEquity ? null : basePool.equity) : null;
    const baseMM = basePool ? basePool.totalMM : 0n;
    if (baseEq === null) {
      affectedPoolUnknown = true;
    } else if (newDraftPos && newDraftPos.isCross) {
      if (newDraftPos.absSize > 0n && (!draftMarket.tiers || draftMarket.tiers.length === 0)) {
        affectedPoolUnknown = true;
      } else {
        const oldDraftMM =
          held && held.marginMode === 'cross' && held.mark !== null && draftMarket.tiers
            ? mmOfParsed(draftMarket.tiers, mulCeil(held.absSize, held.mark))
            : 0n;
        const newDraftMM =
          newDraftPos.absSize > 0n && draftMarket.tiers
            ? mmOfParsed(draftMarket.tiers, mulCeil(newDraftPos.absSize, newDraftPos.mark))
            : 0n;
        affectedPoolEquityAfter = baseEq + poolEquityDelta;
        affectedPoolTotalMMAfter = baseMM - oldDraftMM + newDraftMM;
      }
    } else {
      // Spot buy/sell (in unified) or isolated order draining cross collateral pool
      affectedPoolEquityAfter = baseEq + poolEquityDelta;
      affectedPoolTotalMMAfter = baseMM;
    }
  }

  // Flag unknown cross pool equity when an executing cross perp leaves a non-zero position (cannot verify self-liquidation!)
  if (
    !isSpot &&
    q > 0n &&
    newDraftPos !== null &&
    newDraftPos.isCross &&
    newDraftPos.absSize > 0n &&
    affectedCrossPoolKey !== null &&
    affectedPoolUnknown &&
    draftMarket.tiers !== null &&
    draftMarket.tiers.length > 0
  ) {
    unknownReasons.push('Cross pool equity is unknown.');
  }

  // Check whether the drafted perp position itself is newly liquidated immediately at t = 0 (never return 'safe'!)
  let draftSelfLiquidated = false;
  if (!isSpot && q > 0n && priced.executesNow && newDraftPos && newDraftPos.absSize > 0n) {
    if (newDraftPos.isCross && affectedCrossPoolKey && !affectedPoolUnknown && affectedPoolEquityAfter !== null) {
      const basePool = prep.pools.get(affectedCrossPoolKey);
      const wasPoolLiqBefore =
        basePool !== undefined &&
        basePool.members.length > 0 &&
        !basePool.unknownEquity &&
        basePool.equity !== null &&
        basePool.equity <= basePool.totalMM;
      if (!wasPoolLiqBefore && affectedPoolEquityAfter <= affectedPoolTotalMMAfter) {
        draftSelfLiquidated = true;
      }
    } else if (
      !newDraftPos.isCross &&
      !isIsolatedReduceOnly &&
      isoEquityAfter !== null &&
      draftMarket.tiers &&
      draftMarket.tiers.length > 0
    ) {
      const wasIsoLiqBefore = held !== null && held.marginMode === 'isolated' && prep.liqBeforeByIndex[held.index]!.liquidatedNow;
      const isoMM = mmOfParsed(draftMarket.tiers, mulCeil(newDraftPos.absSize, newDraftPos.mark));
      if (!wasIsoLiqBefore && isoEquityAfter <= isoMM) {
        draftSelfLiquidated = true;
      }
    }
  }

  // Compute day-0 withdrawableAfter (unclamped raw withdrawable; unknown when floor rate/mode missing!)
  let wAfter: bigint | null = null;
  if (!draftHoldUnknown && prep.wBase.known && (modeSupported || q === 0n || (isIsolatedReduceOnly && priced.executesNow))) {
    const deltaEqMain = draftTouchesMainUsdc ? directCashDeltaMain : 0n;
    const deltaHoldMain = draftTouchesMainUsdc ? posHoldDeltaMain + restingImLock : 0n;
    const deltaW = deltaEqMain - deltaHoldMain;
    if (prep.wBase.eqBefore !== null && !prep.wBase.hasUnknownMarkInPool) {
      const eqAfterMain = prep.wBase.eqBefore + deltaEqMain;
      const holdAfterMain = prep.wBase.sumPosHoldBefore + posHoldDeltaMain;
      const orderHoldAfterMain = prep.wBase.orderHold + (draftTouchesMainUsdc ? restingImLock : 0n);
      const rawAfter = eqAfterMain - holdAfterMain - orderHoldAfterMain - prep.wBase.extraHold;
      if (prep.wBase.cappedAtZeroUnexplained && rawAfter > 0n) {
        wAfter = 0n;
      } else {
        wAfter = rawAfter > 0n ? rawAfter : 0n;
      }
    } else if (!prep.wBase.hasUnknownMarkInPool) {
      // Pool cross equity unknown; only tradingWithdrawable known
      if (deltaW <= 0n) {
        const raw = prep.wBase.w0 + deltaW;
        wAfter = raw > 0n ? raw : 0n;
      } else if (prep.wBase.w0 > 0n) {
        wAfter = prep.wBase.w0 + deltaW;
      } else {
        // w0 === 0 with unknown deficit depth: never overstate freed cash
        wAfter = 0n;
      }
    }
  }

  // Compute post-draft live daily carry on MAIN_USDC_POOL (when no crash scenario)
  const mainBasePool = prep.pools.get(MAIN_USDC_POOL);
  const mainHasOtherOpen = mainBasePool ? mainBasePool.members.some((m) => m.symbol !== draft.symbol) : false;
  const mainHasDraftOpen =
    newDraftPos && newDraftPos.isCross && affectedCrossPoolKey === MAIN_USDC_POOL
      ? newDraftPos.absSize > 0n
      : held !== null && held.marginMode === 'cross' && held.poolKey === MAIN_USDC_POOL;
  const mainHasOpenAfter = mainHasOtherOpen || mainHasDraftOpen;

  let afterDailyCarryMain: bigint | null = scenPrep.baselineDailyCarryMain;
  if (
    scenPrep.includeCarry &&
    !scenPrep.scenario &&
    q > 0n &&
    newDraftPos &&
    newDraftPos.isCross &&
    affectedCrossPoolKey === MAIN_USDC_POOL
  ) {
    if (newDraftPos.absSize > 0n && draftMarket.hourlyFundingRate === null) {
      afterDailyCarryMain = null;
    } else if (afterDailyCarryMain !== null) {
      const oldCarry =
        held && held.mark !== null && draftMarket.hourlyFundingRate !== null
          ? dailyCarryOf(held.signedSize, held.mark, draftMarket.hourlyFundingRate)
          : 0n;
      const newCarry =
        newDraftPos.absSize > 0n && draftMarket.hourlyFundingRate !== null
          ? dailyCarryOf(newDraftPos.signedSize, newDraftPos.mark, draftMarket.hourlyFundingRate)
          : 0n;
      afterDailyCarryMain = afterDailyCarryMain - oldCarry + newCarry;
    } else if (newDraftPos.absSize === 0n && held !== null && mainBasePool) {
      // Closing a position whose funding was unknown may make the remaining pool carry known!
      let recomputed: bigint | null = 0n;
      for (const m of mainBasePool.members) {
        if (m.symbol === draft.symbol) continue;
        if (!m.market || m.mark === null || m.market.hourlyFundingRate === null) {
          recomputed = null;
          break;
        }
        recomputed += dailyCarryOf(m.signedSize, m.mark, m.market.hourlyFundingRate);
      }
      afterDailyCarryMain = recomputed;
    }
  }

  // Fast-path inside findSmallestCut: O(1) day-0 monotone spare check + precomputed static crash checkpoints (including draft.stop!)
  if (fastSafeOnly && probeCache && affectedCrossPoolKey && !affectedPoolUnknown && affectedPoolEquityAfter !== null && modeSupported) {
    if (draftSelfLiquidated) {
      return {
        status: 'danger',
        hasUnknown: unknownReasons.length > 0,
        unknownReasons,
        fillPrice: fillPriceVal,
        fee: feeVal,
        notional: notionalVal,
        wBefore,
        wAfter,
        otherTrades: [],
        bills: [],
        tradesInDanger: [],
        billsInDanger: [],
      };
    }
    if (unknownReasons.length > 0) {
      return {
        status: 'unknown',
        hasUnknown: true,
        unknownReasons,
        fillPrice: fillPriceVal,
        fee: feeVal,
        notional: notionalVal,
        wBefore,
        wAfter,
        otherTrades: [],
        bills: [],
        tradesInDanger: [],
        billsInDanger: [],
      };
    }

    const spareAfter = affectedPoolEquityAfter - affectedPoolTotalMMAfter;
    // 1. Check O(1) day-0 monotone cache first
    if (probeCache.maxUnsafeSpare !== null && spareAfter <= probeCache.maxUnsafeSpare) {
      return {
        status: 'danger',
        hasUnknown: false,
        unknownReasons,
        fillPrice: fillPriceVal,
        fee: feeVal,
        notional: notionalVal,
        wBefore,
        wAfter,
        otherTrades: [],
        bills: [],
        tradesInDanger: [],
        billsInDanger: [],
      };
    }
    const day0KnownSafe = probeCache.minSafeSpare !== null && spareAfter >= probeCache.minSafeSpare;
    if (!day0KnownSafe) {
      let day0Bad: 'danger' | 'unknown' | null = null;
      const pool = prep.pools.get(affectedCrossPoolKey);
      if (pool) {
        for (let i = 0; i < pool.members.length; i += 1) {
          const p = pool.members[i]!;
          if (p.symbol === draft.symbol) continue;
          const liqBefore = prep.liqBeforeByIndex[p.index]!;
          if (!p.market || !p.market.tiers || p.mark === null || p.market.tickSize === null) {
            day0Bad = 'unknown';
            break;
          }
          const liqAfter = calcLiq(
            p.market.tiers,
            p.signedSize,
            p.mark,
            p.market.tickSize,
            affectedPoolEquityAfter,
            affectedPoolTotalMMAfter,
          );
          if (liqAfter.state.is === 'unknown') {
            day0Bad = 'unknown';
            break;
          }
          if (liqAfter.liquidatedNow && !liqBefore.liquidatedNow) {
            day0Bad = 'danger';
            break;
          }
          if (anyStopNewlyInvalidated(p.side, liqBefore, liqAfter, p.reliableStops)) {
            day0Bad = 'danger';
            break;
          }
          if (!liqAfter.liquidatedNow && liqAfter.room !== null && liqAfter.room < NEAR_LIQ_THRESHOLD) {
            const wasNear = !liqBefore.liquidatedNow && liqBefore.room !== null && liqBefore.room < NEAR_LIQ_THRESHOLD;
            if (!wasNear || (liqBefore.room !== null && liqAfter.room < liqBefore.room)) {
              day0Bad = 'danger';
              break;
            }
          }
        }
      }
      if (day0Bad === 'danger') {
        if (probeCache.maxUnsafeSpare === null || spareAfter > probeCache.maxUnsafeSpare) probeCache.maxUnsafeSpare = spareAfter;
        return {
          status: 'danger',
          hasUnknown: false,
          unknownReasons,
          fillPrice: fillPriceVal,
          fee: feeVal,
          notional: notionalVal,
          wBefore,
          wAfter,
          otherTrades: [],
          bills: [],
          tradesInDanger: [],
          billsInDanger: [],
        };
      }
      if (day0Bad === 'unknown') {
        return {
          status: 'unknown',
          hasUnknown: true,
          unknownReasons,
          fillPrice: fillPriceVal,
          fee: feeVal,
          notional: notionalVal,
          wBefore,
          wAfter,
          otherTrades: [],
          bills: [],
          tradesInDanger: [],
          billsInDanger: [],
        };
      }
      if (probeCache.minSafeSpare === null || spareAfter < probeCache.minSafeSpare) probeCache.minSafeSpare = spareAfter;
    }

    // 2. If no crash scenario OR StaticPoolCrashCache applies (now supports draftStopOrder & dynamic draftSymbol orders!)
    const sc = probeCache.staticCrash;
    const effDraftMark = mark ?? fillPriceVal;
    const canUseStaticCrash =
      scenPrep.scenario !== null && sc !== null && sc.poolKey === affectedCrossPoolKey && !sc.hasIsoBaseOrders && effDraftMark > 0n;

    if (!scenPrep.scenario || canUseStaticCrash) {
      const activeBills = scenPrep.checkBillsAtCrashDayOnly ? prep.bills.filter((b) => b.checkDay <= scenPrep.horizonDays) : prep.bills;

      let fastCrash: FastCrashSummary | null = null;
      if (scenPrep.scenario && canUseStaticCrash && sc) {
        const dLeg =
          newDraftPos && newDraftPos.isCross && newDraftPos.absSize > 0n
            ? {
                signedSize: newDraftPos.signedSize,
                absSize: newDraftPos.absSize,
                leverage: newDraftPos.leverage,
              }
            : !newDraftPos && held && held.marginMode === 'cross' && held.mark !== null
              ? {
                  signedSize: held.signedSize,
                  absSize: held.absSize,
                  leverage: held.leverage,
                }
              : null;

        const dMark =
          newDraftPos && newDraftPos.isCross
            ? newDraftPos.mark
            : held && held.marginMode === 'cross' && held.mark !== null
              ? held.mark
              : effDraftMark;
        const dTo = scenPrep.shockedPrices.get(draft.symbol) ?? dMark;

        let restingFill: FastRestingDraftFill | null = null;
        if (draftOrderResting !== null && sc.draftTriggerTau !== null) {
          restingFill = {
            market: draftMarket,
            mark: dMark,
            to: dTo,
            price: draftOrderResting.order.price,
            buys: draftOrderResting.order.side === 'buy',
            size: draftOrderResting.order.remaining,
            lockedMargin: restingImLock,
            draftLeverage: draftOrderResting.draftLeverage ?? draft.leverage,
            isolatedDrainOnly: draftOrderResting.isolatedDrainOnly === true,
            heldIsoLeft: held && held.marginMode === 'isolated' ? held.signedSize : 0n,
            heldIsoLev: held && held.marginMode === 'isolated' ? held.leverage : draft.leverage,
          };
        }

        let draftStopFill: FastDraftStopFill | null = null;
        if (
          draftStopOrder !== null &&
          (newDraftPos?.isCross || (!priced.executesNow && draft.marginMode === 'cross')) &&
          sc.draftStopTau !== null
        ) {
          draftStopFill = {
            buys: draftStopOrder.side === 'buy',
            size: draftStopOrder.remaining,
            price: draftStopOrder.price,
          };
        }

        // O(1) Bills-First precheck at crash end (only when no dynamic draft events can alter end state!)
        if (
          !sc.hasDynamicDraftEvents &&
          !sc.staticMoveUnknown &&
          !sc.endHoldUnknown &&
          draftMarket.crossWithdrawalFloorRate !== null &&
          affectedCrossPoolKey === MAIN_USDC_POOL &&
          activeBills.length > 0 &&
          prep.wBase.known &&
          prep.wBase.eqBefore !== null &&
          !prep.wBase.hasUnknownMarkInPool &&
          !sc.endMissingTiers &&
          !(dLeg && (!draftMarket.tiers || draftMarket.tiers.length === 0))
        ) {
          const dPnlEnd = dLeg ? divFloor(dLeg.signedSize * (dTo - dMark), SCALE) : 0n;
          const dMMEnd = dLeg ? mmOfParsed(draftMarket.tiers!, mulCeil(dLeg.absSize, dTo)) : 0n;
          const eqEnd = affectedPoolEquityAfter + sc.endDeltaEq + dPnlEnd;
          const mmEnd = sc.endMM + dMMEnd;
          const hasOpen = sc.endAnyOpenSurviving || dLeg !== null;
          let holdEnd = sc.endHold;
          if (dLeg && affectsMainUsdcWithdrawable(prep.mode, draftMarket)) {
            holdEnd += posHoldAt(dLeg.absSize, dTo, dLeg.leverage, draftMarket.crossWithdrawalFloorRate);
          }
          let dailyCarry: bigint | null = sc.endDailyCarry;
          if (scenPrep.includeCarry && dLeg) {
            if (draftMarket.hourlyFundingRate === null) dailyCarry = null;
            else if (dailyCarry !== null) dailyCarry += dailyCarryOf(dLeg.signedSize, dTo, draftMarket.hourlyFundingRate);
          }
          const spotAdj = isSpot && prep.mode === 'standard' && draftTouchesMainUsdc ? directCashDeltaMain : 0n;
          const preRel = minBig(prep.wBase.orderHold, sc.endPreExistingHoldReleased);
          const orderHoldAfterMain = prep.wBase.orderHold - preRel + (draftTouchesMainUsdc ? restingImLock : 0n);
          for (let i = 0; i < activeBills.length; i += 1) {
            const b = activeBills[i]!;
            const beforeOut = scenPrep.baselineBillOutcomes[i]!;
            if (beforeOut.status === 'unknown') continue;
            const day = scenPrep.checkBillsAtCrashDayOnly ? scenPrep.horizonDays : b.checkDay;
            if (scenPrep.includeCarry && day > 0 && hasOpen && dailyCarry === null) continue;
            const carryAtDay = scenPrep.includeCarry && day > 0 && hasOpen && dailyCarry !== null ? dailyCarry * BigInt(day) : 0n;
            const eqAtDay = eqEnd + carryAtDay;
            let wSurv: bigint;
            if (hasOpen && eqAtDay <= mmEnd) {
              wSurv = 0n;
            } else {
              const raw = eqAtDay + spotAdj - holdEnd - orderHoldAfterMain - prep.wBase.extraHold;
              wSurv = prep.wBase.cappedAtZeroUnexplained && raw > 0n ? 0n : raw > 0n ? raw : 0n;
            }
            const afterOut = evalSingleBill(b.cumulativeNeeded, prep.safeOutsideCash, wSurv);
            const putInDanger =
              (beforeOut.status === 'covered' && afterOut.status === 'breached') ||
              (beforeOut.status === 'breached' &&
                afterOut.status === 'breached' &&
                beforeOut.shortfall !== null &&
                afterOut.shortfall !== null &&
                afterOut.shortfall > beforeOut.shortfall);
            if (putInDanger) {
              return {
                status: 'danger',
                hasUnknown: false,
                unknownReasons,
                fillPrice: fillPriceVal,
                fee: feeVal,
                notional: notionalVal,
                wBefore,
                wAfter,
                otherTrades: [],
                bills: [],
                tradesInDanger: [],
                billsInDanger: [],
              };
            }
          }
        }

        fastCrash = scenPrep.scenario.walk.fast(
          sc,
          affectedPoolEquityAfter,
          draftMarket,
          dMark,
          dTo,
          dLeg,
          scenPrep.horizonDays,
          scenPrep.includeCarry,
          prep.mode,
          restingFill,
          draftStopFill,
        );
        if (fastCrash.moveUnknown || fastCrash.carryUnknownForOther) {
          return {
            status: 'unknown',
            hasUnknown: true,
            unknownReasons,
            fillPrice: fillPriceVal,
            fee: feeVal,
            notional: notionalVal,
            wBefore,
            wAfter,
            otherTrades: [],
            bills: [],
            tradesInDanger: [],
            billsInDanger: [],
          };
        }
        if (fastCrash.causedOtherTradeCrashLiq) {
          return {
            status: 'danger',
            hasUnknown: false,
            unknownReasons,
            fillPrice: fillPriceVal,
            fee: feeVal,
            notional: notionalVal,
            wBefore,
            wAfter,
            otherTrades: [],
            bills: [],
            tradesInDanger: [],
            billsInDanger: [],
          };
        }
      }

      // Check bills in O(B) using the exact same shared helper as the full path!
      const cashCtx: PostDraftCashContext = {
        prep,
        scenPrep,
        modeSupported,
        q,
        isSpot,
        draftTouchesMainUsdc,
        directCashDeltaMain,
        restingImLock,
        wAfter,
        afterDailyCarryMain,
        affectedCrossPoolKey,
        affectedPoolEquityAfter,
        affectedPoolTotalMMAfter,
        mainHasOpenAfter,
        mainCrashAfter:
          scenPrep.scenario && affectedCrossPoolKey === MAIN_USDC_POOL && fastCrash
            ? fastCrash
            : scenPrep.scenario
              ? (scenPrep.baselinePoolCrashes.get(MAIN_USDC_POOL) ?? null)
              : null,
      };
      for (let i = 0; i < activeBills.length; i += 1) {
        const b = activeBills[i]!;
        const day = scenPrep.checkBillsAtCrashDayOnly ? scenPrep.horizonDays : b.checkDay;
        const beforeOut = scenPrep.baselineBillOutcomes[i]!;
        const wAfterAtDay =
          scenPrep.scenario && affectedCrossPoolKey !== MAIN_USDC_POOL
            ? computeBaselineWithdrawableAtDay(
                prep,
                scenPrep.scenario,
                scenPrep.baselinePoolCrashes,
                scenPrep.baselineDailyCarryMain,
                scenPrep.includeCarry,
                day,
              )
            : computePostDraftWithdrawableAtDay(cashCtx, day);
        const afterOut = evalSingleBill(b.cumulativeNeeded, prep.safeOutsideCash, wAfterAtDay);
        const putInDanger =
          (beforeOut.status === 'covered' && afterOut.status === 'breached') ||
          (beforeOut.status === 'breached' &&
            afterOut.status === 'breached' &&
            beforeOut.shortfall !== null &&
            afterOut.shortfall !== null &&
            afterOut.shortfall > beforeOut.shortfall);
        const draftBillUncertain = afterOut.status === 'unknown' && q > 0n && draftTouchesMainUsdc;
        if (putInDanger || draftBillUncertain) {
          return {
            status: putInDanger ? 'danger' : 'unknown',
            hasUnknown: draftBillUncertain,
            unknownReasons,
            fillPrice: fillPriceVal,
            fee: feeVal,
            notional: notionalVal,
            wBefore,
            wAfter,
            otherTrades: [],
            bills: [],
            tradesInDanger: [],
            billsInDanger: [],
          };
        }
      }
      return {
        status: 'safe',
        hasUnknown: false,
        unknownReasons,
        fillPrice: fillPriceVal,
        fee: feeVal,
        notional: notionalVal,
        wBefore,
        wAfter,
        otherTrades: [],
        bills: [],
        tradesInDanger: [],
        billsInDanger: [],
      };
    }
  }

  // If crash scenario is present, re-walk ONLY the affected cross pool!
  const affectedPoolCrashAfter: PoolCrashOutcome | null =
    scenPrep.scenario && affectedCrossPoolKey
      ? scenPrep.scenario.walk.after({
          prep,
          scenPrep,
          draftMarket,
          draft,
          affectedCrossPoolKey,
          affectedPoolUnknown,
          affectedPoolEquityAfter,
          newDraftPos,
          draftStopOrder,
          draftOrderResting,
          priced,
        })
      : null;

  // Evaluate every OTHER open position (symbol !== draft.symbol)
  const otherTrades: TradeImpact[] = [];
  const tradesInDanger: TradeImpact[] = [];
  let anyTradeUncertain = false;

  const skipsPool = isIsolatedReduceOnly && (modeSupported || priced.executesNow);
  const modifiesPoolAtDay0 = q > 0n && !skipsPool && (isSpot ? draft.side === 'long' || priced.executesNow : priced.executesNow);
  const modifiesPoolInCrash =
    q > 0n && !skipsPool && scenPrep.scenario !== null && (modifiesPoolAtDay0 || draftOrderResting !== null || (!modeSupported && !isSpot));
  for (let i = 0; i < prep.positions.length; i += 1) {
    const p = prep.positions[i]!;
    if (p.symbol === draft.symbol) continue;

    const liqBefore = prep.liqBeforeByIndex[i]!;
    const touchesPoolAtDay0 =
      modifiesPoolAtDay0 &&
      ((affectedCrossPoolKey !== null && p.poolKey === affectedCrossPoolKey) ||
        (!modeSupported && p.marginMode === 'cross' && colPoolKey !== null && p.poolKey === colPoolKey));
    const touchesPoolInCrash =
      modifiesPoolInCrash &&
      ((affectedCrossPoolKey !== null && p.poolKey === affectedCrossPoolKey) ||
        (!modeSupported && p.marginMode === 'cross' && colPoolKey !== null && p.poolKey === colPoolKey));
    const touchesPool = touchesPoolAtDay0 || touchesPoolInCrash;

    let liqAfter: LiqCalc;
    if (!touchesPoolAtDay0 || q === 0n) {
      liqAfter = liqBefore;
    } else if (!modeSupported || affectedPoolUnknown || !p.market || !p.market.tiers || p.mark === null || p.market.tickSize === null) {
      liqAfter = { state: { is: 'unknown' }, price: null, liquidatedNow: false, room: null };
    } else {
      liqAfter = calcLiq(p.market.tiers, p.signedSize, p.mark, p.market.tickSize, affectedPoolEquityAfter, affectedPoolTotalMMAfter);
    }

    const baseCrash = scenPrep.scenario ? (scenPrep.baselinePoolCrashes.get(p.poolKey) ?? null) : null;
    const afterCrash = scenPrep.scenario ? (touchesPool && affectedPoolCrashAfter !== null ? affectedPoolCrashAfter : baseCrash) : null;

    const crashLiqBefore =
      baseCrash !== null &&
      (baseCrash.liquidatedSymbols.has(p.symbol) || (baseCrash.liquidatedByHorizon && baseCrash.survivingSymbols.has(p.symbol)));
    const crashLiqAfter =
      afterCrash !== null &&
      (afterCrash.liquidatedSymbols.has(p.symbol) || (afterCrash.liquidatedByHorizon && afterCrash.survivingSymbols.has(p.symbol)));
    const crashUnknownBefore =
      baseCrash !== null &&
      (baseCrash.moveUnknown || (scenPrep.horizonDays > 0 && baseCrash.carryUnknown && baseCrash.survivingSymbols.has(p.symbol)));
    const crashUnknownAfter =
      afterCrash !== null &&
      (afterCrash.moveUnknown || (scenPrep.horizonDays > 0 && afterCrash.carryUnknown && afterCrash.survivingSymbols.has(p.symbol)));

    const preExisting: TradeDangerReason[] = [];
    if (liqBefore.liquidatedNow) preExisting.push('liquidated_now');
    if (stopInvalidatedAt(p.side, liqBefore, p.reliableStops)) preExisting.push('stop_invalidated');
    if (!liqBefore.liquidatedNow && liqBefore.room !== null && liqBefore.room < NEAR_LIQ_THRESHOLD) {
      preExisting.push('near_liquidation');
    }
    if (crashLiqBefore) preExisting.push('liquidated_in_crash');
    if (liqBefore.state.is === 'unknown' || crashUnknownBefore) preExisting.push('unknown');

    const reasons: TradeDangerReason[] = [];
    if (liqAfter.liquidatedNow && !liqBefore.liquidatedNow) reasons.push('liquidated_now');
    if (anyStopNewlyInvalidated(p.side, liqBefore, liqAfter, p.reliableStops)) reasons.push('stop_invalidated');
    if (!liqAfter.liquidatedNow && liqAfter.room !== null && liqAfter.room < NEAR_LIQ_THRESHOLD) {
      const wasNear = !liqBefore.liquidatedNow && liqBefore.room !== null && liqBefore.room < NEAR_LIQ_THRESHOLD;
      if (!wasNear || (liqBefore.room !== null && liqAfter.room < liqBefore.room)) {
        reasons.push('near_liquidation');
      }
    }
    if (crashLiqAfter && !crashLiqBefore) reasons.push('liquidated_in_crash');

    const isUnknownAfter = liqAfter.state.is === 'unknown' || crashUnknownAfter;
    const draftCausedUnknown = isUnknownAfter && touchesPool && q > 0n;
    if (draftCausedUnknown) {
      reasons.push('unknown');
      anyTradeUncertain = true;
    }

    const putInDanger = reasons.some((r) => r !== 'unknown');

    if (fastSafeOnly && (putInDanger || draftCausedUnknown)) {
      return {
        status: putInDanger ? 'danger' : 'unknown',
        hasUnknown: draftCausedUnknown || unknownReasons.length > 0,
        unknownReasons,
        fillPrice: fillPriceVal,
        fee: feeVal,
        notional: notionalVal,
        wBefore,
        wAfter,
        otherTrades: [],
        bills: [],
        tradesInDanger: [
          {
            symbol: p.symbol,
            side: p.side,
            marginMode: p.marginMode,
            poolKey: p.poolKey,
            liqBefore: liqBefore.state,
            liqAfter: liqAfter.state,
            roomBefore: null,
            roomAfter: null,
            reasons,
            preExisting,
            putInDanger,
            uncertain: isUnknownAfter,
          },
        ],
        billsInDanger: [],
      };
    }

    if (!fastSafeOnly) {
      const ti: TradeImpact = {
        symbol: p.symbol,
        side: p.side,
        marginMode: p.marginMode,
        poolKey: p.poolKey,
        liqBefore: liqBefore.state,
        liqAfter: liqAfter.state,
        roomBefore: liqBefore.room !== null ? formatDec(liqBefore.room) : null,
        roomAfter: liqAfter.room !== null ? formatDec(liqAfter.room) : null,
        reasons,
        preExisting,
        putInDanger,
        uncertain: isUnknownAfter,
      };
      otherTrades.push(ti);
      if (putInDanger) tradesInDanger.push(ti);
    }
  }

  // If the drafted position itself newly liquidates immediately at t = 0, add to tradesInDanger ONLY (keep otherTrades strictly other!)
  if (draftSelfLiquidated && newDraftPos) {
    const heldBefore = held ? prep.liqBeforeByIndex[held.index]! : null;
    const draftPoolKey = poolKeyFor(prep.mode, draft.marginMode, draft.symbol, newDraftPos.signedSize > 0n ? 'long' : 'short', draftMarket);
    const selfTi: TradeImpact = {
      symbol: draft.symbol,
      side: newDraftPos.signedSize > 0n ? 'long' : 'short',
      marginMode: draft.marginMode,
      poolKey: draftPoolKey,
      liqBefore: heldBefore ? heldBefore.state : { is: 'none' },
      liqAfter: { is: 'price', price: formatDec(newDraftPos.mark) },
      roomBefore: heldBefore && heldBefore.room !== null ? formatDec(heldBefore.room) : null,
      roomAfter: '0',
      reasons: ['liquidated_now'],
      preExisting: [],
      putInDanger: true,
      uncertain: false,
    };
    tradesInDanger.push(selfTi);
    if (fastSafeOnly) {
      return {
        status: 'danger',
        hasUnknown: unknownReasons.length > 0 || anyTradeUncertain,
        unknownReasons,
        fillPrice: fillPriceVal,
        fee: feeVal,
        notional: notionalVal,
        wBefore,
        wAfter,
        otherTrades: [],
        bills: [],
        tradesInDanger,
        billsInDanger: [],
      };
    }
  }

  // Evaluate 45-Day Due Line bills
  const activeBills = scenPrep.checkBillsAtCrashDayOnly ? prep.bills.filter((b) => b.checkDay <= scenPrep.horizonDays) : prep.bills;

  const mainCrashAfter: PoolCrashOutcome | null = scenPrep.scenario
    ? affectedCrossPoolKey === MAIN_USDC_POOL && affectedPoolCrashAfter !== null
      ? affectedPoolCrashAfter
      : (scenPrep.baselinePoolCrashes.get(MAIN_USDC_POOL) ?? null)
    : null;

  // Check whether ANY cross pool liquidated on or before day d
  const anyCrossPoolLiquidatedAtDay = (day: number): boolean => {
    for (const [key, pool] of prep.pools) {
      if (!pool.shared) continue;
      if (scenPrep.scenario) {
        const cr =
          key === affectedCrossPoolKey && affectedPoolCrashAfter !== null ? affectedPoolCrashAfter : scenPrep.baselinePoolCrashes.get(key);
        if (!cr) continue;
        if (cr.liquidatedInMove) return true;
        if (scenPrep.includeCarry && day > 0 && cr.hasOpenSurviving && cr.equityAtCrashEnd !== null && cr.dailyCarry !== null) {
          if (cr.equityAtCrashEnd + cr.dailyCarry * BigInt(day) <= cr.mmAtCrashEnd) return true;
        }
      } else {
        const eq = key === affectedCrossPoolKey ? affectedPoolEquityAfter : pool.unknownEquity ? null : pool.equity;
        const mm = key === affectedCrossPoolKey ? affectedPoolTotalMMAfter : pool.totalMM;
        const hasOpen =
          key === affectedCrossPoolKey
            ? pool.members.some((m) => m.symbol !== draft.symbol) || (newDraftPos?.isCross === true && newDraftPos.absSize > 0n)
            : pool.members.length > 0;
        if (hasOpen && eq !== null) {
          if (eq <= mm) return true;
          if (key === MAIN_USDC_POOL && scenPrep.includeCarry && day > 0 && afterDailyCarryMain !== null) {
            const effCarry = afterDailyCarryMain < 0n ? afterDailyCarryMain : 0n;
            if (eq + effCarry * BigInt(day) <= mm) return true;
          }
        }
      }
    }
    return false;
  };

  const cashCtx: PostDraftCashContext = {
    prep,
    scenPrep,
    modeSupported,
    q,
    isSpot,
    draftTouchesMainUsdc,
    directCashDeltaMain,
    restingImLock,
    wAfter,
    afterDailyCarryMain,
    affectedCrossPoolKey,
    affectedPoolEquityAfter,
    affectedPoolTotalMMAfter,
    mainHasOpenAfter,
    mainCrashAfter,
  };

  const bills: BillImpact[] = [];
  const billsInDanger: BillImpact[] = [];
  let anyBillUncertain = false;

  for (let i = 0; i < activeBills.length; i += 1) {
    const b = activeBills[i]!;
    const day = scenPrep.checkBillsAtCrashDayOnly ? scenPrep.horizonDays : b.checkDay;
    const beforeOut = scenPrep.baselineBillOutcomes[i]!;
    const wAfterAtDay = computePostDraftWithdrawableAtDay(cashCtx, day);

    const afterOut = evalSingleBill(b.cumulativeNeeded, prep.safeOutsideCash, wAfterAtDay);
    const putInDanger =
      (beforeOut.status === 'covered' && afterOut.status === 'breached') ||
      (beforeOut.status === 'breached' &&
        afterOut.status === 'breached' &&
        beforeOut.shortfall !== null &&
        afterOut.shortfall !== null &&
        afterOut.shortfall > beforeOut.shortfall);

    const uncertain = afterOut.status === 'unknown';
    const draftBillUncertain = uncertain && q > 0n && draftTouchesMainUsdc;
    if (draftBillUncertain) anyBillUncertain = true;

    if (fastSafeOnly && (putInDanger || draftBillUncertain)) {
      return {
        status: putInDanger ? 'danger' : 'unknown',
        hasUnknown: draftBillUncertain || unknownReasons.length > 0 || anyTradeUncertain,
        unknownReasons,
        fillPrice: fillPriceVal,
        fee: feeVal,
        notional: notionalVal,
        wBefore,
        wAfter,
        otherTrades: [],
        bills: [],
        tradesInDanger: [],
        billsInDanger: [
          {
            id: b.id,
            name: b.name,
            amount: formatDec(b.amount),
            dueDays: b.dueDays,
            cumulativeNeeded: formatDec(b.cumulativeNeeded ?? b.cumAmount),
            availableBefore: null,
            availableAfter: null,
            shortfallBefore: null,
            shortfallAfter: null,
            statusBefore: beforeOut.status,
            statusAfter: afterOut.status,
            putInDanger,
            beforeLiquidation: false,
            uncertain,
          },
        ],
      };
    }

    if (!fastSafeOnly) {
      const beforeLiquidation = afterOut.status === 'breached' && !anyCrossPoolLiquidatedAtDay(day);
      const bi: BillImpact = {
        id: b.id,
        name: b.name,
        amount: formatDec(b.amount),
        dueDays: b.dueDays,
        cumulativeNeeded: formatDec(b.cumulativeNeeded ?? b.cumAmount),
        availableBefore: beforeOut.available !== null ? formatDec(beforeOut.available) : null,
        availableAfter: afterOut.available !== null ? formatDec(afterOut.available) : null,
        shortfallBefore: beforeOut.shortfall !== null ? formatDec(beforeOut.shortfall) : null,
        shortfallAfter: afterOut.shortfall !== null ? formatDec(afterOut.shortfall) : null,
        statusBefore: beforeOut.status,
        statusAfter: afterOut.status,
        putInDanger,
        beforeLiquidation,
        uncertain,
      };
      bills.push(bi);
      if (putInDanger) billsInDanger.push(bi);
    }
  }

  if (anyTradeUncertain && unknownReasons.length === 0) {
    unknownReasons.push('Margin or price data is unknown for an affected position.');
  }
  if (anyBillUncertain && unknownReasons.length === 0) {
    unknownReasons.push('Required cash or funding figures are unknown for one or more bills.');
  }

  const hasUnknown = unknownReasons.length > 0 || anyTradeUncertain || anyBillUncertain;
  const hasDanger = tradesInDanger.length > 0 || billsInDanger.length > 0;
  // Never hide concrete known danger behind an unrelated unknown!
  const status: 'safe' | 'danger' | 'unknown' = hasDanger ? 'danger' : hasUnknown ? 'unknown' : 'safe';

  return {
    status,
    hasUnknown,
    unknownReasons,
    fillPrice: fillPriceVal,
    fee: feeVal,
    notional: notionalVal,
    wBefore,
    wAfter,
    otherTrades,
    bills,
    tradesInDanger,
    billsInDanger,
  };
}

function buildUnknownResult(
  prep: AccountPrep,
  scenPrep: ScenarioPrep,
  draftSymbol: string,
  affectedPoolKey: string | null,
  draftTouchesMainUsdc: boolean,
  unknownReasons: readonly string[],
  fillPrice: bigint | null,
  fee: bigint | null,
  notional: bigint | null,
  wBefore: bigint | null,
  wAfter: bigint | null,
): EvalCoreResult {
  const otherTrades: TradeImpact[] = [];
  for (let i = 0; i < prep.positions.length; i += 1) {
    const p = prep.positions[i]!;
    if (p.symbol === draftSymbol) continue;
    const lb = prep.liqBeforeByIndex[i]!;
    const baseCrash = scenPrep.scenario ? (scenPrep.baselinePoolCrashes.get(p.poolKey) ?? null) : null;
    const crashLiqBefore =
      baseCrash !== null &&
      (baseCrash.liquidatedSymbols.has(p.symbol) || (baseCrash.liquidatedByHorizon && baseCrash.survivingSymbols.has(p.symbol)));
    const crashUnknownBefore =
      baseCrash !== null &&
      (baseCrash.moveUnknown || (scenPrep.horizonDays > 0 && baseCrash.carryUnknown && baseCrash.survivingSymbols.has(p.symbol)));
    const pre: TradeDangerReason[] = [];
    if (lb.liquidatedNow) pre.push('liquidated_now');
    if (stopInvalidatedAt(p.side, lb, p.reliableStops)) pre.push('stop_invalidated');
    if (!lb.liquidatedNow && lb.room !== null && lb.room < NEAR_LIQ_THRESHOLD) pre.push('near_liquidation');
    if (crashLiqBefore) pre.push('liquidated_in_crash');
    if (lb.state.is === 'unknown' || crashUnknownBefore) pre.push('unknown');

    const touchesPool = affectedPoolKey !== null && p.poolKey === affectedPoolKey;

    if (touchesPool) {
      otherTrades.push({
        symbol: p.symbol,
        side: p.side,
        marginMode: p.marginMode,
        poolKey: p.poolKey,
        liqBefore: lb.state,
        liqAfter: { is: 'unknown' },
        roomBefore: lb.room !== null ? formatDec(lb.room) : null,
        roomAfter: null,
        reasons: ['unknown'],
        preExisting: pre,
        putInDanger: false,
        uncertain: true,
      });
    } else {
      const preUnk = lb.state.is === 'unknown' || crashUnknownBefore;
      otherTrades.push({
        symbol: p.symbol,
        side: p.side,
        marginMode: p.marginMode,
        poolKey: p.poolKey,
        liqBefore: lb.state,
        liqAfter: lb.state,
        roomBefore: lb.room !== null ? formatDec(lb.room) : null,
        roomAfter: lb.room !== null ? formatDec(lb.room) : null,
        reasons: [],
        preExisting: pre,
        putInDanger: false,
        uncertain: preUnk,
      });
    }
  }
  const activeBills = scenPrep.checkBillsAtCrashDayOnly ? prep.bills.filter((b) => b.checkDay <= scenPrep.horizonDays) : prep.bills;
  const modeSupported = prep.mode === 'standard' || prep.mode === 'unified';
  const mainDeadAtDayUnchanged = (day: number): boolean => {
    if (!modeSupported || affectedPoolKey === MAIN_USDC_POOL) return false;
    if (scenPrep.scenario) {
      const cr = scenPrep.baselinePoolCrashes.get(MAIN_USDC_POOL);
      if (!cr || cr.deltaOnly) return false;
      if (cr.liquidatedInMove) return true;
      if (!cr.moveUnknown && cr.equityAtCrashEnd !== null && cr.hasOpenSurviving) {
        if (cr.equityAtCrashEnd <= cr.mmAtCrashEnd) return true;
        if (scenPrep.includeCarry && day > 0 && cr.dailyCarry !== null) {
          if (cr.equityAtCrashEnd + cr.dailyCarry * BigInt(day) <= cr.mmAtCrashEnd) return true;
        }
      }
      return false;
    }
    const mp = prep.pools.get(MAIN_USDC_POOL);
    if (!mp || mp.members.length === 0 || mp.unknownEquity || mp.equity === null) return false;
    if (mp.equity <= mp.totalMM) return true;
    if (scenPrep.includeCarry && day > 0 && scenPrep.baselineDailyCarryMain !== null) {
      const effCarry = scenPrep.baselineDailyCarryMain < 0n ? scenPrep.baselineDailyCarryMain : 0n;
      if (mp.equity + effCarry * BigInt(day) <= mp.totalMM) return true;
    }
    return false;
  };
  const bills: BillImpact[] = activeBills.map((b, idx) => {
    const bef = scenPrep.baselineBillOutcomes[idx]!;
    if (!draftTouchesMainUsdc) {
      return {
        id: b.id,
        name: b.name,
        amount: formatDec(b.amount),
        dueDays: b.dueDays,
        cumulativeNeeded: formatDec(b.cumulativeNeeded ?? b.cumAmount),
        availableBefore: bef.available !== null ? formatDec(bef.available) : null,
        availableAfter: bef.available !== null ? formatDec(bef.available) : null,
        shortfallBefore: bef.shortfall !== null ? formatDec(bef.shortfall) : null,
        shortfallAfter: bef.shortfall !== null ? formatDec(bef.shortfall) : null,
        statusBefore: bef.status,
        statusAfter: bef.status,
        putInDanger: false,
        beforeLiquidation: false,
        uncertain: bef.status === 'unknown',
      };
    }
    // Check if safeOutsideCash alone covers this bill (or if an untouched main USDC pool is already liquidated)!
    const day = scenPrep.checkBillsAtCrashDayOnly ? scenPrep.horizonDays : b.checkDay;
    const afterFromOutside = evalSingleBill(b.cumulativeNeeded, prep.safeOutsideCash, mainDeadAtDayUnchanged(day) ? 0n : null);
    return {
      id: b.id,
      name: b.name,
      amount: formatDec(b.amount),
      dueDays: b.dueDays,
      cumulativeNeeded: formatDec(b.cumulativeNeeded ?? b.cumAmount),
      availableBefore: bef.available !== null ? formatDec(bef.available) : null,
      availableAfter: afterFromOutside.available !== null ? formatDec(afterFromOutside.available) : null,
      shortfallBefore: bef.shortfall !== null ? formatDec(bef.shortfall) : null,
      shortfallAfter: afterFromOutside.shortfall !== null ? formatDec(afterFromOutside.shortfall) : null,
      statusBefore: bef.status,
      statusAfter: afterFromOutside.status,
      putInDanger: false,
      beforeLiquidation: false,
      uncertain: afterFromOutside.status === 'unknown',
    };
  });
  return {
    status: 'unknown',
    hasUnknown: true,
    unknownReasons,
    fillPrice,
    fee,
    notional,
    wBefore,
    wAfter,
    otherTrades,
    bills,
    tradesInDanger: [],
    billsInDanger: [],
  };
}

// ---------------------------------------------------------------- exact smallest safe cut

function findSmallestCut(
  prep: AccountPrep,
  scenPrep: ScenarioPrep,
  draftMarket: ParsedMarket,
  draft: ImpactDraft,
  draftSize: bigint,
  fullEval: EvalCoreResult,
): SmallestCutResult {
  if (fullEval.hasUnknown || fullEval.status === 'unknown') {
    return {
      is: 'unknown',
      maxSafeSize: null,
      minCutBase: null,
      minCutQuote: null,
      belowMinOrder: false,
      why: fullEval.unknownReasons[0] ?? 'Cannot verify safe size because required margin or cash figures are unknown.',
    };
  }
  if (fullEval.status === 'safe') {
    return {
      is: 'none_needed',
      maxSafeSize: formatDec(draftSize),
      minCutBase: '0',
      minCutQuote: '0',
      belowMinOrder: false,
    };
  }

  const lot = draftMarket.lotSize ?? 0n;
  const totalSteps = lot > 0n ? draftSize / lot : 0n;
  if (totalSteps <= 0n) {
    return {
      is: 'skip_order',
      maxSafeSize: '0',
      minCutBase: formatDec(draftSize),
      minCutQuote: fullEval.fillPrice !== null ? formatDec(mulCeil(draftSize, fullEval.fillPrice)) : null,
      belowMinOrder: false,
    };
  }

  const colPoolKey = collateralPoolForDraft(prep.mode, draftMarket);
  const held = prep.posBySymbol.get(draft.symbol) ?? null;
  const pricedFull = priceDraft(draftMarket, draft, draftSize);
  const restingTrigger = scenPrep.scenario?.walk.restingTrigger(scenPrep, draftMarket, draft, held, pricedFull) ?? null;
  const stopTrigger = scenPrep.scenario?.walk.stopTrigger(scenPrep, draftMarket, draft, held) ?? null;
  const probeCache: ProbeCache = {
    minSafeSpare: null,
    maxUnsafeSpare: null,
    staticCrash:
      scenPrep.scenario && colPoolKey && colPoolKey.startsWith('shared:')
        ? scenPrep.scenario.walk.staticCache(prep, scenPrep, colPoolKey, draft.symbol, restingTrigger, stopTrigger)
        : null,
  };

  let sawUnknown = false;
  let unknownWhy: string | undefined;

  const isSafeSteps = (steps: bigint): boolean => {
    if (steps <= 0n) return true;
    const res = evaluateAtSize(prep, scenPrep, draftMarket, draft, steps * lot, true, probeCache);
    if (res.status === 'unknown') {
      sawUnknown = true;
      if (!unknownWhy) unknownWhy = res.unknownReasons[0];
      return false;
    }
    return res.status === 'safe';
  };

  // Detect whether isSafeSteps(n) could be non-monotone (opposite position or executing/triggering cross-perp crash/carry hedge)
  const isCrossPerp = draftMarket.kind === 'perp' && draft.marginMode === 'cross';
  const draftEntersCrash = pricedFull.executesNow || restingTrigger !== null;
  const opposesHeld = held !== null && held.side !== draft.side;
  const effDraftMark = draftMarket.mark ?? held?.mark ?? null;
  const shockedTo = scenPrep.scenario ? (scenPrep.shockedPrices.get(draft.symbol) ?? effDraftMark) : null;
  const crashHelps =
    isCrossPerp &&
    draftEntersCrash &&
    scenPrep.scenario !== null &&
    effDraftMark !== null &&
    shockedTo !== null &&
    (draft.side === 'long' ? shockedTo > effDraftMark : shockedTo < effDraftMark);
  const carryHelps =
    isCrossPerp &&
    draftEntersCrash &&
    scenPrep.includeCarry &&
    draftMarket.hourlyFundingRate !== null &&
    (draft.side === 'long' ? draftMarket.hourlyFundingRate < 0n : draftMarket.hourlyFundingRate > 0n);

  let bestSafe = 0n;

  if ((opposesHeld || crashHelps || carryHelps) && totalSteps <= MAX_EXACT_SCAN_STEPS) {
    // Exact downward scan guarantees the globally largest safe n* even under non-monotone crash hedges!
    for (let s = totalSteps - 1n; s >= 1n; s -= 1n) {
      if (isSafeSteps(s)) {
        bestSafe = s;
        break;
      }
    }
  } else if ((opposesHeld || crashHelps || carryHelps) && totalSteps > MAX_EXACT_SCAN_STEPS) {
    // Non-monotone large order (> 1,000 lots): downward 128-point coarse sweep + flatSteps + top-16, then binary search highest safe bracket!
    const probeSet = new Set<bigint>([1n]);
    const maxCand = totalSteps - 1n;
    const GRID = 128n;
    for (let k = GRID; k >= 1n; k -= 1n) {
      const pt = (k * maxCand) / GRID;
      probeSet.add(pt >= 1n ? pt : 1n);
    }
    for (let offset = 0n; offset < 16n && maxCand - offset >= 1n; offset += 1n) {
      probeSet.add(maxCand - offset);
    }
    if (opposesHeld && held) {
      const flatSteps = held.absSize / lot;
      if (flatSteps >= 1n && flatSteps <= maxCand) probeSet.add(flatSteps);
    }
    const probes = [...probeSet].sort((a, b) => (a > b ? -1 : a < b ? 1 : 0)); // descending
    let anchor = 0n;
    let upper = totalSteps;
    for (let i = 0; i < probes.length; i += 1) {
      const p = probes[i]!;
      if (isSafeSteps(p)) {
        anchor = p;
        break;
      }
      upper = p;
    }
    if (anchor > 0n) {
      let lo = anchor;
      let hi = upper - 1n;
      while (lo < hi) {
        const mid = (lo + hi + 1n) / 2n;
        if (isSafeSteps(mid)) lo = mid;
        else hi = mid - 1n;
      }
      bestSafe = lo;
    }
  } else {
    // Strictly monotone: exact binary search on [0, totalSteps - 1]
    let lo = 0n;
    let hi = totalSteps - 1n;
    while (lo < hi) {
      const mid = (lo + hi + 1n) / 2n;
      if (isSafeSteps(mid)) lo = mid;
      else hi = mid - 1n;
    }
    bestSafe = lo;
  }

  if (sawUnknown) {
    if (bestSafe === 0n) {
      return {
        is: 'unknown',
        maxSafeSize: null,
        minCutBase: null,
        minCutQuote: null,
        belowMinOrder: false,
        why: unknownWhy ?? 'Cannot verify safe size because required margin or cash figures are unknown.',
      };
    }
    const nextAbove = evaluateAtSize(prep, scenPrep, draftMarket, draft, (bestSafe + 1n) * lot, true, probeCache);
    if (nextAbove.status === 'unknown') {
      return {
        is: 'unknown',
        maxSafeSize: null,
        minCutBase: null,
        minCutQuote: null,
        belowMinOrder: false,
        why: nextAbove.unknownReasons[0] ?? unknownWhy ?? 'Cannot verify safe size because required margin or cash figures are unknown.',
      };
    }
  }

  const maxSafeSize = bestSafe * lot;
  const minCutBase = draftSize - maxSafeSize;
  const minCutQuote = fullEval.fillPrice !== null ? mulCeil(minCutBase, fullEval.fillPrice) : null;

  let belowMinOrder = false;
  if (bestSafe > 0n && draftMarket.minOrderNotional !== null) {
    const pricedAtSafe = priceDraft(draftMarket, draft, maxSafeSize);
    if (pricedAtSafe.ok && pricedAtSafe.fillPrice !== null) {
      belowMinOrder = mulFloor(maxSafeSize, pricedAtSafe.fillPrice) < draftMarket.minOrderNotional;
    }
  }

  return {
    is: bestSafe === 0n ? 'skip_order' : 'cut',
    maxSafeSize: formatDec(maxSafeSize),
    minCutBase: formatDec(minCutBase),
    minCutQuote: minCutQuote !== null ? formatDec(minCutQuote) : null,
    belowMinOrder,
  };
}

// ---------------------------------------------------------------- public entry point

export function assessDraftImpact(account: ImpactAccount, draft: ImpactDraft, scenario: Crash | null = null): WhatKillsMeResult {
  const prep = prepareAccount(account);
  const scenPrep = buildBaselineScenario(prep, scenario);
  const draftMarket = prep.marketsBySymbol.get(draft.symbol);
  const draftSize = parseDec(draft.size);
  const badDraftLev = draftMarket !== undefined && draftMarket.kind === 'perp' && !isValidLev(draft.leverage);
  const badMarketSteps = draftMarket !== undefined && (draftMarket.tickSize === null || draftMarket.lotSize === null);

  if (!draftMarket || draftSize === null || draftSize < 0n || badDraftLev || badMarketSteps) {
    const reasons = [
      ...(prep.modeUnknownReason ? [prep.modeUnknownReason] : []),
      ...prep.inputUnknownReasons,
      ...prep.malformedBillReasons,
      ...(!draftMarket
        ? [`Market ${draft.symbol} is missing.`]
        : draftSize === null || draftSize < 0n
          ? ['Draft order size is invalid.']
          : badDraftLev
            ? ['Draft leverage must be a whole number >= 1.']
            : [`Market ${draft.symbol} has invalid tick or lot size.`]),
    ];
    const unk = buildUnknownResult(
      prep,
      scenPrep,
      draft.symbol,
      draftMarket ? collateralPoolForDraft(prep.mode, draftMarket) : MAIN_USDC_POOL,
      true,
      reasons,
      null,
      null,
      null,
      prep.wBase.known ? prep.wBase.w0 : null,
      null,
    );
    return {
      status: 'unknown',
      unknownReasons: unk.unknownReasons,
      draftFillPrice: null,
      draftFee: null,
      draftNotional: null,
      withdrawableBefore: unk.wBefore !== null ? formatDec(unk.wBefore) : null,
      withdrawableAfter: null,
      otherTrades: unk.otherTrades,
      bills: unk.bills,
      tradesInDanger: [],
      billsInDanger: [],
      smallestCut: {
        is: 'unknown',
        maxSafeSize: null,
        minCutBase: null,
        minCutQuote: null,
        belowMinOrder: false,
        why: reasons[0],
      },
    };
  }

  const fullEval = evaluateAtSize(prep, scenPrep, draftMarket, draft, draftSize, false);
  const smallestCut = findSmallestCut(prep, scenPrep, draftMarket, draft, draftSize, fullEval);

  return {
    status: fullEval.status,
    unknownReasons: fullEval.unknownReasons,
    draftFillPrice: fullEval.fillPrice !== null ? formatDec(fullEval.fillPrice) : null,
    draftFee: fullEval.fee !== null ? formatDec(fullEval.fee) : null,
    draftNotional: fullEval.notional !== null ? formatDec(fullEval.notional) : null,
    withdrawableBefore: fullEval.wBefore !== null ? formatDec(fullEval.wBefore) : null,
    withdrawableAfter: fullEval.wAfter !== null ? formatDec(fullEval.wAfter) : null,
    otherTrades: fullEval.otherTrades,
    bills: fullEval.bills,
    tradesInDanger: fullEval.tradesInDanger,
    billsInDanger: fullEval.billsInDanger,
    smallestCut,
  };
}
