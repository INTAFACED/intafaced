/**
 * Real historical co-movement extractor for BEST CUT.
 *
 * Computes real historical joint market moves from aligned daily prices across the account's open coins —
 * never a fixed percent, never floats:
 *   - `worstDayTogether` (`basis: 'worst-day'`, default): the worst single day these coins had together in the
 *     past year from daily OHLC bars (including overnight gaps, matching ONE LINE's `base/worst-day.ts` verbatim
 *     for any single coin, and evaluating the 3 real joint market states — intraday down extreme, intraday up
 *     extreme, and synchronous close move — without ever inventing impossible opposite extremes on hedged books).
 *   - `worstWeekTogether` (`basis: 'worst-week'`): the worst rolling 7-day window these coins had together in
 *     the past year across aligned daily OHLC bars (for REPLAY comparison).
 *   - `ordinaryFall` (`basis: 'ordinary-week'`): the 85th-percentile adverse rolling 7-day close-to-close move
 *     (~1 week in 7, preserved for REPLAY's 3-way comparison).
 *
 * Missing history or too few shared days always returns an honest `unknown`.
 */
import type { MarketDays } from '@intafaced/contracts/trade-market-days-procedures';
import type { DailyPriceBar, PastDailyPrices, VenueDailyCandle } from '../../../base/worst-day.ts';
import type { Dec, MarketId, Time } from '../../../plug.ts';
import { formatDec, parseDec, SCALE, type CrashScenario } from '../../risk/draft-impact.ts';

export type { DailyPriceBar, PastDailyPrices, VenueDailyCandle };

const DAY_MS = 86_400_000;
const TWO_DAYS_MS = 2 * DAY_MS;
const YEAR_MS = 365 * DAY_MS;
const BPS_SCALE = 10_000n;

/** Minimum aligned days over the past year before naming a worst single day (matches ONE LINE `base/worst-day.ts`). */
export const DEFAULT_WORST_DAY_MIN_DAYS = 7;
/** Default rolling window: one calendar week (7 days). */
export const DEFAULT_WINDOW_DAYS = 7;
/** Ordinary-week frequency: 15% of rolling weeks (~once every 6-7 weeks, 85th percentile adverse move). */
export const DEFAULT_ORDINARY_QUANTILE_BPS = 1500;
/** Minimum number of complete aligned rolling weekly windows required before naming an ordinary week's move. */
export const DEFAULT_MIN_WINDOWS = 14;
/** Minimum number of complete aligned rolling weekly windows required before naming the worst week of the year. */
export const DEFAULT_WORST_WEEK_MIN_WINDOWS = 7;

export type FallBasis = 'worst-day' | 'worst-week' | 'ordinary-week';

/** Daily close-only price history for one market, oldest first, exact decimals. */
export interface MarketHistory {
  /** UTC midnight timestamp (ms) of `close[0]`. */
  readonly firstDayMs: Time;
  /** Daily close prices, oldest first. `null` marks a day with no recorded price. */
  readonly close: readonly (Dec | null)[];
}

export interface OpenLegSnapshot {
  readonly symbol: MarketId;
  readonly side: 'long' | 'short';
  readonly size: Dec;
  readonly mark: Dec | null;
}

export interface OrdinaryFallOptions {
  /** Length of each rolling co-movement window in calendar days (default 7). */
  readonly windowDays?: number;
  /** Adverse tail frequency in bps (default 1500 = 15%, i.e., 85th-percentile adverse week). */
  readonly quantileBps?: number;
  /** Minimum aligned windows required (default 14). */
  readonly minWindows?: number;
  /** Optional extra symbols (e.g. markets with waiting orders) to project along the same historical window. */
  readonly extraSymbols?: readonly { readonly symbol: MarketId; readonly mark: Dec | null }[];
}

export interface WorstDayOptions {
  /** Reference timestamp for the 365-day lookback window. When omitted, uses the latest bar timestamp across legs. */
  readonly now?: Time;
  /** Minimum aligned days required over the past year (default 7, matching ONE LINE). */
  readonly minDays?: number;
  /** Optional extra symbols (e.g. markets with waiting orders) to project on the exact same winning day & state. */
  readonly extraSymbols?: readonly { readonly symbol: MarketId; readonly mark: Dec | null }[];
}

export interface WorstWeekOptions {
  /** Reference timestamp for the 365-day lookback window. When omitted, uses the latest bar timestamp across legs. */
  readonly now?: Time;
  /** Rolling window length in calendar days (default 7). */
  readonly windowDays?: number;
  /** Adverse tail rank in bps (default 0 = single worst week in the past year). */
  readonly quantileBps?: number;
  /** Minimum aligned windows required (default 7). */
  readonly minWindows?: number;
  /** Optional extra symbols to project on the exact same winning window & state. */
  readonly extraSymbols?: readonly { readonly symbol: MarketId; readonly mark: Dec | null }[];
}

export interface HistoricalMoveSources {
  readonly dailyBars?: Readonly<Record<MarketId, readonly DailyPriceBar[]>> | null;
  readonly marketDays?: Readonly<Record<MarketId, MarketDays>> | null;
  readonly history?: Readonly<Record<MarketId, MarketHistory>> | null;
}

export interface HistoricalMoveOptions {
  readonly basis?: FallBasis;
  readonly now?: Time;
  readonly minDays?: number;
  readonly windowDays?: number;
  readonly quantileBps?: number;
  readonly minWindows?: number;
  readonly extraSymbols?: readonly { readonly symbol: MarketId; readonly mark: Dec | null }[];
}

export type OrdinaryFallDirection = 'drop' | 'rise' | 'move';

export type OrdinaryFallResult =
  | { readonly status: 'none' }
  | { readonly status: 'calm'; readonly totalWindows: number; readonly basis?: FallBasis }
  | { readonly status: 'unknown'; readonly reason: string }
  | {
      readonly status: 'fall';
      readonly basis: FallBasis;
      readonly scenario: CrashScenario;
      /** Exact notional-weighted adverse portfolio move share (e.g. "0.1" for 10%). */
      readonly headlineMove: Dec;
      readonly direction: OrdinaryFallDirection;
      /** Exact per-symbol move share `(shocked - mark) / mark` for every open symbol. */
      readonly moves: Readonly<Record<MarketId, Dec>>;
      /** How many historical days/windows were at least this bad out of `totalWindows`. */
      readonly worseWeeks: number;
      readonly totalWindows: number;
      readonly windowStartMs: Time;
      readonly windowEndMs: Time;
    };

function divFloor(a: bigint, b: bigint): bigint {
  if (a >= 0n) return a / b;
  return -((-a + b - 1n) / b);
}

function divCeil(a: bigint, b: bigint): bigint {
  if (a >= 0n) return (a + b - 1n) / b;
  return a / b;
}

const splitList = (text: string): readonly string[] => (text === '' ? [] : text.split(' '));

/** Parse compact `PastDailyPrices` (`market.pastPrices("SYMBOL 1d")`) into exact `DailyPriceBar[]`. */
export function barsFromPastPrices(past: PastDailyPrices): readonly DailyPriceBar[] {
  const from = Date.parse(past.from);
  if (!Number.isFinite(from)) return [];
  const at = splitList(past.at);
  const open = splitList(past.open);
  const high = splitList(past.high);
  const low = splitList(past.low);
  const close = splitList(past.close);
  if (open.length !== at.length || high.length !== at.length || low.length !== at.length || close.length !== at.length) {
    return [];
  }
  const bars: DailyPriceBar[] = [];
  for (let i = 0; i < at.length; i += 1) {
    const step = Number(at[i]);
    if (!Number.isFinite(step)) continue;
    bars.push({
      t: from + step * DAY_MS,
      open: open[i]!,
      high: high[i]!,
      low: low[i]!,
      close: close[i]!,
    });
  }
  return bars;
}

/** Parse raw `VenueDailyCandle[]` (`1d`) into exact `DailyPriceBar[]`. */
export function barsFromVenueCandles(candles: readonly VenueDailyCandle[]): readonly DailyPriceBar[] {
  const bars: DailyPriceBar[] = [];
  for (const c of candles) {
    const t = Date.parse(c.openAt);
    if (!Number.isFinite(t)) continue;
    bars.push({
      t,
      open: c.openPrice,
      high: c.highPrice,
      low: c.lowPrice,
      close: c.closePrice,
    });
  }
  return bars;
}

/** Convert close-only `MarketHistory` into `DailyPriceBar[]` (overnight gap `prev.close -> close` still exact). */
export function barsFromMarketHistory(history: MarketHistory): readonly DailyPriceBar[] {
  if (!Number.isFinite(history.firstDayMs)) return [];
  const bars: DailyPriceBar[] = [];
  for (let i = 0; i < history.close.length; i += 1) {
    const c = history.close[i];
    if (c === null || c === undefined) continue;
    bars.push({
      t: history.firstDayMs + i * DAY_MS,
      open: c,
      high: c,
      low: c,
      close: c,
    });
  }
  return bars;
}

/** Convert `MarketDays` map from `live/markets/pasts.ts` into exact `MarketHistory` records. */
export function historyFromMarketDays(days: Readonly<Record<MarketId, MarketDays>>): Readonly<Record<MarketId, MarketHistory>> {
  const out: Record<MarketId, MarketHistory> = {};
  for (const [symbol, one] of Object.entries(days)) {
    const firstDayMs = Date.parse(one.firstDay);
    if (!Number.isFinite(firstDayMs)) continue;
    out[symbol] = { firstDayMs, close: one.close };
  }
  return out;
}

/** Convert `MarketDays` map into close-only `DailyPriceBar[]` fallback when 1d OHLC `pastPrices` aren't supplied. */
export function barsFromMarketDays(days: Readonly<Record<MarketId, MarketDays>>): Readonly<Record<MarketId, readonly DailyPriceBar[]>> {
  const hist = historyFromMarketDays(days);
  const out: Record<MarketId, readonly DailyPriceBar[]> = {};
  for (const [symbol, one] of Object.entries(hist)) {
    out[symbol] = barsFromMarketHistory(one);
  }
  return out;
}

/** Convert OHLC `DailyPriceBar[]` map into close-only `MarketHistory` (used when comparing `ordinary-week` on OHLC bars). */
export function historyFromDailyBars(
  barsBySymbol: Readonly<Record<MarketId, readonly DailyPriceBar[]>>,
): Readonly<Record<MarketId, MarketHistory>> {
  const out: Record<MarketId, MarketHistory> = {};
  for (const [symbol, bars] of Object.entries(barsBySymbol)) {
    const byDay = new Map<number, Dec>();
    let minDay = Number.POSITIVE_INFINITY;
    let maxDay = Number.NEGATIVE_INFINITY;
    for (const bar of bars) {
      if (!Number.isFinite(bar.t)) continue;
      const c = parseDec(bar.close);
      if (c === null || c <= 0n) continue;
      const d = Math.floor(bar.t / DAY_MS);
      byDay.set(d, bar.close);
      if (d < minDay) minDay = d;
      if (d > maxDay) maxDay = d;
    }
    if (!Number.isFinite(minDay) || !Number.isFinite(maxDay)) continue;
    const close: (Dec | null)[] = [];
    for (let d = minDay; d <= maxDay; d += 1) {
      close.push(byDay.get(d) ?? null);
    }
    out[symbol] = { firstDayMs: minDay * DAY_MS, close };
  }
  return out;
}

// ---------------------------------------------------------------- shared OHLC bar preparation

type JointState = 'down' | 'up' | 'close';

interface PreparedBar {
  readonly t: Time;
  readonly day: number;
  readonly open: bigint;
  readonly high: bigint;
  readonly low: bigint;
  readonly close: bigint;
  readonly refDown: bigint;
  readonly refUp: bigint;
  readonly refClose: bigint;
}

function prepareSymbolBars(raw: readonly DailyPriceBar[] | undefined, cutoff: Time, upper: Time): ReadonlyMap<number, PreparedBar> | null {
  if (!raw || raw.length === 0) return null;
  const valid: { t: Time; day: number; open: bigint; high: bigint; low: bigint; close: bigint }[] = [];
  for (const bar of raw) {
    if (!Number.isFinite(bar.t) || bar.t < cutoff || bar.t > upper) continue;
    const open = parseDec(bar.open);
    const high = parseDec(bar.high);
    const low = parseDec(bar.low);
    const close = parseDec(bar.close);
    if (open === null || open <= 0n || high === null || high <= 0n || low === null || low <= 0n || close === null || close <= 0n) {
      continue;
    }
    if (high < low) continue;
    valid.push({ t: bar.t, day: Math.floor(bar.t / DAY_MS), open, high, low, close });
  }
  if (valid.length === 0) return null;
  valid.sort((a, b) => a.t - b.t);

  // Deduplicate same UTC day by keeping the chronologically latest bar for that day.
  const deduped: typeof valid = [];
  for (const bar of valid) {
    if (deduped.length > 0 && deduped[deduped.length - 1]!.day === bar.day) {
      deduped[deduped.length - 1] = bar;
    } else {
      deduped.push(bar);
    }
  }

  const byDay = new Map<number, PreparedBar>();
  for (let i = 0; i < deduped.length; i += 1) {
    const bar = deduped[i]!;
    const prev = i > 0 ? deduped[i - 1]! : null;
    const consecutive = prev !== null && bar.t - prev.t > 0 && bar.t - prev.t <= TWO_DAYS_MS;
    const refDown = consecutive && prev.close > bar.open ? prev.close : bar.open;
    const refUp = consecutive && prev.close < bar.open ? prev.close : bar.open;
    const refClose = consecutive ? prev.close : bar.open;
    byDay.set(bar.day, { ...bar, refDown, refUp, refClose });
  }
  return byDay;
}

function shockedPriceFor(mark: bigint, target: bigint, ref: bigint): bigint {
  return target <= ref ? divFloor(mark * target, ref) : divCeil(mark * target, ref);
}

function resolveUpperTime(
  active: readonly OpenLegSnapshot[],
  barsBySymbol: Readonly<Record<MarketId, readonly DailyPriceBar[]>>,
  explicitNow: Time | undefined,
): Time | null {
  if (explicitNow !== undefined && Number.isFinite(explicitNow)) return explicitNow;
  let maxT = Number.NEGATIVE_INFINITY;
  for (const leg of active) {
    const bars = barsBySymbol[leg.symbol];
    if (!bars) continue;
    for (const bar of bars) {
      if (Number.isFinite(bar.t) && bar.t > maxT) maxT = bar.t;
    }
  }
  return Number.isFinite(maxT) ? maxT : null;
}

// ---------------------------------------------------------------- worstDayTogether (primary v2 measure)

interface ParsedBarLeg {
  readonly symbol: MarketId;
  readonly side: 'long' | 'short';
  readonly signedSize: bigint;
  readonly absSize: bigint;
  readonly mark: bigint;
  readonly bars: ReadonlyMap<number, PreparedBar>;
}

/**
 * Exact worst single day these open coins had together over the past year (`basis: 'worst-day'`).
 *
 * Uses the EXACT same 365-day OHLC + overnight-gap rule as ONE LINE (`base/worst-day.ts`):
 *   - For any single long coin: 100% identical to `worstDayFromBars(bars, now).down`.
 *   - For any single short coin: 100% identical to `worstDayFromBars(bars, now).up`.
 *   - For multiple coins together: evaluates the 3 real joint market states on every aligned day
 *     (all coins down `refDown->low`, all coins up `refUp->high`, synchronous `refClose->close`)
 *     so correlated drawdowns and hedged decouplings are both captured honestly without ever
 *     inventing an impossible simultaneous low-on-A + high-on-B.
 */
export function worstDayTogether(
  legs: readonly OpenLegSnapshot[],
  barsBySymbol: Readonly<Record<MarketId, readonly DailyPriceBar[]>> | null | undefined,
  options: WorstDayOptions = {},
): OrdinaryFallResult {
  const active = legs.filter((l) => {
    const sz = parseDec(l.size);
    return sz !== null && sz > 0n;
  });
  if (active.length === 0) return { status: 'none' };

  if (!barsBySymbol) {
    return { status: 'unknown', reason: 'Past market prices aren’t loaded yet.' };
  }

  const minDays = Math.max(1, Math.trunc(options.minDays ?? DEFAULT_WORST_DAY_MIN_DAYS));
  const upper = resolveUpperTime(active, barsBySymbol, options.now);
  if (upper === null) {
    return { status: 'unknown', reason: 'Past market prices aren’t loaded yet.' };
  }
  const cutoff = upper - YEAR_MS;

  const parsed: ParsedBarLeg[] = [];
  for (const leg of active) {
    const sz = parseDec(leg.size);
    const mark = parseDec(leg.mark);
    if (sz === null || sz <= 0n || mark === null || mark <= 0n) {
      return { status: 'unknown', reason: `Live mark price is missing for ${leg.symbol}.` };
    }
    const prepared = prepareSymbolBars(barsBySymbol[leg.symbol], cutoff, upper);
    if (!prepared || prepared.size < minDays) {
      return { status: 'unknown', reason: `Not enough past prices for ${leg.symbol} to measure its worst day this year.` };
    }
    parsed.push({
      symbol: leg.symbol,
      side: leg.side,
      signedSize: leg.side === 'long' ? sz : -sz,
      absSize: sz,
      mark,
      bars: prepared,
    });
  }

  // Intersect UTC day indices across all active open legs.
  const firstDays = [...parsed[0]!.bars.keys()].sort((a, b) => a - b);
  const alignedDays: number[] = [];
  for (const d of firstDays) {
    let allPresent = true;
    for (let i = 1; i < parsed.length; i += 1) {
      if (!parsed[i]!.bars.has(d)) {
        allPresent = false;
        break;
      }
    }
    if (allPresent) alignedDays.push(d);
  }

  if (alignedDays.length < minDays) {
    return { status: 'unknown', reason: 'Not enough shared price history across your open trades.' };
  }

  let bestDay = -1;
  let bestState: JointState = 'down';
  let bestLoss = 0n;
  let bestShocked: Map<MarketId, bigint> | null = null;

  const states: readonly JointState[] = ['down', 'up', 'close'];

  for (const day of alignedDays) {
    for (const state of states) {
      let loss = 0n;
      const shockedBySymbol = new Map<MarketId, bigint>();
      for (const leg of parsed) {
        const bar = leg.bars.get(day)!;
        const shocked =
          state === 'down'
            ? shockedPriceFor(leg.mark, bar.low, bar.refDown)
            : state === 'up'
              ? shockedPriceFor(leg.mark, bar.high, bar.refUp)
              : shockedPriceFor(leg.mark, bar.close, bar.refClose);
        shockedBySymbol.set(leg.symbol, shocked);
        loss -= divFloor(leg.signedSize * (shocked - leg.mark), SCALE);
      }
      if (loss > bestLoss) {
        bestLoss = loss;
        bestDay = day;
        bestState = state;
        bestShocked = shockedBySymbol;
      }
    }
  }

  if (bestShocked === null || bestLoss <= 0n) {
    return { status: 'calm', totalWindows: alignedDays.length, basis: 'worst-day' };
  }

  const prices: Record<MarketId, Dec> = {};
  const moves: Record<MarketId, Dec> = {};
  let totalNotional = 0n;
  let allDropped = true;
  let anyDropped = false;
  let allRose = true;
  let anyRose = false;

  for (const leg of parsed) {
    const shocked = bestShocked.get(leg.symbol)!;
    prices[leg.symbol] = formatDec(shocked);
    moves[leg.symbol] = formatDec(divFloor((shocked - leg.mark) * SCALE, leg.mark));
    totalNotional += divCeil(leg.absSize * leg.mark, SCALE);
    if (shocked < leg.mark) {
      anyDropped = true;
      allRose = false;
    } else if (shocked > leg.mark) {
      anyRose = true;
      allDropped = false;
    }
  }

  // Project any extra symbols (e.g. resting waiting entry orders) on the exact same winning day & state.
  for (const extra of options.extraSymbols ?? []) {
    if (extra.symbol in prices) continue;
    const mark = parseDec(extra.mark);
    if (mark === null || mark <= 0n) continue;
    const prepared = prepareSymbolBars(barsBySymbol[extra.symbol], cutoff, upper);
    const bar = prepared?.get(bestDay);
    if (!bar) continue;
    const shocked =
      bestState === 'down'
        ? shockedPriceFor(mark, bar.low, bar.refDown)
        : bestState === 'up'
          ? shockedPriceFor(mark, bar.high, bar.refUp)
          : shockedPriceFor(mark, bar.close, bar.refClose);
    prices[extra.symbol] = formatDec(shocked);
  }

  const direction: OrdinaryFallDirection = allDropped && anyDropped ? 'drop' : allRose && anyRose ? 'rise' : 'move';
  const headlineScaled = totalNotional > 0n ? divCeil(bestLoss * SCALE, totalNotional) : 0n;

  return {
    status: 'fall',
    basis: 'worst-day',
    scenario: {
      prices,
      horizonDays: 0,
      includeCarry: false,
    },
    headlineMove: formatDec(headlineScaled),
    direction,
    moves,
    worseWeeks: 1,
    totalWindows: alignedDays.length,
    windowStartMs: bestDay * DAY_MS,
    windowEndMs: (bestDay + 1) * DAY_MS,
  };
}

// ---------------------------------------------------------------- worstWeekTogether (REPLAY comparison measure)

interface CandidateWeekWindow {
  readonly startDay: number;
  readonly endDay: number;
  readonly state: JointState;
  readonly loss: bigint;
  readonly shockedBySymbol: ReadonlyMap<MarketId, bigint>;
}

/**
 * Exact worst rolling 7-day window these open coins had together over the past year (`basis: 'worst-week'`).
 * Evaluates the 3 real joint market states (window low vs start refDown, window high vs start refUp,
 * and 7-day synchronous close) across every complete aligned rolling week in `[now - 365d, now]`.
 */
export function worstWeekTogether(
  legs: readonly OpenLegSnapshot[],
  barsBySymbol: Readonly<Record<MarketId, readonly DailyPriceBar[]>> | null | undefined,
  options: WorstWeekOptions = {},
): OrdinaryFallResult {
  const active = legs.filter((l) => {
    const sz = parseDec(l.size);
    return sz !== null && sz > 0n;
  });
  if (active.length === 0) return { status: 'none' };

  if (!barsBySymbol) {
    return { status: 'unknown', reason: 'Past market prices aren’t loaded yet.' };
  }

  const windowDays = Math.max(1, Math.trunc(options.windowDays ?? DEFAULT_WINDOW_DAYS));
  const quantileBps = Math.max(0, Math.min(10_000, Math.trunc(options.quantileBps ?? 0)));
  const minWindows = Math.max(1, Math.trunc(options.minWindows ?? DEFAULT_WORST_WEEK_MIN_WINDOWS));
  const upper = resolveUpperTime(active, barsBySymbol, options.now);
  if (upper === null) {
    return { status: 'unknown', reason: 'Past market prices aren’t loaded yet.' };
  }
  const cutoff = upper - YEAR_MS;

  const parsed: ParsedBarLeg[] = [];
  for (const leg of active) {
    const sz = parseDec(leg.size);
    const mark = parseDec(leg.mark);
    if (sz === null || sz <= 0n || mark === null || mark <= 0n) {
      return { status: 'unknown', reason: `Live mark price is missing for ${leg.symbol}.` };
    }
    const prepared = prepareSymbolBars(barsBySymbol[leg.symbol], cutoff, upper);
    if (!prepared || prepared.size <= windowDays) {
      return { status: 'unknown', reason: `Not enough past prices for ${leg.symbol} to measure its worst week this year.` };
    }
    parsed.push({
      symbol: leg.symbol,
      side: leg.side,
      signedSize: leg.side === 'long' ? sz : -sz,
      absSize: sz,
      mark,
      bars: prepared,
    });
  }

  const firstDays = [...parsed[0]!.bars.keys()].sort((a, b) => a - b);
  const windows: CandidateWeekWindow[] = [];
  const states: readonly JointState[] = ['down', 'up', 'close'];

  for (const startDay of firstDays) {
    const endDay = startDay + windowDays;
    let complete = true;
    const legExtremes: {
      readonly leg: ParsedBarLeg;
      readonly refDown: bigint;
      readonly refUp: bigint;
      readonly refClose: bigint;
      readonly minLow: bigint;
      readonly maxHigh: bigint;
      readonly endClose: bigint;
    }[] = [];

    for (const leg of parsed) {
      const startBar = leg.bars.get(startDay);
      const endBar = leg.bars.get(endDay);
      if (!startBar || !endBar) {
        complete = false;
        break;
      }
      let minLow = startBar.low;
      let maxHigh = startBar.high;
      for (let d = startDay; d <= endDay; d += 1) {
        const b = leg.bars.get(d);
        if (!b) continue;
        if (b.low < minLow) minLow = b.low;
        if (b.high > maxHigh) maxHigh = b.high;
      }
      legExtremes.push({
        leg,
        refDown: startBar.refDown,
        refUp: startBar.refUp,
        refClose: startBar.refClose,
        minLow,
        maxHigh,
        endClose: endBar.close,
      });
    }
    if (!complete) continue;

    let bestWinLoss = -1n;
    let bestWinState: JointState = 'down';
    let bestWinShocked: Map<MarketId, bigint> | null = null;
    for (const state of states) {
      let loss = 0n;
      const shockedBySymbol = new Map<MarketId, bigint>();
      for (const e of legExtremes) {
        const shocked =
          state === 'down'
            ? shockedPriceFor(e.leg.mark, e.minLow, e.refDown)
            : state === 'up'
              ? shockedPriceFor(e.leg.mark, e.maxHigh, e.refUp)
              : shockedPriceFor(e.leg.mark, e.endClose, e.refClose);
        shockedBySymbol.set(e.leg.symbol, shocked);
        loss -= divFloor(e.leg.signedSize * (shocked - e.leg.mark), SCALE);
      }
      if (bestWinShocked === null || loss > bestWinLoss) {
        bestWinLoss = loss;
        bestWinState = state;
        bestWinShocked = shockedBySymbol;
      }
    }
    if (bestWinShocked !== null) {
      windows.push({
        startDay,
        endDay,
        state: bestWinState,
        loss: bestWinLoss,
        shockedBySymbol: bestWinShocked,
      });
    }
  }

  if (windows.length < minWindows) {
    return { status: 'unknown', reason: 'Not enough shared price history across your open trades.' };
  }

  windows.sort((a, b) => {
    if (a.loss !== b.loss) return a.loss > b.loss ? -1 : 1;
    return a.startDay - b.startDay;
  });

  const rank = Math.min(windows.length - 1, Math.floor((windows.length * quantileBps) / Number(BPS_SCALE)));
  const chosen = windows[rank]!;
  if (chosen.loss <= 0n) {
    return { status: 'calm', totalWindows: windows.length, basis: 'worst-week' };
  }

  const prices: Record<MarketId, Dec> = {};
  const moves: Record<MarketId, Dec> = {};
  let totalNotional = 0n;
  let allDropped = true;
  let anyDropped = false;
  let allRose = true;
  let anyRose = false;

  for (const leg of parsed) {
    const shocked = chosen.shockedBySymbol.get(leg.symbol)!;
    prices[leg.symbol] = formatDec(shocked);
    moves[leg.symbol] = formatDec(divFloor((shocked - leg.mark) * SCALE, leg.mark));
    totalNotional += divCeil(leg.absSize * leg.mark, SCALE);
    if (shocked < leg.mark) {
      anyDropped = true;
      allRose = false;
    } else if (shocked > leg.mark) {
      anyRose = true;
      allDropped = false;
    }
  }

  for (const extra of options.extraSymbols ?? []) {
    if (extra.symbol in prices) continue;
    const mark = parseDec(extra.mark);
    if (mark === null || mark <= 0n) continue;
    const prepared = prepareSymbolBars(barsBySymbol[extra.symbol], cutoff, upper);
    const startBar = prepared?.get(chosen.startDay);
    const endBar = prepared?.get(chosen.endDay);
    if (!startBar || !endBar || !prepared) continue;
    let minLow = startBar.low;
    let maxHigh = startBar.high;
    for (let d = chosen.startDay; d <= chosen.endDay; d += 1) {
      const b = prepared.get(d);
      if (!b) continue;
      if (b.low < minLow) minLow = b.low;
      if (b.high > maxHigh) maxHigh = b.high;
    }
    const shocked =
      chosen.state === 'down'
        ? shockedPriceFor(mark, minLow, startBar.refDown)
        : chosen.state === 'up'
          ? shockedPriceFor(mark, maxHigh, startBar.refUp)
          : shockedPriceFor(mark, endBar.close, startBar.refClose);
    prices[extra.symbol] = formatDec(shocked);
  }

  const direction: OrdinaryFallDirection = allDropped && anyDropped ? 'drop' : allRose && anyRose ? 'rise' : 'move';
  const headlineScaled = totalNotional > 0n ? divCeil(chosen.loss * SCALE, totalNotional) : 0n;

  return {
    status: 'fall',
    basis: 'worst-week',
    scenario: {
      prices,
      horizonDays: 0,
      includeCarry: false,
    },
    headlineMove: formatDec(headlineScaled),
    direction,
    moves,
    worseWeeks: rank + 1,
    totalWindows: windows.length,
    windowStartMs: chosen.startDay * DAY_MS,
    windowEndMs: chosen.endDay * DAY_MS,
  };
}

// ---------------------------------------------------------------- ordinaryFall (v1 rolling ordinary week, preserved for REPLAY)

interface ParsedLeg {
  readonly symbol: MarketId;
  readonly side: 'long' | 'short';
  readonly signedSize: bigint;
  readonly absSize: bigint;
  readonly mark: bigint;
  readonly firstDay: number;
  readonly closes: readonly (bigint | null)[];
}

interface CandidateWindow {
  readonly startDay: number;
  readonly endDay: number;
  readonly loss: bigint;
  readonly shockedBySymbol: ReadonlyMap<MarketId, bigint>;
}

/**
 * Extract the exact ordinary-week joint co-move scenario for the open legs from aligned daily price histories.
 * Pure, deterministic, exact BigInt arithmetic (zero floats, zero fixed-percent fallbacks).
 */
export function ordinaryFall(
  legs: readonly OpenLegSnapshot[],
  history: Readonly<Record<MarketId, MarketHistory>> | null | undefined,
  options: OrdinaryFallOptions = {},
): OrdinaryFallResult {
  const active = legs.filter((l) => {
    const sz = parseDec(l.size);
    return sz !== null && sz > 0n;
  });
  if (active.length === 0) return { status: 'none' };

  if (!history) {
    return { status: 'unknown', reason: 'Past market prices aren’t loaded yet.' };
  }

  const windowDays = Math.max(1, Math.trunc(options.windowDays ?? DEFAULT_WINDOW_DAYS));
  const quantileBps = Math.max(0, Math.min(10_000, Math.trunc(options.quantileBps ?? DEFAULT_ORDINARY_QUANTILE_BPS)));
  const minWindows = Math.max(1, Math.trunc(options.minWindows ?? DEFAULT_MIN_WINDOWS));

  const parsed: ParsedLeg[] = [];
  let commonFirst = Number.NEGATIVE_INFINITY;
  let commonLast = Number.POSITIVE_INFINITY;

  for (const leg of active) {
    const sz = parseDec(leg.size);
    const mark = parseDec(leg.mark);
    if (sz === null || sz <= 0n || mark === null || mark <= 0n) {
      return { status: 'unknown', reason: `Live mark price is missing for ${leg.symbol}.` };
    }
    const hist = history[leg.symbol];
    if (!hist || !Number.isFinite(hist.firstDayMs) || hist.close.length <= windowDays) {
      return { status: 'unknown', reason: `Not enough past prices for ${leg.symbol} to measure a usual week’s move.` };
    }
    const firstDay = Math.round(hist.firstDayMs / DAY_MS);
    const closes = hist.close.map((c) => {
      const p = parseDec(c);
      return p !== null && p > 0n ? p : null;
    });
    const lastDay = firstDay + closes.length - 1;
    if (firstDay > commonFirst) commonFirst = firstDay;
    if (lastDay < commonLast) commonLast = lastDay;
    parsed.push({
      symbol: leg.symbol,
      side: leg.side,
      signedSize: leg.side === 'long' ? sz : -sz,
      absSize: sz,
      mark,
      firstDay,
      closes,
    });
  }

  if (commonLast - commonFirst < windowDays) {
    return { status: 'unknown', reason: 'Not enough shared price history across your open trades.' };
  }

  const windows: CandidateWindow[] = [];
  for (let startDay = commonFirst; startDay + windowDays <= commonLast; startDay += 1) {
    const endDay = startDay + windowDays;
    let complete = true;
    let loss = 0n;
    const shockedBySymbol = new Map<MarketId, bigint>();

    for (let i = 0; i < parsed.length; i += 1) {
      const p = parsed[i]!;
      const p0 = p.closes[startDay - p.firstDay];
      const p1 = p.closes[endDay - p.firstDay];
      if (p0 === null || p0 === undefined || p1 === null || p1 === undefined) {
        complete = false;
        break;
      }
      // Round conservatively in the direction of the historical move (never understating an adverse move).
      const shocked = p1 <= p0 ? divFloor(p.mark * p1, p0) : divCeil(p.mark * p1, p0);
      shockedBySymbol.set(p.symbol, shocked);
      loss -= divFloor(p.signedSize * (shocked - p.mark), SCALE);
    }

    if (!complete) continue;
    windows.push({ startDay, endDay, loss, shockedBySymbol });
  }

  if (windows.length < minWindows) {
    return { status: 'unknown', reason: 'Not enough shared price history across your open trades.' };
  }

  // Sort worst adverse portfolio move first; deterministic tie-break by earlier day.
  windows.sort((a, b) => {
    if (a.loss !== b.loss) return a.loss > b.loss ? -1 : 1;
    return a.startDay - b.startDay;
  });

  const rank = Math.min(windows.length - 1, Math.floor((windows.length * quantileBps) / Number(BPS_SCALE)));
  const chosen = windows[rank]!;
  if (chosen.loss <= 0n) {
    return { status: 'calm', totalWindows: windows.length, basis: 'ordinary-week' };
  }

  const prices: Record<MarketId, Dec> = {};
  const moves: Record<MarketId, Dec> = {};
  let totalNotional = 0n;
  let allDropped = true;
  let anyDropped = false;
  let allRose = true;
  let anyRose = false;

  for (const p of parsed) {
    const shocked = chosen.shockedBySymbol.get(p.symbol)!;
    prices[p.symbol] = formatDec(shocked);
    const share = divFloor((shocked - p.mark) * SCALE, p.mark);
    moves[p.symbol] = formatDec(share);
    totalNotional += divCeil(p.absSize * p.mark, SCALE);
    if (shocked < p.mark) {
      anyDropped = true;
      allRose = false;
    } else if (shocked > p.mark) {
      anyRose = true;
      allDropped = false;
    }
  }

  // Project any extra symbols (such as resting waiting orders on other markets) over the exact same historical window.
  for (const extra of options.extraSymbols ?? []) {
    if (extra.symbol in prices) continue;
    const mark = parseDec(extra.mark);
    const hist = history[extra.symbol];
    if (mark === null || mark <= 0n || !hist || !Number.isFinite(hist.firstDayMs)) continue;
    const firstDay = Math.round(hist.firstDayMs / DAY_MS);
    const i0 = chosen.startDay - firstDay;
    const i1 = chosen.endDay - firstDay;
    if (i0 < 0 || i1 < 0 || i0 >= hist.close.length || i1 >= hist.close.length) continue;
    const p0 = parseDec(hist.close[i0]);
    const p1 = parseDec(hist.close[i1]);
    if (p0 === null || p0 <= 0n || p1 === null || p1 <= 0n) continue;
    const shocked = p1 <= p0 ? divFloor(mark * p1, p0) : divCeil(mark * p1, p0);
    prices[extra.symbol] = formatDec(shocked);
  }

  const direction: OrdinaryFallDirection = allDropped && anyDropped ? 'drop' : allRose && anyRose ? 'rise' : 'move';
  const headlineScaled = totalNotional > 0n ? divCeil(chosen.loss * SCALE, totalNotional) : 0n;

  return {
    status: 'fall',
    basis: 'ordinary-week',
    scenario: {
      prices,
      horizonDays: 0,
      includeCarry: false,
    },
    headlineMove: formatDec(headlineScaled),
    direction,
    moves,
    worseWeeks: rank + 1,
    totalWindows: windows.length,
    windowStartMs: chosen.startDay * DAY_MS,
    windowEndMs: chosen.endDay * DAY_MS,
  };
}

/**
 * Unified dispatcher across BEST CUT's three historical measures:
 *   - `'worst-day'` (default): worst single day these coins had together in the past year.
 *   - `'worst-week'`: worst 7-day rolling window these coins had together in the past year.
 *   - `'ordinary-week'`: 85th-percentile adverse 7-day rolling window (~1 week in 7).
 */
export function historicalMove(
  legs: readonly OpenLegSnapshot[],
  sources: HistoricalMoveSources,
  options: HistoricalMoveOptions = {},
): OrdinaryFallResult {
  const basis: FallBasis = options.basis ?? 'worst-day';

  if (basis === 'ordinary-week') {
    const history =
      sources.history ??
      (sources.marketDays ? historyFromMarketDays(sources.marketDays) : null) ??
      (sources.dailyBars ? historyFromDailyBars(sources.dailyBars) : null);
    return ordinaryFall(legs, history, {
      ...(options.windowDays !== undefined ? { windowDays: options.windowDays } : {}),
      ...(options.quantileBps !== undefined ? { quantileBps: options.quantileBps } : {}),
      ...(options.minWindows !== undefined ? { minWindows: options.minWindows } : {}),
      ...(options.extraSymbols !== undefined ? { extraSymbols: options.extraSymbols } : {}),
    });
  }

  let dailyBars = sources.dailyBars ?? null;
  if (!dailyBars) {
    if (sources.history) {
      const converted: Record<MarketId, readonly DailyPriceBar[]> = {};
      for (const [sym, h] of Object.entries(sources.history)) converted[sym] = barsFromMarketHistory(h);
      dailyBars = converted;
    } else if (sources.marketDays) {
      dailyBars = barsFromMarketDays(sources.marketDays);
    }
  }

  if (basis === 'worst-week') {
    return worstWeekTogether(legs, dailyBars, {
      ...(options.now !== undefined ? { now: options.now } : {}),
      ...(options.windowDays !== undefined ? { windowDays: options.windowDays } : {}),
      ...(options.quantileBps !== undefined ? { quantileBps: options.quantileBps } : {}),
      ...(options.minWindows !== undefined ? { minWindows: options.minWindows } : {}),
      ...(options.extraSymbols !== undefined ? { extraSymbols: options.extraSymbols } : {}),
    });
  }

  return worstDayTogether(legs, dailyBars, {
    ...(options.now !== undefined ? { now: options.now } : {}),
    ...(options.minDays !== undefined ? { minDays: options.minDays } : {}),
    ...(options.extraSymbols !== undefined ? { extraSymbols: options.extraSymbols } : {}),
  });
}
