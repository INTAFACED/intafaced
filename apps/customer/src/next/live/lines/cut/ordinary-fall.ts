/**
 * Real historical co-movement extractor for BEST CUT.
 *
 * Computes how far a fall goes in ordinary weeks from what the account's open markets actually did together
 * across aligned rolling weekly windows — never a fixed percent, never floats.
 * Missing history or too few shared days returns an honest `unknown`.
 */
import type { MarketDays } from '@intafaced/contracts/trade-market-days-procedures';
import type { Dec, MarketId, Time } from '../../../plug.ts';
import { formatDec, parseDec, SCALE, type CrashScenario } from '../../risk/draft-impact.ts';

const DAY_MS = 86_400_000;
const BPS_SCALE = 10_000n;
/** Default rolling window: one calendar week (7 days). */
export const DEFAULT_WINDOW_DAYS = 7;
/** Ordinary-week frequency: 15% of rolling weeks (~once every 6-7 weeks, 85th percentile adverse move). */
export const DEFAULT_ORDINARY_QUANTILE_BPS = 1500;
/** Minimum number of complete aligned rolling weekly windows required before naming a move. */
export const DEFAULT_MIN_WINDOWS = 14;

/** Daily price history for one market, oldest first, exact decimals. */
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

export type OrdinaryFallDirection = 'drop' | 'rise' | 'move';

export type OrdinaryFallResult =
  | { readonly status: 'none' }
  | { readonly status: 'calm'; readonly totalWindows: number }
  | { readonly status: 'unknown'; readonly reason: string }
  | {
      readonly status: 'fall';
      readonly scenario: CrashScenario;
      /** Exact notional-weighted adverse portfolio move share (e.g. "0.08" for 8%). */
      readonly headlineMove: Dec;
      readonly direction: OrdinaryFallDirection;
      /** Exact per-symbol move share `(shocked - mark) / mark` for every open symbol. */
      readonly moves: Readonly<Record<MarketId, Dec>>;
      /** How many historical windows were at least this bad out of `totalWindows`. */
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
    return { status: 'calm', totalWindows: windows.length };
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
