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
  readonly reserve: bigint | null;
  readonly safeOutsideCash: bigint | null;
  readonly pools: ReadonlyMap<string, BaselinePool>;
  readonly liqBeforeByIndex: readonly LiqCalc[];
  readonly wBase: WithdrawableBase;
  readonly modeUnknownReason: string | null;
  readonly inputUnknownReasons: readonly string[];
  readonly malformedBillReasons: readonly string[];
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
  for (const m of account.markets) {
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
    const pm: ParsedMarket = {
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
    marketsBySymbol.set(m.symbol, pm);
  }

  const orders: ParsedOrder[] = [];
  const ordersBySymbolMut = new Map<string, ParsedOrder[]>();
  for (const o of account.orders) {
    const remParsed = parseDec(o.remaining);
    const pxParsed = parseDec(o.price);
    const trigParsed = o.triggerPrice !== null ? parseDec(o.triggerPrice) : null;
    const lockParsed = o.lockedMargin !== null ? parseDec(o.lockedMargin) : null;
    if (!o.waitsForEntry) {
      if (remParsed === null || remParsed < 0n || pxParsed === null || pxParsed < 0n) {
        inputUnknownReasons.push(`Working order ${o.id} on ${o.symbol} has unreadable size or price.`);
        continue;
      }
      if (o.lockedMargin !== null && (lockParsed === null || lockParsed < 0n)) {
        inputUnknownReasons.push(`Working order ${o.id} on ${o.symbol} has unreadable locked margin.`);
      }
    }
    const po: ParsedOrder = {
      id: o.id,
      symbol: o.symbol,
      side: o.side,
      kind: o.kind,
      remaining: remParsed !== null && remParsed >= 0n ? remParsed : 0n,
      price: pxParsed !== null && pxParsed >= 0n ? pxParsed : 0n,
      triggerPrice: trigParsed,
      reduceOnly: o.reduceOnly,
      reliability: o.reliability,
      lockedMargin: lockParsed !== null && lockParsed >= 0n ? lockParsed : null,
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
  for (const o of orders) {
    if (o.waitsForEntry || o.lockedMargin === null || o.lockedMargin <= 0n) continue;
    const m = marketsBySymbol.get(o.symbol);
    if (m && affectsMainUsdcWithdrawable(account.mode, m)) sumOrderLocks += o.lockedMargin;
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
    ordersBySymbol: ordersBySymbolMut,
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
  /** Unterminated minimum `eq - mm` across all checkpoints with open positions (populated when `trackMinCushion` is true). */
  readonly minCushion?: bigint | null;
}

interface CrashEvent {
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

function crashFeeRateOf(mkt: ParsedMarket | undefined, kind: 'limit' | 'stop' | 'target'): bigint | null {
  if (!mkt) return null;
  const raw = kind === 'limit' ? mkt.makerFeeRate : mkt.takerFeeRate;
  if (raw === null) return null;
  return raw > 0n ? raw : 0n;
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
  readonly isolatedDrainOnly?: boolean;
  readonly isDraftResting?: boolean;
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
      kind: o.kind,
      price: trigPx,
      buys: o.side === 'buy',
      size: o.remaining,
      origSize: o.remaining,
      lockedMargin: o.lockedMargin !== null && o.lockedMargin > 0n ? o.lockedMargin : 0n,
      reduceOnly: o.reduceOnly,
      ...(extra?.draftLeverage !== undefined ? { draftLeverage: extra.draftLeverage } : {}),
      ...(extra?.isolatedDrainOnly ? { isolatedDrainOnly: true } : {}),
      ...(extra?.isDraftResting ? { isDraftResting: true } : {}),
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
  trackMinCushion = false,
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
      holdUnknown: false,
      preExistingHoldReleased: 0n,
      draftHoldReleased: 0n,
      dailyCarry: null,
      hasOpenSurviving: initialLegs.some((l) => l.left !== 0n),
      moveUnknown: true,
      carryUnknown: false,
      liquidatedByHorizon: false,
      ...(trackMinCushion ? { minCushion: null } : {}),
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
  let moveUnknownAtLiq = false;
  let preExistingHoldReleased = 0n;
  let draftHoldReleased = 0n;
  let minCushion: bigint | null = null;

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
    if (trackMinCushion && st.hasOpen) {
      const cushion = st.eq - st.mm;
      if (minCushion === null || cushion < minCushion) minCushion = cushion;
    }
    return st.hasOpen && st.eq <= st.mm;
  };

  const liquidatedSymbols = new Set<string>();
  let liquidatedInMove = false;
  const markLiquidated = (): void => {
    if (!liquidatedInMove) {
      liquidatedInMove = true;
      moveUnknownAtLiq = moveUnknown;
      for (const l of legs) if (l.left !== 0n) liquidatedSymbols.add(l.symbol);
    }
  };

  // Check start (tau = 0)
  if (checkLiquidated(0n)) {
    markLiquidated();
  }

  // Walk event segments (concavity guarantees min on [tau_a, tau_b] is at an endpoint!)
  for (let i = 0; (trackMinCushion || !liquidatedInMove) && i < events.length; i += 1) {
    const ev = events[i]!;
    if (checkLiquidated(ev.tau, ev.symbol, ev.price)) {
      markLiquidated();
      if (!trackMinCushion) break;
    }

    const evMkt = marketsBySymbol.get(ev.symbol);

    // Apply fill at ev.tau
    if (ev.isolatedDrainOnly) {
      const st = isoLeftBySymbol.get(ev.symbol) ?? { left: 0n, leverage: Math.max(1, ev.draftLeverage ?? 1) };
      const heldAbsIso = absBig(st.left);
      const againstIso = st.left !== 0n && st.left > 0n !== ev.buys;
      const reqIso = ev.size === 0n && ev.reduceOnly ? heldAbsIso : ev.size;
      if (reqIso > 0n) {
        const closesIso = againstIso ? minBig(heldAbsIso, reqIso) : 0n;
        const opensIso = ev.reduceOnly ? 0n : reqIso - closesIso;
        const filledIso = closesIso + opensIso;
        const signIso = ev.buys ? 1n : -1n;
        if (closesIso > 0n) st.left += signIso * closesIso;
        if (opensIso > 0n) {
          if (st.left === 0n && ev.draftLeverage !== undefined) st.leverage = Math.max(1, ev.draftLeverage);
          const lev = Math.max(1, st.leverage);
          const openNotional = mulCeil(opensIso, ev.price);
          const im = divCeil(openNotional, BigInt(lev));
          const feeRate = crashFeeRateOf(evMkt, ev.kind);
          if (feeRate === null) moveUnknown = true;
          const fee = feeRate !== null ? mulCeil(openNotional, feeRate) : 0n;
          equity -= im + fee;
          st.left += signIso * opensIso;
        }
        if (
          filledIso > 0n &&
          shared &&
          poolKey === MAIN_USDC_POOL &&
          ev.lockedMargin > 0n &&
          ev.origSize > 0n &&
          evMkt &&
          affectsMainUsdcWithdrawable(mode, evMkt)
        ) {
          const rel = divFloor(ev.lockedMargin * minBig(filledIso, ev.origSize), ev.origSize);
          if (ev.isDraftResting) draftHoldReleased += rel;
          else preExistingHoldReleased += rel;
        }
        isoLeftBySymbol.set(ev.symbol, st);
      }
      if (checkLiquidated(ev.tau, ev.symbol, ev.price)) {
        markLiquidated();
        if (!trackMinCushion) break;
      }
      continue;
    }

    let leg = legsBySymbol.get(ev.symbol);
    if (!leg) {
      if (ev.reduceOnly) continue;
      if (!shared) continue;
      if (!evMkt || evMkt.mark === null || evMkt.mark <= 0n) continue;
      leg = {
        symbol: ev.symbol,
        market: evMkt,
        mark: evMkt.mark,
        to: shockedPrices.get(ev.symbol) ?? evMkt.mark,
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
    const filledQty = closes + opens;
    if (filledQty <= 0n) continue;

    const feeRate = crashFeeRateOf(evMkt ?? leg.market, ev.kind);
    const feeQty = shared ? filledQty : closes;
    if (feeQty > 0n && feeRate === null) moveUnknown = true;
    const fillFee = feeQty > 0n && feeRate !== null ? mulCeil(mulCeil(feeQty, ev.price), feeRate) : 0n;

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

    if (shared) {
      equity -= fillFee;
    } else if (leg.left !== 0n) {
      equity -= fillFee;
    }

    if (
      shared &&
      poolKey === MAIN_USDC_POOL &&
      ev.lockedMargin > 0n &&
      ev.origSize > 0n &&
      evMkt &&
      affectsMainUsdcWithdrawable(mode, evMkt)
    ) {
      const rel = divFloor(ev.lockedMargin * minBig(filledQty, ev.origSize), ev.origSize);
      if (ev.isDraftResting) draftHoldReleased += rel;
      else preExistingHoldReleased += rel;
    }

    if (checkLiquidated(ev.tau, ev.symbol, ev.price)) {
      markLiquidated();
      if (!trackMinCushion) break;
    }
  }

  // Check end of move (tau = SCALE)
  if ((trackMinCushion || !liquidatedInMove) && checkLiquidated(SCALE)) {
    markLiquidated();
  }

  const endState = evalAtTau(SCALE);
  if (endState.missingTiers) moveUnknown = true;

  if (trackMinCushion && includeCarry && horizonDays > 0 && endState.hasOpen && !endState.missingTiers) {
    let horCarry: bigint | null = 0n;
    for (let i = 0; i < legs.length; i += 1) {
      const l = legs[i]!;
      if (l.left === 0n) continue;
      if (l.market.hourlyFundingRate === null) {
        horCarry = null;
        break;
      }
      horCarry += dailyCarryOf(l.left, l.to, l.market.hourlyFundingRate);
    }
    if (horCarry !== null) {
      const horCushion = endState.eq + horCarry * BigInt(horizonDays) - endState.mm;
      if (minCushion === null || horCushion < minCushion) minCushion = horCushion;
    }
  }

  if (liquidatedInMove) {
    return {
      liquidatedInMove: true,
      liquidatedSymbols,
      survivingSymbols: emptySet,
      equityAtCrashEnd: 0n,
      mmAtCrashEnd: 0n,
      holdAtCrashEnd: 0n,
      holdUnknown: false,
      preExistingHoldReleased: 0n,
      draftHoldReleased: 0n,
      dailyCarry: 0n,
      hasOpenSurviving: false,
      moveUnknown: moveUnknownAtLiq,
      carryUnknown: false,
      liquidatedByHorizon: true,
      ...(trackMinCushion ? { minCushion } : {}),
    };
  }

  const survivingSymbols = new Set<string>();
  let holdAtCrashEnd = 0n;
  let holdUnknown = false;
  let dailyCarry: bigint | null = 0n;
  for (let i = 0; i < legs.length; i += 1) {
    const l = legs[i]!;
    if (l.left === 0n) continue;
    survivingSymbols.add(l.symbol);
    if (shared && poolKey === MAIN_USDC_POOL && affectsMainUsdcWithdrawable(mode, l.market)) {
      if (l.market.crossWithdrawalFloorRate === null) {
        holdUnknown = true;
      } else {
        holdAtCrashEnd += posHoldAt(absBig(l.left), l.to, l.leverage, l.market.crossWithdrawalFloorRate);
      }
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
    holdUnknown,
    preExistingHoldReleased,
    draftHoldReleased,
    dailyCarry,
    hasOpenSurviving: endState.hasOpen,
    moveUnknown,
    carryUnknown,
    liquidatedByHorizon,
    ...(trackMinCushion ? { minCushion } : {}),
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

  const baselinePoolCrashes = new Map<string, PoolCrashOutcome>();
  if (scenario) {
    const poolsToWalk = new Map<string, BaselinePool>(prep.pools);
    if (!poolsToWalk.has(MAIN_USDC_POOL)) {
      poolsToWalk.set(MAIN_USDC_POOL, {
        key: MAIN_USDC_POOL,
        shared: true,
        members: [],
        equity: null,
        explicitEquity: null,
        missingDataCount: 0,
        totalMM: 0n,
        unknownEquity: true,
      });
    }
    for (const [key, pool] of poolsToWalk) {
      const { orders: poolOrders, isolatedDrains, isoInitialStates } = collectOrdersForPool(prep, key, pool.shared, pool.members);
      // An empty cross pool with no positions, no cross orders, and no draining/locked isolated orders has zero crash exposure!
      if (
        pool.members.length === 0 &&
        poolOrders.length === 0 &&
        !isolatedDrains.some((d) => !d.order.reduceOnly || (d.order.lockedMargin !== null && d.order.lockedMargin > 0n))
      ) {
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
          holdUnknown: false,
          preExistingHoldReleased: 0n,
          draftHoldReleased: 0n,
          dailyCarry: null,
          hasOpenSurviving: pool.members.length > 0,
          moveUnknown: true,
          carryUnknown: false,
          liquidatedByHorizon: false,
        });
        continue;
      }
      const modeSupported = prep.mode === 'standard' || prep.mode === 'unified';
      const emptyDeltaOnly = pool.shared && pool.members.length === 0 && (pool.unknownEquity || !modeSupported);
      const walked = walkPoolCrash(
        key,
        pool.shared,
        emptyDeltaOnly ? 0n : pool.unknownEquity ? null : pool.equity,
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
      );
      if (emptyDeltaOnly && (walked.hasOpenSurviving || walked.liquidatedInMove)) {
        // A resting cross order opened a cross position into an unknown-equity/unsupported-mode pool -> moveUnknown!
        baselinePoolCrashes.set(key, {
          ...walked,
          liquidatedInMove: false,
          liquidatedSymbols: new Set(),
          equityAtCrashEnd: null,
          moveUnknown: true,
        });
      } else {
        baselinePoolCrashes.set(key, emptyDeltaOnly ? { ...walked, deltaOnly: true } : walked);
      }
    }
  }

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
  const mainCrash = poolCrashes.get(MAIN_USDC_POOL);
  if (mainCrash && !mainCrash.deltaOnly && modeSupported) {
    if (mainCrash.liquidatedInMove) return 0n;
    if (!mainCrash.moveUnknown && mainCrash.equityAtCrashEnd !== null && mainCrash.hasOpenSurviving) {
      if (mainCrash.equityAtCrashEnd <= mainCrash.mmAtCrashEnd) return 0n;
      if (includeCarry && day > 0 && mainCrash.dailyCarry !== null) {
        if (mainCrash.equityAtCrashEnd + mainCrash.dailyCarry * BigInt(day) <= mainCrash.mmAtCrashEnd) return 0n;
      }
    }
  }
  if (!prep.wBase.known) return null;
  if (!mainCrash) {
    return prep.wBase.w0;
  }
  if (mainCrash.deltaOnly) {
    if (mainCrash.moveUnknown || mainCrash.equityAtCrashEnd === null) return null;
    const released = minBig(prep.wBase.orderHold, mainCrash.preExistingHoldReleased);
    const raw = prep.wBase.w0 + mainCrash.equityAtCrashEnd + released;
    if (prep.wBase.cappedAtZeroUnexplained && raw > 0n) return 0n;
    return raw > 0n ? raw : 0n;
  }
  if (!modeSupported) {
    // Unknown/portfolio margin cross behavior during a crash cannot be modeled
    return null;
  }
  if (mainCrash.liquidatedInMove) return 0n;
  if (mainCrash.moveUnknown || mainCrash.holdUnknown || mainCrash.equityAtCrashEnd === null) return null;
  let carryAtDay = 0n;
  if (includeCarry && day > 0 && mainCrash.hasOpenSurviving) {
    if (mainCrash.dailyCarry === null) return null;
    carryAtDay = mainCrash.dailyCarry * BigInt(day);
  }
  const eqAtDay = mainCrash.equityAtCrashEnd + carryAtDay;
  if (mainCrash.hasOpenSurviving && eqAtDay <= mainCrash.mmAtCrashEnd) return 0n;
  if (prep.wBase.eqBefore !== null && !prep.wBase.hasUnknownMarkInPool) {
    const released = minBig(prep.wBase.orderHold, mainCrash.preExistingHoldReleased);
    const effOrderHold = prep.wBase.orderHold - released;
    const raw = eqAtDay - mainCrash.holdAtCrashEnd - effOrderHold - prep.wBase.extraHold;
    if (prep.wBase.cappedAtZeroUnexplained && raw > 0n) return 0n;
    return raw > 0n ? raw : 0n;
  }
  return null;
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
  /** Non-null for dynamic events on draftSymbol (pre-existing cross orders on draftSymbol, __draft_limit__, or __draft_stop__). */
  readonly dynamicEvent: CrashEvent | null;
}

interface StaticPoolCrashCache {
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

function computeRestingDraftTrigger(
  scenPrep: ScenarioPrep,
  draftMarket: ParsedMarket,
  draft: ImpactDraft,
  held: ParsedPosition | null,
  priced: PricedDraft,
): CrashEvent | null {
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
  return {
    tau,
    symbol: draft.symbol,
    id: '__draft_limit__',
    kind: 'limit',
    price: lp,
    buys,
    size: 0n,
    origSize: 0n,
    lockedMargin: 0n,
    reduceOnly: false,
    isDraftResting: true,
  };
}

function computeDraftStopTrigger(
  scenPrep: ScenarioPrep,
  draftMarket: ParsedMarket,
  draft: ImpactDraft,
  held: ParsedPosition | null,
): CrashEvent | null {
  if (!scenPrep.scenario || draftMarket.kind !== 'perp' || draft.marginMode !== 'cross') return null;
  const stopPx = parseDec(draft.stop);
  if (stopPx === null || stopPx <= 0n) return null;
  const m = held?.mark ?? draftMarket.mark;
  if (m === null || m <= 0n) return null;
  const to = scenPrep.shockedPrices.get(draft.symbol) ?? m;
  if (to === m) return null;
  const rises = to > m;
  const reachesSell = !rises && stopPx <= m && stopPx >= to;
  const reachesBuy = rises && stopPx >= m && stopPx <= to;
  if (!reachesSell && !reachesBuy) return null;
  const tau = divScaledFloor(absBig(stopPx - m), absBig(to - m));
  if (tau < 0n || tau > SCALE) return null;
  return {
    tau,
    symbol: draft.symbol,
    id: '__draft_stop__',
    kind: 'stop',
    price: stopPx,
    buys: reachesBuy,
    size: 0n,
    origSize: 0n,
    lockedMargin: 0n,
    reduceOnly: true,
    isDraftStop: true,
  };
}

function buildStaticPoolCrashCache(
  prep: AccountPrep,
  scenPrep: ScenarioPrep,
  poolKey: string,
  draftSymbol: string,
  draftRestingTrigger: CrashEvent | null = null,
  draftStopTrigger: CrashEvent | null = null,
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
  const hasIsoBaseOrders = isolatedDrains.some((d) => d.order.symbol === draftSymbol);
  const staticIsoDrains = isolatedDrains.filter((d) => d.order.symbol !== draftSymbol);

  // Build dynamic events for draftSymbol (pre-existing cross orders + optional resting draft limit + optional draft stop)
  const heldDraft = prep.posBySymbol.get(draftSymbol) ?? null;
  const draftLegsLookup = new Map<string, SimLeg>();
  if (heldDraft && heldDraft.market && heldDraft.mark !== null && heldDraft.mark > 0n) {
    draftLegsLookup.set(draftSymbol, {
      symbol: draftSymbol,
      market: heldDraft.market,
      mark: heldDraft.mark,
      to: scenPrep.shockedPrices.get(draftSymbol) ?? heldDraft.mark,
      marginMode: heldDraft.marginMode,
      leverage: heldDraft.leverage,
      left: heldDraft.signedSize,
      result: 0n,
    });
  }
  const dynamicEvents: CrashEvent[] = buildCrashEventsForOrders(
    dynamicOrders,
    [],
    draftLegsLookup,
    prep.marketsBySymbol,
    scenPrep.shockedPrices,
  );
  if (draftRestingTrigger) dynamicEvents.push(draftRestingTrigger);
  if (draftStopTrigger) dynamicEvents.push(draftStopTrigger);
  dynamicEvents.sort(compareCrashEvents);

  const staticEvents = buildCrashEventsForOrders(staticOrders, staticIsoDrains, legsBySymbol, prep.marketsBySymbol, scenPrep.shockedPrices);

  let equityDelta = 0n;
  let staticMoveUnknown = false;
  let endPreExistingHoldReleased = 0n;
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
  let dynIdx = 0;

  const pushDynamicCheckpoint = (ev: CrashEvent) => {
    const snap = snapAt(ev.tau);
    checkpoints.push({
      tau: ev.tau,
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
      dynamicEvent: ev,
    });
  };

  for (let i = 0; i < staticEvents.length; i += 1) {
    const ev = staticEvents[i]!;
    while (dynIdx < dynamicEvents.length && compareCrashEvents(dynamicEvents[dynIdx]!, ev) < 0) {
      pushDynamicCheckpoint(dynamicEvents[dynIdx]!);
      dynIdx += 1;
    }
    const bef = snapAt(ev.tau, ev.symbol, ev.price);
    const evMkt = prep.marketsBySymbol.get(ev.symbol);
    if (ev.isolatedDrainOnly) {
      const st = isoLeftBySymbol.get(ev.symbol) ?? { left: 0n, leverage: Math.max(1, ev.draftLeverage ?? 1) };
      const heldAbsIso = absBig(st.left);
      const againstIso = st.left !== 0n && st.left > 0n !== ev.buys;
      const reqIso = ev.size === 0n && ev.reduceOnly ? heldAbsIso : ev.size;
      if (reqIso > 0n) {
        const closesIso = againstIso ? minBig(heldAbsIso, reqIso) : 0n;
        const opensIso = ev.reduceOnly ? 0n : reqIso - closesIso;
        const filledIso = closesIso + opensIso;
        const signIso = ev.buys ? 1n : -1n;
        if (closesIso > 0n) st.left += signIso * closesIso;
        if (opensIso > 0n) {
          if (st.left === 0n && ev.draftLeverage !== undefined) st.leverage = Math.max(1, ev.draftLeverage);
          const lev = Math.max(1, st.leverage);
          const openNotional = mulCeil(opensIso, ev.price);
          const im = divCeil(openNotional, BigInt(lev));
          const feeRate = crashFeeRateOf(evMkt, ev.kind);
          if (feeRate === null) staticMoveUnknown = true;
          const fee = feeRate !== null ? mulCeil(openNotional, feeRate) : 0n;
          equityDelta -= im + fee;
          st.left += signIso * opensIso;
        }
        if (
          filledIso > 0n &&
          poolKey === MAIN_USDC_POOL &&
          ev.lockedMargin > 0n &&
          ev.origSize > 0n &&
          evMkt &&
          affectsMainUsdcWithdrawable(prep.mode, evMkt)
        ) {
          endPreExistingHoldReleased += divFloor(ev.lockedMargin * minBig(filledIso, ev.origSize), ev.origSize);
        }
        isoLeftBySymbol.set(ev.symbol, st);
      }
    } else {
      let leg = legsBySymbol.get(ev.symbol);
      if (!leg && !ev.reduceOnly) {
        if (evMkt && evMkt.mark !== null && evMkt.mark > 0n) {
          leg = {
            symbol: ev.symbol,
            market: evMkt,
            mark: evMkt.mark,
            to: scenPrep.shockedPrices.get(ev.symbol) ?? evMkt.mark,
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
          const filledQty = closes + opens;
          if (filledQty > 0n) {
            const feeRate = crashFeeRateOf(evMkt ?? leg.market, ev.kind);
            if (feeRate === null) staticMoveUnknown = true;
            const fillFee = feeRate !== null ? mulCeil(mulCeil(filledQty, ev.price), feeRate) : 0n;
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
            equityDelta -= fillFee;
            if (
              poolKey === MAIN_USDC_POOL &&
              ev.lockedMargin > 0n &&
              ev.origSize > 0n &&
              evMkt &&
              affectsMainUsdcWithdrawable(prep.mode, evMkt)
            ) {
              endPreExistingHoldReleased += divFloor(ev.lockedMargin * minBig(filledQty, ev.origSize), ev.origSize);
            }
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
      dynamicEvent: null,
    });
  }
  while (dynIdx < dynamicEvents.length) {
    pushDynamicCheckpoint(dynamicEvents[dynIdx]!);
    dynIdx += 1;
  }

  const end = snapAt(SCALE);
  let endHold = 0n;
  let endHoldUnknown = false;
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
      if (l.market.crossWithdrawalFloorRate === null) endHoldUnknown = true;
      else endHold += posHoldAt(absBig(l.left), l.to, l.leverage, l.market.crossWithdrawalFloorRate);
    }
    if (scenPrep.includeCarry) {
      if (l.market.hourlyFundingRate === null) endDailyCarry = null;
      else if (endDailyCarry !== null) endDailyCarry += dailyCarryOf(l.left, l.to, l.market.hourlyFundingRate);
    }
  }

  return {
    poolKey,
    hasIsoBaseOrders,
    hasDynamicDraftEvents: dynamicEvents.length > 0,
    staticMoveUnknown,
    draftTriggerTau: draftRestingTrigger ? draftRestingTrigger.tau : null,
    draftStopTau: draftStopTrigger ? draftStopTrigger.tau : null,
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
    endHoldUnknown,
    endPreExistingHoldReleased,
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
  readonly holdUnknown: boolean;
  readonly preExistingHoldReleased: bigint;
  readonly draftHoldReleased: bigint;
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
  readonly lockedMargin: bigint;
  readonly draftLeverage: number;
  readonly isolatedDrainOnly: boolean;
  readonly heldIsoLeft: bigint;
  readonly heldIsoLev: number;
}

interface FastDraftStopFill {
  readonly buys: boolean;
  readonly size: bigint;
  readonly price: bigint;
}

function evalFastStaticCrash(
  sc: StaticPoolCrashCache,
  initialEquity: bigint,
  draftMarket: ParsedMarket,
  draftMark: bigint,
  draftTo: bigint,
  draftLeg: { signedSize: bigint; absSize: bigint; leverage: number } | null,
  horizonDays: number,
  includeCarry: boolean,
  mode: ImpactAccount['mode'],
  restingFill: FastRestingDraftFill | null = null,
  draftStopFill: FastDraftStopFill | null = null,
): FastCrashSummary {
  let curLeft = draftLeg ? draftLeg.signedSize : 0n;
  let curAbs = curLeft < 0n ? -curLeft : curLeft;
  let curResult = 0n;
  let curLev = draftLeg ? draftLeg.leverage : (restingFill?.draftLeverage ?? 1);
  let eqOffset = 0n;
  let dynamicPreHoldReleased = 0n;
  let dynamicDraftHoldReleased = 0n;
  const dMarket = draftMarket;
  const dMark = draftMark;
  const dTo = draftTo;
  const dMove = dTo - dMark;
  const dTiers = dMarket.tiers && dMarket.tiers.length > 0 ? dMarket.tiers : null;
  const touchesMain = sc.poolKey === MAIN_USDC_POOL && affectsMainUsdcWithdrawable(mode, dMarket);

  let moveUnknown = sc.staticMoveUnknown;

  const deadReturn = (causedOther: boolean): FastCrashSummary => ({
    liquidatedInMove: true,
    causedOtherTradeCrashLiq: causedOther,
    equityAtCrashEnd: 0n,
    mmAtCrashEnd: 0n,
    holdAtCrashEnd: 0n,
    holdUnknown: false,
    preExistingHoldReleased: 0n,
    draftHoldReleased: 0n,
    dailyCarry: 0n,
    hasOpenSurviving: false,
    moveUnknown: false,
    carryUnknownForOther: false,
  });

  // 1. Check tau = 0n first (O(1))
  const hasD0 = curLeft !== 0n;
  const dMiss0 = hasD0 && dTiers === null;
  const dMM0 = hasD0 && dTiers ? mmOfParsed(dTiers, mulCeil(curAbs, dMark)) : 0n;
  if (sc.startMissingTiers || dMiss0) {
    moveUnknown = true;
  } else if ((sc.startHasOpen || hasD0) && initialEquity + sc.startDeltaEq <= sc.startMM + dMM0) {
    return deadReturn(sc.startHasNonBaseLiq);
  }

  // 2. Checkpoints: static other-position events + dynamic draftSymbol events (pre-existing, resting limit, draft stop)
  for (let i = 0; i < sc.checkpoints.length; i += 1) {
    const cp = sc.checkpoints[i]!;
    const dyn = cp.dynamicEvent;
    if (dyn !== null) {
      if (dyn.isDraftResting && restingFill === null) continue;
      if (dyn.isDraftStop) {
        if (draftStopFill === null || draftStopFill.buys !== dyn.buys) continue;
      }

      const evPrice = dyn.isDraftResting ? restingFill!.price : dyn.isDraftStop ? draftStopFill!.price : dyn.price;
      const hasBef = curLeft !== 0n;
      const missBef = hasBef && dTiers === null;
      const dPnlBef = hasBef ? divFloor(curLeft * (evPrice - dMark), SCALE) : 0n;
      const dMMBef = hasBef && dTiers ? mmOfParsed(dTiers, mulCeil(curAbs, evPrice)) : 0n;
      if (cp.beforeMissingTiers || missBef) {
        moveUnknown = true;
      } else if (
        (cp.beforeHasOpen || hasBef) &&
        initialEquity + eqOffset + curResult + dPnlBef + cp.beforeDeltaEq <= cp.beforeMM + dMMBef
      ) {
        return deadReturn(cp.beforeHasNonBaseLiq);
      }

      if (dyn.isDraftResting && restingFill!.isolatedDrainOnly) {
        const stLeft = restingFill!.heldIsoLeft;
        const heldAbsIso = absBig(stLeft);
        const againstIso = stLeft !== 0n && stLeft > 0n !== restingFill!.buys;
        const closesIso = againstIso ? minBig(heldAbsIso, restingFill!.size) : 0n;
        const opensIso = restingFill!.size - closesIso;
        const filledIso = closesIso + opensIso;
        if (opensIso > 0n) {
          const lev =
            stLeft !== 0n && closesIso < heldAbsIso ? Math.max(1, restingFill!.heldIsoLev) : Math.max(1, restingFill!.draftLeverage);
          const openNotional = mulCeil(opensIso, restingFill!.price);
          const im = divCeil(openNotional, BigInt(lev));
          const feeRate = crashFeeRateOf(dMarket, 'limit');
          if (feeRate === null) moveUnknown = true;
          const fee = feeRate !== null ? mulCeil(openNotional, feeRate) : 0n;
          eqOffset -= im + fee;
        }
        if (filledIso > 0n && touchesMain && restingFill!.lockedMargin > 0n && restingFill!.size > 0n) {
          dynamicDraftHoldReleased += divFloor(restingFill!.lockedMargin * minBig(filledIso, restingFill!.size), restingFill!.size);
        }
      } else {
        const evBuys = dyn.isDraftResting ? restingFill!.buys : dyn.isDraftStop ? draftStopFill!.buys : dyn.buys;
        const evReduceOnly = dyn.isDraftResting ? false : dyn.isDraftStop ? true : dyn.reduceOnly;
        const evKind = dyn.isDraftResting ? 'limit' : dyn.isDraftStop ? 'stop' : dyn.kind;
        const evSize = dyn.isDraftResting ? restingFill!.size : dyn.isDraftStop ? draftStopFill!.size : dyn.size;
        const evOrigSize = dyn.isDraftResting ? restingFill!.size : dyn.isDraftStop ? draftStopFill!.size : dyn.origSize;
        const evLocked = dyn.isDraftResting ? restingFill!.lockedMargin : dyn.isDraftStop ? 0n : dyn.lockedMargin;
        const evDraftLev = dyn.isDraftResting ? restingFill!.draftLeverage : 1;

        const heldAbs = curAbs;
        const against = curLeft !== 0n && curLeft > 0n !== evBuys;
        const reqSize = evSize === 0n && evReduceOnly ? heldAbs : evSize;
        if (reqSize > 0n) {
          const closes = against ? minBig(heldAbs, reqSize) : 0n;
          const opens = evReduceOnly ? 0n : reqSize - closes;
          const filledQty = closes + opens;
          if (filledQty > 0n) {
            const feeRate = crashFeeRateOf(dMarket, evKind);
            if (feeRate === null) moveUnknown = true;
            const fillFee = feeRate !== null ? mulCeil(mulCeil(filledQty, evPrice), feeRate) : 0n;
            const sign = evBuys ? 1n : -1n;
            if (closes > 0n) {
              const closedSigned = curLeft > 0n ? closes : -closes;
              curResult += divFloor(closedSigned * (evPrice - dMark), SCALE);
              curLeft += sign * closes;
            }
            if (opens > 0n) {
              if (curLeft === 0n) curLev = evDraftLev;
              curResult += divFloor(sign * opens * (dMark - evPrice), SCALE);
              curLeft += sign * opens;
            }
            curAbs = curLeft < 0n ? -curLeft : curLeft;
            eqOffset -= fillFee;
            if (touchesMain && evLocked > 0n && evOrigSize > 0n) {
              const rel = divFloor(evLocked * minBig(filledQty, evOrigSize), evOrigSize);
              if (dyn.isDraftResting) dynamicDraftHoldReleased += rel;
              else dynamicPreHoldReleased += rel;
            }
          }
        }
      }

      const hasAft = curLeft !== 0n;
      const missAft = hasAft && dTiers === null;
      const dPnlAft = hasAft ? divFloor(curLeft * (evPrice - dMark), SCALE) : 0n;
      const dMMAft = hasAft && dTiers ? mmOfParsed(dTiers, mulCeil(curAbs, evPrice)) : 0n;
      if (cp.afterMissingTiers || missAft) {
        moveUnknown = true;
      } else if ((cp.afterHasOpen || hasAft) && initialEquity + eqOffset + curResult + dPnlAft + cp.afterDeltaEq <= cp.afterMM + dMMAft) {
        return deadReturn(cp.afterHasNonBaseLiq);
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
      return deadReturn(cp.beforeHasNonBaseLiq);
    }
    if (cp.afterMissingTiers || dMiss) {
      moveUnknown = true;
    } else if ((cp.afterHasOpen || hasD) && baseEq + cp.afterDeltaEq <= cp.afterMM + dMM) {
      return deadReturn(cp.afterHasNonBaseLiq);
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
    return deadReturn(sc.endHasNonBaseLiq);
  }

  const eqEnd = initialEquity + eqOffset + curResult + sc.endDeltaEq + dPnlEnd;
  const mmEnd = sc.endMM + dMMEnd;
  const hasOpenSurviving = sc.endAnyOpenSurviving || hasDEnd;

  let holdEnd = sc.endHold;
  let holdUnknown = sc.endHoldUnknown;
  if (hasDEnd && touchesMain) {
    if (dMarket.crossWithdrawalFloorRate === null) holdUnknown = true;
    else holdEnd += posHoldAt(curAbs, dTo, curLev, dMarket.crossWithdrawalFloorRate);
  }

  let dailyCarry: bigint | null = sc.endDailyCarry;
  if (includeCarry && hasDEnd) {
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
    holdUnknown,
    preExistingHoldReleased: sc.endPreExistingHoldReleased + dynamicPreHoldReleased,
    draftHoldReleased: dynamicDraftHoldReleased,
    dailyCarry,
    hasOpenSurviving,
    moveUnknown,
    carryUnknownForOther,
  };
}

interface PostDraftCashContext {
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
  const mc = ctx.mainCrashAfter;
  if (mc && !mc.deltaOnly && ctx.modeSupported) {
    if (mc.liquidatedInMove) return 0n;
    if (!mc.moveUnknown && mc.equityAtCrashEnd !== null && mc.hasOpenSurviving) {
      if (mc.equityAtCrashEnd <= mc.mmAtCrashEnd) return 0n;
      if (scenPrep.includeCarry && day > 0 && mc.dailyCarry !== null) {
        if (mc.equityAtCrashEnd + mc.dailyCarry * BigInt(day) <= mc.mmAtCrashEnd) return 0n;
      }
    }
  }
  if (!prep.wBase.known || (!ctx.modeSupported && ctx.q > 0n && ctx.draftTouchesMainUsdc)) {
    return null;
  }
  if (!mc) return ctx.wAfter;
  if (mc.deltaOnly) {
    if (mc.moveUnknown || mc.equityAtCrashEnd === null) return null;
    const preRel = minBig(prep.wBase.orderHold, mc.preExistingHoldReleased);
    const draftLock = ctx.draftTouchesMainUsdc ? ctx.restingImLock : 0n;
    const draftRel = minBig(draftLock, mc.draftHoldReleased);
    const raw = (ctx.wAfter ?? prep.wBase.w0) + mc.equityAtCrashEnd + preRel + draftRel;
    if (prep.wBase.cappedAtZeroUnexplained && raw > 0n) return 0n;
    return raw > 0n ? raw : 0n;
  }
  if (!ctx.modeSupported) return null;
  if (mc.liquidatedInMove) return 0n;
  if (mc.moveUnknown || mc.holdUnknown || mc.equityAtCrashEnd === null) return null;
  let carryAtDay = 0n;
  if (scenPrep.includeCarry && day > 0 && mc.hasOpenSurviving) {
    if (mc.dailyCarry === null) return null;
    carryAtDay = mc.dailyCarry * BigInt(day);
  }
  const eqAtDay = mc.equityAtCrashEnd + carryAtDay;
  if (mc.hasOpenSurviving && eqAtDay <= mc.mmAtCrashEnd) return 0n;
  if (prep.wBase.eqBefore !== null && !prep.wBase.hasUnknownMarkInPool) {
    const spotAdj = ctx.isSpot && prep.mode === 'standard' && ctx.draftTouchesMainUsdc ? ctx.directCashDeltaMain : 0n;
    const preRel = minBig(prep.wBase.orderHold, mc.preExistingHoldReleased);
    const draftLock = ctx.draftTouchesMainUsdc ? ctx.restingImLock : 0n;
    const draftRel = minBig(draftLock, mc.draftHoldReleased);
    const effOrderHold = prep.wBase.orderHold - preRel + (draftLock - draftRel);
    const raw = eqAtDay + spotAdj - mc.holdAtCrashEnd - effOrderHold - prep.wBase.extraHold;
    if (prep.wBase.cappedAtZeroUnexplained && raw > 0n) return 0n;
    return raw > 0n ? raw : 0n;
  }
  return null;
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
          computeRestingDraftTrigger(scenPrep, draftMarket, draft, held, priced) !== null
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
      if (canUseStaticCrash && sc) {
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

        fastCrash = evalFastStaticCrash(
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
        holdUnknown: false,
        preExistingHoldReleased: 0n,
        draftHoldReleased: 0n,
        dailyCarry: null,
        hasOpenSurviving: legs.length > 0,
        moveUnknown: true,
        carryUnknown: false,
        liquidatedByHorizon: false,
      };
    } else {
      const extraOrders: ParsedOrder[] = [];
      if (draftStopOrder && (newDraftPos?.isCross || (!priced.executesNow && draft.marginMode === 'cross')))
        extraOrders.push(draftStopOrder);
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
  const restingTrigger = computeRestingDraftTrigger(scenPrep, draftMarket, draft, held, pricedFull);
  const stopTrigger = computeDraftStopTrigger(scenPrep, draftMarket, draft, held);
  const probeCache: ProbeCache = {
    minSafeSpare: null,
    maxUnsafeSpare: null,
    staticCrash:
      scenPrep.scenario && colPoolKey && colPoolKey.startsWith('shared:')
        ? buildStaticPoolCrashCache(prep, scenPrep, colPoolKey, draft.symbol, restingTrigger, stopTrigger)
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

export function assessDraftImpact(account: ImpactAccount, draft: ImpactDraft, scenario: CrashScenario | null = null): WhatKillsMeResult {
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

// ---------------------------------------------------------------- shared exact crash-walk primitives for BEST CUT

export interface CutPositionInfo {
  readonly symbol: string;
  readonly side: 'long' | 'short';
  readonly signedSize: bigint;
  readonly absSize: bigint;
  readonly mark: bigint | null;
  readonly to: bigint | null;
  readonly marginMode: 'cross' | 'isolated';
  readonly leverage: number;
  readonly lotSize: bigint | null;
  readonly minOrderNotional: bigint | null;
  readonly hasBook: boolean;
  readonly bookMalformed: boolean;
  readonly takerFeeRate: bigint | null;
}

export interface CutPoolBaseline {
  readonly key: string;
  readonly shared: boolean;
  readonly equity: bigint | null;
  readonly unknownEquity: boolean;
  readonly members: readonly CutPositionInfo[];
  readonly liquidatedInMove: boolean;
  readonly liquidatedByHorizon: boolean;
  readonly liquidatedSymbols: ReadonlySet<string>;
  readonly moveUnknown: boolean;
  readonly carryUnknown: boolean;
  readonly equityAtCrashEnd: bigint | null;
  readonly mmAtCrashEnd: bigint;
  readonly minCushion: bigint | null;
}

export interface CutPriceQuote {
  readonly ok: boolean;
  readonly reason: string | null;
  readonly bookDepthExceeded: boolean;
  readonly fillPrice: bigint | null;
  readonly notional: bigint | null;
  readonly fee: bigint | null;
  readonly adverseSlippage: bigint;
  readonly exitCost: bigint | null;
  readonly cutNotional: bigint | null;
}

export interface CutPoolEval {
  readonly ok: boolean;
  readonly unknown: boolean;
  readonly reason: string | null;
  readonly bookDepthExceeded: boolean;
  readonly survives: boolean;
  readonly liquidatedInMove: boolean;
  readonly liquidatedByHorizon: boolean;
  readonly equityAtCrashEnd: bigint | null;
  readonly mmAtCrashEnd: bigint;
  readonly minCushion: bigint | null;
  readonly totalExitCost: bigint;
  readonly totalCutNotional: bigint;
}

export interface CutPositionBreakpoints {
  readonly valid: boolean;
  readonly reason: string | null;
  readonly absSize: bigint;
  readonly lotSize: bigint;
  readonly minPartialStep: bigint;
  readonly maxPartialStep: bigint;
  readonly maxBookPartialStep: bigint | null;
  readonly bookCoversFull: boolean;
  readonly isProvablyMonotone: boolean;
  /** Sorted strictly ascending partial lot steps in [minPartialStep, maxPartialStep] marking all piecewise-affine knots. */
  readonly partialKnots: readonly bigint[];
}

interface InternalCutPool {
  readonly baseline: CutPoolBaseline;
  readonly basePool: BaselinePool;
  readonly legs: readonly SimLeg[];
  readonly poolOrders: readonly ParsedOrder[];
  readonly isolatedDrains: readonly ExtraCrashOrder[];
  readonly isoInitialStates: ReadonlyMap<string, { readonly signedSize: bigint; readonly leverage: number }>;
  readonly prebuiltEvents: readonly CrashEvent[];
  readonly badData: boolean;
}

export interface CutContext {
  readonly mode: ImpactAccount['mode'];
  readonly modeSupported: boolean;
  readonly unknownReasons: readonly string[];
  readonly horizonDays: number;
  readonly includeCarry: boolean;
  readonly pools: ReadonlyMap<string, CutPoolBaseline>;
  /** @internal */
  readonly _prep: AccountPrep;
  /** @internal */
  readonly _shockedPrices: ReadonlyMap<string, bigint>;
  /** @internal */
  readonly _internalPools: ReadonlyMap<string, InternalCutPool>;
}

/**
 * Prepare an account and crash scenario ONCE for BEST CUT optimization, reusing `draft-impact.ts`'s exact
 * `prepareAccount`, `collectOrdersForPool`, `buildCrashEventsForOrders`, and `walkPoolCrash` without duplicating any math.
 */
export function prepareCutContext(account: ImpactAccount, scenario: CrashScenario): CutContext {
  const prep = prepareAccount(account);
  const unknownReasons: string[] = [];
  if (prep.modeUnknownReason) unknownReasons.push(prep.modeUnknownReason);
  for (let i = 0; i < prep.inputUnknownReasons.length; i += 1) unknownReasons.push(prep.inputUnknownReasons[i]!);

  const horizonDays = Math.max(0, Math.min(MAX_BILL_DAYS, Math.trunc(scenario.horizonDays)));
  const includeCarry = scenario.includeCarry === true;
  const shockedPrices = new Map<string, bigint>();
  for (const [sym, pxStr] of Object.entries(scenario.prices)) {
    const p = parseDec(pxStr);
    if (p === null || p < 0n) {
      unknownReasons.push(`Crash price for ${sym} is invalid.`);
    } else {
      shockedPrices.set(sym, p);
    }
  }

  const modeSupported = prep.mode === 'standard' || prep.mode === 'unified';
  const pools = new Map<string, CutPoolBaseline>();
  const internalPools = new Map<string, InternalCutPool>();

  for (const [key, basePool] of prep.pools) {
    if (basePool.members.length === 0) continue;
    const { orders: poolOrders, isolatedDrains, isoInitialStates } = collectOrdersForPool(prep, key, basePool.shared, basePool.members);
    const legs: SimLeg[] = [];
    const members: CutPositionInfo[] = [];
    let badData = !modeSupported || basePool.unknownEquity || basePool.equity === null;

    for (const m of basePool.members) {
      const mkt = m.market;
      const to = m.mark !== null ? (shockedPrices.get(m.symbol) ?? m.mark) : null;
      members.push({
        symbol: m.symbol,
        side: m.side,
        signedSize: m.signedSize,
        absSize: m.absSize,
        mark: m.mark,
        to,
        marginMode: m.marginMode,
        leverage: m.leverage,
        lotSize: mkt?.lotSize ?? null,
        minOrderNotional: mkt?.minOrderNotional ?? null,
        hasBook: mkt?.hasBook ?? false,
        bookMalformed: mkt?.bookMalformed ?? false,
        takerFeeRate: mkt?.takerFeeRate ?? null,
      });
      if (!mkt || m.mark === null || m.mark <= 0n || !mkt.tiers || mkt.tiers.length === 0) {
        badData = true;
      } else {
        legs.push({
          symbol: m.symbol,
          market: mkt,
          mark: m.mark,
          to: to ?? m.mark,
          marginMode: m.marginMode,
          leverage: m.leverage,
          left: m.signedSize,
          result: 0n,
        });
      }
    }

    const legsBySymbol = new Map<string, SimLeg>(legs.map((l) => [l.symbol, l]));
    const prebuiltEvents = badData
      ? []
      : buildCrashEventsForOrders(poolOrders, isolatedDrains, legsBySymbol, prep.marketsBySymbol, shockedPrices);

    const outcome: PoolCrashOutcome = badData
      ? {
          liquidatedInMove: false,
          liquidatedSymbols: new Set(),
          survivingSymbols: new Set(),
          equityAtCrashEnd: null,
          mmAtCrashEnd: 0n,
          holdAtCrashEnd: 0n,
          holdUnknown: false,
          preExistingHoldReleased: 0n,
          draftHoldReleased: 0n,
          dailyCarry: null,
          hasOpenSurviving: basePool.members.length > 0,
          moveUnknown: true,
          carryUnknown: false,
          liquidatedByHorizon: false,
          minCushion: null,
        }
      : walkPoolCrash(
          key,
          basePool.shared,
          basePool.equity,
          legs,
          poolOrders,
          horizonDays,
          includeCarry,
          prep.marketsBySymbol,
          shockedPrices,
          prep.mode,
          isolatedDrains,
          prebuiltEvents,
          isoInitialStates,
          true,
        );

    const baseline: CutPoolBaseline = {
      key,
      shared: basePool.shared,
      equity: basePool.unknownEquity ? null : basePool.equity,
      unknownEquity: basePool.unknownEquity || badData,
      members,
      liquidatedInMove: outcome.liquidatedInMove,
      liquidatedByHorizon: outcome.liquidatedByHorizon,
      liquidatedSymbols: outcome.liquidatedSymbols,
      moveUnknown: outcome.moveUnknown,
      carryUnknown: outcome.carryUnknown,
      equityAtCrashEnd: outcome.equityAtCrashEnd,
      mmAtCrashEnd: outcome.mmAtCrashEnd,
      minCushion: outcome.minCushion ?? null,
    };
    pools.set(key, baseline);
    internalPools.set(key, {
      baseline,
      basePool,
      legs,
      poolOrders,
      isolatedDrains,
      isoInitialStates,
      prebuiltEvents,
      badData,
    });
  }

  return {
    mode: prep.mode,
    modeSupported,
    unknownReasons,
    horizonDays,
    includeCarry,
    pools,
    _prep: prep,
    _shockedPrices: shockedPrices,
    _internalPools: internalPools,
  };
}

/** Price an immediate market close of `q` base units on `symbol`, reusing `draft-impact.ts`'s `priceDraft` and exact adverse-fill math. */
export function priceMarketClose(ctx: CutContext, symbol: string, q: bigint): CutPriceQuote {
  const pos = ctx._prep.posBySymbol.get(symbol);
  const mkt = pos?.market ?? ctx._prep.marketsBySymbol.get(symbol);
  if (!pos || !mkt || pos.mark === null || pos.mark <= 0n || q <= 0n || q > pos.absSize) {
    return {
      ok: false,
      reason: `Cannot price close for ${symbol}.`,
      bookDepthExceeded: false,
      fillPrice: null,
      notional: null,
      fee: null,
      adverseSlippage: 0n,
      exitCost: null,
      cutNotional: null,
    };
  }
  const closeSide: 'long' | 'short' = pos.side === 'long' ? 'short' : 'long';
  const priced = priceDraft(
    mkt,
    {
      symbol,
      side: closeSide,
      size: formatDec(q),
      kind: 'market',
      leverage: pos.leverage,
      marginMode: pos.marginMode,
    },
    q,
  );
  if (!priced.ok || priced.fillPrice === null || priced.fee === null || priced.notional === null) {
    const depthErr = priced.reason === 'Order book depth does not cover order size.';
    return {
      ok: false,
      reason: priced.reason ?? 'Close pricing is unknown.',
      bookDepthExceeded: depthErr,
      fillPrice: priced.fillPrice,
      notional: priced.notional,
      fee: priced.fee,
      adverseSlippage: 0n,
      exitCost: null,
      cutNotional: mulCeil(q, pos.mark),
    };
  }
  const ds = closeSide === 'long' ? q : -q;
  const rawFillPnl = divFloor(ds * (pos.mark - priced.fillPrice), SCALE);
  const fillDelta = rawFillPnl < 0n ? rawFillPnl : 0n;
  const adverseSlippage = -fillDelta;
  const exitCost = priced.fee + adverseSlippage;
  const cutNotional = mulCeil(q, pos.mark);
  return {
    ok: true,
    reason: null,
    bookDepthExceeded: false,
    fillPrice: priced.fillPrice,
    notional: priced.notional,
    fee: priced.fee,
    adverseSlippage,
    exitCost,
    cutNotional,
  };
}

/**
 * Evaluate pool survival after executing simultaneous immediate market closes `cuts` (symbol -> base qty `q`),
 * reusing `walkPoolCrash` and prebuilt sorted crash events.
 */
export function evaluatePoolCut(ctx: CutContext, poolKey: string, cuts: ReadonlyMap<string, bigint>): CutPoolEval {
  const internal = ctx._internalPools.get(poolKey);
  if (!internal || internal.badData || internal.basePool.equity === null) {
    return {
      ok: false,
      unknown: true,
      reason: 'Pool margin data is incomplete.',
      bookDepthExceeded: false,
      survives: false,
      liquidatedInMove: false,
      liquidatedByHorizon: false,
      equityAtCrashEnd: null,
      mmAtCrashEnd: 0n,
      minCushion: null,
      totalExitCost: 0n,
      totalCutNotional: 0n,
    };
  }

  let totalExitCost = 0n;
  let totalCutNotional = 0n;
  let equityAfter = internal.basePool.equity;
  const newLegs: SimLeg[] = [];

  for (let i = 0; i < internal.legs.length; i += 1) {
    const leg = internal.legs[i]!;
    const q = cuts.get(leg.symbol) ?? 0n;
    if (q <= 0n) {
      newLegs.push(leg);
      continue;
    }
    const quote = priceMarketClose(ctx, leg.symbol, q);
    if (!quote.ok || quote.exitCost === null || quote.cutNotional === null) {
      return {
        ok: false,
        unknown: true,
        reason: quote.reason ?? `Cannot price close for ${leg.symbol}.`,
        bookDepthExceeded: quote.bookDepthExceeded,
        survives: false,
        liquidatedInMove: false,
        liquidatedByHorizon: false,
        equityAtCrashEnd: null,
        mmAtCrashEnd: 0n,
        minCushion: null,
        totalExitCost: 0n,
        totalCutNotional: 0n,
      };
    }
    totalExitCost += quote.exitCost;
    totalCutNotional += quote.cutNotional;

    const absBefore = absBig(leg.left);
    const remAbs = absBefore - q;
    const remSigned = remAbs === 0n ? 0n : leg.left > 0n ? remAbs : -remAbs;

    if (internal.basePool.shared) {
      equityAfter -= quote.exitCost;
    } else {
      equityAfter = remAbs === 0n ? 0n : divFloor(equityAfter * remAbs, absBefore);
    }

    // Keep leg even at left = 0n so resting non-reduceOnly orders on this symbol still trigger during the crash!
    newLegs.push({
      ...leg,
      left: remSigned,
      result: 0n,
    });
  }

  const outcome = walkPoolCrash(
    poolKey,
    internal.basePool.shared,
    equityAfter,
    newLegs,
    internal.poolOrders,
    ctx.horizonDays,
    ctx.includeCarry,
    ctx._prep.marketsBySymbol,
    ctx._shockedPrices,
    ctx.mode,
    internal.isolatedDrains,
    internal.prebuiltEvents,
    internal.isoInitialStates,
    true,
  );

  const unknown = outcome.moveUnknown || outcome.carryUnknown;
  const survives = !unknown && !outcome.liquidatedInMove && !outcome.liquidatedByHorizon;
  return {
    ok: !unknown,
    unknown,
    reason: unknown ? 'Required margin, fee, or funding figures are missing along the crash path.' : null,
    bookDepthExceeded: false,
    survives,
    liquidatedInMove: outcome.liquidatedInMove,
    liquidatedByHorizon: outcome.liquidatedByHorizon,
    equityAtCrashEnd: outcome.equityAtCrashEnd,
    mmAtCrashEnd: outcome.mmAtCrashEnd,
    minCushion: outcome.minCushion ?? null,
    totalExitCost,
    totalCutNotional,
  };
}

/**
 * Compute exact piecewise-affine breakpoint knots in lot-step space for cutting `symbol` inside `poolKey`,
 * plus a conservative monotonicity proof certificate (`isProvablyMonotone`).
 */
export function cutBreakpointsForPosition(ctx: CutContext, poolKey: string, symbol: string): CutPositionBreakpoints {
  const internal = ctx._internalPools.get(poolKey);
  const pos = ctx._prep.posBySymbol.get(symbol);
  const mkt = pos?.market;
  if (!internal || internal.badData || !pos || !mkt || pos.mark === null || pos.mark <= 0n || !mkt.lotSize || mkt.lotSize <= 0n) {
    return {
      valid: false,
      reason: `Market rules or mark price are missing for ${symbol}.`,
      absSize: pos?.absSize ?? 0n,
      lotSize: mkt?.lotSize ?? 0n,
      minPartialStep: 1n,
      maxPartialStep: 0n,
      maxBookPartialStep: null,
      bookCoversFull: false,
      isProvablyMonotone: false,
      partialKnots: [],
    };
  }
  if (mkt.takerFeeRate === null) {
    return {
      valid: false,
      reason: `Taker fee rate is missing for ${symbol}.`,
      absSize: pos.absSize,
      lotSize: mkt.lotSize,
      minPartialStep: 1n,
      maxPartialStep: 0n,
      maxBookPartialStep: null,
      bookCoversFull: false,
      isProvablyMonotone: false,
      partialKnots: [],
    };
  }
  if (mkt.hasBook && mkt.bookMalformed) {
    return {
      valid: false,
      reason: `Order book for ${symbol} contains unreadable levels.`,
      absSize: pos.absSize,
      lotSize: mkt.lotSize,
      minPartialStep: 1n,
      maxPartialStep: 0n,
      maxBookPartialStep: null,
      bookCoversFull: false,
      isProvablyMonotone: false,
      partialKnots: [],
    };
  }

  const lot = mkt.lotSize;
  const absSize = pos.absSize;
  const maxPartialStep = absSize > 1n ? (absSize - 1n) / lot : 0n;
  let minPartialStep = 1n;
  if (mkt.minOrderNotional !== null && mkt.minOrderNotional > 0n) {
    // Matches `underSmallestOrder` / `positionValue`: floor(q * mark / SCALE) >= minOrderNotional.
    const needed = divCeil(mkt.minOrderNotional * SCALE, lot * pos.mark);
    if (needed > minPartialStep) minPartialStep = needed;
  }

  const knots = new Set<bigint>();
  const addKnot = (k: bigint): void => {
    if (k >= minPartialStep && k <= maxPartialStep) knots.add(k);
  };
  const addQty = (q: bigint): void => {
    if (q <= 0n || q >= absSize) return;
    const fl = q / lot;
    const ce = divCeil(q, lot);
    addKnot(fl - 1n);
    addKnot(fl);
    addKnot(ce);
    addKnot(ce + 1n);
  };

  if (minPartialStep <= maxPartialStep) {
    addKnot(minPartialStep);
    addKnot(maxPartialStep);
  }

  // 1. L2 order book cumulative depth knots
  let maxBookPartialStep: bigint | null = null;
  let bookCoversFull = true;
  let constantBookLevel = !mkt.hasBook;
  if (mkt.hasBook) {
    const sideBook = pos.side === 'long' ? mkt.bids : mkt.asks;
    if (!sideBook || sideBook.length === 0) {
      return {
        valid: false,
        reason: `Order book side for ${symbol} is empty.`,
        absSize,
        lotSize: lot,
        minPartialStep,
        maxPartialStep,
        maxBookPartialStep: 0n,
        bookCoversFull: false,
        isProvablyMonotone: false,
        partialKnots: [],
      };
    }
    let cum = 0n;
    for (let i = 0; i < sideBook.length; i += 1) {
      cum += sideBook[i]!.size;
      addQty(cum);
    }
    bookCoversFull = cum >= absSize;
    if (cum < absSize) {
      maxBookPartialStep = cum / lot;
      addKnot(maxBookPartialStep);
    }
    constantBookLevel = sideBook.length === 1 && bookCoversFull;
  }

  const effectiveMaxPartial = maxBookPartialStep !== null && maxBookPartialStep < maxPartialStep ? maxBookPartialStep : maxPartialStep;

  // 2. Maintenance margin tier breakpoints at every checkpoint price along this leg's crash path
  const leg = internal.legs.find((l) => l.symbol === symbol);
  const to = leg?.to ?? pos.mark;
  const checkPrices = new Set<bigint>([pos.mark, to]);
  for (let i = 0; i < internal.prebuiltEvents.length; i += 1) {
    const ev = internal.prebuiltEvents[i]!;
    if (ev.symbol === symbol) {
      checkPrices.add(ev.price);
    } else if (ev.tau > 0n && ev.tau < SCALE) {
      checkPrices.add(pos.mark + divFloor((to - pos.mark) * ev.tau, SCALE));
    }
  }
  if (mkt.raw.tiers) {
    for (const rawTier of mkt.raw.tiers) {
      const lb = parseDec(rawTier.lowerBound);
      if (lb === null || lb <= 0n) continue;
      for (const px of checkPrices) {
        if (px <= 0n) continue;
        const rem = divFloor(lb * SCALE, px);
        if (rem < absSize) addQty(absSize - rem);
      }
    }
  }

  // 3. Resting order saturation / flip knots on this symbol
  let symEventCount = 0;
  let runningOpposing = 0n;
  for (let i = 0; i < internal.prebuiltEvents.length; i += 1) {
    const ev = internal.prebuiltEvents[i]!;
    if (ev.symbol !== symbol) continue;
    symEventCount += 1;
    const opposesPos = (pos.side === 'long') !== ev.buys;
    if (opposesPos) {
      if (ev.size > 0n) {
        addQty(absSize - ev.size);
        runningOpposing += ev.size;
        addQty(absSize - runningOpposing);
      }
    } else if (!ev.reduceOnly && ev.size > 0n) {
      runningOpposing -= ev.size;
      if (runningOpposing > 0n) addQty(absSize - runningOpposing);
    }
  }

  // Filter out knots past effectiveMaxPartial (when shallow L2 book caps searchable steps)
  const partialKnots = [...knots]
    .filter((k) => k >= minPartialStep && k <= effectiveMaxPartial)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  // Conservative monotonicity certificate (M1-M5)
  let isProvablyMonotone = false;
  if (internal.basePool.shared && constantBookLevel && symEventCount === 0 && mkt.tiers && mkt.tiers.length > 0) {
    const adverseMove = pos.side === 'long' ? to <= pos.mark : to >= pos.mark;
    const minPx = to < pos.mark ? to : pos.mark;
    let minTierRate = mkt.tiers[0]!.rate;
    for (let i = 1; i < mkt.tiers.length; i += 1) {
      if (mkt.tiers[i]!.rate < minTierRate) minTierRate = mkt.tiers[i]!.rate;
    }
    const bestBookPx = mkt.hasBook ? ((pos.side === 'long' ? mkt.bids?.[0]?.price : mkt.asks?.[0]?.price) ?? pos.mark) : pos.mark;
    const spreadPerUnit =
      pos.side === 'long' ? (bestBookPx < pos.mark ? pos.mark - bestBookPx : 0n) : bestBookPx > pos.mark ? bestBookPx - pos.mark : 0n;
    const feePerUnit = mulCeil(bestBookPx, mkt.takerFeeRate);
    const exitCostPerUnit = feePerUnit + spreadPerUnit;
    const reliefAtStart = mulFloor(pos.mark, minTierRate);
    const reliefAtEnd = mulFloor(to, minTierRate) + absBig(pos.mark - to);
    const minReliefPerUnit = reliefAtStart < reliefAtEnd ? reliefAtStart : reliefAtEnd;
    const carrySafe =
      !ctx.includeCarry ||
      ctx.horizonDays === 0 ||
      (mkt.hourlyFundingRate !== null && dailyCarryOf(pos.signedSize, to, mkt.hourlyFundingRate) <= 0n);
    // Strict safety margin at BOTH t=0 and t=1 so integer rounding never breaks monotonicity
    if (adverseMove && minReliefPerUnit > exitCostPerUnit + 1_000n && carrySafe) {
      isProvablyMonotone = true;
    }
  }

  return {
    valid: true,
    reason: null,
    absSize,
    lotSize: lot,
    minPartialStep,
    maxPartialStep,
    maxBookPartialStep,
    bookCoversFull,
    isProvablyMonotone,
    partialKnots,
  };
}
