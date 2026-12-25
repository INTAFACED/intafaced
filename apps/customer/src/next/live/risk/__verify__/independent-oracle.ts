/**
 * INDEPENDENT ORACLE: "what does this order put in danger?"
 *
 * Clean-room implementation, written only from the mathematical specification. It imports nothing.
 * Every amount is a BigInt at SCALE (1e18), or an exact product of two such numbers at SCALE^2 ("S2").
 * No IEEE-754 number ever touches a price, size, rate, fee, margin or threshold.
 *
 * Places where the specification is silent, and what was chosen, are marked `CHOICE:`.
 */

// ───────────────────────────── 1. Types (as specified) ─────────────────────────────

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

export interface OracleMarket {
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

export interface OracleOrder {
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

export interface OraclePosition {
  readonly symbol: string;
  readonly side: 'long' | 'short';
  readonly size: Dec;
  readonly entryPrice: Dec;
  readonly markPrice: Dec | null;
  readonly marginMode: 'cross' | 'isolated';
  readonly leverage: number;
  /** The margin first posted, WITHOUT unrealised pnl. */
  readonly margin: Dec;
  readonly unrealisedPnl: Dec;
  /** Total isolated equity = posted margin + unrealised pnl. Used when given; else `margin + unrealisedPnl`. */
  readonly isolatedEquity?: Dec | null;
  readonly liquidationPrice:
    | { readonly known: true; readonly value: Dec }
    | { readonly known: false; readonly none?: true };
}

export interface OracleBill {
  readonly id: string;
  readonly name: string;
  readonly amount: Dec;
  readonly dueDays: number;
  readonly locked?: boolean;
}

export interface OracleAccount {
  readonly mode: 'standard' | 'unified' | 'portfolio_margin' | null;
  readonly poolCrossEquity: Readonly<Record<string, Dec | null>>;
  readonly tradingWithdrawable: Dec | null;
  readonly openOrdersMarginHold?: Dec | null;
  readonly safeOutsideCash: Dec | null;
  readonly cashReserve?: Dec;
  readonly positions: readonly OraclePosition[];
  readonly orders: readonly OracleOrder[];
  readonly markets: readonly OracleMarket[];
  readonly bills: readonly OracleBill[];
}

export interface OracleDraft {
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

export type LiqPrice =
  | { readonly is: 'price'; readonly price: Dec }
  | { readonly is: 'none' }
  | { readonly is: 'unknown' };

export type DangerReason =
  | 'liquidated_now'
  | 'stop_invalidated'
  | 'near_liquidation'
  | 'liquidated_in_crash'
  | 'unknown';

export interface TradeImpact {
  readonly symbol: string;
  readonly side: 'long' | 'short';
  readonly marginMode: 'cross' | 'isolated';
  readonly poolKey: string;
  readonly liqBefore: LiqPrice;
  readonly liqAfter: LiqPrice;
  readonly roomBefore: Dec | null;
  readonly roomAfter: Dec | null;
  readonly reasons: readonly DangerReason[];
  readonly preExisting: readonly DangerReason[];
  readonly putInDanger: boolean;
  readonly uncertain: boolean;
}

export type BillStatus = 'covered' | 'breached' | 'unknown';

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
  readonly statusBefore: BillStatus;
  readonly statusAfter: BillStatus;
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

// ───────────────────────────── 2. Exact arithmetic ─────────────────────────────

export const SCALE = 10n ** 18n;
const S2 = SCALE * SCALE;
export const NEAR_LIQ_THRESHOLD = 10n ** 17n;
const DUE_LINE_DAYS = 45;

/** Exact decimal string -> BigInt at 1e18, or null when it cannot be read exactly. "1." and ".5" are typing forms. */
function readDec(value: unknown): bigint | null {
  const hit = typeof value === 'string' ? /^(-?)(?:(\d+)(?:\.(\d*))?|\.(\d+))$/.exec(value) : null;
  if (!hit) return null;
  const fraction = (hit[3] ?? hit[4] ?? '').replace(/0+$/, '');
  if (fraction.length > 18) return null;
  const abs = BigInt(hit[2] ?? '0') * SCALE + BigInt(fraction.padEnd(18, '0'));
  return hit[1] === '-' ? -abs : abs;
}

/** The same, for callers that want an error. `assessDraftImpact` itself never throws on bad input. */
export function parseDec(value: Dec): bigint {
  const parsed = readDec(value);
  if (parsed === null) throw new RangeError(`Not an exact decimal string: ${String(value)}`);
  return parsed;
}

/** BigInt at 1e18 -> canonical decimal string ("0", "95000.5", "-125.43"). */
export function formatDec(value: bigint): Dec {
  const abs = value < 0n ? -value : value;
  const fraction = (abs % SCALE).toString().padStart(18, '0').replace(/0+$/, '');
  const whole = (abs / SCALE).toString();
  return `${value < 0n ? '-' : ''}${whole}${fraction === '' ? '' : `.${fraction}`}`;
}

export function divCeil(a: bigint, b: bigint): bigint {
  return a >= 0n ? (a + b - 1n) / b : a / b;
}

export function divFloor(a: bigint, b: bigint): bigint {
  return a >= 0n ? a / b : -((-a + b - 1n) / b);
}

export const mulCeil = (a: bigint, b: bigint): bigint => divCeil(a * b, SCALE);
export const mulFloor = (a: bigint, b: bigint): bigint => divFloor(a * b, SCALE);
export const divScaledCeil = (a: bigint, b: bigint): bigint => divCeil(a * SCALE, b);
export const divScaledFloor = (a: bigint, b: bigint): bigint => divFloor(a * SCALE, b);

const absOf = (a: bigint): bigint => (a < 0n ? -a : a);
const maxOf = (a: bigint, b: bigint): bigint => (a > b ? a : b);
const minOf = (a: bigint, b: bigint): bigint => (a < b ? a : b);
const fmt = (a: bigint | null): Dec | null => (a === null ? null : formatDec(a));
const text = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

// ───────────────────────────── 3. Maintenance margin and liquidation price ─────────────────────────────

interface Tier {
  readonly rate: bigint;
  readonly deduction: bigint;
}

const tierCache = new WeakMap<readonly MarginTier[], readonly Tier[]>();

function tiersOf(tiers: readonly MarginTier[]): readonly Tier[] {
  let parsed = tierCache.get(tiers);
  if (!parsed) {
    parsed = tiers.map((t) => ({ rate: parseDec(t.maintenanceRate), deduction: parseDec(t.maintenanceDeduction) }));
    for (const t of parsed) {
      if (t.rate < 0n || t.rate >= SCALE) throw new RangeError('A maintenance rate must be in [0, 1)');
    }
    tierCache.set(tiers, parsed);
  }
  return parsed;
}

/** MM(T, N) = max(0, max_t(ceil(N * rate_t) - deduction_t)), at SCALE. */
export function mmOf(tiers: readonly MarginTier[], notional: bigint): bigint {
  let mm = 0n;
  for (const t of tiersOf(tiers)) mm = maxOf(mm, mulCeil(notional, t.rate) - t.deduction);
  return mm;
}

export interface LiqInput {
  /** Signed size at SCALE: positive long, negative short. */
  readonly size: bigint;
  readonly mark: bigint | null;
  readonly tiers: readonly MarginTier[] | null;
  readonly tickSize: bigint;
  readonly poolEquity: bigint | null;
  /** Maintenance margin of the whole pool at the current marks, this position included. */
  readonly poolMaintenance: bigint;
}

export interface LiqOutput {
  readonly liq: LiqPrice;
  /** Fraction of the mark at SCALE, rounded down. Null when there is no price. */
  readonly room: bigint | null;
  readonly liquidatedNow: boolean;
}

/** The price of THIS market alone (all others held at their marks) at which the pool's equity meets its maintenance. */
export function singleMarketLiqPrice(input: LiqInput): LiqOutput {
  const { size, mark, tiers, tickSize, poolEquity, poolMaintenance } = input;
  if (poolEquity === null || tiers === null || tiers.length === 0 || mark === null || mark <= 0n) {
    return { liq: { is: 'unknown' }, room: null, liquidatedNow: false };
  }
  if (size === 0n) return { liq: { is: 'none' }, room: null, liquidatedNow: false };
  const spare = poolEquity - poolMaintenance;
  if (spare <= 0n) return { liq: { is: 'price', price: formatDec(mark) }, room: 0n, liquidatedNow: true };

  const q = absOf(size);
  const ownNow = mmOf(tiers, mulCeil(q, mark));
  const a = spare + ownNow; // equity left for this position once every other member is maintained
  // The zero line is the `max(0, ...)` of the MM formula, written as a tier.
  const lines: readonly Tier[] = [{ rate: 0n, deduction: 0n }, ...tiersOf(tiers)];

  if (size > 0n) {
    let raw: bigint | null = null;
    for (const t of lines) {
      const p = divCeil(q * mark * SCALE - (a + t.deduction) * S2, q * (SCALE - t.rate));
      raw = raw === null ? p : maxOf(raw, p);
    }
    if (raw === null || raw <= 0n) return { liq: { is: 'none' }, room: null, liquidatedNow: false };
    const price = divCeil(raw, tickSize) * tickSize;
    const room = price >= mark ? 0n : divScaledFloor(mark - price, mark);
    return { liq: { is: 'price', price: formatDec(price) }, room, liquidatedNow: false };
  }

  let raw: bigint | null = null;
  for (const t of lines) {
    const p = divFloor(q * mark * SCALE + (a + t.deduction) * S2, q * (SCALE + t.rate));
    raw = raw === null ? p : minOf(raw, p);
  }
  if (raw === null || raw <= 0n) return { liq: { is: 'price', price: formatDec(mark) }, room: 0n, liquidatedNow: true };
  const price = maxOf(divFloor(raw, tickSize) * tickSize, tickSize);
  const room = price <= mark ? 0n : divScaledFloor(price - mark, mark);
  return { liq: { is: 'price', price: formatDec(price) }, room, liquidatedNow: false };
}

// ───────────────────────────── 4. The account, parsed once ─────────────────────────────

interface Mkt {
  readonly symbol: string;
  readonly perp: boolean;
  readonly dex: string;
  readonly asset: string;
  readonly mark: bigint | null;
  readonly tick: bigint | null;
  readonly lot: bigint | null;
  readonly minNotional: bigint | null;
  readonly tiers: readonly MarginTier[] | null;
  readonly taker: bigint | null;
  readonly maker: bigint | null;
  readonly funding: bigint | null;
  readonly floorRate: bigint | null;
  readonly hasBook: boolean;
  readonly bids: readonly Level[] | null; // null = a level cannot be read
  readonly asks: readonly Level[] | null;
  readonly flaws: readonly string[]; // tick or lot that cannot be read
  readonly minFlaw: string | null;
}

interface Level {
  readonly px: bigint;
  readonly sz: bigint;
}

interface Pos {
  readonly index: number; // place in account.positions; -1 for a position the draft creates
  readonly symbol: string;
  readonly mkt: Mkt | null;
  readonly long: boolean;
  readonly size: bigint; // signed; 0 with `broken` set when it cannot be read
  readonly broken: string | null; // why nothing can be worked out for this open position
  readonly mark: bigint | null;
  readonly iso: boolean;
  readonly lev: bigint;
  readonly isoEquity: bigint | null;
  readonly key: string;
  readonly said: bigint | null; // the exchange's own liquidation price
}

interface Ord {
  readonly id: string;
  readonly symbol: string;
  readonly buy: boolean;
  readonly kind: 'limit' | 'stop' | 'target';
  readonly qty: bigint; // 0 = whole position
  readonly px: bigint;
  readonly reduceOnly: boolean;
  readonly reliable: boolean;
  readonly waits: boolean;
  readonly locked: bigint | null;
  // Only the draft's own resting order and its children use these:
  readonly own: boolean;
  readonly lev: bigint | null;
  readonly iso: boolean;
  readonly afterDraft: boolean; // armed only once the draft's resting order has filled
}

interface PoolEquity {
  readonly eq: bigint | null;
  readonly why: string;
}

interface State {
  readonly pools: Map<string, PoolEquity>;
  readonly positions: Pos[];
  readonly orders: Ord[];
  /**
   * Withdrawable from trading BEFORE it is cut off at zero, so a deficit stays visible to whatever comes after:
   * equity - position holds - order holds - whatever hold the exchange applies that is not modelled. Null = unknown.
   */
  rawCash: bigint | null;
  /** Nothing leaves trading and the reason is not visible (see reconcileCash): stays at zero whatever is freed. */
  readonly cashStuck: boolean;
  cashWhy: string;
}

interface ExposedBill {
  readonly id: string;
  readonly name: string;
  readonly amount: Dec;
  readonly dueDays: number;
  readonly day: number; // the day it is checked on: an overdue bill counts today
  readonly needed: bigint; // at least this much; exactly this much when `unsure` is null
  readonly unsure: string | null; // an unreadable bill or reserve this sum depends on
  readonly readable: boolean;
}

interface Model {
  readonly mode: OracleAccount['mode'];
  readonly modeWhy: string | null;
  readonly markets: ReadonlyMap<string, Mkt>;
  readonly base: State;
  readonly cashNow: bigint | null; // withdrawable as the exchange says it, before the draft
  readonly baseOrderHold: bigint; // margin locked by orders already resting, in the cash pool
  readonly faults: readonly string[]; // input that could not be read: the answer can never be "safe"
  readonly outside: bigint | null;
  readonly bills: readonly ExposedBill[];
  readonly shared: readonly string[]; // every shared pool key this account or its markets can have
}

interface Shock {
  readonly prices: ReadonlyMap<string, bigint>;
  readonly unreadable: ReadonlySet<string>; // symbols whose shocked price cannot be read
  readonly horizon: number;
  readonly carry: boolean;
  readonly crashDayOnly: boolean;
}

const given = (value: unknown): boolean => value !== null && value !== undefined;

function positive(value: bigint | null): bigint | null {
  return value !== null && value > 0n ? value : null;
}

function notNegative(value: bigint | null): bigint | null {
  return value !== null && value >= 0n ? value : null;
}

function readLeverage(value: unknown): bigint | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 ? BigInt(value) : null;
}

/** An open position, whether or not its size can be read. */
const isHeld = (p: Pos): boolean => p.size !== 0n || p.broken !== null;

function readTiers(tiers: readonly MarginTier[] | null): readonly MarginTier[] | null {
  if (!Array.isArray(tiers) || tiers.length === 0) return null;
  const fine = tiers.every((t: MarginTier) => {
    const rate = notNegative(readDec(t.maintenanceRate));
    return rate !== null && rate < SCALE && notNegative(readDec(t.maintenanceDeduction)) !== null;
  });
  return fine ? tiers : null;
}

function readLevels(side: readonly BookLevel[] | undefined): readonly Level[] | null {
  if (!Array.isArray(side)) return null;
  const levels: Level[] = [];
  for (const l of side as readonly BookLevel[]) {
    const px = positive(readDec(l.price));
    const sz = positive(readDec(l.size));
    if (px === null || sz === null) return null;
    levels.push({ px, sz });
  }
  return levels;
}

function readMarket(m: OracleMarket): Mkt {
  const tick = positive(readDec(m.tickSize));
  const lot = positive(readDec(m.lotSize));
  const minNotional = given(m.minOrderNotional) ? notNegative(readDec(m.minOrderNotional)) : null;
  const hasBook = given(m.book);
  return {
    symbol: m.symbol,
    perp: m.kind === 'perp',
    dex: m.dex,
    asset: m.collateralAsset,
    mark: positive(readDec(m.mark)),
    tick,
    lot,
    minNotional,
    tiers: readTiers(m.tiers),
    taker: readDec(m.takerFeeRate),
    maker: readDec(m.makerFeeRate),
    funding: readDec(m.hourlyFundingRate),
    floorRate: notNegative(readDec(m.crossWithdrawalFloorRate)),
    hasBook,
    bids: hasBook ? readLevels(m.book!.bids) : [],
    asks: hasBook ? readLevels(m.book!.asks) : [],
    flaws: [
      ...(tick === null ? [`${m.symbol}: the tick size cannot be read.`] : []),
      ...(lot === null ? [`${m.symbol}: the lot size cannot be read.`] : []),
    ],
    minFlaw:
      given(m.minOrderNotional) && minNotional === null ? `${m.symbol}: the smallest order value cannot be read.` : null,
  };
}

function sharedKey(mode: OracleAccount['mode'], m: Mkt): string {
  if (mode === 'standard') return m.dex === '' ? 'shared:USDC' : `shared:dex:${m.dex}`;
  // Unified as specified. Portfolio margin and an unknown mode use the same label; their equity stays unknown.
  return `shared:${m.asset}`;
}

/**
 * Equity of a cross pool that was not published, from the exchange's own liquidation prices.
 * At a published price L: spare = MM_j(L) - MM_j(mark) - s_j * (L - mark). Every such member must agree within 0.5%.
 */
function equityFromSaidPrices(members: readonly Pos[]): bigint | null {
  let total = 0n;
  for (const p of members) {
    if (p.broken !== null || p.mkt === null || p.mkt.tick === null || p.mark === null || p.mkt.tiers === null) return null;
    total += mmOf(p.mkt.tiers, mulCeil(absOf(p.size), p.mark));
  }
  const said = members.filter((p) => p.said !== null && p.said > 0n);
  if (said.length === 0) return null;
  // CHOICE: "finest step" = the member whose one tick is worth the least money, so its rounding hides the least equity.
  const finest = [...said].sort((x, y) => {
    const dx = absOf(x.size) * x.mkt!.tick!;
    const dy = absOf(y.size) * y.mkt!.tick!;
    return dx < dy ? -1 : dx > dy ? 1 : text(x.symbol, y.symbol);
  })[0]!;
  const q = absOf(finest.size);
  const spare =
    mmOf(finest.mkt!.tiers!, mulCeil(q, finest.said!)) -
    mmOf(finest.mkt!.tiers!, mulCeil(q, finest.mark!)) +
    divFloor(finest.size * (finest.mark! - finest.said!), SCALE);
  for (const p of said) {
    const own = singleMarketLiqPrice({
      size: p.size,
      mark: p.mark,
      tiers: p.mkt!.tiers,
      tickSize: p.mkt!.tick!,
      poolEquity: spare + total,
      poolMaintenance: total,
    });
    const price = own.liq.is === 'price' ? parseDec(own.liq.price) : 0n;
    if (absOf(price - p.said!) * 200n > maxOf(p.said!, p.mark!)) return null;
  }
  return spare + total;
}

/** The one pool bills are paid from. In standard mode every HIP-3 dex is a clearinghouse of its own and not part of it. */
const CASH_POOL = 'shared:USDC';

/** Is this market's order margin taken from the cash pool? A spot order in standard mode uses a balance of its own. */
function fundedByCashPool(mode: OracleAccount['mode'], m: Mkt): boolean {
  return sharedKey(mode, m) === CASH_POOL && (m.perp || mode !== 'standard');
}

/**
 * Puts what the exchange says can leave (w0) next to what the model expects (equity - holds):
 *  - w0 > 0: the exchange is right, and any difference is a hold that stays as it is. raw = w0.
 *  - w0 = 0, model <= 0: a real deficit. raw = the model, so freed margin fills the hole first.
 *  - w0 = 0, model > 0, or no published equity: something unseen holds the cash. Never claim any of it is freed.
 */
function reconcileCash(
  said: bigint | null,
  equity: bigint | null,
  positions: readonly Pos[],
  orderHold: bigint,
): { rawCash: bigint | null; cashStuck: boolean } {
  if (said === null || said > 0n) return { rawCash: said, cashStuck: false };
  if (equity === null) return { rawCash: 0n, cashStuck: true };
  let raw = equity - orderHold;
  for (const p of positions) {
    if (p.iso || p.key !== CASH_POOL || !isHeld(p)) continue;
    if (p.broken !== null || p.mkt === null || p.mark === null) return { rawCash: 0n, cashStuck: true };
    raw -= holdOf(p.mkt, p.size, p.mark, p.lev);
  }
  return raw <= 0n ? { rawCash: raw, cashStuck: false } : { rawCash: 0n, cashStuck: true };
}

/** What can really leave: never below zero, and nothing at all while an unseen hold keeps it. */
function cashOut(state: State, raw: bigint): bigint {
  return state.cashStuck ? 0n : maxOf(0n, raw);
}

const noFloor = (symbol: string): string => `${symbol}: the share of a cross position that must stay in is unknown.`;

function readPosition(p: OraclePosition, index: number, mode: OracleAccount['mode'], mkt: Mkt | null, faults: string[]): Pos {
  const iso = p.marginMode === 'isolated';
  const long = p.side === 'long';
  const size = notNegative(readDec(p.size));
  const lev = readLeverage(p.leverage);
  let isoEquity: bigint | null = null;
  if (iso && given(p.isolatedEquity)) isoEquity = readDec(p.isolatedEquity);
  else if (iso) {
    const margin = readDec(p.margin);
    const pnl = readDec(p.unrealisedPnl);
    isoEquity = margin === null || pnl === null ? null : margin + pnl;
  }
  let broken: string | null = null;
  if (size === null) broken = `${p.symbol}: the size of this open position cannot be read.`;
  else if (size > 0n && lev === null) broken = `${p.symbol}: the leverage of this open position is not a whole number of at least 1.`;
  else if (size > 0n && iso && isoEquity === null) broken = `${p.symbol}: the isolated margin of this open position cannot be read.`;
  else if (size > 0n && given(p.markPrice) && readDec(p.markPrice) === null) broken = `${p.symbol}: the mark price of this open position cannot be read.`;
  if (broken !== null) faults.push(broken);
  return {
    index,
    symbol: p.symbol,
    mkt,
    long,
    size: size === null ? 0n : long ? size : -size,
    broken,
    mark: given(p.markPrice) ? positive(readDec(p.markPrice)) : (mkt?.mark ?? null),
    iso,
    lev: lev ?? 1n,
    isoEquity,
    key: iso ? `own:${p.symbol}:${p.side}` : mkt ? sharedKey(mode, mkt) : `unknown:${p.symbol}`,
    said: p.liquidationPrice?.known ? readDec(p.liquidationPrice.value) : null,
  };
}

function readOrders(orders: readonly OracleOrder[], faults: string[]): Ord[] {
  const out: Ord[] = [];
  for (const o of orders) {
    const waits = o.waitsForEntry === true;
    if (waits) continue; // not armed yet: it neither fires nor locks anything
    const qty = notNegative(readDec(o.remaining));
    const px = notNegative(readDec(o.kind !== 'limit' && given(o.triggerPrice) ? o.triggerPrice : o.price));
    const locked = given(o.lockedMargin) ? notNegative(readDec(o.lockedMargin)) : null;
    if (qty === null || px === null) {
      faults.push(`${o.symbol}: the size or price of order ${o.id} cannot be read.`);
      continue;
    }
    if (given(o.lockedMargin) && locked === null) faults.push(`${o.symbol}: the margin locked by order ${o.id} cannot be read.`);
    out.push({
      id: o.id,
      symbol: o.symbol,
      buy: o.side === 'buy',
      kind: o.kind,
      qty,
      px,
      reduceOnly: o.reduceOnly,
      reliable: o.reliability === 'exchange_market',
      waits,
      locked,
      own: false,
      lev: null,
      iso: false,
      afterDraft: false,
    });
  }
  return out;
}

/**
 * Exposed bills in due order, each with everything that has to be paid up to and including it.
 * A bill that cannot be read stays in the list as unknown, and every sum that could contain it is only a lower bound.
 */
function readBills(bills: readonly OracleBill[], reserve: bigint, reserveFault: string | null, faults: string[]): ExposedBill[] {
  const rows = bills
    .filter((b) => b.locked !== true)
    .map((b) => {
      const due = typeof b.dueDays === 'number' && Number.isFinite(b.dueDays) ? b.dueDays : null;
      return { b, due, amount: positive(readDec(b.amount)) };
    })
    .filter((x) => x.due === null || x.due <= DUE_LINE_DAYS)
    .sort((x, y) => {
      if (x.due === null || y.due === null) return x.due === y.due ? text(x.b.id, y.b.id) : x.due === null ? 1 : -1;
      if (x.due !== y.due) return x.due - y.due;
      if (x.amount === null || y.amount === null) return x.amount === y.amount ? text(x.b.id, y.b.id) : x.amount === null ? 1 : -1;
      return x.amount < y.amount ? -1 : x.amount > y.amount ? 1 : text(x.b.id, y.b.id);
    });
  let needed = reserve;
  let unsure = reserveFault;
  const flawOf = (x: (typeof rows)[number]): string | null =>
    x.amount === null
      ? `The amount of the bill "${x.b.name}" cannot be read.`
      : x.due === null
        ? `The due day of the bill "${x.b.name}" cannot be read.`
        : null;
  for (const x of rows) {
    const flaw = flawOf(x);
    if (flaw !== null) faults.push(flaw);
    if (x.due === null) unsure ??= flaw; // it may be due before any of the others
  }
  return rows.map((x) => {
    const flaw = flawOf(x);
    unsure ??= flaw;
    needed += x.amount ?? 0n;
    return {
      id: x.b.id,
      name: x.b.name,
      amount: x.amount === null ? x.b.amount : formatDec(x.amount),
      dueDays: x.b.dueDays,
      day: x.due === null ? 0 : Math.max(0, Math.trunc(x.due)),
      needed,
      unsure,
      readable: flaw === null,
    };
  });
}

function buildModel(account: OracleAccount, draft: OracleDraft, faults: string[]): Model {
  const mode = account.mode;
  const modeWhy =
    mode === 'portfolio_margin'
      ? 'Portfolio margin cross-collateral cannot be modeled from USDC alone.'
      : mode !== 'standard' && mode !== 'unified'
        ? 'Account margin mode is unknown.'
        : null;
  const markets = new Map(account.markets.map((m) => [m.symbol, readMarket(m)] as const));
  const positions = account.positions.map((p, i) => readPosition(p, i, mode, markets.get(p.symbol) ?? null, faults));
  const orders = readOrders(account.orders, faults);

  // CHOICE: a market nothing in this answer uses may be malformed without making the answer unknown.
  const used = new Set([draft.symbol, ...positions.filter(isHeld).map((p) => p.symbol), ...orders.map((o) => o.symbol)]);
  for (const symbol of used) faults.push(...(markets.get(symbol)?.flaws ?? []));
  const minFlaw = markets.get(draft.symbol)?.minFlaw ?? null;
  if (minFlaw !== null) faults.push(minFlaw);

  /** A figure of the account that may be absent, but not malformed. */
  const figure = (value: Dec | null | undefined, label: string, signed = false): bigint | null => {
    if (!given(value)) return null;
    const parsed = signed ? readDec(value) : notNegative(readDec(value));
    if (parsed === null) faults.push(`${label} cannot be read.`);
    return parsed;
  };
  const reserve = figure(account.cashReserve, 'The cash reserve');
  const outside = figure(account.safeOutsideCash, 'The cash outside trading');
  const saidCash = figure(account.tradingWithdrawable, 'The cash that can leave trading', true);
  const saidHold = figure(account.openOrdersMarginHold, 'The margin held by open orders');
  const holdFault = given(account.openOrdersMarginHold) && saidHold === null;

  // A cross position whose market is missing could sit in any shared pool, so none of them can be trusted.
  const orphan = positions.find((p) => !p.iso && p.mkt === null && isHeld(p));
  const published = account.poolCrossEquity ?? {};
  const keys = new Set<string>(Object.keys(published));
  for (const p of positions) if (!p.iso && p.mkt) keys.add(p.key);
  for (const m of markets.values()) if (m.perp || (mode === 'unified' && m.symbol === draft.symbol)) keys.add(sharedKey(mode, m));

  const pools = new Map<string, PoolEquity>();
  for (const key of keys) {
    let eq = figure(published[key], `The equity of ${key}`, true);
    let why = eq === null ? `The equity of ${key} is unknown.` : '';
    if (modeWhy !== null) {
      eq = null;
      why = modeWhy;
    } else if (orphan) {
      eq = null;
      why = `${orphan.symbol}: this open cross position has no market data.`;
    } else if (eq === null && !given(published[key])) {
      eq = equityFromSaidPrices(positions.filter((p) => !p.iso && p.key === key && isHeld(p)));
    }
    pools.set(key, { eq, why });
  }

  let locked = 0n;
  for (const o of orders) {
    const m = markets.get(o.symbol);
    if (m && fundedByCashPool(mode, m)) locked += o.locked ?? 0n;
  }
  const baseOrderHold = maxOf(locked, saidHold ?? 0n);
  const equity = modeWhy !== null || orphan || holdFault ? null : readDec(published[CASH_POOL]);
  const floorless = positions.find((p) => !p.iso && p.key === CASH_POOL && isHeld(p) && p.mkt !== null && p.mkt.floorRate === null);
  const cash = floorless ? null : saidCash;

  return {
    mode,
    modeWhy,
    markets,
    base: {
      pools,
      positions,
      orders,
      ...reconcileCash(cash, equity, positions, baseOrderHold),
      cashWhy: floorless ? noFloor(floorless.symbol) : 'The cash that can leave trading is unknown.',
    },
    cashNow: cash,
    baseOrderHold,
    faults,
    outside,
    bills: readBills(
      account.bills,
      reserve ?? 0n,
      given(account.cashReserve) && reserve === null ? 'The cash reserve cannot be read.' : null,
      faults,
    ),
    shared: [...keys],
  };
}

function readShock(scenario: CrashScenario | null | undefined, faults: string[]): Shock | null {
  if (!scenario) return null;
  const horizonFine = Number.isInteger(scenario.horizonDays) && scenario.horizonDays >= 0;
  if (!horizonFine) faults.push('The number of days in the scenario cannot be read.');
  const prices = new Map<string, bigint>();
  const unreadable = new Set<string>();
  for (const [symbol, price] of Object.entries(scenario.prices ?? {})) {
    const to = notNegative(readDec(price));
    if (to !== null) {
      prices.set(symbol, to);
      continue;
    }
    unreadable.add(symbol);
    faults.push(`${symbol}: its price in the scenario cannot be read.`);
  }
  return {
    prices,
    unreadable,
    horizon: horizonFine ? scenario.horizonDays : 0,
    carry: scenario.includeCarry === true,
    crashDayOnly: horizonFine && scenario.checkBillsAtCrashDayOnly === true,
  };
}

// ───────────────────────────── 5. The draft: fill, fee, and the account after it ─────────────────────────────

interface Draft {
  readonly symbol: string;
  readonly mkt: Mkt | null;
  readonly long: boolean;
  readonly size: bigint;
  readonly limit: boolean;
  readonly limitPx: bigint | null;
  readonly lev: bigint;
  readonly iso: boolean;
  readonly stop: bigint | null;
  readonly target: bigint | null;
  readonly assume: boolean | null;
  readonly fault: string | null; // the order itself cannot be read
  readonly sizeRead: boolean;
}

interface Quote {
  readonly px: bigint | null;
  readonly rate: bigint | null;
  readonly executes: boolean;
  readonly why: string;
}

function readDraft(d: OracleDraft, markets: ReadonlyMap<string, Mkt>, faults: string[]): Draft {
  const mkt = markets.get(d.symbol) ?? null;
  const size = notNegative(readDec(d.size));
  const perp = mkt !== null && mkt.perp;
  const lev = perp ? readLeverage(d.leverage) : 1n;
  const exit = (value: Dec | null | undefined, name: string): bigint | null => {
    if (!given(value)) return null;
    const price = positive(readDec(value));
    if (price === null) faults.push(`${d.symbol}: the ${name} price of this order cannot be read.`);
    return price;
  };
  return {
    symbol: d.symbol,
    mkt,
    long: d.side === 'long',
    size: size ?? 0n,
    limit: d.kind === 'limit',
    limitPx: positive(readDec(d.limitPrice)),
    lev: lev ?? 1n,
    iso: d.marginMode === 'isolated',
    stop: exit(d.stop, 'stop'),
    target: exit(d.target, 'target'),
    assume: d.assumeFilled ?? null,
    fault:
      size === null
        ? `${d.symbol}: the size of this order cannot be read.`
        : lev === null
          ? `${d.symbol}: the leverage of this order is not a whole number of at least 1.`
          : null,
    sizeRead: size !== null,
  };
}

function quoteFor(d: Draft, q: bigint): Quote {
  const m = d.mkt;
  const nothing = (why: string): Quote => ({ px: null, rate: null, executes: true, why });
  if (m === null) return nothing(`${d.symbol}: no market data for this order.`);
  const levels = d.long ? m.asks : m.bids;
  if (d.limit) {
    if (d.limitPx === null) return nothing(`${d.symbol}: the limit price is missing.`);
    const best = levels?.[0];
    const crossing = best !== undefined && (d.long ? d.limitPx >= best.px : d.limitPx <= best.px);
    const rate = crossing ? m.taker : m.maker;
    return {
      px: d.limitPx,
      rate,
      executes: d.assume ?? crossing,
      why: rate === null ? `${d.symbol}: the ${crossing ? 'taker' : 'maker'} fee is unknown.` : '',
    };
  }
  const feeWhy = m.taker === null ? `${d.symbol}: the taker fee is unknown.` : '';
  if (!m.hasBook) {
    return { px: m.mark, rate: m.taker, executes: true, why: m.mark === null ? `${d.symbol}: the mark price is unknown.` : feeWhy };
  }
  // A book was given, so it decides. It is never replaced by the mark.
  if (levels === null) return nothing('Order book side cannot be read.');
  if (levels.length === 0) return nothing('Order book side is empty.');
  let open = q;
  let quoteS2 = 0n;
  for (const level of levels) {
    if (open <= 0n) break;
    const take = minOf(open, level.sz);
    quoteS2 += take * level.px;
    open -= take;
  }
  if (open > 0n) return nothing(`${d.symbol}: the order book is not deep enough for this order size.`);
  if (q === 0n) return { px: levels[0]!.px, rate: m.taker, executes: true, why: feeWhy };
  return { px: d.long ? divCeil(quoteS2, q) : divFloor(quoteS2, q), rate: m.taker, executes: true, why: feeWhy };
}

/** The drafted position itself, right after an order that fills at once. */
interface OwnPosition {
  readonly size: bigint; // signed, not 0
  readonly iso: boolean;
  readonly key: string;
  readonly refMark: bigint;
  readonly opens: boolean;
  readonly isoEquity: bigint | null;
  readonly heldIndex: number | null;
}

interface Applied {
  readonly state: State;
  readonly touched: ReadonlySet<string>; // shared pools this draft changes, or can change in the scenario
  readonly touchesCash: boolean;
  readonly px: bigint | null;
  readonly fee: bigint | null;
  readonly notional: bigint | null;
  readonly why: readonly string[]; // what about the order itself is unknown
  readonly own: OwnPosition | null;
}

/** What a cross position stops from leaving: the larger of its initial margin and the exchange's withdrawal floor. */
function holdOf(m: Mkt, size: bigint, price: bigint, lev: bigint): bigint {
  if (size === 0n) return 0n;
  const notional = mulCeil(absOf(size), price);
  // Without a floor rate the caller has already declared the cash unknown.
  return maxOf(divCeil(notional, lev), mulCeil(notional, m.floorRate ?? 0n));
}

function applyDraft(model: Model, d: Draft, q: bigint, shock: Shock | null): Applied {
  const base = model.base;
  const quote = quoteFor(d, q);
  const px = quote.px;
  const notional = px === null ? null : mulCeil(q, px);
  const fee = notional === null || quote.rate === null ? null : mulCeil(notional, quote.rate);
  const state: State = {
    pools: new Map(base.pools),
    positions: [...base.positions],
    orders: [...base.orders],
    rawCash: base.rawCash,
    cashStuck: base.cashStuck,
    cashWhy: base.cashWhy,
  };
  const touched = new Set<string>();
  let own: OwnPosition | null = null;
  const flaws: string[] = [];
  const done = (touchesCash: boolean): Applied => ({
    state,
    touched,
    touchesCash,
    px: d.sizeRead ? px : null,
    fee: d.sizeRead ? fee : null,
    notional: d.sizeRead ? notional : null,
    why: flaws,
    own,
  });
  if (q === 0n && d.fault === null) return done(false);

  const m = d.mkt;
  const funding = m === null ? null : sharedKey(model.mode, m); // the pool that pays for this order
  const drainsPool = m === null || m.perp || model.mode !== 'standard'; // standard spot has a balance of its own
  // Only an order paid from the cash pool, or standard spot, changes what can leave to pay a bill.
  const movesCash = funding === null || funding === CASH_POOL || !drainsPool || model.modeWhy !== null;
  const giveUp = (why: string): Applied => {
    for (const key of drainsPool ? (funding === null ? model.shared : [funding]) : []) {
      touched.add(key);
      state.pools.set(key, { eq: null, why });
    }
    if (movesCash) {
      state.rawCash = null;
      state.cashWhy = why;
    }
    flaws.unshift(why);
    return done(true);
  };
  if (d.fault !== null) return giveUp(d.fault);
  if (m === null || funding === null || px === null || notional === null || fee === null) return giveUp(quote.why);

  const addEquity = (delta: bigint): void => {
    touched.add(funding);
    const pool = state.pools.get(funding) ?? { eq: null, why: `The equity of ${funding} is unknown.` };
    state.pools.set(funding, { eq: pool.eq === null ? null : pool.eq + delta, why: pool.why });
  };
  const addCash = (delta: bigint): void => {
    if (state.rawCash !== null && movesCash) state.rawCash += delta; // not cut off at zero here
  };
  // Portfolio margin or an unknown mode: what this order does to the shared collateral cannot be worked out.
  const settle = (touchesCash: boolean): Applied => {
    if (model.modeWhy !== null && touchesCash) {
      state.rawCash = null;
      state.cashWhy = model.modeWhy;
    }
    return done(touchesCash);
  };

  if (!m.perp) {
    if (d.long) {
      const cost = notional + fee;
      addCash(-cost);
      if (drainsPool) addEquity(-cost);
    } else if (quote.executes) {
      const proceeds = maxOf(0n, mulFloor(q, px) - fee);
      addCash(proceeds);
      if (drainsPool) addEquity(proceeds);
    }
    return settle(true);
  }

  const heldAt = state.positions.findIndex((p) => p.symbol === d.symbol && isHeld(p));
  const held = heldAt >= 0 ? state.positions[heldAt]! : null;
  if (held && held.iso !== d.iso) {
    // CHOICE: one market has one margin mode while a position is open; the specification gives no sum for a mix.
    return giveUp(`${d.symbol}: the open position and this order use different margin modes.`);
  }
  if (held && held.broken !== null) return giveUp(held.broken);
  const s0 = held?.size ?? 0n;
  const ds = d.long ? q : -q;
  const s1 = s0 + ds;
  const against = s0 !== 0n && s0 > 0n !== ds > 0n;
  const opening = against ? maxOf(0n, q - absOf(s0)) : q; // what is left once an opposite position is closed

  // An order that adds to a position, or leaves part of it, keeps that position's leverage. The order's own counts for a
  // new position and for the far side of a flip.
  const lev = held && (!against || opening === 0n) ? held.lev : d.lev;
  if (m.tiers === null && (quote.executes ? s1 !== 0n : shock !== null)) flaws.push(`${d.symbol}: the margin tiers are unknown.`);
  if (!d.iso && funding === CASH_POOL && m.floorRate === null) {
    state.rawCash = null;
    state.cashWhy = noFloor(d.symbol);
  }

  const children = (afterDraft: boolean): Ord[] => {
    const child = (id: string, kind: 'stop' | 'target', at: bigint): Ord => ({
      id,
      symbol: d.symbol,
      buy: !d.long,
      kind,
      qty: q,
      px: at,
      reduceOnly: true,
      reliable: true,
      waits: false,
      locked: null,
      own: true,
      lev: null,
      iso: false,
      afterDraft,
    });
    return [
      ...(d.stop === null ? [] : [child('draft:stop', 'stop', d.stop)]),
      ...(d.target === null ? [] : [child('draft:target', 'target', d.target)]),
    ];
  };

  if (!quote.executes) {
    const locked = divCeil(mulCeil(opening, px), lev);
    addCash(-locked);
    // An isolated order that only closes locks nothing and pulls nothing, so by itself it does not touch the shared
    // pool. Should another fill come first and make it open after all, `judge` sees that in what the pool is asked for.
    const onlyCloses = d.iso && opening === 0n;
    if (shock !== null) {
      // The crash walk can still fill it on the way.
      if (!onlyCloses) touched.add(funding);
      state.orders.push({
        id: 'draft',
        symbol: d.symbol,
        buy: d.long,
        kind: 'limit',
        qty: q,
        px,
        reduceOnly: false,
        reliable: true,
        waits: false,
        locked,
        own: true,
        lev: d.lev,
        iso: d.iso,
        afterDraft: false,
      });
      state.orders.push(...children(true));
    }
    return onlyCloses && model.modeWhy === null ? done(false) : settle(true);
  }

  const mark = held ? held.mark : m.mark;
  const refMark = m.mark ?? mark ?? px;
  // A bad fill costs the account at once. A lucky one earns it nothing.
  const slipAt = (reference: bigint): bigint => minOf(0n, divFloor(ds * (reference - px), SCALE));
  const next = (isoEquity: bigint | null): Pos => ({
    index: held?.index ?? -1,
    symbol: d.symbol,
    mkt: m,
    long: s1 >= 0n,
    size: s1,
    broken: null,
    mark,
    iso: d.iso,
    lev,
    isoEquity,
    key: d.iso ? `own:${d.symbol}:${s1 > 0n ? 'long' : 'short'}` : funding,
    said: null,
  });
  const put = (p: Pos): void => {
    if (held) state.positions[heldAt] = p;
    else state.positions.push(p);
    if (s1 === 0n) return;
    state.orders.push(...children(false));
    own = { size: s1, iso: d.iso, key: p.key, refMark, opens: opening > 0n, isoEquity: p.isoEquity, heldIndex: held?.index ?? null };
  };

  if (d.iso) {
    if (opening === 0n) {
      // Only makes an isolated position smaller: nothing leaves the shared collateral.
      const left = held!.isoEquity === null ? null : divFloor(held!.isoEquity * absOf(s1), absOf(s0));
      put(next(left));
      return done(false);
    }
    // CHOICE: an order that flips an isolated position is a close plus an opening of what is left over. The margin
    // the close frees is not counted, which is the careful side.
    const openNotional = mulCeil(opening, px);
    const margin = divCeil(openNotional, lev);
    const openFee = mulCeil(openNotional, quote.rate!);
    addEquity(-(margin + openFee));
    addCash(-(margin + openFee));
    const heldEquity = held && !against ? held.isoEquity : 0n;
    put(next(heldEquity === null ? null : heldEquity + margin + slipAt(refMark)));
    return settle(true);
  }

  if (mark === null) return giveUp(`${d.symbol}: the mark price is unknown.`);
  const delta = slipAt(mark) - fee;
  const holdBefore = held ? holdOf(m, s0, mark, held.lev) : 0n;
  const holdAfter = holdOf(m, s1, mark, lev);
  addEquity(delta);
  addCash(delta - (holdAfter - holdBefore));
  put(next(null));
  // Whether the pool carries its own new position cannot be checked, even if nothing else is in it. (With portfolio
  // margin or an unknown mode the answer already says why.)
  if (s1 !== 0n && model.modeWhy === null && (state.pools.get(funding)?.eq ?? null) === null) flaws.push('Cross pool equity is unknown.');
  return settle(true);
}

// ───────────────────────────── 6. The crash walk ─────────────────────────────

/** Something that happens at tau = a / b on the way from the marks (0) to the shocked prices (1). */
interface Event {
  readonly a: bigint;
  readonly b: bigint;
  readonly symbol: string;
  readonly id: string;
  readonly order: Ord | null;
  // Only when `order` is null: what an isolated fill does to the shared pool that funds it.
  /** Margin and fee of the part that opens. Null = its fee is unknown. */
  readonly drain: bigint | null;
  /** The order hold it frees. */
  readonly release: bigint;
  readonly own: boolean;
}

interface Member {
  readonly symbol: string;
  readonly mkt: Mkt;
  readonly mark: bigint;
  readonly to: bigint;
  readonly s0: bigint;
  left: bigint;
  lev: bigint;
}

interface Walk {
  readonly unknown: string | null;
  readonly dead: ReadonlySet<string>; // liquidated on the way, or by the horizon through funding
  readonly deadInMove: boolean;
  readonly unsureAtHorizon: ReadonlySet<string>; // still open after the move, in a pool where a funding rate is unknown
  readonly members: number;
  readonly open: boolean;
  readonly equity: bigint;
  readonly maintenance: bigint;
  readonly dailyCarry: bigint | null;
  readonly pnl: bigint;
  readonly holdDelta: bigint | null; // position holds, end minus start. Null = a floor rate is unknown
  readonly released: bigint; // order holds freed by orders that were already resting
  readonly ownReleased: bigint; // and by the draft's own resting order
  readonly drains: readonly Event[];
}

const unknownWalk = (why: string, drains: readonly Event[] = []): Walk => ({
  unknown: why,
  dead: new Set(),
  deadInMove: false,
  unsureAtHorizon: new Set(),
  members: 0,
  open: false,
  equity: 0n,
  maintenance: 0n,
  dailyCarry: null,
  pnl: 0n,
  holdDelta: null,
  released: 0n,
  ownReleased: 0n,
  drains,
});

function eventsOn(symbol: string, mark: bigint, to: bigint, orders: readonly Ord[]): Event[] {
  if (to === mark) return [];
  const falling = to < mark;
  const events: Event[] = [];
  for (const o of orders) {
    if (o.symbol !== symbol || o.waits) continue;
    // Only a stop the exchange itself runs at market can be counted on.
    if (o.kind === 'stop' && !(o.reduceOnly && o.reliable)) continue;
    if (o.kind === 'target' && !o.reduceOnly) continue;
    const firesFalling = o.kind === 'stop' ? !o.buy : o.buy;
    if (firesFalling !== falling) continue;
    // A limit resting exactly at the mark fills at tau = 0. A stop or target there is not armed: it needs a side.
    const atMark = o.kind === 'limit' && o.px === mark;
    if (!atMark && (falling ? !(o.px < mark && o.px >= to) : !(o.px > mark && o.px <= to))) continue;
    events.push({ a: absOf(o.px - mark), b: absOf(to - mark), symbol, id: o.id, order: o, drain: 0n, release: 0n, own: o.own });
  }
  return events;
}

interface Fill {
  readonly closes: bigint; // takes away from the open position
  readonly opens: bigint; // new exposure: more on the same side, a flip past zero, or a position from nothing
  readonly left: bigint; // signed size afterwards
}

/** What an order does to a position of `size` (signed) when it fills. It closes first. Null = nothing to do. */
function fillOf(size: bigint, o: Ord): Fill | null {
  const reduces = size !== 0n && size > 0n !== o.buy;
  if (o.reduceOnly && !reduces) return null;
  const held = absOf(size);
  const qty = o.qty === 0n ? held : o.qty;
  const closes = reduces ? minOf(held, qty) : 0n;
  const opens = o.reduceOnly ? 0n : qty - closes;
  if (closes === 0n && opens === 0n) return null;
  return { closes, opens, left: size + (o.buy ? 1n : -1n) * (closes + opens) };
}

/** The fee rate a fill pays in a crash: a limit is a maker, a stop or target a taker. A rebate is never counted on. */
function crashFeeRate(m: Mkt, o: Ord): bigint | null {
  const rate = o.kind === 'limit' ? m.maker : m.taker;
  return rate === null ? null : maxOf(rate, 0n);
}

/** The part of its locked margin an order gives back when `filled` of it executes. Rounded down. */
function releaseOf(o: Ord, filled: bigint): bigint {
  if (o.locked === null || o.locked <= 0n) return 0n;
  return o.qty === 0n ? o.locked : divFloor(o.locked * minOf(filled, o.qty), o.qty);
}

const byTau = (x: Event, y: Event): number => {
  const l = x.a * y.b;
  const r = y.a * x.b;
  return l < r ? -1 : l > r ? 1 : text(x.symbol, y.symbol) || text(x.id, y.id);
};

/**
 * Walks one pool from tau = 0 to 1.
 *
 * Between two fills every price is linear in tau, so equity is linear and maintenance is a sum of convex
 * piecewise-linear functions: equity - maintenance is concave, and its minimum on a segment is at an end.
 * Checking both ends of every segment therefore cannot miss a liquidation in between.
 */
function walkPool(
  start: bigint,
  members: readonly Member[],
  events: readonly Event[],
  shock: Shock,
  iso: boolean,
  /**
   * Set for an isolated position that cannot be judged itself: only its sizes are followed, for what its orders pull
   * from the shared pool. Sizes are enough: an order that closes at a gain fires while the price moves in the
   * position's favour, so it cannot have been liquidated on the way there, and one that adds opens in full either way.
   */
  blindWhy: string | null = null,
): Walk {
  const bySymbol = new Map(members.map((m) => [m.symbol, m] as const));
  const holdAtStart = members.reduce((sum, m) => sum + holdOf(m.mkt, m.s0, m.mark, m.lev), 0n);
  const dead = new Set<string>();
  const drains: Event[] = [];
  // Everything fills did, measured against the starting marks. Each fill, and each open position below, is floored on
  // its own (towards minus infinity), so a loss never rounds in the account's favour.
  let cash = 0n;
  let released = 0n;
  let ownReleased = 0n;
  let deadInMove = false;
  let draftFilled = false;
  let blind = blindWhy;
  const release = (amount: bigint, own: boolean): void => {
    if (own) ownReleased += amount;
    else released += amount;
  };

  const isOpen = (): boolean => members.some((m) => m.left !== 0n);
  const equityAt = (a: bigint, b: bigint): bigint => {
    let sum = start + cash;
    for (const m of members) sum += divFloor(m.left * (m.to - m.mark) * a, SCALE * b);
    return sum;
  };
  const maintenanceAt = (a: bigint, b: bigint): bigint => {
    let sum = 0n;
    for (const m of members) {
      if (m.left === 0n) continue;
      sum += mmOf(m.mkt.tiers!, mulCeil(absOf(m.left), m.mark + divCeil((m.to - m.mark) * a, b)));
    }
    return sum;
  };
  const check = (a: bigint, b: bigint): void => {
    if (blind !== null || !isOpen() || equityAt(a, b) > maintenanceAt(a, b)) return;
    for (const m of members) {
      if (m.left !== 0n) dead.add(m.symbol);
      m.left = 0n;
    }
    deadInMove = true;
  };

  check(0n, 1n);
  for (const e of [...events].sort(byTau)) {
    if (deadInMove && !iso) break;
    check(e.a, e.b);
    if (deadInMove && !iso) break;
    if (e.order === null) {
      if (e.drain === null) return unknownWalk(`${e.symbol}: the fee of an order that fills in the crash is unknown.`);
      cash -= e.drain;
      release(e.release, e.own);
      check(e.a, e.b);
      continue;
    }
    const o = e.order;
    const m = bySymbol.get(e.symbol)!;
    if (o.afterDraft && !draftFilled) continue;
    const fill = fillOf(m.left, o);
    if (fill === null) continue;
    const { closes, opens, left } = fill;
    const held = absOf(m.left);
    const filled = closes + opens;
    if (o.own && o.kind === 'limit') draftFilled = true;
    const rate = crashFeeRate(m.mkt, o);
    const feeOn = (size: bigint): bigint => mulCeil(mulCeil(size, o.px), rate ?? 0n);
    if (rate === null) {
      const why = `${e.symbol}: the fee of an order that fills in the crash is unknown.`;
      if (!iso) return unknownWalk(why);
      if (!deadInMove) blind ??= why;
    }

    if (iso) {
      const now = deadInMove ? 0n : start + cash + divFloor(m.left * (o.px - m.mark), SCALE);
      let kept = closes > 0n ? divFloor(now * (held - closes), held) : now;
      let drain: bigint | null = 0n;
      if (opens > 0n) {
        if (m.left === 0n || closes > 0n) m.lev = leverageOf(o, m.lev, m.left === 0n && m.s0 === 0n);
        // CHOICE: a resting order that adds to an isolated position posts its margin from the shared pool.
        const margin = divCeil(mulCeil(opens, o.px), m.lev);
        kept += margin;
        drain = rate === null ? null : margin + feeOn(opens);
      }
      const freed = releaseOf(o, filled);
      if (drain !== 0n || freed > 0n) drains.push({ ...e, order: null, drain, release: freed });
      if (deadInMove) continue; // the position is gone; only what the order does to the shared pool still counts
      // The shared pool has paid margin and fee for the part that opens. Only the closing part is paid from here.
      if (left !== 0n) kept -= feeOn(closes);
      cash = kept - start - divCeil(left * (o.px - m.mark), SCALE); // up, because it is taken off
      m.left = left;
    } else {
      if (m.left === 0n || (opens > 0n && closes > 0n)) m.lev = leverageOf(o, m.lev, m.s0 === 0n && m.left === 0n);
      cash += divFloor((left - m.left) * (m.mark - o.px), SCALE) - feeOn(filled);
      release(releaseOf(o, filled), o.own);
      m.left = left;
    }
    check(e.a, e.b);
  }
  if (blind !== null) return unknownWalk(blind, drains);
  if (!deadInMove) check(1n, 1n);

  const equity = deadInMove ? 0n : equityAt(1n, 1n);
  const maintenance = maintenanceAt(1n, 1n);
  const open = isOpen();
  const holdAtEnd = members.reduce((sum, m) => sum + holdOf(m.mkt, m.left, m.to, m.lev), 0n);
  const floorless = members.some((m) => (m.s0 !== 0n || m.left !== 0n) && m.mkt.floorRate === null);

  let dailyCarry: bigint | null = 0n;
  for (const m of members) {
    if (m.left === 0n) continue; // closed on the way: it pays no funding, so its rate does not matter
    if (m.mkt.funding === null) {
      dailyCarry = null;
      break;
    }
    dailyCarry += carryOf(m.left, m.to, m.mkt.funding);
  }
  const unsure = new Set<string>();
  if (!deadInMove && shock.carry && shock.horizon > 0) {
    if (dailyCarry === null) {
      // One survivor with an unknown rate leaves every trade still open in this pool unsure. A closed one is certain.
      for (const m of members) if (m.left !== 0n) unsure.add(m.symbol);
    } else if (open && equity + dailyCarry * BigInt(shock.horizon) <= maintenance) {
      for (const m of members) if (m.left !== 0n) dead.add(m.symbol);
    }
  }
  return {
    unknown: null,
    dead,
    deadInMove,
    unsureAtHorizon: unsure,
    members: members.length,
    open,
    equity,
    maintenance,
    dailyCarry,
    pnl: equity - start,
    holdDelta: floorless ? null : holdAtEnd - holdAtStart,
    released,
    ownReleased,
    drains,
  };
}

/** What a day of funding brings a position. Longs pay a positive rate. Rounded down. */
function carryOf(size: bigint, price: bigint, hourlyRate: bigint): bigint {
  return divFloor(-(size * price * hourlyRate * 24n), S2);
}

/** Leverage of a position an order opens: the draft's own, else what its locked margin implies, else the position's. */
function leverageOf(o: Ord, current: bigint, fresh: boolean): bigint {
  if (o.lev !== null) return o.lev;
  if (!fresh) return current;
  if (o.locked === null || o.locked <= 0n) return 1n;
  return maxOf(1n, mulCeil(o.qty, o.px) / o.locked);
}

// ───────────────────────────── 7. One account state, looked at from every side ─────────────────────────────

interface TradeView {
  readonly pos: Pos;
  readonly liq: LiqPrice;
  readonly room: bigint | null;
  readonly now: boolean;
  readonly crash: 'survives' | 'liquidated' | 'unknown';
  readonly why: string | null; // set when something about this trade is unknown
}

interface CashView {
  readonly value: bigint | null;
  readonly why: string;
}

interface View {
  readonly trades: ReadonlyMap<number, TradeView>;
  cashAt(day: number): CashView;
  crossDeadBy(day: number): boolean;
  /** Is this pool, with everything in it, at or under its maintenance right now? Null = unknown; false when empty. */
  deadNow(key: string): boolean | null;
  /** Per shared pool: everything isolated orders ask of it during the crash, written out so two views can be compared. */
  readonly pulls: ReadonlyMap<string, string>;
}

interface LivePool {
  readonly equity: bigint | null;
  readonly maintenance: bigint;
  readonly why: string;
}

/** Why an open position cannot be worked out at all, or null. */
function blocked(p: Pos): string | null {
  if (p.broken !== null) return p.broken;
  if (p.mkt === null) return `${p.symbol}: no market data for this open position.`;
  if (p.mark === null) return `${p.symbol}: the mark price is unknown.`;
  return null;
}

function livePool(state: State, key: string, members: readonly Pos[]): LivePool {
  let maintenance = 0n;
  for (const p of members) {
    const why = blocked(p) ?? (p.mkt!.tiers === null ? `${p.symbol}: the margin tiers are unknown.` : null);
    if (why !== null) return { equity: null, maintenance: 0n, why };
    maintenance += mmOf(p.mkt!.tiers!, mulCeil(absOf(p.size), p.mark!));
  }
  if (key.startsWith('own:')) {
    const equity = members[0]?.isoEquity ?? null;
    return { equity, maintenance, why: equity === null ? `The equity of ${key} is unknown.` : '' };
  }
  const pool = state.pools.get(key) ?? { eq: null, why: `The equity of ${key} is unknown.` };
  return { equity: pool.eq, maintenance, why: pool.why };
}

function viewOf(model: Model, state: State, shock: Shock | null): View {
  const groups = new Map<string, Pos[]>();
  for (const p of state.positions) {
    if (!isHeld(p)) continue;
    const group = groups.get(p.key);
    if (group) group.push(p);
    else groups.set(p.key, [p]);
  }
  const live = new Map<string, LivePool>();
  for (const [key, members] of groups) live.set(key, livePool(state, key, members));

  // An `unknown:` pool is a cross position without market data: it may well be the pool that pays.
  const paysBills = (key: string): boolean => key === CASH_POOL || key.startsWith('unknown:');

  const walks = new Map<string, Walk>();
  const pulls = shock === null ? new Map<string, string>() : walkAll(model, state, shock, groups, live, walks);

  const trades = new Map<number, TradeView>();
  for (const p of state.positions) {
    if (p.index < 0) continue;
    if (!isHeld(p)) {
      trades.set(p.index, { pos: p, liq: { is: 'none' }, room: null, now: false, crash: 'survives', why: null });
      continue;
    }
    const pool = live.get(p.key)!;
    const out = singleMarketLiqPrice({
      size: p.size,
      mark: p.mark,
      tiers: p.mkt?.tiers ?? null,
      tickSize: p.mkt?.tick ?? 1n,
      poolEquity: p.mkt === null || p.mkt.tick === null ? null : pool.equity,
      poolMaintenance: pool.maintenance,
    });
    let why = out.liq.is === 'unknown' ? pool.why || `${p.symbol}: its liquidation price is unknown.` : null;
    let crash: TradeView['crash'] = 'survives';
    const walk = walks.get(p.key);
    if (walk) {
      if (walk.unknown !== null) {
        crash = 'unknown';
        why ??= walk.unknown;
      } else if (walk.dead.has(p.symbol)) crash = 'liquidated';
      else if (walk.unsureAtHorizon.has(p.symbol)) {
        crash = 'unknown';
        why ??= `${p.key}: a funding rate is unknown.`;
      }
    }
    trades.set(p.index, { pos: p, liq: out.liq, room: out.room, now: out.liquidatedNow, crash, why });
  }

  const deadLive = (key: string): boolean => {
    const pool = live.get(key);
    return pool !== undefined && pool.equity !== null && pool.equity <= pool.maintenance;
  };
  const deadByFunding = (w: Walk, day: number): boolean =>
    shock !== null &&
    shock.carry &&
    day > 0 &&
    w.dailyCarry !== null &&
    w.equity + w.dailyCarry * BigInt(day) <= w.maintenance;

  // With no crash: one day of funding on the cross positions in the cash pool. Income is never counted on.
  let liveCarry: { readonly daily: bigint | null; readonly why: string } | null = null;
  const carryNow = (): { readonly daily: bigint | null; readonly why: string } => {
    if (liveCarry !== null) return liveCarry;
    if (model.modeWhy !== null) {
      // Any open cross position may pay its funding out of the same collateral, in a way that cannot be modelled here.
      const cross = [...groups.keys()].some((key) => !key.startsWith('own:'));
      return (liveCarry = cross ? { daily: null, why: model.modeWhy } : { daily: 0n, why: '' });
    }
    let daily = 0n;
    for (const [key, members] of groups) {
      if (!paysBills(key)) continue;
      for (const p of members) {
        const why = blocked(p) ?? (p.mkt!.funding === null ? `${p.symbol}: the funding rate is unknown.` : null);
        if (why !== null) return (liveCarry = { daily: null, why });
        daily += carryOf(p.size, p.mark!, p.mkt!.funding!);
      }
    }
    return (liveCarry = { daily: minOf(daily, 0n), why: '' });
  };
  const cashPoolDeadBy = (day: number): boolean => {
    if (deadLive(CASH_POOL)) return true;
    if (day <= 0) return false;
    const pool = live.get(CASH_POOL);
    const { daily } = carryNow();
    return daily !== null && pool !== undefined && pool.equity !== null && pool.equity + daily * BigInt(day) <= pool.maintenance;
  };

  return {
    trades,
    pulls,
    deadNow(key) {
      const pool = live.get(key);
      return pool === undefined ? false : pool.equity === null ? null : pool.equity <= pool.maintenance;
    },
    crossDeadBy(day) {
      if (shock === null) return cashPoolDeadBy(day) || [...groups.keys()].some((k) => k.startsWith('shared:') && deadLive(k));
      for (const [key, w] of walks) {
        if (!key.startsWith('shared:') || w.unknown !== null) continue;
        if (w.deadInMove || (w.open && deadByFunding(w, day))) return true;
      }
      return false;
    },
    cashAt(day) {
      if (shock === null) {
        // Liquidation leaves no trading cash, even without a withdrawal quote.
        if (cashPoolDeadBy(day)) return { value: 0n, why: '' };
        const today: CashView =
          state.rawCash === null ? { value: null, why: state.cashWhy } : { value: cashOut(state, state.rawCash), why: '' };
        if (day <= 0) return today;
        const { daily, why } = carryNow();
        if (daily === null) return { value: null, why };
        return today.value === null ? today : { value: maxOf(0n, today.value + daily * BigInt(day)), why: '' };
      }
      // The same here: a pool that is gone pays nothing, whether or not its cash was known.
      let total = state.rawCash ?? 0n; // only used below when it is known
      let why: string | null = null;
      for (const [key, w] of walks) {
        if (!paysBills(key)) continue;
        if (w.unknown !== null) {
          why ??= w.unknown;
          continue;
        }
        if (w.deadInMove) return { value: 0n, why: '' };
        let carry = 0n;
        if (w.members > 0) {
          if (shock.carry && day > 0) {
            if (w.dailyCarry === null) {
              why ??= `${key}: a funding rate is unknown.`;
              continue;
            }
            carry = w.dailyCarry * BigInt(day);
          }
          if (w.equity + carry <= w.maintenance) return { value: 0n, why: '' };
        }
        if (w.holdDelta === null) {
          why ??= `${key}: the share of a cross position that must stay in is unknown.`;
          continue;
        }
        // An order that filled no longer locks margin of its own; never more is freed than was locked.
        total += w.pnl + carry - w.holdDelta + minOf(w.released, model.baseOrderHold) + w.ownReleased;
      }
      if (state.rawCash === null) return { value: null, why: state.cashWhy };
      return why === null ? { value: cashOut(state, total), why: '' } : { value: null, why };
    },
  };
}

const badPrice = (symbol: string): string => `${symbol}: its price in the scenario cannot be read.`;

function walkAll(
  model: Model,
  state: State,
  shock: Shock,
  groups: ReadonlyMap<string, readonly Pos[]>,
  live: ReadonlyMap<string, LivePool>,
  walks: Map<string, Walk>,
): ReadonlyMap<string, string> {
  const target = (symbol: string, mark: bigint): bigint => shock.prices.get(symbol) ?? mark;
  const drains = new Map<string, Event[]>();
  const spoiled = new Map<string, string>();
  const addDrains = (key: string, events: readonly Event[]): void => {
    if (events.length > 0) drains.set(key, [...(drains.get(key) ?? []), ...events]);
  };
  const addsOnPath = (events: readonly Event[]): Event[] =>
    events.filter((e) => e.order!.kind === 'limit' && !e.order!.reduceOnly);

  // Isolated pools first: an order that adds to one pulls margin out of the shared pool at that same moment.
  const isoRuns: { key: string; pos: Pos }[] = [];
  for (const [key, members] of groups) if (key.startsWith('own:')) isoRuns.push({ key, pos: members[0]! });
  for (const o of state.orders) {
    if (!o.iso || state.positions.some((p) => p.symbol === o.symbol && isHeld(p))) continue;
    const mkt = model.markets.get(o.symbol)!;
    isoRuns.push({
      key: 'own:draft',
      pos: {
        index: -1,
        symbol: o.symbol,
        mkt,
        long: o.buy,
        size: 0n,
        broken: null,
        mark: mkt.mark,
        iso: true,
        lev: o.lev!,
        isoEquity: 0n,
        key: 'own:draft',
        said: null,
      },
    });
  }
  for (const { key, pos } of isoRuns) {
    const mkt = pos.mkt;
    const pays = mkt === null ? null : sharedKey(model.mode, mkt);
    const own = state.orders.filter((o) => o.symbol === pos.symbol);
    const lost = blocked(pos) ?? (shock.unreadable.has(pos.symbol) ? badPrice(pos.symbol) : null);
    if (lost !== null || mkt === null || pos.mark === null) {
      walks.set(key, unknownWalk(lost ?? ''));
      const moves = shock.prices.has(pos.symbol) || shock.unreadable.has(pos.symbol);
      if (moves && own.some((o) => o.kind === 'limit' && !o.reduceOnly)) {
        for (const k of pays === null ? model.shared : [pays]) spoiled.set(k, lost ?? '');
      }
      continue;
    }
    const events = eventsOn(pos.symbol, pos.mark, target(pos.symbol, pos.mark), own);
    const member: Member = {
      symbol: pos.symbol,
      mkt,
      mark: pos.mark,
      to: target(pos.symbol, pos.mark),
      s0: pos.size,
      left: pos.size,
      lev: pos.lev,
    };
    const unjudged = mkt.tiers === null || pos.isoEquity === null;
    const why = unjudged ? `${pos.symbol}: the margin tiers or the isolated equity are unknown.` : null;
    const walk = walkPool(pos.isoEquity ?? 0n, [member], events, shock, true, why);
    walks.set(key, walk);
    addDrains(pays!, walk.drains);
  }

  const pulls = new Map<string, string>();
  for (const key of new Set([...drains.keys(), ...spoiled.keys()])) {
    const lines = (drains.get(key) ?? []).map((e) => [e.symbol, e.id, e.a, e.b, e.drain, e.release].join(' '));
    pulls.set(key, [...lines.sort(), spoiled.get(key) ?? ''].join('\n'));
  }

  const sharedKeys = new Set<string>([...model.shared, ...[...groups.keys()].filter((k) => !k.startsWith('own:'))]);
  for (const key of sharedKeys) {
    const positions = groups.get(key) ?? [];
    const members: Member[] = [];
    const events: Event[] = [...(drains.get(key) ?? [])];
    let unknown: string | null = spoiled.get(key) ?? null;
    for (const p of positions) {
      if (shock.unreadable.has(p.symbol)) unknown ??= badPrice(p.symbol);
      if (blocked(p) !== null || p.mkt === null || p.mark === null || p.mkt.tiers === null) {
        unknown ??= live.get(key)!.why;
        continue;
      }
      const to = target(p.symbol, p.mark);
      members.push({ symbol: p.symbol, mkt: p.mkt, mark: p.mark, to, s0: p.size, left: p.size, lev: p.lev });
      events.push(...eventsOn(p.symbol, p.mark, to, state.orders));
    }
    // CHOICE: a resting order on a market with no open position is taken as cross: its fill adds risk to this pool.
    const loose = new Set(
      state.orders
        .filter((o) => o.kind === 'limit' && !o.reduceOnly && !o.waits && !o.iso)
        .filter((o) => !state.positions.some((p) => p.symbol === o.symbol && isHeld(p)))
        .map((o) => o.symbol),
    );
    for (const symbol of loose) {
      const mkt = model.markets.get(symbol);
      if (!mkt || !mkt.perp || sharedKey(model.mode, mkt) !== key) continue;
      if (shock.unreadable.has(symbol)) unknown ??= badPrice(symbol);
      if (!shock.prices.has(symbol)) continue;
      if (mkt.mark === null) {
        unknown ??= `${symbol}: a resting order may fill, but its mark price is unknown.`;
        continue;
      }
      const to = target(symbol, mkt.mark);
      const own = eventsOn(symbol, mkt.mark, to, state.orders);
      if (addsOnPath(own).length === 0) continue;
      if (mkt.tiers === null) {
        unknown ??= `${symbol}: the margin tiers are unknown.`;
        continue;
      }
      members.push({ symbol, mkt, mark: mkt.mark, to, s0: 0n, left: 0n, lev: 1n });
      events.push(...own);
    }
    if (unknown !== null) {
      walks.set(key, unknownWalk(unknown));
      continue;
    }
    if (members.length === 0 && events.length === 0) continue;
    const pool = state.pools.get(key) ?? { eq: null, why: `The equity of ${key} is unknown.` };
    if (pool.eq === null && members.length > 0) walks.set(key, unknownWalk(pool.why));
    else walks.set(key, walkPool(pool.eq ?? 0n, members, events, shock, false));
  }
  return pulls;
}

// ───────────────────────────── 8. Before against after ─────────────────────────────

interface Verdict {
  readonly applied: Applied;
  readonly trades: readonly TradeImpact[];
  readonly bills: readonly BillImpact[];
  readonly tradesInDanger: readonly TradeImpact[];
  readonly billsInDanger: readonly BillImpact[];
  readonly unknownReasons: readonly string[];
}

function armedStops(state: State, p: Pos): bigint[] {
  if (p.mark === null) return [];
  const long = p.size > 0n;
  return state.orders
    .filter((o) => o.symbol === p.symbol && o.kind === 'stop' && o.reduceOnly && o.reliable && !o.waits && o.buy !== long)
    .filter((o) => (long ? o.px < p.mark! : o.px > p.mark!))
    .map((o) => o.px);
}

/** True when liquidation comes at or before this stop. */
function behind(liq: LiqPrice, long: boolean, stop: bigint): boolean {
  if (liq.is !== 'price') return false;
  const price = parseDec(liq.price);
  return long ? price >= stop : price <= stop;
}

function compareTrade(model: Model, before: TradeView, after: TradeView, touched: boolean): TradeImpact {
  const p = before.pos;
  const long = p.long;
  const reasons: DangerReason[] = [];
  const preExisting: DangerReason[] = [];
  const near = (v: TradeView): boolean => !v.now && v.room !== null && v.room < NEAR_LIQ_THRESHOLD;

  if (before.now) preExisting.push('liquidated_now');
  if (after.now && !before.now) reasons.push('liquidated_now');

  const stops = armedStops(model.base, p);
  if (stops.some((s) => behind(before.liq, long, s))) preExisting.push('stop_invalidated');
  if (before.liq.is !== 'unknown' && stops.some((s) => !behind(before.liq, long, s) && behind(after.liq, long, s))) {
    reasons.push('stop_invalidated');
  }

  if (near(before)) preExisting.push('near_liquidation');
  if (near(after) && (before.room === null || after.room! < before.room)) reasons.push('near_liquidation');

  if (before.crash === 'liquidated') preExisting.push('liquidated_in_crash');
  if (after.crash === 'liquidated' && before.crash !== 'liquidated') reasons.push('liquidated_in_crash');

  if (before.why !== null) preExisting.push('unknown');
  if (after.why !== null && (touched || before.why === null)) reasons.push('unknown');

  return {
    symbol: p.symbol,
    side: long ? 'long' : 'short',
    marginMode: p.iso ? 'isolated' : 'cross',
    poolKey: p.key,
    liqBefore: before.liq,
    liqAfter: after.liq,
    roomBefore: fmt(before.room),
    roomAfter: fmt(after.room),
    reasons,
    preExisting,
    putInDanger: reasons.some((r) => r !== 'unknown'),
    uncertain: after.why !== null,
  };
}

interface BillView {
  readonly available: bigint | null;
  readonly shortfall: bigint | null;
  readonly status: BillStatus;
  readonly why: string;
  /** The least that is missing, whatever the unreadable parts turn out to be. Null when nothing can be said. */
  readonly gap: bigint | null;
}

function billView(outside: bigint | null, cash: CashView, bill: ExposedBill): BillView {
  const { needed, unsure } = bill;
  const unknown = (why: string, gap: bigint | null = null): BillView => ({ available: null, shortfall: null, status: 'unknown', why, gap });
  if (!bill.readable) return unknown(unsure ?? '');
  // Every amount that cannot be read only adds to `needed`: a shortfall is certain, being covered is not.
  const covered = (available: bigint | null): BillView =>
    unsure === null ? { available, shortfall: 0n, status: 'covered', why: '', gap: 0n } : unknown(unsure, 0n);
  if (cash.value === null) {
    // Whatever trading can give is at least zero, so enough cash outside settles it (`needed` includes the reserve).
    return outside !== null && outside >= needed ? covered(null) : unknown(cash.why);
  }
  if (outside === null) {
    return cash.value >= needed ? covered(cash.value) : unknown('The cash outside trading is unknown.');
  }
  const available = outside + cash.value;
  const shortfall = needed - available;
  return shortfall > 0n ? { available, shortfall, status: 'breached', why: '', gap: shortfall } : covered(available);
}

/** The drafted position, when the order itself is what liquidates it at once. It is no "other trade". */
function selfDanger(d: Draft, own: OwnPosition | null, before: View, after: View): TradeImpact | null {
  if (own === null || d.mkt === null) return null;
  const dead = own.iso
    ? own.opens &&
      own.isoEquity !== null &&
      d.mkt.tiers !== null &&
      own.isoEquity <= mmOf(d.mkt.tiers, mulCeil(absOf(own.size), own.refMark))
    : after.deadNow(own.key) === true && before.deadNow(own.key) !== true;
  if (!dead) return null;
  const was = own.heldIndex === null ? null : (before.trades.get(own.heldIndex) ?? null);
  return {
    symbol: d.symbol,
    side: own.size > 0n ? 'long' : 'short',
    marginMode: own.iso ? 'isolated' : 'cross',
    poolKey: own.key,
    liqBefore: was === null ? { is: 'none' } : was.liq,
    liqAfter: { is: 'price', price: formatDec(own.refMark) },
    roomBefore: was === null ? null : fmt(was.room),
    roomAfter: '0',
    reasons: ['liquidated_now'],
    preExisting: [],
    putInDanger: true,
    uncertain: false,
  };
}

function judge(model: Model, d: Draft, q: bigint, before: View, shock: Shock | null): Verdict {
  const applied = applyDraft(model, d, q, shock);
  const after = viewOf(model, applied.state, shock);
  const unknown = new Set<string>();
  if (model.modeWhy !== null) unknown.add(model.modeWhy);
  for (const fault of model.faults) unknown.add(fault);
  for (const why of applied.why) unknown.add(why);

  // A smaller isolated position can make a later order on it open where it used to close, and so reach the shared pool.
  const reached = new Set(applied.touched);
  for (const key of new Set([...before.pulls.keys(), ...after.pulls.keys()])) {
    if (before.pulls.get(key) !== after.pulls.get(key)) reached.add(key);
  }

  const trades: TradeImpact[] = [];
  for (const [index, was] of before.trades) {
    if (was.pos.symbol === d.symbol) continue;
    const is = after.trades.get(index)!;
    // A cross position without market data could sit in any shared pool, so any shared change may reach it.
    const touched = reached.has(was.pos.key) || (was.pos.key.startsWith('unknown:') && reached.size > 0);
    const impact = compareTrade(model, was, is, touched);
    if (impact.reasons.includes('unknown')) unknown.add(is.why!);
    trades.push(impact);
  }

  const bills: BillImpact[] = [];
  for (const b of model.bills) {
    if (shock?.crashDayOnly && b.dueDays > shock.horizon) continue;
    const day = shock?.crashDayOnly ? shock.horizon : b.day;
    const was = billView(model.outside, before.cashAt(day), b);
    const is = billView(model.outside, after.cashAt(day), b);
    if (is.status === 'unknown' && (applied.touchesCash || reached.size > 0)) unknown.add(is.why);
    bills.push({
      id: b.id,
      name: b.name,
      amount: b.amount,
      dueDays: b.dueDays,
      cumulativeNeeded: formatDec(b.needed),
      availableBefore: fmt(was.available),
      availableAfter: fmt(is.available),
      shortfallBefore: fmt(was.shortfall),
      shortfallAfter: fmt(is.shortfall),
      statusBefore: was.status,
      statusAfter: is.status,
      // Covered before and short after, or short before and shorter after. An unknown before proves nothing.
      putInDanger: is.status === 'breached' && was.gap !== null && is.gap! > was.gap,
      beforeLiquidation: is.status === 'breached' && !after.crossDeadBy(day),
      uncertain: is.status === 'unknown',
    });
  }
  unknown.delete('');
  const self = selfDanger(d, applied.own, before, after);
  return {
    applied,
    trades,
    bills,
    tradesInDanger: [...trades.filter((t) => t.putInDanger), ...(self === null ? [] : [self])],
    billsInDanger: bills.filter((b) => b.putInDanger),
    unknownReasons: [...unknown],
  };
}

/** Proven: whatever could not be checked beside it cannot make this size safe. */
const isDanger = (v: Verdict): boolean => v.tradesInDanger.length > 0 || v.billsInDanger.length > 0;
const isSafe = (v: Verdict): boolean => !isDanger(v) && v.unknownReasons.length === 0;

// ───────────────────────────── 9. The smallest cut ─────────────────────────────

/** Up to this many steps every size is tried, largest first, so the answer rests on no assumption at all. */
const TRY_EVERY_STEP = 1000n;
const PROBES = 128n;

/**
 * Largest n in [0, total - 1] for which safe(n) holds, where `total` steps are known not to be. n = 0 always holds: no
 * order changes nothing.
 *
 * With no crash the safe sizes are one block: equity is concave in the size, maintenance and hold are convex, and
 * cash is not cut off at zero on the way. Fills inside a crash can break that. So above TRY_EVERY_STEP it probes 128
 * even points, the size that closes an opposite position exactly (`flat`) and the top 16 steps, from the top down, and
 * searches between the first safe one and the unsafe one above it. When the safe sizes are one block this is exact.
 * CHOICE: always done, also when nothing suggests a second block; the answer is then the same as a plain search.
 */
export function largestSafeStep(total: bigint, safe: (n: bigint) => boolean, flat: bigint | null = null): bigint {
  if (total <= 1n) return 0n;
  if (total <= TRY_EVERY_STEP) {
    for (let n = total - 1n; n > 0n; n -= 1n) if (safe(n)) return n;
    return 0n;
  }
  const points = new Set<bigint>();
  for (let k = PROBES; k >= 1n; k -= 1n) points.add(maxOf(1n, (k * (total - 1n)) / PROBES));
  if (flat !== null && flat > 0n && flat < total) points.add(flat);
  for (let n = total - 1n; n >= maxOf(1n, total - 16n); n -= 1n) points.add(n);
  let low = 0n;
  let high = total;
  for (const n of [...points].sort((x, y) => (x < y ? 1 : x > y ? -1 : 0))) {
    if (safe(n)) {
      low = n;
      break;
    }
    high = n;
  }
  while (high - low > 1n) {
    const mid = (low + high) / 2n;
    if (safe(mid)) low = mid;
    else high = mid;
  }
  return low;
}

function smallestCut(model: Model, d: Draft, full: Verdict, before: View, shock: Shock | null): SmallestCutResult {
  const noAnswer = (why: string): SmallestCutResult => ({
    is: 'unknown',
    maxSafeSize: null,
    minCutBase: null,
    minCutQuote: null,
    belowMinOrder: false,
    why,
  });
  if (full.unknownReasons.length > 0) return noAnswer(full.unknownReasons[0]!);
  if (isSafe(full)) {
    return { is: 'none_needed', maxSafeSize: formatDec(d.size), minCutBase: '0', minCutQuote: '0', belowMinOrder: false };
  }
  const lot = d.mkt!.lot!; // a lot size that cannot be read has already made the answer unknown
  const { minNotional } = d.mkt!;
  const steps = d.size / lot;
  const total = d.size % lot === 0n ? steps : steps + 1n;
  const held = model.base.positions.find((p) => p.symbol === d.symbol && p.size !== 0n);
  const flat = held && held.long !== d.long ? absOf(held.size) / lot : null;
  // A smaller order can live where the full one dies at once, and then need something unknown, like a funding rate.
  // Only a size with no known danger is kept here: it might be safe. A known danger beside an unknown is still unsafe.
  const unchecked = new Map<bigint, string>();
  const tryStep = (k: bigint): boolean => {
    const v = judge(model, d, k * lot, before, shock);
    if (!isDanger(v) && v.unknownReasons.length > 0) unchecked.set(k, v.unknownReasons[0]!);
    return isSafe(v);
  };
  const n = largestSafeStep(total, tryStep, flat);
  if (n === 0n && unchecked.size > 0) {
    // "Skip it" would claim that no size is safe. Some size simply could not be checked; the smallest one says why.
    let least: bigint | null = null;
    for (const k of unchecked.keys()) least = least === null ? k : minOf(least, k);
    return noAnswer(unchecked.get(least!)!);
  }
  // The search always tries the step above its answer (or that is the full order, a known danger). If that step could
  // not be checked, a larger size may be safe as well, so `n` is not proven to be the largest.
  const above = unchecked.get(n + 1n);
  if (above !== undefined) return noAnswer(above);
  const maxSafe = n * lot;
  const cut = d.size - maxSafe;
  const pxAtMax = n > 0n ? quoteFor(d, maxSafe).px : null;
  return {
    is: n === 0n ? 'skip_order' : 'cut',
    maxSafeSize: formatDec(maxSafe),
    minCutBase: formatDec(cut),
    minCutQuote: formatDec(mulCeil(cut, full.applied.px!)),
    belowMinOrder: n > 0n && minNotional !== null && pxAtMax !== null && mulFloor(maxSafe, pxAtMax) < minNotional,
  };
}

// ───────────────────────────── 10. The answer ─────────────────────────────

/** Never throws: input that cannot be read is named in `unknownReasons`, and the answer is then never "safe". */
export function assessDraftImpact(
  account: OracleAccount,
  draft: OracleDraft,
  scenario?: CrashScenario | null,
): WhatKillsMeResult {
  try {
    return assess(account, draft, scenario);
  } catch {
    // Not reached by any malformed value, only by input of the wrong shape altogether (a missing list, a missing order).
    const why = UNUSABLE_INPUT;
    return {
      status: 'unknown',
      unknownReasons: [why],
      draftFillPrice: null,
      draftFee: null,
      draftNotional: null,
      withdrawableBefore: null,
      withdrawableAfter: null,
      otherTrades: [],
      bills: [],
      tradesInDanger: [],
      billsInDanger: [],
      smallestCut: { is: 'unknown', maxSafeSize: null, minCutBase: null, minCutQuote: null, belowMinOrder: false, why },
    };
  }
}

export const UNUSABLE_INPUT = 'The account or the order is incomplete, so nothing can be worked out.';

function assess(account: OracleAccount, draft: OracleDraft, scenario: CrashScenario | null | undefined): WhatKillsMeResult {
  const faults: string[] = [];
  const model = buildModel(account, draft, faults);
  const d = readDraft(draft, model.markets, faults);
  const shock = readShock(scenario, faults);
  const before = viewOf(model, model.base, shock);
  const full = judge(model, d, d.size, before, shock);
  const cashAfter = full.applied.state;
  return {
    // A known danger is never hidden behind something else that could not be checked.
    status: isDanger(full) ? 'danger' : full.unknownReasons.length > 0 ? 'unknown' : 'safe',
    unknownReasons: full.unknownReasons,
    draftFillPrice: fmt(full.applied.px),
    draftFee: fmt(full.applied.fee),
    draftNotional: fmt(full.applied.notional),
    withdrawableBefore: fmt(model.cashNow),
    withdrawableAfter: cashAfter.rawCash === null ? null : formatDec(cashOut(cashAfter, cashAfter.rawCash)),
    otherTrades: full.trades,
    bills: full.bills,
    tradesInDanger: full.tradesInDanger,
    billsInDanger: full.billsInDanger,
    smallestCut: smallestCut(model, d, full, before, shock),
  };
}
