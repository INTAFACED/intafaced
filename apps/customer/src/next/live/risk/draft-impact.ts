/**
 * Real-time order danger engine ("WHAT KILLS ME"):
 * While typing an order, computes in exact BigInt arithmetic (zero floats):
 *   1. Exact post-draft liquidation price, distance, and stop invalidation of every OTHER open position
 *      (including cross-margin contagion across standard and unified Hyperliquid accounts).
 *   2. Exact 45-day bill safety (Due Line) using Hyperliquid's real withdrawal-hold rules (10% floor on
 *      main DEX, IM floor elsewhere, unclamped deficit math), catching bill breaches long before liquidation.
 *   3. Exact simultaneous multi-market crash walk with reliable stops, resting limits, and funding carry.
 *   4. Exact smallest cut to the drafted order (in whole lotSize steps) that keeps every other trade and
 *      every upcoming bill safe.
 *
 * All rounding is conservative (never rounded to the platform's or user's advantage):
 *   - Fees, initial margin, maintenance margin, withdrawal holds, long liquidations, and min cut round UP.
 *   - Short liquidations, room-to-liquidation, funding carry, and maxSafeSize round DOWN.
 *   - Anything that cannot be determined (portfolio margin, missing tiers/marks/withdrawable/outside cash,
 *     book depth too thin, mixed margin modes) is reported honestly as `unknown`, never guessed.
 */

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
const MAIN_USDC_POOL = 'shared:USDC';

export function parseDec(raw: Dec | null | undefined): bigint | null {
  if (raw === null || raw === undefined) return null;
  const s = raw.trim();
  if (!s) return null;
  const neg = s.startsWith('-');
  const u = neg ? s.slice(1) : s.startsWith('+') ? s.slice(1) : s;
  if (!/^\d+(?:\.\d+)?$/.test(u)) return null;
  const dot = u.indexOf('.');
  const whole = dot === -1 ? u : u.slice(0, dot);
  const frac = dot === -1 ? '' : u.slice(dot + 1);
  if (frac.length > 18) {
    // Preserve truncation only beyond 1e-18 (sub-attodollar); exact for all <=18 dp inputs.
    const scaled = BigInt(whole) * SCALE + BigInt(frac.slice(0, 18));
    return neg && scaled !== 0n ? -scaled : scaled;
  }
  const scaled = BigInt(whole) * SCALE + BigInt(frac.padEnd(18, '0'));
  return neg && scaled !== 0n ? -scaled : scaled;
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

function divCeil(a: bigint, b: bigint): bigint {
  // b > 0n
  if (a >= 0n) return (a + b - 1n) / b;
  return a / b;
}

function divFloor(a: bigint, b: bigint): bigint {
  // b > 0n
  if (a >= 0n) return a / b;
  return -((-a + b - 1n) / b);
}

function mulCeil(a: bigint, b: bigint): bigint {
  return divCeil(a * b, SCALE);
}

function mulFloor(a: bigint, b: bigint): bigint {
  return divFloor(a * b, SCALE);
}

function divScaledFloor(a: bigint, b: bigint): bigint {
  return divFloor(a * SCALE, b);
}

function absBig(v: bigint): bigint {
  return v < 0n ? -v : v;
}

function maxBig(a: bigint, b: bigint): bigint {
  return a > b ? a : b;
}

function minBig(a: bigint, b: bigint): bigint {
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

interface ParsedMarket {
  readonly raw: ImpactMarket;
  readonly symbol: string;
  readonly kind: 'perp' | 'spot';
  readonly dex: string;
  readonly collateralAsset: string;
  readonly mark: bigint | null;
  readonly tickSize: bigint;
  readonly lotSize: bigint;
  readonly minOrderNotional: bigint | null;
  readonly maxLeverage: number | null;
  readonly tiers: readonly ParsedTier[] | null;
  readonly takerFeeRate: bigint | null;
  readonly makerFeeRate: bigint | null;
  readonly hourlyFundingRate: bigint | null;
  readonly crossWithdrawalFloorRate: bigint;
  readonly bids: readonly ParsedBookLevel[] | null;
  readonly asks: readonly ParsedBookLevel[] | null;
}

interface ParsedOrder {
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

interface ParsedPosition {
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
  readonly cumulativeNeeded: bigint;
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

function mmOfParsed(tiers: readonly ParsedTier[], notional: bigint): bigint {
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
  step: bigint,
  poolEquity: bigint | null,
  totalPoolMM: bigint,
): LiqCalc {
  if (poolEquity === null || !tiers || tiers.length === 0 || mark === null || mark <= 0n || signedSize === 0n || step <= 0n) {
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

function poolKeyFor(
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

function affectsMainUsdcWithdrawable(mode: ImpactAccount['mode'], market: ParsedMarket): boolean {
  if (market.kind === 'spot') return market.collateralAsset === 'USDC';
  if (mode === 'unified') return market.collateralAsset === 'USDC';
  return market.dex === '';
}

function posHoldAt(absSize: bigint, price: bigint, leverage: number, floorRate: bigint): bigint {
  if (absSize <= 0n || price <= 0n) return 0n;
  const ntl = mulCeil(absSize, price);
  const im = divCeil(ntl, BigInt(Math.max(1, leverage)));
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

interface BaselinePool {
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

interface AccountPrep {
  readonly mode: ImpactAccount['mode'];
  readonly marketsBySymbol: ReadonlyMap<string, ParsedMarket>;
  readonly positions: readonly ParsedPosition[];
  readonly posBySymbol: ReadonlyMap<string, ParsedPosition>;
  readonly orders: readonly ParsedOrder[];
  readonly ordersBySymbol: ReadonlyMap<string, readonly ParsedOrder[]>;
  readonly bills: readonly ParsedBill[];
  readonly reserve: bigint;
  readonly safeOutsideCash: bigint | null;
  readonly pools: ReadonlyMap<string, BaselinePool>;
  readonly liqBeforeByIndex: readonly LiqCalc[];
  readonly wBase: WithdrawableBase;
  readonly modeUnknownReason: string | null;
}

const prepCache = new WeakMap<ImpactAccount, AccountPrep>();

function prepareAccount(account: ImpactAccount): AccountPrep {
  const cached = prepCache.get(account);
  if (cached) return cached;

  const marketsBySymbol = new Map<string, ParsedMarket>();
  for (const m of account.markets) {
    let tiers: ParsedTier[] | null = null;
    if (m.tiers && m.tiers.length > 0) {
      const parsed: ParsedTier[] = [];
      let ok = true;
      for (const t of m.tiers) {
        const rate = parseDec(t.maintenanceRate);
        const deduction = parseDec(t.maintenanceDeduction);
        if (rate === null || deduction === null) {
          ok = false;
          break;
        }
        parsed.push({ rate, deduction });
      }
      if (ok) tiers = parsed;
    }
    const parseLevels = (levels: readonly BookLevel[] | undefined): ParsedBookLevel[] | null => {
      if (!levels) return null;
      const out: ParsedBookLevel[] = [];
      for (const lv of levels) {
        const p = parseDec(lv.price);
        const s = parseDec(lv.size);
        if (p !== null && p > 0n && s !== null && s > 0n) out.push({ price: p, size: s });
      }
      return out;
    };
    const pm: ParsedMarket = {
      raw: m,
      symbol: m.symbol,
      kind: m.kind,
      dex: m.dex,
      collateralAsset: m.collateralAsset,
      mark: parseDec(m.mark),
      tickSize: parseDec(m.tickSize) ?? 1n,
      lotSize: parseDec(m.lotSize) ?? 1n,
      minOrderNotional: parseDec(m.minOrderNotional),
      maxLeverage: m.maxLeverage,
      tiers,
      takerFeeRate: parseDec(m.takerFeeRate),
      makerFeeRate: parseDec(m.makerFeeRate),
      hourlyFundingRate: parseDec(m.hourlyFundingRate),
      crossWithdrawalFloorRate: parseDec(m.crossWithdrawalFloorRate) ?? 0n,
      bids: m.book ? parseLevels(m.book.bids) : null,
      asks: m.book ? parseLevels(m.book.asks) : null,
    };
    marketsBySymbol.set(m.symbol, pm);
  }

  const orders: ParsedOrder[] = [];
  const ordersBySymbolMut = new Map<string, ParsedOrder[]>();
  for (const o of account.orders) {
    const rem = parseDec(o.remaining) ?? 0n;
    const px = parseDec(o.price) ?? 0n;
    const trig = parseDec(o.triggerPrice);
    const po: ParsedOrder = {
      id: o.id,
      symbol: o.symbol,
      side: o.side,
      kind: o.kind,
      remaining: rem,
      price: px,
      triggerPrice: trig,
      reduceOnly: o.reduceOnly,
      reliability: o.reliability,
      lockedMargin: parseDec(o.lockedMargin),
      waitsForEntry: o.waitsForEntry === true,
    };
    orders.push(po);
    let list = ordersBySymbolMut.get(o.symbol);
    if (!list) {
      list = [];
      ordersBySymbolMut.set(o.symbol, list);
    }
    list.push(po);
  }

  const positions: ParsedPosition[] = [];
  const posBySymbol = new Map<string, ParsedPosition>();
  for (let i = 0; i < account.positions.length; i += 1) {
    const p = account.positions[i]!;
    const absSize = parseDec(p.size) ?? 0n;
    if (absSize <= 0n) continue;
    const market = marketsBySymbol.get(p.symbol) ?? null;
    const mark = parseDec(p.markPrice) ?? market?.mark ?? null;
    const poolKey = poolKeyFor(account.mode, p.marginMode, p.symbol, p.side, market);

    // Collect valid-side armed reliable stops for this position
    const symOrders = ordersBySymbolMut.get(p.symbol) ?? [];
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
      signedSize: p.side === 'long' ? absSize : -absSize,
      absSize,
      entryPrice: parseDec(p.entryPrice) ?? mark ?? 0n,
      mark,
      marginMode: p.marginMode,
      leverage: Math.max(1, p.leverage),
      margin: parseDec(p.margin) ?? 0n,
      unrealisedPnl: parseDec(p.unrealisedPnl) ?? 0n,
      isolatedEquity: p.isolatedEquity !== undefined && p.isolatedEquity !== null ? parseDec(p.isolatedEquity) : null,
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
    let totalMM = 0n;
    let missingDataCount = 0;
    for (const m of members) {
      if (!m.market || !m.market.tiers || m.mark === null || m.mark <= 0n) {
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
      equity = m.isolatedEquity !== null ? m.isolatedEquity : m.margin + m.unrealisedPnl;
    } else if (modeSupported && allHaveData) {
      if (explicit !== null) {
        equity = explicit;
      } else {
        // Fallback: derive consistent spare from exchange liquidation prices
        const candidates: { spare: bigint; coarse: bigint }[] = [];
        for (const m of members) {
          if (m.liqKnown === null || m.mark === null || !m.market?.tiers) continue;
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
      explicitEquity: explicit,
      missingDataCount,
      totalMM,
      unknownEquity: !allHaveData || equity === null,
    });
  }

  // Ensure any explicitly provided cross pool equities exist even if empty
  if (modeSupported) {
    for (const [key, val] of Object.entries(account.poolCrossEquity)) {
      if (!pools.has(key) && key.startsWith('shared:')) {
        const eq = parseDec(val);
        pools.set(key, {
          key,
          shared: true,
          members: [],
          equity: eq,
          explicitEquity: eq,
          missingDataCount: 0,
          totalMM: 0n,
          unknownEquity: eq === null,
        });
      }
    }
  }

  const liqBeforeByIndex: LiqCalc[] = positions.map((p) => {
    const pool = pools.get(p.poolKey)!;
    if (pool.unknownEquity || !p.market || !p.market.tiers || p.mark === null) {
      return { state: { is: 'unknown' }, price: null, liquidatedNow: false, room: null };
    }
    return calcLiq(p.market.tiers, p.signedSize, p.mark, p.market.tickSize, pool.equity, pool.totalMM);
  });

  // Withdrawable base reconciliation (Fix #1: unclamped raw withdrawable!)
  const w0 = parseDec(account.tradingWithdrawable);
  let sumPosHoldBefore = 0n;
  let hasUnknownMarkInPool = false;
  for (const p of positions) {
    if (p.marginMode !== 'cross') continue;
    if (p.poolKey !== MAIN_USDC_POOL) continue;
    if (!p.market || p.mark === null || p.mark <= 0n) {
      hasUnknownMarkInPool = true;
    } else {
      sumPosHoldBefore += posHoldAt(p.absSize, p.mark, p.leverage, p.market.crossWithdrawalFloorRate);
    }
  }
  let orderHold = 0n;
  for (const o of orders) {
    if (o.waitsForEntry || o.lockedMargin === null || o.lockedMargin <= 0n) continue;
    const m = marketsBySymbol.get(o.symbol);
    if (m && affectsMainUsdcWithdrawable(account.mode, m)) orderHold += o.lockedMargin;
  }
  const mainPool = pools.get(MAIN_USDC_POOL);
  const eqBefore =
    modeSupported && mainPool && !mainPool.unknownEquity
      ? mainPool.equity
      : modeSupported && MAIN_USDC_POOL in account.poolCrossEquity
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

  // Exposed bills sorted by (dueDays asc, amount asc, id asc)
  const reserve = parseDec(account.cashReserve) ?? 0n;
  const exposedRaw: { id: string; name: string; amount: bigint; dueDays: number }[] = [];
  for (const b of account.bills) {
    if (b.locked) continue;
    if (b.dueDays < 0 || b.dueDays > MAX_BILL_DAYS) continue;
    const amt = parseDec(b.amount);
    if (amt === null || amt <= 0n) continue;
    exposedRaw.push({ id: b.id, name: b.name, amount: amt, dueDays: b.dueDays });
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
    bills.push({ ...b, cumulativeNeeded: cum + reserve });
  }

  const prep: AccountPrep = {
    mode: account.mode,
    marketsBySymbol,
    positions,
    posBySymbol,
    orders,
    ordersBySymbol: ordersBySymbolMut,
    bills,
    reserve,
    safeOutsideCash: parseDec(account.safeOutsideCash),
    pools,
    liqBeforeByIndex,
    wBase,
    modeUnknownReason,
  };
  prepCache.set(account, prep);
  return prep;
}

// ---------------------------------------------------------------- draft execution & pricing

interface PricedDraft {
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
    const sideBook = buys ? market.asks : market.bids;
    if (sideBook && sideBook.length > 0) {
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

interface SimLeg {
  readonly symbol: string;
  readonly market: ParsedMarket;
  readonly mark: bigint;
  readonly to: bigint;
  readonly marginMode: 'cross' | 'isolated';
  leverage: number;
  left: bigint; // signed size
  result: bigint; // realized PnL relative to mark
}

interface PoolCrashOutcome {
  readonly liquidatedInMove: boolean;
  readonly liquidatedSymbols: ReadonlySet<string>; // symbols liquidated during tau in [0, 1]
  readonly survivingSymbols: ReadonlySet<string>; // symbols still open (left !== 0) at tau = 1
  readonly equityAtCrashEnd: bigint | null;
  readonly mmAtCrashEnd: bigint;
  readonly holdAtCrashEnd: bigint; // USDC withdrawal hold at crash end (for MAIN_USDC_POOL)
  readonly dailyCarry: bigint | null; // null if unknown funding on surviving open position
  readonly hasOpenSurviving: boolean;
  /** True ONLY when crash move itself could not be evaluated (missing equity or missing tiers). */
  readonly moveUnknown: boolean;
  /** True when carry over horizonDays > 0 could not be evaluated due to unknown funding rate on a surviving position. */
  readonly carryUnknown: boolean;
  readonly liquidatedByHorizon: boolean;
}

interface CrashEvent {
  readonly tau: bigint;
  readonly symbol: string;
  readonly id: string;
  readonly price: bigint;
  readonly buys: boolean;
  readonly size: bigint; // 0n means whole position for reduceOnly
  readonly reduceOnly: boolean;
  /** Optional draft-limit overrides when a resting draft order fills during a crash. */
  readonly draftLeverage?: number;
  readonly draftFee?: bigint;
  /** True if this order belongs to an isolated market funded by this shared pool (tracks isoLeft, drains IM+fee on opens). */
  readonly isolatedDrainOnly?: boolean;
}

function dailyCarryOf(signedSize: bigint, price: bigint, hourlyRate: bigint): bigint {
  // dailyCarry = -(signedSize * price / SCALE) * hourlyRate * 24, rounded conservatively DOWN!
  // Exact numerator: -signedSize * price * hourlyRate * 24, denominator: SCALE * SCALE
  if (signedSize === 0n || hourlyRate === 0n) return 0n;
  return divFloor(-signedSize * price * hourlyRate * HOURS_PER_DAY, SCALE * SCALE);
}

interface ExtraCrashOrder {
  readonly order: ParsedOrder;
  readonly draftLeverage?: number;
  readonly draftFee?: bigint;
  readonly isolatedDrainOnly?: boolean;
}

function buildCrashEventsForOrders(
  orders: readonly ParsedOrder[],
  extraCrashOrders: readonly ExtraCrashOrder[],
  legsBySymbol: ReadonlyMap<string, SimLeg>,
  marketsBySymbol: ReadonlyMap<string, ParsedMarket>,
  shockedPrices: ReadonlyMap<string, bigint>,
): CrashEvent[] {
  const events: CrashEvent[] = [];
  const pushOrderEvent = (o: ParsedOrder, extra?: ExtraCrashOrder) => {
    if (o.waitsForEntry) return;
    if (o.kind === 'stop' && o.reliability !== 'exchange_market') return;
    const mkt = marketsBySymbol.get(o.symbol);
    if (!mkt) return;
    const leg = legsBySymbol.get(o.symbol);
    const mark = leg ? leg.mark : mkt.mark;
    if (mark === null || mark <= 0n) return;
    const to = shockedPrices.get(o.symbol) ?? mark;
    if (to === mark) return;
    const trigPx = o.kind === 'limit' ? o.price : (o.triggerPrice ?? o.price);
    if (trigPx <= 0n) return;
    const rises = to > mark;
    let reaches = false;
    if (o.kind === 'stop') {
      reaches = o.side === 'sell' ? !rises && trigPx <= mark && trigPx >= to : rises && trigPx >= mark && trigPx <= to;
    } else {
      reaches = o.side === 'buy' ? !rises && trigPx <= mark && trigPx >= to : rises && trigPx >= mark && trigPx <= to;
    }
    if (!reaches) return;
    const tau = divScaledFloor(absBig(trigPx - mark), absBig(to - mark));
    if (tau < 0n || tau > SCALE) return;
    events.push({
      tau,
      symbol: o.symbol,
      id: o.id,
      price: trigPx,
      buys: o.side === 'buy',
      size: o.remaining,
      reduceOnly: o.reduceOnly,
      ...(extra?.draftLeverage !== undefined ? { draftLeverage: extra.draftLeverage } : {}),
      ...(extra?.draftFee !== undefined ? { draftFee: extra.draftFee } : {}),
      ...(extra?.isolatedDrainOnly ? { isolatedDrainOnly: true } : {}),
    });
  };
  for (let i = 0; i < orders.length; i += 1) pushOrderEvent(orders[i]!);
  for (let i = 0; i < extraCrashOrders.length; i += 1) pushOrderEvent(extraCrashOrders[i]!.order, extraCrashOrders[i]!);
  events.sort(compareCrashEvents);
  return events;
}

function compareCrashEvents(a: CrashEvent, b: CrashEvent): number {
  if (a.tau !== b.tau) return a.tau < b.tau ? -1 : 1;
  if (a.symbol !== b.symbol) return a.symbol < b.symbol ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function walkPoolCrash(
  poolKey: string,
  shared: boolean,
  initialEquity: bigint | null,
  initialLegs: readonly SimLeg[],
  poolOrders: readonly ParsedOrder[],
  horizonDays: number,
  includeCarry: boolean,
  marketsBySymbol: ReadonlyMap<string, ParsedMarket>,
  shockedPrices: ReadonlyMap<string, bigint>,
  mode: ImpactAccount['mode'],
  extraCrashOrders: readonly ExtraCrashOrder[] = [],
  prebuiltEvents?: readonly CrashEvent[],
  isoInitialStates?: ReadonlyMap<string, { readonly signedSize: bigint; readonly leverage: number }>,
): PoolCrashOutcome {
  const emptySet = new Set<string>();
  if (initialEquity === null) {
    return {
      liquidatedInMove: false,
      liquidatedSymbols: emptySet,
      survivingSymbols: emptySet,
      equityAtCrashEnd: null,
      mmAtCrashEnd: 0n,
      holdAtCrashEnd: 0n,
      dailyCarry: null,
      hasOpenSurviving: initialLegs.some((l) => l.left !== 0n),
      moveUnknown: true,
      carryUnknown: false,
      liquidatedByHorizon: false,
    };
  }

  // Clone legs for mutation
  const legsBySymbol = new Map<string, SimLeg>();
  const legs: SimLeg[] = initialLegs.map((l) => {
    const copy: SimLeg = { ...l };
    legsBySymbol.set(copy.symbol, copy);
    return copy;
  });

  // Track isolated positions funded by this shared pool so multi-order closes + flips drain exact opens IM!
  const isoLeftBySymbol = new Map<string, { left: bigint; leverage: number }>();
  if (isoInitialStates) {
    for (const [sym, st] of isoInitialStates) {
      isoLeftBySymbol.set(sym, { left: st.signedSize, leverage: st.leverage });
    }
  }

  const events = prebuiltEvents ?? buildCrashEventsForOrders(poolOrders, extraCrashOrders, legsBySymbol, marketsBySymbol, shockedPrices);

  let equity = initialEquity;
  let moveUnknown = false;

  const priceAtTau = (l: SimLeg, tau: bigint): bigint => {
    if (tau === 0n) return l.mark;
    if (tau === SCALE) return l.to;
    return l.mark + divFloor((l.to - l.mark) * tau, SCALE);
  };

  const evalAtTau = (
    tau: bigint,
    exactSymbol?: string,
    exactPrice?: bigint,
  ): { eq: bigint; mm: bigint; hasOpen: boolean; missingTiers: boolean } => {
    let eq = equity;
    let mm = 0n;
    let hasOpen = false;
    let missingTiers = false;
    for (let i = 0; i < legs.length; i += 1) {
      const l = legs[i]!;
      eq += l.result;
      if (l.left !== 0n) {
        hasOpen = true;
        const px = exactSymbol !== undefined && l.symbol === exactSymbol && exactPrice !== undefined ? exactPrice : priceAtTau(l, tau);
        eq += divFloor(l.left * (px - l.mark), SCALE);
        if (!l.market.tiers || l.market.tiers.length === 0) {
          missingTiers = true;
        } else {
          mm += mmOfParsed(l.market.tiers, mulCeil(absBig(l.left), px));
        }
      }
    }
    return { eq, mm, hasOpen, missingTiers };
  };

  const checkLiquidated = (tau: bigint, exactSymbol?: string, exactPrice?: bigint): boolean => {
    const st = evalAtTau(tau, exactSymbol, exactPrice);
    if (st.missingTiers) {
      moveUnknown = true;
      return false;
    }
    return st.hasOpen && st.eq <= st.mm;
  };

  const liquidatedSymbols = new Set<string>();
  let liquidatedInMove = false;

  // Check start (tau = 0)
  if (checkLiquidated(0n)) {
    liquidatedInMove = true;
    for (const l of legs) if (l.left !== 0n) liquidatedSymbols.add(l.symbol);
  }

  // Walk event segments (concavity guarantees min on [tau_a, tau_b] is at an endpoint!)
  for (let i = 0; !liquidatedInMove && i < events.length; i += 1) {
    const ev = events[i]!;
    if (checkLiquidated(ev.tau, ev.symbol, ev.price)) {
      liquidatedInMove = true;
      for (const l of legs) if (l.left !== 0n) liquidatedSymbols.add(l.symbol);
      break;
    }

    // Apply fill at ev.tau
    if (ev.isolatedDrainOnly) {
      const st = isoLeftBySymbol.get(ev.symbol) ?? { left: 0n, leverage: Math.max(1, ev.draftLeverage ?? 1) };
      const heldAbsIso = absBig(st.left);
      const againstIso = st.left !== 0n && st.left > 0n !== ev.buys;
      const reqIso = ev.size === 0n && ev.reduceOnly ? heldAbsIso : ev.size;
      if (reqIso > 0n) {
        const closesIso = againstIso ? minBig(heldAbsIso, reqIso) : 0n;
        const opensIso = ev.reduceOnly ? 0n : reqIso - closesIso;
        const signIso = ev.buys ? 1n : -1n;
        if (closesIso > 0n) st.left += signIso * closesIso;
        if (opensIso > 0n) {
          if (st.left === 0n && ev.draftLeverage !== undefined) st.leverage = Math.max(1, ev.draftLeverage);
          const lev = Math.max(1, st.leverage);
          const im = divCeil(mulCeil(opensIso, ev.price), BigInt(lev));
          equity -= im + (ev.draftFee ?? 0n);
          st.left += signIso * opensIso;
        }
        isoLeftBySymbol.set(ev.symbol, st);
      }
      if (checkLiquidated(ev.tau, ev.symbol, ev.price)) {
        liquidatedInMove = true;
        for (const l of legs) if (l.left !== 0n) liquidatedSymbols.add(l.symbol);
        break;
      }
      continue;
    }

    if (ev.draftFee) equity -= ev.draftFee;

    let leg = legsBySymbol.get(ev.symbol);
    if (!leg) {
      if (ev.reduceOnly) continue;
      if (!shared) continue;
      const mkt = marketsBySymbol.get(ev.symbol);
      if (!mkt || mkt.mark === null || mkt.mark <= 0n) continue;
      leg = {
        symbol: ev.symbol,
        market: mkt,
        mark: mkt.mark,
        to: shockedPrices.get(ev.symbol) ?? mkt.mark,
        marginMode: 'cross',
        leverage: ev.draftLeverage ?? 1,
        left: 0n,
        result: 0n,
      };
      legs.push(leg);
      legsBySymbol.set(ev.symbol, leg);
    }

    const heldAbs = absBig(leg.left);
    const against = leg.left !== 0n && leg.left > 0n !== ev.buys;
    const reqSize = ev.size === 0n && ev.reduceOnly ? heldAbs : ev.size;
    if (reqSize <= 0n) continue;

    const closes = against ? minBig(heldAbs, reqSize) : 0n;
    const opens = ev.reduceOnly ? 0n : reqSize - closes;
    const sign = ev.buys ? 1n : -1n;

    if (closes > 0n) {
      if (shared) {
        const closedSigned = leg.left > 0n ? closes : -closes;
        leg.result += divFloor(closedSigned * (ev.price - leg.mark), SCALE);
        leg.left += sign * closes;
      } else {
        const remAbs = heldAbs - closes;
        if (remAbs === 0n) {
          equity = 0n;
          leg.result = 0n;
          leg.left = 0n;
        } else {
          equity = divFloor((equity + leg.result) * remAbs, heldAbs);
          leg.result = 0n;
          leg.left += sign * closes;
        }
      }
    }
    if (opens > 0n) {
      if (!shared) {
        const imAdd = divCeil(mulCeil(opens, ev.price), BigInt(Math.max(1, leg.leverage)));
        equity += imAdd;
      }
      if (leg.left === 0n && ev.draftLeverage !== undefined) {
        leg.leverage = ev.draftLeverage;
      }
      leg.result += divFloor(sign * opens * (leg.mark - ev.price), SCALE);
      leg.left += sign * opens;
    }

    if (checkLiquidated(ev.tau, ev.symbol, ev.price)) {
      liquidatedInMove = true;
      for (const l of legs) if (l.left !== 0n) liquidatedSymbols.add(l.symbol);
      break;
    }
  }

  // Check end of move (tau = SCALE)
  if (!liquidatedInMove && checkLiquidated(SCALE)) {
    liquidatedInMove = true;
    for (const l of legs) if (l.left !== 0n) liquidatedSymbols.add(l.symbol);
  }

  if (liquidatedInMove) {
    return {
      liquidatedInMove: true,
      liquidatedSymbols,
      survivingSymbols: emptySet,
      equityAtCrashEnd: 0n,
      mmAtCrashEnd: 0n,
      holdAtCrashEnd: 0n,
      dailyCarry: 0n,
      hasOpenSurviving: false,
      moveUnknown: false,
      carryUnknown: false,
      liquidatedByHorizon: true,
    };
  }

  const endState = evalAtTau(SCALE);
  if (endState.missingTiers) moveUnknown = true;

  const survivingSymbols = new Set<string>();
  let holdAtCrashEnd = 0n;
  let dailyCarry: bigint | null = 0n;
  for (let i = 0; i < legs.length; i += 1) {
    const l = legs[i]!;
    if (l.left === 0n) continue;
    survivingSymbols.add(l.symbol);
    if (shared && poolKey === MAIN_USDC_POOL && affectsMainUsdcWithdrawable(mode, l.market)) {
      holdAtCrashEnd += posHoldAt(absBig(l.left), l.to, l.leverage, l.market.crossWithdrawalFloorRate);
    }
    if (includeCarry) {
      if (l.market.hourlyFundingRate === null) {
        dailyCarry = null;
      } else if (dailyCarry !== null) {
        dailyCarry += dailyCarryOf(l.left, l.to, l.market.hourlyFundingRate);
      }
    }
  }

  const carryUnknown = !moveUnknown && includeCarry && endState.hasOpen && dailyCarry === null;
  let liquidatedByHorizon = false;
  if (!moveUnknown && includeCarry && horizonDays > 0 && endState.hasOpen && dailyCarry !== null) {
    if (endState.eq + dailyCarry * BigInt(horizonDays) <= endState.mm) {
      liquidatedByHorizon = true;
    }
  }

  return {
    liquidatedInMove: false,
    liquidatedSymbols,
    survivingSymbols,
    equityAtCrashEnd: endState.eq,
    mmAtCrashEnd: endState.mm,
    holdAtCrashEnd,
    dailyCarry,
    hasOpenSurviving: endState.hasOpen,
    moveUnknown,
    carryUnknown,
    liquidatedByHorizon,
  };
}

// ---------------------------------------------------------------- full state evaluation (baseline + post-draft)

interface ScenarioPrep {
  readonly scenario: CrashScenario | null;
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

function buildBaselineScenario(prep: AccountPrep, scenario: CrashScenario | null): ScenarioPrep {
  const horizonDays = scenario ? Math.max(0, Math.min(MAX_BILL_DAYS, Math.trunc(scenario.horizonDays))) : 0;
  const includeCarry = scenario?.includeCarry === true;
  const checkBillsAtCrashDayOnly = scenario?.checkBillsAtCrashDayOnly === true;
  const shockedPrices = new Map<string, bigint>();
  if (scenario) {
    for (const [sym, pxStr] of Object.entries(scenario.prices)) {
      const p = parseDec(pxStr);
      if (p !== null && p > 0n) shockedPrices.set(sym, p);
    }
  }

  const baselinePoolCrashes = new Map<string, PoolCrashOutcome>();
  if (scenario) {
    for (const [key, pool] of prep.pools) {
      const { orders: poolOrders, isolatedDrains, isoInitialStates } = collectOrdersForPool(prep, key, pool.shared, pool.members);
      // An empty cross pool with no positions and no non-reduceOnly orders has zero crash exposure (never moveUnknown!)
      if (pool.members.length === 0 && poolOrders.length === 0 && !isolatedDrains.some((d) => !d.order.reduceOnly)) {
        continue;
      }
      const legs: SimLeg[] = [];
      let badData = false;
      for (const m of pool.members) {
        if (!m.market || m.mark === null || m.mark <= 0n) {
          badData = true;
          break;
        }
        legs.push({
          symbol: m.symbol,
          market: m.market,
          mark: m.mark,
          to: shockedPrices.get(m.symbol) ?? m.mark,
          marginMode: m.marginMode,
          leverage: m.leverage,
          left: m.signedSize,
          result: 0n,
        });
      }
      if (badData) {
        baselinePoolCrashes.set(key, {
          liquidatedInMove: false,
          liquidatedSymbols: new Set(),
          survivingSymbols: new Set(),
          equityAtCrashEnd: null,
          mmAtCrashEnd: 0n,
          holdAtCrashEnd: 0n,
          dailyCarry: null,
          hasOpenSurviving: pool.members.length > 0,
          moveUnknown: true,
          carryUnknown: false,
          liquidatedByHorizon: false,
        });
        continue;
      }
      baselinePoolCrashes.set(
        key,
        walkPoolCrash(
          key,
          pool.shared,
          pool.unknownEquity ? null : pool.equity,
          legs,
          poolOrders,
          horizonDays,
          includeCarry,
          prep.marketsBySymbol,
          shockedPrices,
          prep.mode,
          isolatedDrains,
          undefined,
          isoInitialStates,
        ),
      );
    }
  }

  // Baseline live daily carry on main USDC cross pool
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
  const activeBills = checkBillsAtCrashDayOnly ? prep.bills.filter((b) => b.dueDays <= horizonDays) : prep.bills;
  const baselineBillOutcomes = activeBills.map((bill) => {
    const day = checkBillsAtCrashDayOnly ? horizonDays : bill.dueDays;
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

function collectOrdersForPool(
  prep: AccountPrep,
  poolKey: string,
  shared: boolean,
  members: readonly ParsedPosition[],
  extraOrders: readonly ParsedOrder[] = [],
): {
  orders: ParsedOrder[];
  isolatedDrains: ExtraCrashOrder[];
  isoInitialStates: Map<string, { readonly signedSize: bigint; readonly leverage: number }>;
} {
  const orders: ParsedOrder[] = [];
  const isolatedDrains: ExtraCrashOrder[] = [];
  const isoInitialStates = new Map<string, { readonly signedSize: bigint; readonly leverage: number }>();
  if (!shared) {
    const sym = members[0]?.symbol;
    if (!sym) return { orders, isolatedDrains, isoInitialStates };
    for (const o of prep.ordersBySymbol.get(sym) ?? []) orders.push(o);
    for (const o of extraOrders) if (o.symbol === sym) orders.push(o);
    return { orders, isolatedDrains, isoInitialStates };
  }
  const belongsToPool = (sym: string): boolean => {
    const mkt = prep.marketsBySymbol.get(sym);
    if (!mkt || mkt.kind !== 'perp') return false;
    return poolKeyFor(prep.mode, 'cross', sym, 'long', mkt) === poolKey;
  };
  const isoPosBySymbol = new Map<string, ParsedPosition>();
  for (const p of prep.positions) {
    if (p.marginMode === 'isolated') {
      isoPosBySymbol.set(p.symbol, p);
      if (belongsToPool(p.symbol)) {
        isoInitialStates.set(p.symbol, { signedSize: p.signedSize, leverage: p.leverage });
      }
    }
  }
  for (const o of prep.orders) {
    if (!belongsToPool(o.symbol)) continue;
    const isoPos = isoPosBySymbol.get(o.symbol);
    if (isoPos) {
      // Track ALL resting orders (including reduceOnly closes!) on isolated symbols funded by this pool,
      // so sequential closes + flips compute exact opens IM drawn from the shared collateral pool!
      if (!o.waitsForEntry) {
        if (!isoInitialStates.has(o.symbol)) {
          isoInitialStates.set(o.symbol, { signedSize: isoPos.signedSize, leverage: isoPos.leverage });
        }
        isolatedDrains.push({
          order: o,
          draftLeverage: isoPos.leverage,
          draftFee: 0n,
          isolatedDrainOnly: true,
        });
      }
      continue;
    }
    orders.push(o);
  }
  for (const o of extraOrders) {
    if (!isoPosBySymbol.has(o.symbol) && belongsToPool(o.symbol)) orders.push(o);
  }
  return { orders, isolatedDrains, isoInitialStates };
}

function computeBaselineWithdrawableAtDay(
  prep: AccountPrep,
  scenario: CrashScenario | null,
  poolCrashes: ReadonlyMap<string, PoolCrashOutcome>,
  dailyCarryMain: bigint | null,
  includeCarry: boolean,
  day: number,
): bigint | null {
  if (!prep.wBase.known) return null;
  const modeSupported = prep.mode === 'standard' || prep.mode === 'unified';
  if (!scenario) {
    if (!includeCarry || day === 0) return prep.wBase.w0;
    if (!modeSupported) return null;
    if (dailyCarryMain === null) return null;
    const mainPool = prep.pools.get(MAIN_USDC_POOL);
    if (
      mainPool &&
      !mainPool.unknownEquity &&
      mainPool.equity !== null &&
      mainPool.equity + dailyCarryMain * BigInt(day) <= mainPool.totalMM
    ) {
      return 0n;
    }
    const raw = prep.wBase.w0 + dailyCarryMain * BigInt(day);
    return raw > 0n ? raw : 0n;
  }
  const mainCrash = poolCrashes.get(MAIN_USDC_POOL);
  if (!mainCrash) {
    return prep.wBase.w0;
  }
  if (!modeSupported) {
    // Unknown/portfolio margin cross behavior during a crash cannot be modeled
    return null;
  }
  if (mainCrash.liquidatedInMove) return 0n;
  if (mainCrash.moveUnknown || mainCrash.equityAtCrashEnd === null) return null;
  let carryAtDay = 0n;
  if (includeCarry && day > 0 && mainCrash.hasOpenSurviving) {
    if (mainCrash.dailyCarry === null) return null;
    carryAtDay = mainCrash.dailyCarry * BigInt(day);
  }
  const eqAtDay = mainCrash.equityAtCrashEnd + carryAtDay;
  if (mainCrash.hasOpenSurviving && eqAtDay <= mainCrash.mmAtCrashEnd) return 0n;
  if (prep.wBase.eqBefore !== null && !prep.wBase.hasUnknownMarkInPool) {
    const raw = eqAtDay - mainCrash.holdAtCrashEnd - prep.wBase.orderHold - prep.wBase.extraHold;
    if (prep.wBase.cappedAtZeroUnexplained && raw > 0n) return 0n;
    return raw > 0n ? raw : 0n;
  }
  return null;
}

function evalSingleBill(
  cumulativeNeeded: bigint,
  safeOutsideCash: bigint | null,
  tradingWithdrawable: bigint | null,
): { available: bigint | null; shortfall: bigint | null; status: 'covered' | 'breached' | 'unknown' } {
  if (safeOutsideCash !== null && tradingWithdrawable !== null) {
    const avail = safeOutsideCash + tradingWithdrawable;
    const shortfall = avail >= cumulativeNeeded ? 0n : cumulativeNeeded - avail;
    return { available: avail, shortfall, status: shortfall > 0n ? 'breached' : 'covered' };
  }
  // Fix #4: enough safeOutsideCash covers the bill even if tradingWithdrawable is null (since tradingWithdrawable >= 0)!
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

interface StaticCrashCheckpoint {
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
  readonly isDraftTrigger?: boolean;
}

interface DraftTriggerInfo {
  readonly tau: bigint;
  readonly symbol: string;
  readonly id: string;
  readonly price: bigint;
}

interface StaticPoolCrashCache {
  readonly poolKey: string;
  readonly hasDynamicBaseOrders: boolean;
  readonly draftTriggerTau: bigint | null;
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
  readonly endDailyCarry: bigint | null;
  readonly endHasNonBaseSurviving: boolean;
  readonly endAnyOpenSurviving: boolean;
}

interface ProbeCache {
  minSafeSpare: bigint | null;
  maxUnsafeSpare: bigint | null;
  readonly staticCrash: StaticPoolCrashCache | null;
}

function computeRestingDraftTrigger(
  scenPrep: ScenarioPrep,
  draftMarket: ParsedMarket,
  draft: ImpactDraft,
  held: ParsedPosition | null,
  priced: PricedDraft,
): DraftTriggerInfo | null {
  if (!scenPrep.scenario || draftMarket.kind !== 'perp' || priced.executesNow || draft.kind !== 'limit') return null;
  const lp = priced.fillPrice;
  const m = held?.mark ?? draftMarket.mark;
  if (lp === null || lp <= 0n || m === null || m <= 0n) return null;
  const to = scenPrep.shockedPrices.get(draft.symbol) ?? m;
  if (to === m) return null;
  const rises = to > m;
  const buys = draft.side === 'long';
  const reaches = buys ? !rises && lp <= m && lp >= to : rises && lp >= m && lp <= to;
  if (!reaches) return null;
  const tau = divScaledFloor(absBig(lp - m), absBig(to - m));
  if (tau < 0n || tau > SCALE) return null;
  return { tau, symbol: draft.symbol, id: '__draft_limit__', price: lp };
}

function buildStaticPoolCrashCache(
  prep: AccountPrep,
  scenPrep: ScenarioPrep,
  poolKey: string,
  draftSymbol: string,
  draftTrigger: DraftTriggerInfo | null = null,
): StaticPoolCrashCache | null {
  if (!scenPrep.scenario) return null;
  const pool = prep.pools.get(poolKey);
  if (!pool || !pool.shared || pool.unknownEquity) return null;
  const baseCrash = scenPrep.baselinePoolCrashes.get(poolKey) ?? null;

  // Build static legs (every member in pool EXCEPT draftSymbol)
  const legs: SimLeg[] = [];
  const legsBySymbol = new Map<string, SimLeg>();
  for (const m of pool.members) {
    if (m.symbol === draftSymbol) continue;
    if (!m.market || m.mark === null || m.mark <= 0n) return null;
    const leg: SimLeg = {
      symbol: m.symbol,
      market: m.market,
      mark: m.mark,
      to: scenPrep.shockedPrices.get(m.symbol) ?? m.mark,
      marginMode: m.marginMode,
      leverage: m.leverage,
      left: m.signedSize,
      result: 0n,
    };
    legs.push(leg);
    legsBySymbol.set(leg.symbol, leg);
  }

  const { orders: allPoolOrders, isolatedDrains, isoInitialStates } = collectOrdersForPool(prep, poolKey, true, pool.members);
  const isoLeftBySymbol = new Map<string, { left: bigint; leverage: number }>();
  for (const [sym, st] of isoInitialStates) isoLeftBySymbol.set(sym, { left: st.signedSize, leverage: st.leverage });
  const dynamicOrders: ParsedOrder[] = [];
  const staticOrders: ParsedOrder[] = [];
  for (const o of allPoolOrders) {
    if (o.symbol === draftSymbol) dynamicOrders.push(o);
    else staticOrders.push(o);
  }
  // Only mark hasDynamicBaseOrders true if a pre-existing order on draftSymbol actually triggers along [mark, to]!
  const dynamicEvents = buildCrashEventsForOrders(dynamicOrders, [], legsBySymbol, prep.marketsBySymbol, scenPrep.shockedPrices);
  const hasIsoBaseOrders = isolatedDrains.some((d) => d.order.symbol === draftSymbol);
  const hasDynamicBaseOrders = dynamicEvents.length > 0 || hasIsoBaseOrders;
  const staticEvents = buildCrashEventsForOrders(staticOrders, isolatedDrains, legsBySymbol, prep.marketsBySymbol, scenPrep.shockedPrices);

  let equityDelta = 0n;
  const priceAtTau = (l: SimLeg, tau: bigint): bigint =>
    tau === 0n ? l.mark : tau === SCALE ? l.to : l.mark + divFloor((l.to - l.mark) * tau, SCALE);

  const snapAt = (tau: bigint, exactSymbol?: string, exactPrice?: bigint) => {
    let deltaEq = equityDelta;
    let mm = 0n;
    let hasOpen = false;
    let missingTiers = false;
    let hasNonBaseLiq = false;
    for (let i = 0; i < legs.length; i += 1) {
      const l = legs[i]!;
      deltaEq += l.result;
      if (l.left !== 0n) {
        hasOpen = true;
        const px = exactSymbol !== undefined && l.symbol === exactSymbol && exactPrice !== undefined ? exactPrice : priceAtTau(l, tau);
        deltaEq += divFloor(l.left * (px - l.mark), SCALE);
        if (!l.market.tiers || l.market.tiers.length === 0) missingTiers = true;
        else mm += mmOfParsed(l.market.tiers, mulCeil(absBig(l.left), px));
        if (!hasNonBaseLiq) {
          const wasLiq =
            baseCrash !== null &&
            (baseCrash.liquidatedSymbols.has(l.symbol) || (baseCrash.liquidatedByHorizon && baseCrash.survivingSymbols.has(l.symbol)));
          if (!wasLiq) hasNonBaseLiq = true;
        }
      }
    }
    return { deltaEq, mm, hasOpen, missingTiers, hasNonBaseLiq };
  };

  const start = snapAt(0n);
  const checkpoints: StaticCrashCheckpoint[] = [];
  let draftInserted = draftTrigger === null;
  const dummyDraftEvent: CrashEvent | null = draftTrigger
    ? {
        tau: draftTrigger.tau,
        symbol: draftTrigger.symbol,
        id: draftTrigger.id,
        price: draftTrigger.price,
        buys: true,
        size: 0n,
        reduceOnly: false,
      }
    : null;

  const pushDraftTriggerCheckpoint = () => {
    if (draftInserted || !draftTrigger) return;
    draftInserted = true;
    const snap = snapAt(draftTrigger.tau);
    checkpoints.push({
      tau: draftTrigger.tau,
      beforeDeltaEq: snap.deltaEq,
      beforeMM: snap.mm,
      beforeHasOpen: snap.hasOpen,
      beforeMissingTiers: snap.missingTiers,
      beforeHasNonBaseLiq: snap.hasNonBaseLiq,
      afterDeltaEq: snap.deltaEq,
      afterMM: snap.mm,
      afterHasOpen: snap.hasOpen,
      afterMissingTiers: snap.missingTiers,
      afterHasNonBaseLiq: snap.hasNonBaseLiq,
      isDraftTrigger: true,
    });
  };

  for (let i = 0; i < staticEvents.length; i += 1) {
    const ev = staticEvents[i]!;
    if (!draftInserted && dummyDraftEvent && compareCrashEvents(dummyDraftEvent, ev) < 0) {
      pushDraftTriggerCheckpoint();
    }
    const bef = snapAt(ev.tau, ev.symbol, ev.price);
    if (ev.isolatedDrainOnly) {
      const st = isoLeftBySymbol.get(ev.symbol) ?? { left: 0n, leverage: Math.max(1, ev.draftLeverage ?? 1) };
      const heldAbsIso = absBig(st.left);
      const againstIso = st.left !== 0n && st.left > 0n !== ev.buys;
      const reqIso = ev.size === 0n && ev.reduceOnly ? heldAbsIso : ev.size;
      if (reqIso > 0n) {
        const closesIso = againstIso ? minBig(heldAbsIso, reqIso) : 0n;
        const opensIso = ev.reduceOnly ? 0n : reqIso - closesIso;
        const signIso = ev.buys ? 1n : -1n;
        if (closesIso > 0n) st.left += signIso * closesIso;
        if (opensIso > 0n) {
          if (st.left === 0n && ev.draftLeverage !== undefined) st.leverage = Math.max(1, ev.draftLeverage);
          const lev = Math.max(1, st.leverage);
          const im = divCeil(mulCeil(opensIso, ev.price), BigInt(lev));
          equityDelta -= im + (ev.draftFee ?? 0n);
          st.left += signIso * opensIso;
        }
        isoLeftBySymbol.set(ev.symbol, st);
      }
    } else {
      let leg = legsBySymbol.get(ev.symbol);
      if (!leg && !ev.reduceOnly) {
        const mkt = prep.marketsBySymbol.get(ev.symbol);
        if (mkt && mkt.mark !== null && mkt.mark > 0n) {
          leg = {
            symbol: ev.symbol,
            market: mkt,
            mark: mkt.mark,
            to: scenPrep.shockedPrices.get(ev.symbol) ?? mkt.mark,
            marginMode: 'cross',
            leverage: 1,
            left: 0n,
            result: 0n,
          };
          legs.push(leg);
          legsBySymbol.set(ev.symbol, leg);
        }
      }
      if (leg) {
        const heldAbs = absBig(leg.left);
        const against = leg.left !== 0n && leg.left > 0n !== ev.buys;
        const reqSize = ev.size === 0n && ev.reduceOnly ? heldAbs : ev.size;
        if (reqSize > 0n) {
          const closes = against ? minBig(heldAbs, reqSize) : 0n;
          const opens = ev.reduceOnly ? 0n : reqSize - closes;
          const sign = ev.buys ? 1n : -1n;
          if (closes > 0n) {
            const closedSigned = leg.left > 0n ? closes : -closes;
            leg.result += divFloor(closedSigned * (ev.price - leg.mark), SCALE);
            leg.left += sign * closes;
          }
          if (opens > 0n) {
            leg.result += divFloor(sign * opens * (leg.mark - ev.price), SCALE);
            leg.left += sign * opens;
          }
        }
      }
    }
    const aft = snapAt(ev.tau, ev.symbol, ev.price);
    checkpoints.push({
      tau: ev.tau,
      beforeDeltaEq: bef.deltaEq,
      beforeMM: bef.mm,
      beforeHasOpen: bef.hasOpen,
      beforeMissingTiers: bef.missingTiers,
      beforeHasNonBaseLiq: bef.hasNonBaseLiq,
      afterDeltaEq: aft.deltaEq,
      afterMM: aft.mm,
      afterHasOpen: aft.hasOpen,
      afterMissingTiers: aft.missingTiers,
      afterHasNonBaseLiq: aft.hasNonBaseLiq,
    });
  }
  pushDraftTriggerCheckpoint();

  const end = snapAt(SCALE);
  let endHold = 0n;
  let endDailyCarry: bigint | null = 0n;
  let endHasNonBaseSurviving = false;
  let endAnyOpenSurviving = false;
  for (let i = 0; i < legs.length; i += 1) {
    const l = legs[i]!;
    if (l.left === 0n) continue;
    endAnyOpenSurviving = true;
    const wasLiq =
      baseCrash !== null &&
      (baseCrash.liquidatedSymbols.has(l.symbol) || (baseCrash.liquidatedByHorizon && baseCrash.survivingSymbols.has(l.symbol)));
    if (!wasLiq) endHasNonBaseSurviving = true;
    if (poolKey === MAIN_USDC_POOL && affectsMainUsdcWithdrawable(prep.mode, l.market)) {
      endHold += posHoldAt(absBig(l.left), l.to, l.leverage, l.market.crossWithdrawalFloorRate);
    }
    if (scenPrep.includeCarry) {
      if (l.market.hourlyFundingRate === null) endDailyCarry = null;
      else if (endDailyCarry !== null) endDailyCarry += dailyCarryOf(l.left, l.to, l.market.hourlyFundingRate);
    }
  }

  return {
    poolKey,
    hasDynamicBaseOrders,
    draftTriggerTau: draftTrigger ? draftTrigger.tau : null,
    startDeltaEq: start.deltaEq,
    startMM: start.mm,
    startHasOpen: start.hasOpen,
    startMissingTiers: start.missingTiers,
    startHasNonBaseLiq: start.hasNonBaseLiq,
    checkpoints,
    endDeltaEq: end.deltaEq,
    endMM: end.mm,
    endHasOpen: end.hasOpen,
    endMissingTiers: end.missingTiers,
    endHasNonBaseLiq: end.hasNonBaseLiq,
    endHold,
    endDailyCarry,
    endHasNonBaseSurviving,
    endAnyOpenSurviving,
  };
}

interface FastCrashSummary {
  readonly liquidatedInMove: boolean;
  readonly causedOtherTradeCrashLiq: boolean;
  readonly equityAtCrashEnd: bigint | null;
  readonly mmAtCrashEnd: bigint;
  readonly holdAtCrashEnd: bigint;
  readonly dailyCarry: bigint | null;
  readonly hasOpenSurviving: boolean;
  readonly moveUnknown: boolean;
  readonly carryUnknownForOther: boolean;
}

interface FastRestingDraftFill {
  readonly market: ParsedMarket;
  readonly mark: bigint;
  readonly to: bigint;
  readonly price: bigint;
  readonly buys: boolean;
  readonly size: bigint;
  readonly draftLeverage: number;
  readonly draftFee: bigint;
  readonly isolatedDrainOnly: boolean;
  readonly heldIsoLeft: bigint;
  readonly heldIsoLev: number;
}

function evalFastStaticCrash(
  sc: StaticPoolCrashCache,
  initialEquity: bigint,
  draftLeg: { market: ParsedMarket; mark: bigint; to: bigint; signedSize: bigint; absSize: bigint; leverage: number } | null,
  horizonDays: number,
  includeCarry: boolean,
  mode: ImpactAccount['mode'],
  restingFill: FastRestingDraftFill | null = null,
): FastCrashSummary {
  let curLeft = draftLeg ? draftLeg.signedSize : 0n;
  let curAbs = curLeft < 0n ? -curLeft : curLeft;
  let curResult = 0n;
  let curLev = draftLeg ? draftLeg.leverage : (restingFill?.draftLeverage ?? 1);
  let eqOffset = 0n;
  const dMarket = draftLeg?.market ?? restingFill?.market ?? null;
  const dMark = draftLeg ? draftLeg.mark : restingFill ? restingFill.mark : 0n;
  const dTo = draftLeg ? draftLeg.to : restingFill ? restingFill.to : 0n;
  const dMove = dTo - dMark;
  const dTiers = dMarket && dMarket.tiers && dMarket.tiers.length > 0 ? dMarket.tiers : null;

  let moveUnknown = false;

  // 1. Check tau = 0n first (O(1))
  const hasD0 = curLeft !== 0n;
  const dMiss0 = hasD0 && dTiers === null;
  const dMM0 = hasD0 && dTiers ? mmOfParsed(dTiers, mulCeil(curAbs, dMark)) : 0n;
  if (sc.startMissingTiers || dMiss0) {
    moveUnknown = true;
  } else if ((sc.startHasOpen || hasD0) && initialEquity + sc.startDeltaEq <= sc.startMM + dMM0) {
    return {
      liquidatedInMove: true,
      causedOtherTradeCrashLiq: sc.startHasNonBaseLiq,
      equityAtCrashEnd: 0n,
      mmAtCrashEnd: 0n,
      holdAtCrashEnd: 0n,
      dailyCarry: 0n,
      hasOpenSurviving: false,
      moveUnknown: false,
      carryUnknownForOther: false,
    };
  }

  // 2. Checkpoints: compute draft pnl & MM once per static checkpoint; apply restingFill at isDraftTrigger!
  for (let i = 0; i < sc.checkpoints.length; i += 1) {
    const cp = sc.checkpoints[i]!;
    if (cp.isDraftTrigger && restingFill) {
      const hasBef = curLeft !== 0n;
      const missBef = hasBef && dTiers === null;
      const dPnlBef = hasBef ? divFloor(curLeft * (restingFill.price - dMark), SCALE) : 0n;
      const dMMBef = hasBef && dTiers ? mmOfParsed(dTiers, mulCeil(curAbs, restingFill.price)) : 0n;
      if (cp.beforeMissingTiers || missBef) {
        moveUnknown = true;
      } else if (
        (cp.beforeHasOpen || hasBef) &&
        initialEquity + eqOffset + curResult + dPnlBef + cp.beforeDeltaEq <= cp.beforeMM + dMMBef
      ) {
        return {
          liquidatedInMove: true,
          causedOtherTradeCrashLiq: cp.beforeHasNonBaseLiq,
          equityAtCrashEnd: 0n,
          mmAtCrashEnd: 0n,
          holdAtCrashEnd: 0n,
          dailyCarry: 0n,
          hasOpenSurviving: false,
          moveUnknown: false,
          carryUnknownForOther: false,
        };
      }
      if (restingFill.isolatedDrainOnly) {
        const stLeft = restingFill.heldIsoLeft;
        const heldAbsIso = absBig(stLeft);
        const againstIso = stLeft !== 0n && stLeft > 0n !== restingFill.buys;
        const closesIso = againstIso ? minBig(heldAbsIso, restingFill.size) : 0n;
        const opensIso = restingFill.size - closesIso;
        if (opensIso > 0n) {
          const lev =
            stLeft !== 0n && closesIso < heldAbsIso ? Math.max(1, restingFill.heldIsoLev) : Math.max(1, restingFill.draftLeverage);
          const im = divCeil(mulCeil(opensIso, restingFill.price), BigInt(lev));
          eqOffset -= im + restingFill.draftFee;
        }
      } else {
        eqOffset -= restingFill.draftFee;
        const heldAbs = curAbs;
        const against = curLeft !== 0n && curLeft > 0n !== restingFill.buys;
        const closes = against ? minBig(heldAbs, restingFill.size) : 0n;
        const opens = restingFill.size - closes;
        const sign = restingFill.buys ? 1n : -1n;
        if (closes > 0n) {
          const closedSigned = curLeft > 0n ? closes : -closes;
          curResult += divFloor(closedSigned * (restingFill.price - dMark), SCALE);
          curLeft += sign * closes;
        }
        if (opens > 0n) {
          if (curLeft === 0n) curLev = restingFill.draftLeverage;
          curResult += divFloor(sign * opens * (dMark - restingFill.price), SCALE);
          curLeft += sign * opens;
        }
        curAbs = curLeft < 0n ? -curLeft : curLeft;
      }
      const hasAft = curLeft !== 0n;
      const missAft = hasAft && dTiers === null;
      const dPnlAft = hasAft ? divFloor(curLeft * (restingFill.price - dMark), SCALE) : 0n;
      const dMMAft = hasAft && dTiers ? mmOfParsed(dTiers, mulCeil(curAbs, restingFill.price)) : 0n;
      if (cp.afterMissingTiers || missAft) {
        moveUnknown = true;
      } else if ((cp.afterHasOpen || hasAft) && initialEquity + eqOffset + curResult + dPnlAft + cp.afterDeltaEq <= cp.afterMM + dMMAft) {
        return {
          liquidatedInMove: true,
          causedOtherTradeCrashLiq: cp.afterHasNonBaseLiq,
          equityAtCrashEnd: 0n,
          mmAtCrashEnd: 0n,
          holdAtCrashEnd: 0n,
          dailyCarry: 0n,
          hasOpenSurviving: false,
          moveUnknown: false,
          carryUnknownForOther: false,
        };
      }
      continue;
    }

    const hasD = curLeft !== 0n;
    const dMiss = hasD && dTiers === null;
    let dPnl = 0n;
    let dMM = 0n;
    if (hasD) {
      const px = cp.tau === 0n ? dMark : cp.tau === SCALE ? dTo : dMark + divFloor(dMove * cp.tau, SCALE);
      dPnl = divFloor(curLeft * (px - dMark), SCALE);
      if (dTiers) dMM = mmOfParsed(dTiers, mulCeil(curAbs, px));
    }
    const baseEq = initialEquity + eqOffset + curResult + dPnl;
    if (cp.beforeMissingTiers || dMiss) {
      moveUnknown = true;
    } else if ((cp.beforeHasOpen || hasD) && baseEq + cp.beforeDeltaEq <= cp.beforeMM + dMM) {
      return {
        liquidatedInMove: true,
        causedOtherTradeCrashLiq: cp.beforeHasNonBaseLiq,
        equityAtCrashEnd: 0n,
        mmAtCrashEnd: 0n,
        holdAtCrashEnd: 0n,
        dailyCarry: 0n,
        hasOpenSurviving: false,
        moveUnknown: false,
        carryUnknownForOther: false,
      };
    }
    if (cp.afterMissingTiers || dMiss) {
      moveUnknown = true;
    } else if ((cp.afterHasOpen || hasD) && baseEq + cp.afterDeltaEq <= cp.afterMM + dMM) {
      return {
        liquidatedInMove: true,
        causedOtherTradeCrashLiq: cp.afterHasNonBaseLiq,
        equityAtCrashEnd: 0n,
        mmAtCrashEnd: 0n,
        holdAtCrashEnd: 0n,
        dailyCarry: 0n,
        hasOpenSurviving: false,
        moveUnknown: false,
        carryUnknownForOther: false,
      };
    }
  }

  // 3. Check tau = SCALE
  const hasDEnd = curLeft !== 0n;
  const dMissEnd = hasDEnd && dTiers === null;
  const dPnlEnd = hasDEnd ? divFloor(curLeft * dMove, SCALE) : 0n;
  const dMMEnd = hasDEnd && dTiers ? mmOfParsed(dTiers, mulCeil(curAbs, dTo)) : 0n;
  if (sc.endMissingTiers || dMissEnd) {
    moveUnknown = true;
  } else if ((sc.endHasOpen || hasDEnd) && initialEquity + eqOffset + curResult + sc.endDeltaEq + dPnlEnd <= sc.endMM + dMMEnd) {
    return {
      liquidatedInMove: true,
      causedOtherTradeCrashLiq: sc.endHasNonBaseLiq,
      equityAtCrashEnd: 0n,
      mmAtCrashEnd: 0n,
      holdAtCrashEnd: 0n,
      dailyCarry: 0n,
      hasOpenSurviving: false,
      moveUnknown: false,
      carryUnknownForOther: false,
    };
  }

  const eqEnd = initialEquity + eqOffset + curResult + sc.endDeltaEq + dPnlEnd;
  const mmEnd = sc.endMM + dMMEnd;
  const hasOpenSurviving = sc.endAnyOpenSurviving || hasDEnd;

  let holdEnd = sc.endHold;
  if (hasDEnd && dMarket && sc.poolKey === MAIN_USDC_POOL && affectsMainUsdcWithdrawable(mode, dMarket)) {
    holdEnd += posHoldAt(curAbs, dTo, curLev, dMarket.crossWithdrawalFloorRate);
  }

  let dailyCarry: bigint | null = sc.endDailyCarry;
  if (includeCarry && hasDEnd && dMarket) {
    if (dMarket.hourlyFundingRate === null) dailyCarry = null;
    else if (dailyCarry !== null) dailyCarry += dailyCarryOf(curLeft, dTo, dMarket.hourlyFundingRate);
  }

  const carryUnknownForOther = !moveUnknown && includeCarry && horizonDays > 0 && sc.endAnyOpenSurviving && dailyCarry === null;
  const liquidatedByHorizon =
    !moveUnknown &&
    includeCarry &&
    horizonDays > 0 &&
    hasOpenSurviving &&
    dailyCarry !== null &&
    eqEnd + dailyCarry * BigInt(horizonDays) <= mmEnd;

  return {
    liquidatedInMove: false,
    causedOtherTradeCrashLiq: liquidatedByHorizon && sc.endHasNonBaseSurviving,
    equityAtCrashEnd: eqEnd,
    mmAtCrashEnd: mmEnd,
    holdAtCrashEnd: holdEnd,
    dailyCarry,
    hasOpenSurviving,
    moveUnknown,
    carryUnknownForOther,
  };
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
      const orderIM = divCeil(notionalVal, BigInt(Math.max(1, draft.leverage)));

      if (!priced.executesNow) {
        // Resting limit order: does not alter positions at day 0, locks IM for non-reducing portion
        const openQty = held && held.side !== draft.side ? maxBig(0n, q - held.absSize) : q;
        if (openQty > 0n) {
          restingImLock = divCeil(mulCeil(openQty, fillPriceVal), BigInt(Math.max(1, draft.leverage)));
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
            draftLeverage: Math.max(1, draft.leverage),
            draftFee: feeVal,
            isolatedDrainOnly: draft.marginMode === 'isolated',
          };
        }
      } else if (draft.marginMode === 'isolated' || (mark !== null && mark > 0n)) {
        // Executes now
        const refMark = mark ?? fillPriceVal;
        const rawFillPnl = divFloor(ds * (refMark - fillPriceVal), SCALE);
        const fillDelta = rawFillPnl < 0n ? rawFillPnl : 0n;

        // Fix #2: keep existing position leverage on same-side add OR partial close; use draft.leverage only on open or flip!
        const sameSide = held !== null && held.side === draft.side;
        const partialClose = held !== null && held.side !== draft.side && q < held.absSize;
        const effLev = held && (sameSide || partialClose) ? held.leverage : Math.max(1, draft.leverage);

        if (draft.marginMode === 'cross') {
          const dE = -feeVal + fillDelta;
          poolEquityDelta = dE;
          if (draftTouchesMainUsdc) {
            directCashDeltaMain = dE;
            const holdBefore = held ? posHoldAt(held.absSize, refMark, held.leverage, draftMarket.crossWithdrawalFloorRate) : 0n;
            const holdAfter = absS1 > 0n ? posHoldAt(absS1, refMark, effLev, draftMarket.crossWithdrawalFloorRate) : 0n;
            posHoldDeltaMain = holdAfter - holdBefore;
          }
          newDraftPos = { signedSize: s1, absSize: absS1, leverage: effLev, mark: refMark, isCross: true };
        } else {
          // Isolated perp
          const opensOrAdds = !held || held.side === draft.side;
          const flips = held !== null && held.side !== draft.side && q > held.absSize;
          if (opensOrAdds) {
            const drain = orderIM + feeVal;
            poolEquityDelta = -drain;
            if (draftTouchesMainUsdc) directCashDeltaMain = -drain;
            const prevIsoEq = held ? (held.isolatedEquity ?? held.margin + held.unrealisedPnl) : 0n;
            isoEquityAfter = prevIsoEq + orderIM + fillDelta;
          } else if (flips) {
            const flipQty = absS1;
            const flipNotional = mulCeil(flipQty, fillPriceVal);
            const flipIM = divCeil(flipNotional, BigInt(Math.max(1, draft.leverage)));
            const feeRate =
              draft.kind === 'limit'
                ? priced.crossing
                  ? (draftMarket.takerFeeRate ?? 0n)
                  : (draftMarket.makerFeeRate ?? 0n)
                : (draftMarket.takerFeeRate ?? 0n);
            // Closing portion fee comes from the closing isolated leg; only the new flipped leg draws IM + fee from shared collateral!
            const flipFee = mulCeil(flipNotional, feeRate);
            const drain = flipIM + flipFee;
            poolEquityDelta = -drain;
            if (draftTouchesMainUsdc) directCashDeltaMain = -drain;
            isoEquityAfter = flipIM + fillDelta;
          } else {
            // Reducing isolated position: no collateral pool drain
            poolEquityDelta = 0n;
            const prevIsoEq = held!.isolatedEquity ?? held!.margin + held!.unrealisedPnl;
            isoEquityAfter = absS1 === 0n ? 0n : divFloor(prevIsoEq * absS1, held!.absSize);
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

  // Compute day-0 withdrawableAfter (Fix #1: unclamped raw withdrawable; unknown in portfolio_margin/null mode unless executing isolated reduce!)
  let wAfter: bigint | null = null;
  if (prep.wBase.known && (modeSupported || q === 0n || (isIsolatedReduceOnly && priced.executesNow))) {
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
    } else {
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

  // Fast-path inside findSmallestCut: O(1) day-0 monotone spare check + precomputed static crash checkpoints!
  if (fastSafeOnly && probeCache && affectedCrossPoolKey && !affectedPoolUnknown && affectedPoolEquityAfter !== null && modeSupported) {
    const spareAfter = affectedPoolEquityAfter - affectedPoolTotalMMAfter;
    // 1. Check O(1) day-0 monotone cache first
    if (probeCache.maxUnsafeSpare !== null && spareAfter <= probeCache.maxUnsafeSpare) {
      return {
        status: 'danger',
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
          if (!p.market || !p.market.tiers || p.mark === null) {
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

    // 2. If no crash scenario, day-0 other trades are ALREADY verified safe -> jump straight to bills check!
    const sc = probeCache.staticCrash;
    const canUseStaticCrash =
      scenPrep.scenario !== null &&
      sc !== null &&
      sc.poolKey === affectedCrossPoolKey &&
      !sc.hasDynamicBaseOrders &&
      draftStopOrder === null;

    if (!scenPrep.scenario || canUseStaticCrash) {
      const activeBills = scenPrep.checkBillsAtCrashDayOnly ? prep.bills.filter((b) => b.dueDays <= scenPrep.horizonDays) : prep.bills;

      let fastCrash: FastCrashSummary | null = null;
      if (canUseStaticCrash && sc) {
        const dLeg =
          newDraftPos && newDraftPos.isCross && newDraftPos.absSize > 0n
            ? {
                market: draftMarket,
                mark: newDraftPos.mark,
                to: scenPrep.shockedPrices.get(draft.symbol) ?? newDraftPos.mark,
                signedSize: newDraftPos.signedSize,
                absSize: newDraftPos.absSize,
                leverage: newDraftPos.leverage,
              }
            : !newDraftPos && held && held.marginMode === 'cross' && held.mark !== null
              ? {
                  market: draftMarket,
                  mark: held.mark,
                  to: scenPrep.shockedPrices.get(draft.symbol) ?? held.mark,
                  signedSize: held.signedSize,
                  absSize: held.absSize,
                  leverage: held.leverage,
                }
              : null;

        let restingFill: FastRestingDraftFill | null = null;
        if (draftOrderResting !== null && sc.draftTriggerTau !== null && mark !== null && mark > 0n) {
          restingFill = {
            market: draftMarket,
            mark,
            to: scenPrep.shockedPrices.get(draft.symbol) ?? mark,
            price: draftOrderResting.order.price,
            buys: draftOrderResting.order.side === 'buy',
            size: draftOrderResting.order.remaining,
            draftLeverage: draftOrderResting.draftLeverage ?? Math.max(1, draft.leverage),
            draftFee: draftOrderResting.draftFee ?? 0n,
            isolatedDrainOnly: draftOrderResting.isolatedDrainOnly === true,
            heldIsoLeft: held && held.marginMode === 'isolated' ? held.signedSize : 0n,
            heldIsoLev: held && held.marginMode === 'isolated' ? held.leverage : Math.max(1, draft.leverage),
          };
        }

        // O(1) Bills-First precheck at crash end (when no mid-crash resting draft fill):
        // if survival ALREADY breaches a bill (putInDanger === true), an earlier liquidation can only make withdrawable <= survived (0n),
        // so it is guaranteed unsafe without walking checkpoints!
        if (
          restingFill === null &&
          affectedCrossPoolKey === MAIN_USDC_POOL &&
          activeBills.length > 0 &&
          prep.wBase.known &&
          prep.wBase.eqBefore !== null &&
          !prep.wBase.hasUnknownMarkInPool &&
          !sc.endMissingTiers &&
          !(dLeg && (!dLeg.market.tiers || dLeg.market.tiers.length === 0))
        ) {
          const dPnlEnd = dLeg ? divFloor(dLeg.signedSize * (dLeg.to - dLeg.mark), SCALE) : 0n;
          const dMMEnd = dLeg ? mmOfParsed(dLeg.market.tiers!, mulCeil(dLeg.absSize, dLeg.to)) : 0n;
          const eqEnd = affectedPoolEquityAfter + sc.endDeltaEq + dPnlEnd;
          const mmEnd = sc.endMM + dMMEnd;
          const hasOpen = sc.endAnyOpenSurviving || dLeg !== null;
          let holdEnd = sc.endHold;
          if (dLeg && affectsMainUsdcWithdrawable(prep.mode, dLeg.market)) {
            holdEnd += posHoldAt(dLeg.absSize, dLeg.to, dLeg.leverage, dLeg.market.crossWithdrawalFloorRate);
          }
          let dailyCarry: bigint | null = sc.endDailyCarry;
          if (scenPrep.includeCarry && dLeg) {
            if (dLeg.market.hourlyFundingRate === null) dailyCarry = null;
            else if (dailyCarry !== null) dailyCarry += dailyCarryOf(dLeg.signedSize, dLeg.to, dLeg.market.hourlyFundingRate);
          }
          const spotAdj = isSpot && prep.mode === 'standard' && draftTouchesMainUsdc ? directCashDeltaMain : 0n;
          const orderHoldAfterMain = prep.wBase.orderHold + (draftTouchesMainUsdc ? restingImLock : 0n);
          for (let i = 0; i < activeBills.length; i += 1) {
            const b = activeBills[i]!;
            const beforeOut = scenPrep.baselineBillOutcomes[i]!;
            if (beforeOut.status === 'unknown') continue;
            const day = scenPrep.checkBillsAtCrashDayOnly ? scenPrep.horizonDays : b.dueDays;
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

        fastCrash = evalFastStaticCrash(
          sc,
          affectedPoolEquityAfter,
          dLeg,
          scenPrep.horizonDays,
          scenPrep.includeCarry,
          prep.mode,
          restingFill,
        );
        if (fastCrash.moveUnknown || fastCrash.carryUnknownForOther) {
          return {
            status: 'unknown',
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

      // Check bills in O(B)
      let afterDailyCarryMain: bigint | null = scenPrep.baselineDailyCarryMain;
      if (
        scenPrep.includeCarry &&
        !scenPrep.scenario &&
        q > 0n &&
        newDraftPos &&
        newDraftPos.isCross &&
        affectedCrossPoolKey === MAIN_USDC_POOL
      ) {
        if (draftMarket.hourlyFundingRate === null) afterDailyCarryMain = null;
        else if (afterDailyCarryMain !== null) {
          const oldCarry = held && held.mark !== null ? dailyCarryOf(held.signedSize, held.mark, draftMarket.hourlyFundingRate) : 0n;
          const newCarry =
            newDraftPos.absSize > 0n ? dailyCarryOf(newDraftPos.signedSize, newDraftPos.mark, draftMarket.hourlyFundingRate) : 0n;
          afterDailyCarryMain = afterDailyCarryMain - oldCarry + newCarry;
        }
      }
      for (let i = 0; i < activeBills.length; i += 1) {
        const b = activeBills[i]!;
        const day = scenPrep.checkBillsAtCrashDayOnly ? scenPrep.horizonDays : b.dueDays;
        const beforeOut = scenPrep.baselineBillOutcomes[i]!;
        let wAfterAtDay: bigint | null;
        if (!prep.wBase.known) {
          wAfterAtDay = null;
        } else if (!scenPrep.scenario) {
          if (!scenPrep.includeCarry || day === 0) wAfterAtDay = wAfter;
          else if (afterDailyCarryMain === null) wAfterAtDay = null;
          else {
            const mainPool = prep.pools.get(MAIN_USDC_POOL);
            const eqMain = affectedCrossPoolKey === MAIN_USDC_POOL ? affectedPoolEquityAfter : (mainPool?.equity ?? null);
            const mmMain = affectedCrossPoolKey === MAIN_USDC_POOL ? affectedPoolTotalMMAfter : (mainPool?.totalMM ?? 0n);
            if (eqMain !== null && eqMain + afterDailyCarryMain * BigInt(day) <= mmMain) wAfterAtDay = 0n;
            else if (wAfter === null) wAfterAtDay = null;
            else {
              const raw = wAfter + afterDailyCarryMain * BigInt(day);
              wAfterAtDay = raw > 0n ? raw : 0n;
            }
          }
        } else if (affectedCrossPoolKey === MAIN_USDC_POOL && fastCrash) {
          if (fastCrash.liquidatedInMove) wAfterAtDay = 0n;
          else if (fastCrash.moveUnknown || fastCrash.equityAtCrashEnd === null) wAfterAtDay = null;
          else {
            let carryAtDay = 0n;
            let carryUnk = false;
            if (scenPrep.includeCarry && day > 0 && fastCrash.hasOpenSurviving) {
              if (fastCrash.dailyCarry === null) carryUnk = true;
              else carryAtDay = fastCrash.dailyCarry * BigInt(day);
            }
            if (carryUnk) wAfterAtDay = null;
            else {
              const eqAtDay = fastCrash.equityAtCrashEnd + carryAtDay;
              if (fastCrash.hasOpenSurviving && eqAtDay <= fastCrash.mmAtCrashEnd) wAfterAtDay = 0n;
              else if (prep.wBase.eqBefore !== null && !prep.wBase.hasUnknownMarkInPool) {
                const spotAdj = isSpot && prep.mode === 'standard' && draftTouchesMainUsdc ? directCashDeltaMain : 0n;
                const orderHoldAfterMain = prep.wBase.orderHold + (draftTouchesMainUsdc ? restingImLock : 0n);
                const raw = eqAtDay + spotAdj - fastCrash.holdAtCrashEnd - orderHoldAfterMain - prep.wBase.extraHold;
                wAfterAtDay = prep.wBase.cappedAtZeroUnexplained && raw > 0n ? 0n : raw > 0n ? raw : 0n;
              } else {
                wAfterAtDay = null;
              }
            }
          }
        } else {
          // Main USDC pool was not the affected pool -> baseline crash applies
          wAfterAtDay = computeBaselineWithdrawableAtDay(
            prep,
            scenPrep.scenario,
            scenPrep.baselinePoolCrashes,
            scenPrep.baselineDailyCarryMain,
            scenPrep.includeCarry,
            day,
          );
        }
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
            status: draftBillUncertain ? 'unknown' : 'danger',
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
        status: unknownReasons.length > 0 ? 'unknown' : 'safe',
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
  let affectedPoolCrashAfter: PoolCrashOutcome | null = null;
  if (scenPrep.scenario && affectedCrossPoolKey) {
    const basePool = prep.pools.get(affectedCrossPoolKey);
    const members = basePool?.members ?? [];
    let badData = affectedPoolUnknown || affectedPoolEquityAfter === null;
    const legs: SimLeg[] = [];
    for (const m of members) {
      if (m.symbol === draft.symbol && newDraftPos && newDraftPos.isCross) continue; // replaced below
      if (!m.market || m.mark === null || m.mark <= 0n) {
        badData = true;
        break;
      }
      legs.push({
        symbol: m.symbol,
        market: m.market,
        mark: m.mark,
        to: scenPrep.shockedPrices.get(m.symbol) ?? m.mark,
        marginMode: m.marginMode,
        leverage: m.leverage,
        left: m.signedSize,
        result: 0n,
      });
    }
    if (newDraftPos && newDraftPos.isCross && newDraftPos.absSize > 0n) {
      legs.push({
        symbol: draft.symbol,
        market: draftMarket,
        mark: newDraftPos.mark,
        to: scenPrep.shockedPrices.get(draft.symbol) ?? newDraftPos.mark,
        marginMode: 'cross',
        leverage: newDraftPos.leverage,
        left: newDraftPos.signedSize,
        result: 0n,
      });
    }
    if (badData) {
      affectedPoolCrashAfter = {
        liquidatedInMove: false,
        liquidatedSymbols: new Set(),
        survivingSymbols: new Set(),
        equityAtCrashEnd: null,
        mmAtCrashEnd: 0n,
        holdAtCrashEnd: 0n,
        dailyCarry: null,
        hasOpenSurviving: legs.length > 0,
        moveUnknown: true,
        carryUnknown: false,
        liquidatedByHorizon: false,
      };
    } else {
      const extraOrders: ParsedOrder[] = [];
      if (draftStopOrder && newDraftPos?.isCross) extraOrders.push(draftStopOrder);
      const {
        orders: poolOrders,
        isolatedDrains,
        isoInitialStates,
      } = collectOrdersForPool(prep, affectedCrossPoolKey, true, members, extraOrders);
      const extraCrashOrders: ExtraCrashOrder[] = [...isolatedDrains];
      if (draftOrderResting) extraCrashOrders.push(draftOrderResting);
      affectedPoolCrashAfter = walkPoolCrash(
        affectedCrossPoolKey,
        true,
        affectedPoolEquityAfter,
        legs,
        poolOrders,
        scenPrep.horizonDays,
        scenPrep.includeCarry,
        prep.marketsBySymbol,
        scenPrep.shockedPrices,
        prep.mode,
        extraCrashOrders,
        undefined,
        isoInitialStates,
      );
    }
  }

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
    } else if (!modeSupported || affectedPoolUnknown || !p.market || !p.market.tiers || p.mark === null) {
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
        status: draftCausedUnknown ? 'unknown' : 'danger',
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

  // Evaluate 45-Day Due Line bills
  const activeBills = scenPrep.checkBillsAtCrashDayOnly ? prep.bills.filter((b) => b.dueDays <= scenPrep.horizonDays) : prep.bills;

  // Post-draft live daily carry on MAIN_USDC_POOL (when no crash scenario)
  let afterDailyCarryMain: bigint | null = scenPrep.baselineDailyCarryMain;
  if (
    scenPrep.includeCarry &&
    !scenPrep.scenario &&
    q > 0n &&
    newDraftPos &&
    newDraftPos.isCross &&
    affectedCrossPoolKey === MAIN_USDC_POOL
  ) {
    if (draftMarket.hourlyFundingRate === null) {
      afterDailyCarryMain = null;
    } else if (afterDailyCarryMain !== null) {
      const oldCarry = held && held.mark !== null ? dailyCarryOf(held.signedSize, held.mark, draftMarket.hourlyFundingRate) : 0n;
      const newCarry =
        newDraftPos.absSize > 0n ? dailyCarryOf(newDraftPos.signedSize, newDraftPos.mark, draftMarket.hourlyFundingRate) : 0n;
      afterDailyCarryMain = afterDailyCarryMain - oldCarry + newCarry;
    }
  }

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
        if (hasOpen && eq !== null && eq <= mm) return true;
      }
    }
    return false;
  };

  const bills: BillImpact[] = [];
  const billsInDanger: BillImpact[] = [];
  let anyBillUncertain = false;

  for (let i = 0; i < activeBills.length; i += 1) {
    const b = activeBills[i]!;
    const day = scenPrep.checkBillsAtCrashDayOnly ? scenPrep.horizonDays : b.dueDays;
    const beforeOut = scenPrep.baselineBillOutcomes[i]!;

    let wAfterAtDay: bigint | null;
    if (!prep.wBase.known || (!modeSupported && q > 0n && draftTouchesMainUsdc)) {
      wAfterAtDay = null;
    } else if (!scenPrep.scenario) {
      if (!scenPrep.includeCarry || day === 0) {
        wAfterAtDay = wAfter;
      } else if (afterDailyCarryMain === null) {
        wAfterAtDay = null;
      } else {
        const mainPool = prep.pools.get(MAIN_USDC_POOL);
        const eqMain = affectedCrossPoolKey === MAIN_USDC_POOL ? affectedPoolEquityAfter : (mainPool?.equity ?? null);
        const mmMain = affectedCrossPoolKey === MAIN_USDC_POOL ? affectedPoolTotalMMAfter : (mainPool?.totalMM ?? 0n);
        if (eqMain !== null && eqMain + afterDailyCarryMain * BigInt(day) <= mmMain) {
          wAfterAtDay = 0n;
        } else if (wAfter === null) {
          wAfterAtDay = null;
        } else {
          const raw = wAfter + afterDailyCarryMain * BigInt(day);
          wAfterAtDay = raw > 0n ? raw : 0n;
        }
      }
    } else {
      // Crash scenario
      if (!modeSupported) {
        wAfterAtDay = null;
      } else if (!mainCrashAfter) {
        wAfterAtDay = wAfter;
      } else if (mainCrashAfter.liquidatedInMove) {
        wAfterAtDay = 0n;
      } else if (mainCrashAfter.moveUnknown || mainCrashAfter.equityAtCrashEnd === null) {
        wAfterAtDay = null;
      } else {
        let carryAtDay = 0n;
        let carryUnknown = false;
        if (scenPrep.includeCarry && day > 0 && mainCrashAfter.hasOpenSurviving) {
          if (mainCrashAfter.dailyCarry === null) carryUnknown = true;
          else carryAtDay = mainCrashAfter.dailyCarry * BigInt(day);
        }
        if (carryUnknown) {
          wAfterAtDay = null;
        } else {
          const eqAtDay = mainCrashAfter.equityAtCrashEnd + carryAtDay;
          if (mainCrashAfter.hasOpenSurviving && eqAtDay <= mainCrashAfter.mmAtCrashEnd) {
            wAfterAtDay = 0n;
          } else if (prep.wBase.eqBefore !== null && !prep.wBase.hasUnknownMarkInPool) {
            const spotAdj = isSpot && prep.mode === 'standard' && draftTouchesMainUsdc ? directCashDeltaMain : 0n;
            const orderHoldAfterMain = prep.wBase.orderHold + (draftTouchesMainUsdc ? restingImLock : 0n);
            const raw = eqAtDay + spotAdj - mainCrashAfter.holdAtCrashEnd - orderHoldAfterMain - prep.wBase.extraHold;
            if (prep.wBase.cappedAtZeroUnexplained && raw > 0n) wAfterAtDay = 0n;
            else wAfterAtDay = raw > 0n ? raw : 0n;
          } else {
            wAfterAtDay = null;
          }
        }
      }
    }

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
        status: draftBillUncertain ? 'unknown' : 'danger',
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
            cumulativeNeeded: formatDec(b.cumulativeNeeded),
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
        cumulativeNeeded: formatDec(b.cumulativeNeeded),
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

  // Silence unused variable warning when isolated-only updates aren't queried
  void isoEquityAfter;

  const hasUnknown = unknownReasons.length > 0 || anyTradeUncertain || anyBillUncertain;
  const status: 'safe' | 'danger' | 'unknown' = hasUnknown
    ? 'unknown'
    : tradesInDanger.length > 0 || billsInDanger.length > 0
      ? 'danger'
      : 'safe';

  return {
    status,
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
  const activeBills = scenPrep.checkBillsAtCrashDayOnly ? prep.bills.filter((b) => b.dueDays <= scenPrep.horizonDays) : prep.bills;
  const bills: BillImpact[] = activeBills.map((b, idx) => {
    const bef = scenPrep.baselineBillOutcomes[idx]!;
    if (!draftTouchesMainUsdc) {
      return {
        id: b.id,
        name: b.name,
        amount: formatDec(b.amount),
        dueDays: b.dueDays,
        cumulativeNeeded: formatDec(b.cumulativeNeeded),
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
    // Check if safeOutsideCash alone covers this bill even when draft withdrawable is unknown!
    const afterFromOutside = evalSingleBill(b.cumulativeNeeded, prep.safeOutsideCash, null);
    return {
      id: b.id,
      name: b.name,
      amount: formatDec(b.amount),
      dueDays: b.dueDays,
      cumulativeNeeded: formatDec(b.cumulativeNeeded),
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
  if (fullEval.status === 'unknown') {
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

  const lot = draftMarket.lotSize;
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
  const restingTrigger = computeRestingDraftTrigger(scenPrep, draftMarket, draft, held, pricedFull);
  const probeCache: ProbeCache = {
    minSafeSpare: null,
    maxUnsafeSpare: null,
    staticCrash:
      scenPrep.scenario && colPoolKey && colPoolKey.startsWith('shared:')
        ? buildStaticPoolCrashCache(prep, scenPrep, colPoolKey, draft.symbol, restingTrigger)
        : null,
  };

  const isSafeSteps = (steps: bigint): boolean => {
    if (steps <= 0n) return true;
    const res = evaluateAtSize(prep, scenPrep, draftMarket, draft, steps * lot, true, probeCache);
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
  } else {
    // Binary search on [0, totalSteps - 1]
    let lo = 0n;
    let hi = totalSteps - 1n;
    while (lo < hi) {
      const mid = (lo + hi + 1n) / 2n;
      if (isSafeSteps(mid)) lo = mid;
      else hi = mid - 1n;
    }
    bestSafe = lo;

    // For large non-monotone orders (> 1000 lots), also probe exact flat breakpoint where opposite position closes to 0
    if (opposesHeld && held) {
      const flatSteps = held.absSize / lot;
      if (flatSteps > bestSafe && flatSteps < totalSteps && isSafeSteps(flatSteps)) {
        let lo2 = flatSteps;
        let hi2 = totalSteps - 1n;
        while (lo2 < hi2) {
          const mid = (lo2 + hi2 + 1n) / 2n;
          if (isSafeSteps(mid)) lo2 = mid;
          else hi2 = mid - 1n;
        }
        if (lo2 > bestSafe) bestSafe = lo2;
      }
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

export function assessDraftImpact(account: ImpactAccount, draft: ImpactDraft, scenario: CrashScenario | null = null): WhatKillsMeResult {
  const prep = prepareAccount(account);
  const scenPrep = buildBaselineScenario(prep, scenario);
  const draftMarket = prep.marketsBySymbol.get(draft.symbol);
  const draftSize = parseDec(draft.size);

  if (!draftMarket || draftSize === null || draftSize < 0n) {
    const reasons = [
      ...(prep.modeUnknownReason ? [prep.modeUnknownReason] : []),
      !draftMarket ? `Market ${draft.symbol} is missing.` : 'Draft order size is invalid.',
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
