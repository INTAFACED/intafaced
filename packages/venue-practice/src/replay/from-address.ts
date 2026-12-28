import { abs, add, compare, div, formatAmount, max, min, mul, parseAmount, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import { MarketReaderError } from '@intafaced/market-reader';
import {
  AddressReader,
  AddressReaderError,
  type RealAccount,
  type RealCoin,
  type RealFill,
  type RealFunding,
  type RealList,
  type RealMarginMove,
  type RealMoney,
  type RealPosition,
  type RealRecord,
} from '@intafaced/address-reader';
import type { ReplayAddressFailure, ReplayCandle, ReplayEvent, ReplayMarketCandles, ReplayTradeScope } from '@intafaced/venue-contracts';
import type { RealHistory } from '../engine.js';
import { hourOf, HOUR_MS } from '../account.js';
import { coinOf } from '../coins.js';
import { firstSetting, practiceMarket, symbolOf, type ListedCoin } from '../market.js';
import {
  buildStepsFromCandles,
  downToStep,
  MINUTE_MS,
  TEN_MINUTES_MS,
  type ReplayFundingRate,
  type ReplayInitialPosition,
  type ReplayScenarioInternal,
} from './types.js';
import { bookedNowOf, dexOfCoin, formatDollarShort, marginMovesFromRealMoves, rebuildMarginAtT0, snapshotsAgree } from './equity.js';
import { ordersStandingAt, type OrdersThen } from './orders-then.js';

export type ReplayAddressReads = Pick<AddressReader, 'account' | 'fills' | 'record' | 'role' | 'volume'> &
  Partial<
    Pick<
      AddressReader,
      'positions' | 'states' | 'money' | 'spot' | 'fillsByTime' | 'funding' | 'marginMoves' | 'moves' | 'coins' | 'orders'
    >
  >;

const LEAD_MINUTES = 60;
const DAY_MS = 24 * HOUR_MS;
/** Hyperliquid keeps up to 5,000 1-minute candles (~83.3h). Stay safely inside with lead bars. */
export const CANDLE_REACH_MS = 4_800 * MINUTE_MS;
const MIN_LOSS_USDC = parseAmount('1');
/** Bound upstream requests per candidate window, never drop an open position to fit the cap. */
const MAX_MARKETS = 24;
/** Maximum span of a single targeted 1-minute candidate search window around a portfolio drop (covers all perpDay and perpWeek steps whole). */
const MAX_CANDIDATE_SPAN_MS = 4 * HOUR_MS;
const PAD_MS = 10 * MINUTE_MS;
const MAX_CANDIDATES = 6;
/** Keep up to 12 non-overlapping ranked runner-up windows per scan so verification failures fall back cleanly at zero extra cost. */
const MAX_RANKED_WINDOWS = 12;
/** Bound total uncached 1-minute candle slices fetched once a verified drop is found, so 10-position whales finish in one burst. */
const MAX_REPLAY_CANDLE_CALLS = 14;
/** Small retail accounts keep follow-up slices tight so cold lookups stay under ~180 weight and finish well under 10 seconds. */
const SMALL_ACCOUNT_WORTH = parseAmount('100000');
const SMALL_ACCOUNT_MAX_POSITIONS = 3;
const MAX_SMALL_CANDLE_CALLS = 3;
/** Accounts with at most 2 active listed coins scan their entire active span in 1–2 1-minute candle calls (~101w/coin) for exact results. */
const MAX_EXHAUSTIVE_COINS = 2;
const CANDLE_WAVE_SIZE = 6;
/** Use `fillsByTime` for recent slices (<= 12h) or small retail accounts across candle reach; older active whale spans skip it to avoid truncating at 2,000 fills. */
const RECENT_FILLS_WINDOW_MS = 12 * HOUR_MS;
const COARSE_BAR_MS = 15 * MINUTE_MS;
const PERP_COIN = /^(?:[a-z][a-z0-9]{0,9}:)?[A-Za-z0-9]{1,20}$/;

/** Distinguishes perp markets (main and builder dexes, listed or unlisted) from spot pairs (`@107`, `PURR/USDC`) and prediction markets (`#14881`). */
function isPerpFillCoin(coin: string, listedSet: ReadonlySet<string>): boolean {
  return listedSet.has(coin) || (!AddressReader.isPrediction(coin) && PERP_COIN.test(coin) && !/^0x/i.test(coin));
}

export type Tape = { spec: ListedCoin; bars: Map<number, ReplayCandle>; fills: readonly RealFill[]; current: Amount };
export type CandidateWindow = {
  startMs: number;
  endMs: number;
  loss: Amount;
  primaryCoin: string;
  held: Tape[];
  rankLoss?: Amount;
};
export interface SearchInterval {
  readonly fromMs: number;
  readonly untilMs: number;
  readonly estDrop: Amount;
  readonly reason: string;
  readonly unsearchedMiddle?: { readonly fromMs: number; readonly untilMs: number };
}

export interface TradeScopeBounds {
  readonly tradeCoin: string;
  readonly tradeSymbol: string;
  readonly openedAtMinuteMs: number;
  readonly firstStartMs: number;
  readonly lastStartMs: number;
  readonly searchStartFrom: number;
  readonly searchStartUntil: number;
  readonly windowEndLimit: number;
}

/** What a person calls a market: "TSLA", without the list it comes from ("xyz:TSLA"). For words only, never for a lookup. */
export const nameOf = (coin: string): string => coin.slice(coin.indexOf(':') + 1);

const floorMinute = (ms: number): number => Math.floor(ms / MINUTE_MS) * MINUTE_MS;
const ceilMinute = (ms: number): number => Math.ceil(ms / MINUTE_MS) * MINUTE_MS;

export function shortAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

export function formatUtcMoment(ms: number): string {
  const d = new Date(ms);
  const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()];
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${d.getUTCDate()} ${mon} ${d.getUTCFullYear()}, ${hh}:${mm} UTC`;
}

export function formatReadyUtc(readyAtMs: number, nowMs: number): string {
  const ready = new Date(readyAtMs);
  const now = new Date(nowMs);
  const sameDay =
    ready.getUTCFullYear() === now.getUTCFullYear() && ready.getUTCMonth() === now.getUTCMonth() && ready.getUTCDate() === now.getUTCDate();
  if (!sameDay) return formatUtcMoment(readyAtMs);
  const hh = String(ready.getUTCHours()).padStart(2, '0');
  const mm = String(ready.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm} UTC`;
}

/** Validates and clamps a caller-supplied single-trade scope to available 1-minute candle reach. */
export function resolveTradeScope(args: {
  readonly trade: ReplayTradeScope;
  readonly nowMs: number;
  readonly listedSet?: ReadonlySet<string>;
  readonly minStartMs?: number;
}):
  | { readonly ok: true; readonly bounds: TradeScopeBounds }
  | { readonly ok: false; readonly outcome: Extract<BuiltAddressScenario, { readonly ok: false }> } {
  const { trade, nowMs, listedSet, minStartMs } = args;
  if (!Number.isSafeInteger(trade.openedAt) || !Number.isSafeInteger(trade.closedAt) || trade.closedAt < trade.openedAt) {
    return {
      ok: false,
      outcome: { ok: false, failure: 'no_window', words: 'That trade’s closing time came before its opening time.' },
    };
  }
  if (coinOf(trade.symbol) !== null || trade.symbol.endsWith('-USDC') || trade.symbol.includes('/')) {
    return {
      ok: false,
      outcome: { ok: false, failure: 'no_window', words: 'Ten-minute replay works only for perpetual trades.' },
    };
  }
  const tradeCoin = trade.symbol.endsWith('-PERP') ? trade.symbol.slice(0, -5) : trade.symbol;
  if (listedSet && !listedSet.has(tradeCoin)) {
    return {
      ok: false,
      outcome: { ok: false, failure: 'no_window', words: `One-minute prices for ${nameOf(tradeCoin)} are not available on this exchange.` },
    };
  }
  const maxEndMs = floorMinute(nowMs);
  const reachStartMs = maxEndMs - CANDLE_REACH_MS;
  const firstStartMs = floorMinute(trade.openedAt) + MINUTE_MS;
  const lastStartMs = floorMinute(trade.closedAt);
  if (firstStartMs > lastStartMs) {
    return {
      ok: false,
      outcome: {
        ok: false,
        failure: 'no_window',
        words: `Your ${nameOf(tradeCoin)} trade opened and closed within the same minute, so there is no full minute while it was open to replay.`,
      },
    };
  }
  if (lastStartMs < reachStartMs) {
    return {
      ok: false,
      outcome: {
        ok: false,
        failure: 'too_old',
        words: `Your ${nameOf(tradeCoin)} trade closed more than three days ago, before the available one-minute prices.`,
      },
    };
  }
  const effectiveMinStart = minStartMs !== undefined ? Math.max(reachStartMs, minStartMs) : reachStartMs;
  const searchStartFrom = Math.max(firstStartMs, effectiveMinStart);
  if (searchStartFrom > lastStartMs) {
    return {
      ok: false,
      outcome: {
        ok: false,
        failure: 'no_window',
        words: `Your ${nameOf(tradeCoin)} trade does not overlap with verifiable account history.`,
      },
    };
  }
  const readyAtMs = searchStartFrom + TEN_MINUTES_MS;
  if (readyAtMs > maxEndMs) {
    return {
      ok: false,
      outcome: {
        ok: false,
        failure: 'no_window',
        words: `Your ${nameOf(tradeCoin)} trade needs ten complete minutes from ${formatReadyUtc(searchStartFrom, nowMs)} and will work from ${formatReadyUtc(readyAtMs, nowMs)}.`,
      },
    };
  }
  const searchStartUntil = Math.min(lastStartMs, maxEndMs - TEN_MINUTES_MS);
  const windowEndLimit = Math.min(maxEndMs, searchStartUntil + TEN_MINUTES_MS);
  return {
    ok: true,
    bounds: {
      tradeCoin,
      tradeSymbol: symbolOf(tradeCoin),
      openedAtMinuteMs: floorMinute(trade.openedAt),
      firstStartMs,
      lastStartMs,
      searchStartFrom,
      searchStartUntil,
      windowEndLimit,
    },
  };
}

/** Builds bounded search intervals strictly inside one closed trade, never drifting into the last 4 hours before now. */
export async function buildTradeCandidates(args: {
  readonly bounds: TradeScopeBounds;
  readonly effectiveStartFrom: number;
  readonly record: RealRecord | null;
  readonly fills: readonly RealFill[];
  readonly currentSize: Amount;
  readonly listedSet: ReadonlySet<string>;
  readonly history: RealHistory;
  readonly minLoss: Amount;
  readonly signal?: AbortSignal;
  readonly onProgress?: (phase: string) => void;
}): Promise<{ readonly ok: true; readonly candidates: readonly SearchInterval[] } | { readonly ok: false; readonly cancelled: true }> {
  const { bounds, effectiveStartFrom, record, fills, currentSize, listedSet, history, minLoss, signal, onProgress } = args;
  const { tradeCoin, searchStartUntil, windowEndLimit } = bounds;
  if (windowEndLimit - effectiveStartFrom < TEN_MINUTES_MS || effectiveStartFrom > searchStartUntil) {
    return { ok: true, candidates: [] };
  }
  if (windowEndLimit - effectiveStartFrom <= MAX_CANDIDATE_SPAN_MS) {
    return {
      ok: true,
      candidates: [{ fromMs: effectiveStartFrom, untilMs: windowEndLimit, estDrop: ZERO, reason: `${tradeCoin} trade` }],
    };
  }

  const candidates: SearchInterval[] = [];
  const addInterval = (cand: SearchInterval) => {
    const fromMs = Math.max(effectiveStartFrom, cand.fromMs);
    const untilMs = Math.min(windowEndLimit, cand.untilMs);
    if (untilMs - fromMs < TEN_MINUTES_MS || fromMs > searchStartUntil || candidates.length >= MAX_CANDIDATES) return;
    if (candidates.some((c) => c.fromMs <= fromMs && c.untilMs >= untilMs)) return;
    candidates.push({ ...cand, fromMs, untilMs });
  };

  if (record && (record.futures.length >= 2 || record.points.length >= 2)) {
    for (const drop of rankPortfolioDrops(record, effectiveStartFrom, windowEndLimit)) addInterval(drop);
  }
  const tradeFills = fills.filter((f) => f.coin === tradeCoin);
  for (const loss of rankLosingFills({
    fills: tradeFills,
    listedSet,
    fromMs: effectiveStartFrom,
    maxEndMs: windowEndLimit,
    minLoss,
  })) {
    addInterval(loss);
  }

  if (candidates.length < MAX_CANDIDATES) {
    if (signal?.aborted) return { ok: false, cancelled: true };
    onProgress?.(`Scanning ${tradeCoin} prices during your trade…`);
    let rows: readonly { openMs: number; open: string; high: string; low: string; close: string; volume: string }[] | null = null;
    try {
      rows = await history.candles({
        coin: tradeCoin,
        interval: '15m',
        startMs: effectiveStartFrom,
        endMs: windowEndLimit - 1,
        turn: 'replay',
        ...(signal ? { signal } : {}),
      });
    } catch (err) {
      if (isCancelledError(err, signal)) return { ok: false, cancelled: true };
      rows = null;
    }
    if (signal?.aborted) return { ok: false, cancelled: true };
    if (rows !== null) {
      const bars = new Map<number, ReplayCandle>();
      parseValidCandles(rows, bars);
      const scored: { fromMs: number; untilMs: number; estDrop: Amount }[] = [];
      for (const bar of bars.values()) {
        if (bar.openMs < effectiveStartFrom || bar.openMs > searchStartUntil) continue;
        const firstAfter = tradeFills.find((f) => f.atMs >= bar.openMs);
        const sz = firstAfter ? firstAfter.before : currentSize;
        if (sz === ZERO) continue;
        const worstPx = sz > ZERO ? bar.lowPrice : bar.highPrice;
        const net = mul(sz, sub(worstPx, bar.openPrice), 'half-up');
        const wFrom = Math.max(effectiveStartFrom, bar.openMs - 30 * MINUTE_MS);
        const wTo = Math.min(windowEndLimit, bar.openMs + 45 * MINUTE_MS);
        if (wTo - wFrom >= TEN_MINUTES_MS) scored.push({ fromMs: wFrom, untilMs: wTo, estDrop: net });
      }
      scored.sort((a, b) => (a.estDrop < b.estDrop ? -1 : a.estDrop > b.estDrop ? 1 : b.untilMs - a.untilMs));
      let addedCoarse = 0;
      for (const s of scored) {
        if (addedCoarse >= 2 || candidates.length >= MAX_CANDIDATES) break;
        if (candidates.some((p) => s.fromMs < p.untilMs && s.untilMs > p.fromMs)) continue;
        addInterval({ ...s, reason: `${tradeCoin} dip near ${formatUtcMoment(s.fromMs)}` });
        addedCoarse += 1;
      }
    }
  }

  const closeSliceFrom = Math.max(effectiveStartFrom, windowEndLimit - MAX_CANDIDATE_SPAN_MS);
  addInterval({ fromMs: closeSliceFrom, untilMs: windowEndLimit, estDrop: ZERO, reason: `closing stretch of ${tradeCoin} trade` });
  const openSliceUntil = Math.min(windowEndLimit, effectiveStartFrom + MAX_CANDIDATE_SPAN_MS);
  addInterval({ fromMs: effectiveStartFrom, untilMs: openSliceUntil, estDrop: ZERO, reason: `opening stretch of ${tradeCoin} trade` });

  const totalSpan = windowEndLimit - effectiveStartFrom;
  if (totalSpan > 2 * MAX_CANDIDATE_SPAN_MS && candidates.length < MAX_CANDIDATES) {
    const slots = MAX_CANDIDATES - candidates.length;
    const step = Math.floor((totalSpan - MAX_CANDIDATE_SPAN_MS) / (slots + 1));
    for (let i = 1; i <= slots; i += 1) {
      const fromMs = floorMinute(effectiveStartFrom + i * step);
      const untilMs = Math.min(windowEndLimit, fromMs + MAX_CANDIDATE_SPAN_MS);
      addInterval({ fromMs, untilMs, estDrop: ZERO, reason: `middle of ${tradeCoin} trade` });
    }
  }
  return { ok: true, candidates };
}

const signed = (f: RealFill) => (f.side === 'buy' ? f.size : -f.size);

/**
 * Ranks the steepest drawdown intervals inside `[fromMs, maxEndMs]` directly from the portfolio curve
 * (`record.futures` perp PnL preferred because it excludes deposits/withdrawals; falls back to `record.points`).
 * Zero extra upstream calls.
 */
export function rankPortfolioDrops(record: RealRecord, fromMs: number, maxEndMs: number): readonly SearchInterval[] {
  const series: readonly { readonly atMs: number; readonly made: Amount }[] =
    record.futures.filter((p) => p.atMs <= maxEndMs && p.atMs >= fromMs - 2 * HOUR_MS).length >= 2
      ? record.futures.filter((p) => p.atMs <= maxEndMs && p.atMs >= fromMs - 2 * HOUR_MS)
      : record.points.filter((p) => p.atMs <= maxEndMs && p.atMs >= fromMs - 2 * HOUR_MS);
  if (series.length < 2) return [];

  const raw: {
    fromMs: number;
    untilMs: number;
    estDrop: Amount;
    unsearchedMiddle?: { readonly fromMs: number; readonly untilMs: number };
  }[] = [];
  for (let i = 0; i < series.length - 1; i += 1) {
    const a = series[i];
    if (!a) continue;
    for (const step of [1, 2] as const) {
      const b = series[i + step];
      if (!b) continue;
      const span = b.atMs - a.atMs;
      if (span <= 0 || (step === 2 && span > 2 * HOUR_MS)) continue;
      if (b.atMs <= fromMs) continue;
      const delta = sub(b.made, a.made);
      if (delta > -MIN_LOSS_USDC) continue;
      const clampedStart = Math.max(fromMs, floorMinute(a.atMs) - PAD_MS);
      const paddedEnd = Math.min(maxEndMs, ceilMinute(b.atMs) + PAD_MS);
      const boundedEnd = Math.min(paddedEnd, clampedStart + MAX_CANDIDATE_SPAN_MS);
      const tailStart = Math.max(fromMs, paddedEnd - MAX_CANDIDATE_SPAN_MS);
      const unsearchedMiddle =
        paddedEnd - clampedStart > 2 * MAX_CANDIDATE_SPAN_MS ? { fromMs: boundedEnd, untilMs: tailStart } : undefined;
      if (boundedEnd - clampedStart >= TEN_MINUTES_MS) {
        raw.push({ fromMs: clampedStart, untilMs: boundedEnd, estDrop: delta, ...(unsearchedMiddle ? { unsearchedMiddle } : {}) });
      }
      // If a coarse portfolio step (>4h) had a big drop, also include the tail of that step.
      if (paddedEnd - clampedStart > MAX_CANDIDATE_SPAN_MS) {
        if (paddedEnd - tailStart >= TEN_MINUTES_MS) {
          raw.push({ fromMs: tailStart, untilMs: paddedEnd, estDrop: delta });
        }
      }
    }
  }
  raw.sort((x, y) => (x.estDrop < y.estDrop ? -1 : x.estDrop > y.estDrop ? 1 : y.untilMs - x.untilMs));

  const picked: SearchInterval[] = [];
  for (const cand of raw) {
    const overlaps = picked.some((p) => {
      const lo = Math.max(p.fromMs, cand.fromMs);
      const hi = Math.min(p.untilMs, cand.untilMs);
      if (hi <= lo) return false;
      const shortest = Math.min(p.untilMs - p.fromMs, cand.untilMs - cand.fromMs);
      return hi - lo >= shortest / 2;
    });
    if (overlaps) continue;
    picked.push({ ...cand, reason: `portfolio drop near ${formatUtcMoment(cand.fromMs)}` });
    if (picked.length >= MAX_CANDIDATES) break;
  }
  return picked;
}

/** Ranks candidate windows around the steepest realised losing fills inside `[fromMs, maxEndMs]`. */
export function rankLosingFills(args: {
  readonly fills: readonly RealFill[];
  readonly listedSet: ReadonlySet<string>;
  readonly fromMs: number;
  readonly maxEndMs: number;
  readonly minLoss?: Amount;
}): readonly SearchInterval[] {
  const { fills, listedSet, fromMs, maxEndMs, minLoss = MIN_LOSS_USDC } = args;
  const losing = fills
    .flatMap((f) => {
      if (f.atMs < fromMs || f.atMs >= maxEndMs || !listedSet.has(f.coin) || f.made === null) return [];
      const net = sub(f.made, f.fee);
      return net <= -minLoss ? [{ atMs: f.atMs, net }] : [];
    })
    .sort((a, b) => (a.net < b.net ? -1 : a.net > b.net ? 1 : b.atMs - a.atMs));

  const picked: SearchInterval[] = [];
  for (const f of losing) {
    const winFrom = Math.max(fromMs, floorMinute(f.atMs) - 15 * MINUTE_MS);
    const winTo = Math.min(maxEndMs, ceilMinute(f.atMs) + 15 * MINUTE_MS);
    if (winTo - winFrom < TEN_MINUTES_MS) continue;
    if (picked.some((p) => winFrom < p.untilMs && winTo > p.fromMs)) continue;
    picked.push({ fromMs: winFrom, untilMs: winTo, estDrop: f.net, reason: `realised loss near ${formatUtcMoment(f.atMs)}` });
    if (picked.length >= MAX_CANDIDATES) break;
  }
  return picked;
}

/** Compare only complete windows with an existing position to manage. For each fill,
 * buying changes exposure by +size and cash by -size*price (selling reverses both).
 * This includes every fill in [start,end) and excludes all P&L from before the first mark.
 */
export function worstWindowWithMin(
  tapes: Tape[],
  range: {
    readonly from: number;
    readonly until: number;
    readonly maxStartMs?: number;
    readonly requiredCoin?: string;
    readonly allowAnyChange?: boolean;
    readonly minLoss?: Amount;
  },
) {
  const { from, until, maxStartMs, requiredCoin, allowAnyChange = false, minLoss = MIN_LOSS_USDC } = range;
  const lastStart = maxStartMs !== undefined ? Math.min(maxStartMs, until - TEN_MINUTES_MS) : until - TEN_MINUTES_MS;
  let best: CandidateWindow | null = null;
  const qualifying: CandidateWindow[] = [];
  let compared = 0;
  let skipped = 0;
  const states = tapes.map((tape) => ({ tape, index: 0 }));
  windowLoop: for (let startMs = from; startMs <= lastStart; startMs += MINUTE_MS) {
    const endMs = startMs + TEN_MINUTES_MS;
    const held: Tape[] = [];
    let primaryCoin = '';
    let largest: Amount | null = null;
    let loss = ZERO;
    let requiredHeld = false;
    let requiredNet = ZERO;
    for (const state of states) {
      const { tape } = state;
      const { fills, bars, spec } = tape;
      while ((fills[state.index]?.atMs ?? startMs) < startMs) state.index++;
      const first = fills[state.index];
      let size = first?.before ?? tape.current;
      if (size === ZERO && (!first || first.atMs >= endMs)) continue;
      const start = bars.get(startMs),
        end = bars.get(endMs - MINUTE_MS);
      if (!start || !end) {
        skipped++;
        continue windowLoop;
      }
      for (let t = startMs + MINUTE_MS; t < endMs - MINUTE_MS; t += MINUTE_MS) {
        if (!bars.has(t)) {
          skipped++;
          continue windowLoop;
        }
      }
      const open = size !== ZERO;
      let net = mul(size, sub(end.closePrice, start.openPrice), 'half-up');
      for (let j = state.index; j < fills.length; j++) {
        const f = fills[j];
        if (!f || f.atMs >= endMs) break;
        if (size !== f.before || f.feeCoin !== 'USDC') {
          skipped++;
          continue windowLoop;
        }
        const delta = signed(f);
        net = add(net, sub(mul(delta, sub(end.closePrice, f.price), 'half-up'), f.fee));
        size = add(size, delta);
      }
      loss = add(loss, net);
      if (open) {
        held.push(tape);
        if (requiredCoin !== undefined && spec.coin === requiredCoin) {
          requiredHeld = true;
          requiredNet = net;
        }
        if (largest === null || net < largest) {
          largest = net;
          primaryCoin = spec.coin;
        }
      }
    }
    if (!primaryCoin) continue;
    if (requiredCoin !== undefined) {
      if (!requiredHeld) continue;
      primaryCoin = requiredCoin;
    }
    compared++;
    const rankLoss: Amount = requiredCoin !== undefined ? requiredNet : loss;
    if (allowAnyChange || loss <= -minLoss) {
      const candidate: CandidateWindow = {
        startMs,
        endMs,
        primaryCoin,
        held,
        loss,
        ...(requiredCoin !== undefined ? { rankLoss } : {}),
      };
      qualifying.push(candidate);
      if (best === null) {
        best = candidate;
      } else {
        const bestRank: Amount = best.rankLoss ?? best.loss;
        if (rankLoss < bestRank || (rankLoss === bestRank && loss < best.loss)) {
          best = candidate;
        }
      }
    }
  }
  const compareRanked = (a: CandidateWindow, b: CandidateWindow): number => {
    const ra: Amount = a.rankLoss ?? a.loss;
    const rb: Amount = b.rankLoss ?? b.loss;
    if (ra !== rb) return ra < rb ? -1 : 1;
    if (a.loss !== b.loss) return a.loss < b.loss ? -1 : 1;
    return b.startMs - a.startMs;
  };
  qualifying.sort(compareRanked);
  const ranked: CandidateWindow[] = [];
  for (const c of qualifying) {
    if (ranked.length >= MAX_RANKED_WINDOWS) break;
    if (ranked.every((picked) => Math.abs(picked.startMs - c.startMs) >= HOUR_MS)) ranked.push(c);
  }
  for (const c of qualifying) {
    if (ranked.length >= MAX_RANKED_WINDOWS) break;
    if (ranked.every((picked) => Math.abs(picked.startMs - c.startMs) >= TEN_MINUTES_MS)) ranked.push(c);
  }
  ranked.sort(compareRanked);
  return { best, ranked, compared, skipped };
}

export function worstWindow(tapes: Tape[], from: number, until: number) {
  return worstWindowWithMin(tapes, { from, until });
}

/**
 * Reconstructs position size and cost at T0. An inferred entry is always flagged.
 * Hyperliquid fills carry `before` (startPosition), so the first fill at or after T0 gives the exact position at T0.
 */
function reconstructPositionAtT0(args: {
  readonly coin: string;
  readonly t0Ms: number;
  readonly fills: readonly RealFill[];
  readonly currentPos: Pick<RealPosition, 'size' | 'value' | 'profit' | 'leverage' | 'isolated'> | null;
}): { readonly size: Amount; readonly cost: Amount; readonly entryEstimated: boolean } | null {
  const { coin, t0Ms, fills, currentPos } = args;
  const coinFills = fills.filter((f) => f.coin === coin).sort((a, b) => a.atMs - b.atMs);
  const firstAtOrAfter = coinFills.find((f) => f.atMs >= t0Ms);
  let sizeAtT0: Amount;
  if (firstAtOrAfter) {
    sizeAtT0 = firstAtOrAfter.before;
  } else if (currentPos && currentPos.size !== ZERO) {
    sizeAtT0 = currentPos.size;
  } else {
    const lastBefore = coinFills.at(-1);
    if (!lastBefore) return null;
    sizeAtT0 = lastBefore.side === 'buy' ? add(lastBefore.before, lastBefore.size) : sub(lastBefore.before, lastBefore.size);
  }
  if (sizeAtT0 === ZERO) return null;

  // Walk fills strictly before T0 when the opening is within public history.
  const beforeFills = coinFills.filter((f) => f.atMs < t0Ms);
  let trackedSize = ZERO;
  let trackedCost = ZERO;
  let openedCleanly = false;
  for (const f of beforeFills) {
    const after = add(f.before, signed(f));
    if (f.before === ZERO || (after !== ZERO && after > ZERO !== f.before > ZERO)) {
      trackedSize = after;
      trackedCost = mul(after, f.price, 'half-up');
      openedCleanly = true;
      continue;
    }
    if (!openedCleanly) continue;
    if (trackedSize !== f.before) {
      openedCleanly = false;
      continue;
    }
    const bought = f.side === 'buy';
    const held = abs(trackedSize);
    const closes = trackedSize !== ZERO && trackedSize > ZERO !== bought ? (compare(held, f.size) <= 0 ? held : f.size) : ZERO;
    const opens = sub(f.size, closes);
    if (closes > ZERO) {
      const remaining = sub(held, closes);
      trackedCost = remaining === ZERO ? ZERO : div(mul(trackedCost, remaining), held);
      trackedSize = trackedSize > ZERO ? sub(trackedSize, closes) : add(trackedSize, closes);
    }
    if (opens > ZERO) {
      const val = mul(opens, f.price);
      trackedSize = bought ? add(trackedSize, opens) : sub(trackedSize, opens);
      trackedCost = bought ? add(trackedCost, val) : sub(trackedCost, val);
    }
  }

  if (openedCleanly && trackedSize === sizeAtT0) {
    return { size: sizeAtT0, cost: trackedCost, entryEstimated: false };
  }
  // When the opening was clipped, the first reduction reveals the blended basis.
  // Back out intervening additions at their own fill prices. A reversal only
  // realizes the old size. Reported profit can be rounded, so flag the inference.
  let size = sizeAtT0;
  let addedCost = ZERO;
  for (const f of coinFills) {
    if (f.atMs < t0Ms) continue;
    if (f.before !== size || f.size <= ZERO) return null;
    if ((f.side === 'buy') === size > ZERO) {
      const delta = signed(f);
      addedCost = add(addedCost, mul(delta, f.price, 'half-up'));
      size = add(size, delta);
      continue;
    }
    if (f.made === null) return null;
    const closed = min(abs(size), f.size);
    const movement = div(f.made, closed, 'half-up');
    const entry = size > ZERO ? sub(f.price, movement) : add(f.price, movement);
    const cost = sub(mul(size, entry, 'half-up'), addedCost);
    if (cost === ZERO || cost > ZERO !== sizeAtT0 > ZERO) return null;
    return { size: sizeAtT0, cost, entryEstimated: true };
  }
  if (currentPos && currentPos.size === size) {
    const cost = sub(sub(currentPos.value, currentPos.profit), addedCost);
    if (cost === ZERO || cost > ZERO !== sizeAtT0 > ZERO) return null;
    return { size: sizeAtT0, cost, entryEstimated: addedCost !== ZERO };
  }
  return null;
}

/** Why no ten minutes can be shown, for somebody who never saw how they are worked out. The exact place stays in the notes of a replay that is shown. */
const WHY_NOT = {
  trades: 'It trades so often that Hyperliquid shows only its newest 2,000 trades.',
  prices: 'Some prices didn’t arrive. Try again in a moment.',
  entry: 'Hyperliquid no longer shows at what price it got in.',
  money: 'What it started with can’t be worked out from what Hyperliquid shows.',
} as const;
const NOTHING_THERE = 'Hyperliquid shows no futures trades for this address.';
const NOT_LATELY = 'It had no futures trade open in the last three days, and minute prices go back no further.';
const tooMany = (minutes: number): string =>
  `This account made more than 2,000 trades in the last ${minutes === 1 ? 'minute' : `${minutes} minutes`}. Hyperliquid shows no more, so there are no ten whole minutes to replay.`;
const notExactly = (why: string): string => `We can’t rebuild ten minutes of this account exactly. ${why}`;

const counted = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;

/** What a person reads about the stops, targets and limit orders both futures start with. Null: they couldn't be read. */
function wordsForOrders(then: OrdersThen | null, fromMs: number | null): readonly string[] {
  if (then === null) {
    return ['Its past stops and limit orders couldn’t be read, so both futures start without any that stood at that minute.'];
  }
  const { orders, leftOut, elsewhere, whole } = then;
  const of = (kind: 'stop' | 'target' | 'limit', one: string) => {
    const n = orders.filter((o) => o.kind === kind).length;
    return n === 0 ? [] : [counted(n, one)];
  };
  const named = [...of('stop', 'stop'), ...of('target', 'target'), ...of('limit', 'limit order')];
  const list = named.length > 1 ? `${named.slice(0, -1).join(', ')} and ${named.at(-1)}` : named[0];
  const words = [
    list === undefined
      ? whole && leftOut === 0
        ? 'No stop, target or limit order stood in these markets at that minute.'
        : 'Both futures start without a stop, a target or a limit order.'
      : `Both futures start with what stood in these markets at that minute: ${list}.`,
  ];
  if (!whole) {
    words.push(
      fromMs === null
        ? 'Hyperliquid shows no past orders of this account, so any that stood at that minute and ended since are missing.'
        : `Hyperliquid’s list of this account’s past orders goes back only to ${formatUtcMoment(ceilMinute(fromMs))}. Any that stood at that minute and ended before then are missing.`,
    );
  }
  if (leftOut > 0) {
    words.push(
      `${counted(leftOut, 'more order')} stood there too and ${leftOut === 1 ? 'is' : 'are'} left out: Hyperliquid doesn’t show enough of ${leftOut === 1 ? 'it' : 'them'} to run ${leftOut === 1 ? 'it' : 'them'} exactly.`,
    );
  }
  if (elsewhere) words.push('Orders in markets without an open trade at that minute are left out.');
  if (orders.some((o) => o.triggerPrice !== null)) {
    words.push(
      'Hyperliquid sets off a stop or target by its mark price. Here the prices in these candles do, so one can go off that really didn’t, or at another moment.',
    );
  }
  return words;
}

export type BuiltAddressScenario =
  | { readonly ok: true; readonly scenario: ReplayScenarioInternal }
  | { readonly ok: false; readonly failure: ReplayAddressFailure; readonly words: string; readonly cancelled?: true };

const CANCELLED: BuiltAddressScenario = { ok: false, failure: 'no_answer', words: 'Lookup was cancelled.', cancelled: true };

const isCancelledError = (_error: unknown, signal?: AbortSignal): boolean => signal?.aborted === true;

export function parseValidCandles(
  rows: readonly { openMs: number; open: string; high: string; low: string; close: string; volume: string }[],
  into: Map<number, ReplayCandle>,
): void {
  for (const b of rows) {
    const candle: ReplayCandle = {
      openMs: b.openMs,
      openPrice: parseAmount(b.open),
      highPrice: parseAmount(b.high),
      lowPrice: parseAmount(b.low),
      closePrice: parseAmount(b.close),
      baseVolume: parseAmount(b.volume),
    };
    if (
      candle.lowPrice > ZERO &&
      candle.lowPrice <= min(candle.openPrice, candle.closePrice) &&
      candle.highPrice >= max(candle.openPrice, candle.closePrice)
    ) {
      into.set(b.openMs, candle);
    }
  }
}

/** Coins that held a non-zero position at `fromMs` or had a fill inside `[fromMs, untilMs)`. Flat coins are excluded cleanly. */
export function activeCoinsInWindow(args: {
  readonly fills: readonly RealFill[];
  readonly currentPositions: ReadonlyMap<string, Pick<RealPosition, 'size'>>;
  readonly fromMs: number;
  readonly untilMs: number;
}): Set<string> {
  const { fills, currentPositions, fromMs, untilMs } = args;
  const candidates = new Set<string>(currentPositions.keys());
  const byCoin = new Map<string, RealFill[]>();
  for (const f of fills) {
    if (f.atMs < fromMs) continue;
    candidates.add(f.coin);
    const list = byCoin.get(f.coin);
    if (list) list.push(f);
    else byCoin.set(f.coin, [f]);
  }
  const active = new Set<string>();
  for (const coin of candidates) {
    const list = byCoin.get(coin);
    const first = list?.[0];
    const sizeAtStart = first ? first.before : (currentPositions.get(coin)?.size ?? ZERO);
    const tradedInWindow = list?.some((f) => f.atMs < untilMs) ?? false;
    if (sizeAtStart !== ZERO || tradedInWindow) active.add(coin);
  }
  return active;
}

/**
 * When an account traded at most two listed perpetual markets across `[fromMs, maxEndMs]`, returns the exact active
 * span `[spanFrom, spanUntil]` so one 1-minute candle call per coin (<= 4,860 bars) scans every eligible minute
 * without relying on coarse rolling portfolio ticks.
 */
export function exhaustiveActiveSpan(args: {
  readonly fills: readonly RealFill[];
  readonly currentPositions: ReadonlyMap<string, Pick<RealPosition, 'size'>>;
  readonly listedSet: ReadonlySet<string>;
  readonly fromMs: number;
  readonly maxEndMs: number;
}): SearchInterval | null {
  const { fills, currentPositions, listedSet, fromMs, maxEndMs } = args;
  const activeAll = activeCoinsInWindow({ fills, currentPositions, fromMs, untilMs: maxEndMs });
  if (activeAll.size === 0 || activeAll.size > MAX_EXHAUSTIVE_COINS) return null;
  if (![...activeAll].every((c) => listedSet.has(c))) return null;

  let heldAtStart = false;
  let heldAtEnd = false;
  let earliestFillMs = Number.POSITIVE_INFINITY;
  let latestFillMs = Number.NEGATIVE_INFINITY;
  for (const coin of activeAll) {
    const coinFills = fills.filter((f) => f.coin === coin && f.atMs >= fromMs);
    const first = coinFills[0];
    const sizeAtStart = first ? first.before : (currentPositions.get(coin)?.size ?? ZERO);
    if (sizeAtStart !== ZERO) heldAtStart = true;
    const firstAtOrAfterEnd = coinFills.find((f) => f.atMs >= maxEndMs);
    const sizeAtEnd = firstAtOrAfterEnd ? firstAtOrAfterEnd.before : (currentPositions.get(coin)?.size ?? ZERO);
    if (sizeAtEnd !== ZERO) heldAtEnd = true;
    for (const f of coinFills) {
      if (f.atMs < maxEndMs) {
        if (f.atMs < earliestFillMs) earliestFillMs = f.atMs;
        if (f.atMs > latestFillMs) latestFillMs = f.atMs;
      }
    }
  }

  const spanFrom = heldAtStart ? fromMs : Number.isFinite(earliestFillMs) ? Math.max(fromMs, floorMinute(earliestFillMs)) : fromMs;
  const spanUntil = heldAtEnd
    ? maxEndMs
    : Number.isFinite(latestFillMs)
      ? Math.min(maxEndMs, ceilMinute(latestFillMs) + TEN_MINUTES_MS)
      : maxEndMs;
  if (spanUntil - spanFrom < TEN_MINUTES_MS) return null;
  return { fromMs: spanFrom, untilMs: spanUntil, estDrop: ZERO, reason: 'full verified history' };
}

/**
 * Builds a complete isolated 10-minute replay scenario from any public Hyperliquid address (or borrowed active trader).
 * Portfolio-first: finds candidate drops from `portfolio` + lightweight `clearinghouseState`, then fetches only the fills
 * and 1-minute candles needed around each candidate window. If a larger drop has missing data, states what is missing
 * and falls back to the best complete window that is 100% certain — never inventing a wrong amount.
 */
export async function buildScenarioFromAddress(args: {
  readonly rawAddress: string;
  readonly shown: boolean;
  readonly id: string;
  readonly nowMs: number;
  readonly listedCoins: readonly ListedCoin[];
  readonly reads: ReplayAddressReads;
  readonly history: RealHistory;
  readonly trade?: ReplayTradeScope;
  readonly signal?: AbortSignal;
  readonly onProgress?: (phase: string) => void;
}): Promise<BuiltAddressScenario> {
  const { shown, id, nowMs, listedCoins, reads, history, trade, signal, onProgress } = args;
  const report = (phase: string) => {
    if (!signal?.aborted) onProgress?.(phase);
  };
  if (signal?.aborted) return CANCELLED;
  const readOpts = signal ? { signal } : undefined;
  const listedByCoin = new Map(listedCoins.map((c) => [c.coin, c]));
  const listedSet = new Set(listedByCoin.keys());
  const unavailable = (words: string): BuiltAddressScenario => ({ ok: false, failure: 'no_window', words });

  const PORTFOLIO_MARGIN_WORDS = notExactly('It trades on portfolio margin, and what it had borrowed isn’t public.');

  type SnapshotResult =
    | {
        readonly ok: true;
        readonly record: RealRecord;
        readonly money: RealMoney;
        readonly lists: readonly RealList[];
        readonly spot: readonly RealCoin[];
        readonly positions: Map<string, RealPosition>;
        readonly snapAtMs: number;
      }
    | { readonly ok: false; readonly err: BuiltAddressScenario };

  const extractUsdcPositions = (lists: readonly RealList[]): Map<string, RealPosition> | BuiltAddressScenario => {
    if (lists.some((l) => l.token !== 0 && l.positions.some((p) => p.size !== ZERO))) {
      return unavailable('An open position settles outside USDC. Its effect on this portfolio is unknown.');
    }
    return new Map(
      lists
        .filter((l) => l.token === 0)
        .flatMap((l) => l.positions)
        .filter((p) => p.size !== ZERO)
        .map((p) => [p.coin, p]),
    );
  };

  const snapTimeOf = (lists: readonly RealList[]): number => {
    const times = lists.flatMap((l) => (l.atMs !== undefined ? [l.atMs] : []));
    return times.length > 0 ? Math.max(...times) : nowMs;
  };

  let address = args.rawAddress;

  const loadSnapshot = async (who: string): Promise<SnapshotResult> => {
    report('Checking account and recent results…');
    if (reads.positions) {
      const [recRes, posRes, moneyRes, spotRes] = await Promise.allSettled([
        reads.record(who, 'replay', readOpts),
        reads.positions(who, 'replay', readOpts),
        reads.money ? reads.money(who, 'replay', readOpts) : Promise.resolve<RealMoney>('by list'),
        reads.spot ? reads.spot(who, 'replay', readOpts) : Promise.resolve<readonly RealCoin[]>([]),
      ]);
      if (signal?.aborted) return { ok: false, err: CANCELLED };
      if (recRes.status === 'rejected') {
        if (isCancelledError(recRes.reason, signal)) return { ok: false, err: CANCELLED };
        const code: ReplayAddressFailure =
          recRes.reason instanceof AddressReaderError && recRes.reason.code === 'unreadable' ? 'unreadable' : 'no_answer';
        return {
          ok: false,
          err: {
            ok: false,
            failure: code,
            words:
              code === 'unreadable'
                ? 'Hyperliquid returned data in a shape we could not read.'
                : 'Hyperliquid did not answer in time. Try again in a moment.',
          },
        };
      }
      if (posRes.status === 'rejected') {
        if (isCancelledError(posRes.reason, signal)) return { ok: false, err: CANCELLED };
        const code: ReplayAddressFailure =
          posRes.reason instanceof AddressReaderError && posRes.reason.code === 'unreadable' ? 'unreadable' : 'no_answer';
        return {
          ok: false,
          err: {
            ok: false,
            failure: code,
            words:
              code === 'unreadable'
                ? 'Hyperliquid returned data in a shape we could not read.'
                : 'Could not verify the current open positions. Try again in a moment.',
          },
        };
      }
      if (moneyRes.status === 'rejected') {
        if (isCancelledError(moneyRes.reason, signal)) return { ok: false, err: CANCELLED };
        const code: ReplayAddressFailure =
          moneyRes.reason instanceof AddressReaderError && moneyRes.reason.code === 'unreadable' ? 'unreadable' : 'no_answer';
        return {
          ok: false,
          err: {
            ok: false,
            failure: code,
            words:
              code === 'unreadable'
                ? 'Hyperliquid returned an account margin mode we could not read.'
                : 'Could not verify this account’s margin mode. Try again in a moment.',
          },
        };
      }
      const mode = moneyRes.value;
      if (mode === 'with loans') return { ok: false, err: unavailable(PORTFOLIO_MARGIN_WORDS) };
      if (mode === 'together') {
        if (!reads.spot) {
          return { ok: false, err: unavailable('Could not verify the shared USDC balance for this account.') };
        }
        if (spotRes.status === 'rejected') {
          if (isCancelledError(spotRes.reason, signal)) return { ok: false, err: CANCELLED };
          const code: ReplayAddressFailure =
            spotRes.reason instanceof AddressReaderError && spotRes.reason.code === 'unreadable' ? 'unreadable' : 'no_answer';
          return {
            ok: false,
            err: {
              ok: false,
              failure: code,
              words:
                code === 'unreadable'
                  ? 'Hyperliquid returned spot balances in a shape we could not read.'
                  : 'Could not verify the shared USDC balance. Try again in a moment.',
            },
          };
        }
      }

      let curLists = posRes.value;
      let curSpot = spotRes.status === 'fulfilled' ? spotRes.value : [];
      let extracted = extractUsdcPositions(curLists);
      if (!(extracted instanceof Map)) return { ok: false, err: extracted };

      // Unified accounts read perps and spot over two HTTP calls; confirm open positions + booked USDC agree within 1 cent.
      if (mode === 'together' && extracted.size > 0 && reads.states && reads.spot) {
        const activeDexes = [...new Set(curLists.filter((l) => l.token === 0 && l.positions.length > 0).map((l) => l.list))];
        let steady = false;
        for (let attempt = 0; attempt < 3; attempt += 1) {
          if (signal?.aborted) return { ok: false, err: CANCELLED };
          const [statesRes, nextSpotRes] = await Promise.allSettled([
            reads.states(who, activeDexes, { turn: 'replay', ...(signal ? { signal } : {}) }),
            reads.spot(who, 'replay', readOpts),
          ]);
          if (signal?.aborted) return { ok: false, err: CANCELLED };
          if (statesRes.status === 'rejected' || nextSpotRes.status === 'rejected') {
            const rej = statesRes.status === 'rejected' ? statesRes.reason : nextSpotRes.status === 'rejected' ? nextSpotRes.reason : null;
            if (isCancelledError(rej, signal)) return { ok: false, err: CANCELLED };
            return {
              ok: false,
              err: {
                ok: false,
                failure: 'no_answer',
                words: 'Could not confirm a steady starting balance for this account. Try again in a moment.',
              },
            };
          }
          const byDex = new Map(statesRes.value.map((l) => [l.list, l]));
          const nextLists = curLists.map((l) => byDex.get(l.list) ?? l);
          const nextSpot = nextSpotRes.value;
          const agreed = snapshotsAgree({ lists: curLists, spot: curSpot }, { lists: nextLists, spot: nextSpot });
          curLists = nextLists;
          curSpot = nextSpot;
          if (agreed) {
            steady = true;
            break;
          }
        }
        if (!steady) {
          return {
            ok: false,
            err: {
              ok: false,
              failure: 'no_answer',
              words:
                'This account’s open positions and cash were moving too fast to read an exact starting balance. Try again in a moment.',
            },
          };
        }
        extracted = extractUsdcPositions(curLists);
        if (!(extracted instanceof Map)) return { ok: false, err: extracted };
      }

      return {
        ok: true,
        record: recRes.value,
        money: mode,
        lists: curLists,
        spot: curSpot,
        positions: extracted,
        snapAtMs: snapTimeOf(curLists),
      };
    }

    // Legacy fallback for callers/mocks providing only `account()`.
    const [recRes, accRes] = await Promise.allSettled([reads.record(who, 'replay', readOpts), reads.account(who, readOpts)]);
    if (signal?.aborted) return { ok: false, err: CANCELLED };
    if (recRes.status === 'rejected') {
      if (isCancelledError(recRes.reason, signal)) return { ok: false, err: CANCELLED };
      const code: ReplayAddressFailure =
        recRes.reason instanceof AddressReaderError && recRes.reason.code === 'unreadable' ? 'unreadable' : 'no_answer';
      return {
        ok: false,
        err: {
          ok: false,
          failure: code,
          words:
            code === 'unreadable'
              ? 'Hyperliquid returned data in a shape we could not read.'
              : 'Hyperliquid did not answer in time. Try again in a moment.',
        },
      };
    }
    if (accRes.status !== 'fulfilled') {
      if (isCancelledError(accRes.reason, signal)) return { ok: false, err: CANCELLED };
      return {
        ok: false,
        err: { ok: false, failure: 'no_answer', words: 'Could not verify the current open positions. Try again in a moment.' },
      };
    }
    const realAccount: RealAccount = accRes.value;
    if (!realAccount.steady) {
      return {
        ok: false,
        err: { ok: false, failure: 'no_answer', words: 'Could not verify the current open positions. Try again in a moment.' },
      };
    }
    if (realAccount.money === 'with loans') return { ok: false, err: unavailable(PORTFOLIO_MARGIN_WORDS) };
    const extracted = extractUsdcPositions(realAccount.lists);
    if (!(extracted instanceof Map)) return { ok: false, err: extracted };
    return {
      ok: true,
      record: recRes.value,
      money: realAccount.money,
      lists: realAccount.lists,
      spot: realAccount.coins,
      positions: extracted,
      snapAtMs: realAccount.atMs,
    };
  };

  const firstSnap = await loadSnapshot(address);
  if (!firstSnap.ok) return firstSnap.err;
  let record = firstSnap.record;
  let money = firstSnap.money;
  let lists = firstSnap.lists;
  let spot = firstSnap.spot;
  let currentPositions = firstSnap.positions;
  let snapAtMs = firstSnap.snapAtMs;

  // If the pasted address looks empty, check whether it is an agent trading key for a main account.
  if (currentPositions.size === 0 && record.points.length === 0 && record.now.worth === ZERO) {
    const role = await reads.role(address, 'replay', readOpts).catch((err: unknown) => {
      if (isCancelledError(err, signal)) throw err;
      return { is: 'account' as const };
    });
    if (signal?.aborted) return CANCELLED;
    if (role.is === 'trading key') {
      address = role.of;
      const keySnap = await loadSnapshot(address);
      if (!keySnap.ok) return keySnap.err;
      record = keySnap.record;
      money = keySnap.money;
      lists = keySnap.lists;
      spot = keySnap.spot;
      currentPositions = keySnap.positions;
      snapAtMs = keySnap.snapAtMs;
    }
  }

  const maxEndMs = floorMinute(nowMs);
  const dayStartMs = maxEndMs - DAY_MS;
  const reachStartMs = maxEndMs - CANDLE_REACH_MS;
  const liveEquity = bookedNowOf({ money, lists, spot });
  const tradingWorthNow = liveEquity.ok ? liveEquity.equityNow : record.now.worth;
  const isSmallAccount = tradingWorthNow < SMALL_ACCOUNT_WORTH && currentPositions.size <= SMALL_ACCOUNT_MAX_POSITIONS;

  // Manage targeted fills loading with exact truncation tracking (object wrapper avoids closure-narrowing issues).
  // Truncation is determined on raw upstream fills before dropping spot pairs / prediction markets.
  const fillState: {
    rawLines: readonly RealFill[];
    lines: readonly RealFill[];
    loadedFromMs: number;
    truncatedSince: number | null;
    loadedOnce: boolean;
    loadedAllRecent: boolean;
  } = {
    rawLines: [],
    lines: [],
    loadedFromMs: Number.POSITIVE_INFINITY,
    truncatedSince: null,
    loadedOnce: false,
    loadedAllRecent: false,
  };

  const keepPerpFills = (raw: readonly RealFill[]): readonly RealFill[] => raw.filter((f) => isPerpFillCoin(f.coin, listedSet));

  const loadAllRecentFills = async (): Promise<BuiltAddressScenario | null> => {
    if (fillState.loadedAllRecent) return null;
    report('Checking older trade history…');
    try {
      const recent = await reads.fills(address, 'replay', readOpts);
      if (signal?.aborted) return CANCELLED;
      fillState.rawLines = recent.lines;
      fillState.lines = keepPerpFills(recent.lines);
      fillState.loadedFromMs = recent.fromMs ?? 0;
      if (recent.fromMs !== null) fillState.truncatedSince = recent.fromMs;
      fillState.loadedOnce = true;
      fillState.loadedAllRecent = true;
      return null;
    } catch (error) {
      if (isCancelledError(error, signal)) return CANCELLED;
      const code: ReplayAddressFailure = error instanceof AddressReaderError && error.code === 'unreadable' ? 'unreadable' : 'no_answer';
      return {
        ok: false,
        failure: code,
        words:
          code === 'unreadable'
            ? 'Hyperliquid returned trades in a shape we could not read.'
            : 'Hyperliquid did not answer in time while reading trades. Try again in a moment.',
      };
    }
  };

  const loadFillsCovering = async (wantFromMs: number): Promise<BuiltAddressScenario | null> => {
    if (fillState.loadedOnce && fillState.loadedFromMs <= wantFromMs) return null;
    if (fillState.truncatedSince !== null) return null;
    report('Reading trades around the drop…');
    try {
      const useWindowedFills =
        reads.fillsByTime !== undefined &&
        (wantFromMs >= maxEndMs - RECENT_FILLS_WINDOW_MS || (isSmallAccount && wantFromMs >= reachStartMs));
      if (useWindowedFills && reads.fillsByTime) {
        // Read fills with no upper bound so any trade between `maxEndMs` and the live `currentPositions` snapshot is present.
        const res = await reads.fillsByTime(address, { fromMs: wantFromMs }, { turn: 'replay', ...(signal ? { signal } : {}) });
        if (signal?.aborted) return CANCELLED;
        if (!res.truncated) {
          fillState.rawLines = res.lines;
          fillState.lines = keepPerpFills(res.lines);
          fillState.loadedFromMs = wantFromMs;
          fillState.loadedOnce = true;
          return null;
        }
      }
      // Older span (>12h) or >2,000 fills since `wantFromMs`: read the newest 2,000 fills once (complete from `recent.fromMs` to now).
      const recent = await reads.fills(address, 'replay', readOpts);
      if (signal?.aborted) return CANCELLED;
      fillState.rawLines = recent.lines;
      fillState.lines = keepPerpFills(recent.lines);
      fillState.loadedFromMs = recent.fromMs ?? 0;
      if (recent.fromMs !== null) fillState.truncatedSince = recent.fromMs;
      fillState.loadedOnce = true;
      fillState.loadedAllRecent = true;
      return null;
    } catch (error) {
      if (isCancelledError(error, signal)) return CANCELLED;
      const code: ReplayAddressFailure = error instanceof AddressReaderError && error.code === 'unreadable' ? 'unreadable' : 'no_answer';
      return {
        ok: false,
        failure: code,
        words:
          code === 'unreadable'
            ? 'Hyperliquid returned trades in a shape we could not read.'
            : 'Hyperliquid did not answer in time while reading trades. Try again in a moment.',
      };
    }
  };

  const earliest = record.points.reduce((t, p) => Math.min(t, p.atMs), maxEndMs);
  const baseFrom = record.points.length > 0 ? Math.ceil(Math.max(reachStartMs, earliest) / MINUTE_MS) * MINUTE_MS : reachStartMs;

  if (baseFrom + TEN_MINUTES_MS > maxEndMs) {
    if (currentPositions.size === 0) {
      const fillErr = await loadAllRecentFills();
      if (fillErr) return fillErr;
      if (fillState.lines.length === 0) {
        return { ok: false, failure: 'nothing_there', words: NOTHING_THERE };
      }
    }
    return unavailable('This account is only minutes old. There are no ten whole minutes to replay yet.');
  }

  let tradeBounds: TradeScopeBounds | null = null;
  if (trade) {
    const resolved = resolveTradeScope({ trade, nowMs, listedSet, minStartMs: baseFrom });
    if (!resolved.ok) return resolved.outcome;
    tradeBounds = resolved.bounds;
  }

  report(tradeBounds ? `Finding ten minutes of your ${tradeBounds.tradeCoin} trade…` : 'Finding the steepest drop…');
  const candidates: SearchInterval[] = [];
  const skippedNotes: string[] = [];
  /** The same in plain words, the steepest drop first. */
  const whyNot: string[] = [];
  const skip = (note: string, why: string) => {
    skippedNotes.push(note);
    whyNot.push(why);
  };
  let notedTruncationCutoff = false;
  let scannedFullReach = false;

  if (tradeBounds) {
    const fillErr = await loadFillsCovering(Math.max(reachStartMs, tradeBounds.openedAtMinuteMs));
    if (fillErr) return fillErr;
    const verifiedFrom = Math.ceil(Math.max(tradeBounds.searchStartFrom, fillState.truncatedSince ?? 0) / MINUTE_MS) * MINUTE_MS;
    if (verifiedFrom > tradeBounds.searchStartUntil || verifiedFrom + TEN_MINUTES_MS > tradeBounds.windowEndLimit) {
      return unavailable(
        'This account made more than 2,000 trades since that trade closed, so Hyperliquid’s public fill history no longer reaches it.',
      );
    }
    const builtTradeCands = await buildTradeCandidates({
      bounds: tradeBounds,
      effectiveStartFrom: verifiedFrom,
      record,
      fills: fillState.lines,
      currentSize: currentPositions.get(tradeBounds.tradeCoin)?.size ?? ZERO,
      listedSet,
      history,
      minLoss: parseAmount('0.01'),
      ...(signal ? { signal } : {}),
      onProgress: report,
    });
    if (!builtTradeCands.ok) return CANCELLED;
    candidates.push(...builtTradeCands.candidates);
  } else {
    candidates.push(...rankPortfolioDrops(record, baseFrom, maxEndMs));
  }

  const firstCand = tradeBounds ? undefined : candidates[0];
  if (!tradeBounds && firstCand) {
    // Small accounts fetch fills once across the full candle reach (cheap windowed call) so 1–2 coin accounts can scan
    // every minute exhaustively without depending on coarse rolling portfolio ticks.
    // Others take the oldest drop that is more than half the steepest one: it is looked at too, and a second reading of all trades costs 140.
    const steep = candidates.filter((c) => add(c.estDrop, c.estDrop) < firstCand.estDrop);
    const initialFillFrom = isSmallAccount ? baseFrom : steep.reduce((from, c) => Math.min(from, c.fromMs), firstCand.fromMs);
    const fillErr = await loadFillsCovering(initialFillFrom);
    if (fillErr) return fillErr;
    const verifiedFrom = Math.ceil(Math.max(baseFrom, fillState.truncatedSince ?? 0) / MINUTE_MS) * MINUTE_MS;
    if (fillState.truncatedSince !== null) {
      if (verifiedFrom + TEN_MINUTES_MS > maxEndMs) {
        const spanMins = Math.max(1, Math.round((maxEndMs - fillState.truncatedSince) / MINUTE_MS));
        return unavailable(tooMany(spanMins));
      }
      if (!notedTruncationCutoff && verifiedFrom > baseFrom) {
        notedTruncationCutoff = true;
        skip(
          `more than 2,000 trades occurred since ${formatUtcMoment(verifiedFrom)}, so earlier drops before then cannot be verified completely`,
          WHY_NOT.trades,
        );
      }
      // Add verified-horizon candidates so we still offer the best certain window!
      const recentDrops = rankPortfolioDrops(record, verifiedFrom, maxEndMs);
      for (const c of recentDrops) {
        if (!candidates.some((k) => k.fromMs === c.fromMs && k.untilMs === c.untilMs)) candidates.push(c);
      }
      const tailFrom = Math.max(verifiedFrom, maxEndMs - MAX_CANDIDATE_SPAN_MS);
      if (maxEndMs - tailFrom >= TEN_MINUTES_MS && !candidates.some((k) => k.fromMs <= tailFrom && k.untilMs >= maxEndMs)) {
        candidates.push({ fromMs: tailFrom, untilMs: maxEndMs, estDrop: ZERO, reason: 'verified recent history' });
      }
    }
    const fullSpan =
      fillState.loadedFromMs <= verifiedFrom
        ? exhaustiveActiveSpan({ fills: fillState.lines, currentPositions, listedSet, fromMs: verifiedFrom, maxEndMs })
        : null;
    if (fullSpan) {
      candidates.length = 0;
      candidates.push(fullSpan);
      scannedFullReach = true;
    } else {
      // Merge sharp realised losing fills inside verified history (counting only verifiable candidates against MAX_CANDIDATES).
      const verifiedCount = () => candidates.filter((k) => k.untilMs - Math.max(k.fromMs, verifiedFrom) >= TEN_MINUTES_MS).length;
      const realisedDrops = rankLosingFills({ fills: fillState.lines, listedSet, fromMs: verifiedFrom, maxEndMs });
      for (const c of realisedDrops) {
        const covered = candidates.some((k) => k.fromMs <= c.fromMs && k.untilMs >= c.untilMs);
        if (!covered && verifiedCount() < MAX_CANDIDATES) candidates.push(c);
      }
    }
  } else if (!tradeBounds) {
    // No clear drawdown in portfolio ticks (e.g. intraday rebound or sparse points): inspect fills across the full candle reach.
    const fillErr = await loadFillsCovering(baseFrom);
    if (fillErr) return fillErr;
    if (fillState.lines.length === 0 && currentPositions.size === 0) {
      // Its worth over time already says that there is a past. Reading all its trades (weight 140) would only find out the same.
      if (record.points.length > 0) return { ok: false, failure: 'too_old', words: NOT_LATELY };
      // Never claim `nothing_there` without checking older fills first so quiet accounts with older history get `too_old` / `no_window`.
      const olderErr = await loadAllRecentFills();
      if (olderErr) return olderErr;
      if (fillState.lines.length === 0) {
        return { ok: false, failure: 'nothing_there', words: NOTHING_THERE };
      }
      return { ok: false, failure: 'too_old', words: NOT_LATELY };
    }
    const verifiedFrom = Math.ceil(Math.max(baseFrom, fillState.truncatedSince ?? 0) / MINUTE_MS) * MINUTE_MS;
    if (verifiedFrom + TEN_MINUTES_MS > maxEndMs) {
      const spanMins = Math.max(1, Math.round((maxEndMs - (fillState.truncatedSince ?? verifiedFrom)) / MINUTE_MS));
      return unavailable(tooMany(spanMins));
    }

    const fullSpan =
      fillState.loadedFromMs <= verifiedFrom
        ? exhaustiveActiveSpan({ fills: fillState.lines, currentPositions, listedSet, fromMs: verifiedFrom, maxEndMs })
        : null;
    if (fullSpan) {
      candidates.push(fullSpan);
      scannedFullReach = true;
    } else {
      const fillCandidates = rankLosingFills({ fills: fillState.lines, listedSet, fromMs: verifiedFrom, maxEndMs });
      candidates.push(...fillCandidates);
    }

    if (candidates.length === 0) {
      if (reads.fillsByTime && currentPositions.size > 0 && currentPositions.size <= MAX_MARKETS) {
        // Coarse 15m scan over the last 24h (only 96 bars = 22w per coin) to locate the steepest dip for held positions.
        const coarseFrom = Math.max(verifiedFrom, dayStartMs);
        const activeCoarse = [
          ...activeCoinsInWindow({ fills: fillState.lines, currentPositions, fromMs: coarseFrom, untilMs: maxEndMs }),
        ].filter((c) => listedSet.has(c));
        if (activeCoarse.length > 0 && activeCoarse.length <= MAX_MARKETS) {
          report(`Scanning 15-minute prices across ${activeCoarse.length} markets…`);
          const coarseTapes = new Map<string, Map<number, ReplayCandle>>();
          for (let i = 0; i < activeCoarse.length; i += CANDLE_WAVE_SIZE) {
            if (signal?.aborted) return CANCELLED;
            const batch = await Promise.allSettled(
              activeCoarse.slice(i, i + CANDLE_WAVE_SIZE).map(async (coin) => {
                const rows = await history.candles({
                  coin,
                  interval: '15m',
                  startMs: coarseFrom,
                  endMs: maxEndMs - 1,
                  turn: 'replay',
                  ...(signal ? { signal } : {}),
                });
                const bars = new Map<number, ReplayCandle>();
                parseValidCandles(rows, bars);
                return { coin, bars };
              }),
            );
            for (const item of batch) {
              if (item.status === 'rejected' && isCancelledError(item.reason, signal)) return CANCELLED;
              if (item.status === 'fulfilled') coarseTapes.set(item.value.coin, item.value.bars);
            }
          }
          const scored: { fromMs: number; untilMs: number; estDrop: Amount }[] = [];
          const firstBucket = Math.ceil(coarseFrom / COARSE_BAR_MS) * COARSE_BAR_MS;
          for (let t = firstBucket; t + COARSE_BAR_MS <= maxEndMs; t += COARSE_BAR_MS) {
            let net = ZERO;
            let anyOpen = false;
            for (const coin of activeCoarse) {
              const bar = coarseTapes.get(coin)?.get(t);
              if (!bar) continue;
              const firstAfter = fillState.lines.find((f) => f.coin === coin && f.atMs >= t);
              const sz = firstAfter ? firstAfter.before : (currentPositions.get(coin)?.size ?? ZERO);
              if (sz === ZERO) continue;
              anyOpen = true;
              const worstPx = sz > ZERO ? bar.lowPrice : bar.highPrice;
              net = add(net, mul(sz, sub(worstPx, bar.openPrice), 'half-up'));
            }
            if (anyOpen && net <= -MIN_LOSS_USDC) {
              const wFrom = Math.max(verifiedFrom, t - 15 * MINUTE_MS);
              const wTo = Math.min(maxEndMs, t + COARSE_BAR_MS + 15 * MINUTE_MS);
              if (wTo - wFrom >= TEN_MINUTES_MS) scored.push({ fromMs: wFrom, untilMs: wTo, estDrop: net });
            }
          }
          scored.sort((a, b) => (a.estDrop < b.estDrop ? -1 : a.estDrop > b.estDrop ? 1 : b.untilMs - a.untilMs));
          for (const s of scored) {
            if (candidates.some((p) => s.fromMs < p.untilMs && s.untilMs > p.fromMs)) continue;
            candidates.push({ ...s, reason: `15-minute dip near ${formatUtcMoment(s.fromMs)}` });
            if (candidates.length >= 2) break;
          }
        }
      }
      if (candidates.length === 0) {
        // Legacy / quiet fallback: scan the day (and full reach if needed).
        const dayFrom = Math.max(verifiedFrom, dayStartMs);
        if (maxEndMs - dayFrom >= TEN_MINUTES_MS) {
          candidates.push({ fromMs: dayFrom, untilMs: maxEndMs, estDrop: ZERO, reason: 'last 24 hours' });
        }
        if (verifiedFrom < dayFrom && !reads.fillsByTime) {
          candidates.push({ fromMs: verifiedFrom, untilMs: maxEndMs, estDrop: ZERO, reason: 'available candle history' });
        }
      }
    }
  }

  // Per-coin 1-minute candle cache shared across candidates in this lookup so the same bars are never fetched twice.
  const candleCache = new Map<
    string,
    { readonly bars: Map<number, ReplayCandle>; readonly spans: { readonly fromMs: number; readonly toMs: number }[] }
  >();

  const uncachedCoins = (names: readonly string[], wantStartMs: number, wantEndMs: number): readonly string[] =>
    names.filter((coin) => {
      const held = candleCache.get(coin);
      return !held?.spans.some((s) => s.fromMs <= wantStartMs && s.toMs >= wantEndMs - MINUTE_MS);
    });

  const loadMinuteCandles = async (
    names: readonly string[],
    wantStartMs: number,
    wantEndMs: number,
  ): Promise<
    { readonly ok: true; readonly pricedUntil: number } | { readonly ok: false; readonly cancelled?: true; readonly reason: string }
  > => {
    let pricedUntil = wantEndMs;
    const total = names.length;
    const need = uncachedCoins(names, wantStartMs, wantEndMs);
    let done = total - need.length;
    if (need.length > 0) {
      report(`Checking 1-minute prices for ${total} ${total === 1 ? 'market' : 'markets'} (${done} of ${total})…`);
    }
    for (let i = 0; i < need.length; i += CANDLE_WAVE_SIZE) {
      if (signal?.aborted) return { ok: false, cancelled: true, reason: 'cancelled' };
      const batch = await Promise.allSettled(
        need.slice(i, i + CANDLE_WAVE_SIZE).map(async (coin) => {
          const want = {
            coin,
            interval: '1m',
            startMs: wantStartMs,
            endMs: wantEndMs - 1,
            turn: 'replay',
            ...(signal ? { signal } : {}),
          } as const;
          const rows = await history.candles(want).catch(async (err: unknown) => {
            if (!(err instanceof MarketReaderError) || err.code !== 'busy') throw err;
            const held = await history.candlesSoFar({ ...want, patienceMs: 1_000 });
            const whole = floorMinute(held.wholeToMs + 1);
            if (whole < wantEndMs - 3 * MINUTE_MS) throw err;
            pricedUntil = Math.min(pricedUntil, whole);
            return held.rows;
          });
          const existing = candleCache.get(coin) ?? { bars: new Map<number, ReplayCandle>(), spans: [] };
          parseValidCandles(rows, existing.bars);
          existing.spans.push({ fromMs: wantStartMs, toMs: pricedUntil - MINUTE_MS });
          candleCache.set(coin, existing);
          done += 1;
          report(`Checking 1-minute prices for ${total} ${total === 1 ? 'market' : 'markets'} (${done} of ${total})…`);
          return coin;
        }),
      );
      if (signal?.aborted) return { ok: false, cancelled: true, reason: 'cancelled' };
      for (const [idx, item] of batch.entries()) {
        if (item.status === 'rejected') {
          if (isCancelledError(item.reason, signal)) return { ok: false, cancelled: true, reason: 'cancelled' };
          return { ok: false, reason: `1-minute prices for ${nameOf(need[i + idx] ?? 'a market')} did not arrive` };
        }
      }
    }
    return { ok: true, pricedUntil };
  };

  // Evaluate candidate windows and compare their true 10-minute losses before choosing the costliest verified winner,
  // bounding uncached candle slices once a verified drop is scored so multi-position accounts complete in one fast burst.
  interface ScoredCandidate {
    readonly cand: SearchInterval;
    readonly effectiveFrom: number;
    readonly pricedUntil: number;
    readonly best: CandidateWindow;
  }
  const scoredCandidates: ScoredCandidate[] = [];
  const scoredStarts = new Set<number>();
  const searchedRanges: { readonly fromMs: number; readonly untilMs: number }[] = [];
  let totalCompared = 0;
  let totalSkippedWindows = 0;
  let candleFetchesUsed = 0;
  let skippedForBudget = false;
  let hasVerifiedWinner = false;
  let bestVerifiedLoss = ZERO;

  for (const cand of candidates) {
    if (signal?.aborted) return CANCELLED;

    if (
      !tradeBounds &&
      hasVerifiedWinner &&
      cand.estDrop < ZERO &&
      bestVerifiedLoss < ZERO &&
      add(cand.estDrop, cand.estDrop) >= bestVerifiedLoss
    ) {
      continue;
    }

    const fillErr = await loadFillsCovering(cand.fromMs);
    if (fillErr) return fillErr;

    const verifiedFrom = Math.ceil(Math.max(baseFrom, fillState.truncatedSince ?? 0) / MINUTE_MS) * MINUTE_MS;
    if (cand.fromMs < verifiedFrom) {
      if (cand.untilMs - verifiedFrom < TEN_MINUTES_MS) {
        if (fillState.truncatedSince !== null) {
          if (!notedTruncationCutoff) {
            notedTruncationCutoff = true;
            skip(
              `more than 2,000 trades occurred since ${formatUtcMoment(verifiedFrom)}, so earlier drops before then cannot be verified completely`,
              WHY_NOT.trades,
            );
          }
        } else {
          skip(
            `earlier drop at ${formatUtcMoment(cand.fromMs)} lies before verified trade history (${formatUtcMoment(verifiedFrom)})`,
            WHY_NOT.trades,
          );
        }
        continue;
      }
    }
    const effectiveFrom = Math.max(cand.fromMs, verifiedFrom);
    if (cand.untilMs - effectiveFrom < TEN_MINUTES_MS) continue;
    if (tradeBounds && effectiveFrom > tradeBounds.searchStartUntil) continue;

    const activeCoins = activeCoinsInWindow({
      fills: fillState.lines,
      currentPositions,
      fromMs: effectiveFrom,
      untilMs: cand.untilMs,
    });
    if (activeCoins.size === 0) continue;
    if (tradeBounds && !activeCoins.has(tradeBounds.tradeCoin)) continue;

    const unsupported = [...activeCoins].filter((c) => !listedSet.has(c)).sort();
    if (unsupported.length > 0) {
      skip(
        `${formatUtcMoment(effectiveFrom)} held unpriced market ${unsupported.map(nameOf).join(', ')}`,
        `It held ${unsupported.slice(0, 3).map(nameOf).join(', ')}${unsupported.length > 3 ? ' and more' : ''}, and we have no minute prices for that.`,
      );
      continue;
    }
    if (activeCoins.size > MAX_MARKETS) {
      skip(
        `${formatUtcMoment(effectiveFrom)} had ${activeCoins.size} open markets together (limit ${MAX_MARKETS})`,
        `It traded ${activeCoins.size} markets at once. We can replay up to ${MAX_MARKETS}.`,
      );
      continue;
    }

    const names = [...activeCoins].sort();
    const leadStartMs = effectiveFrom - LEAD_MINUTES * MINUTE_MS;
    const needCount = uncachedCoins(names, leadStartMs, cand.untilMs).length;
    const maxCandleCalls = !tradeBounds && isSmallAccount ? MAX_SMALL_CANDLE_CALLS : MAX_REPLAY_CANDLE_CALLS;
    if (hasVerifiedWinner && needCount > 0 && candleFetchesUsed + needCount > maxCandleCalls) {
      skippedForBudget = true;
      continue;
    }

    const candleRes = await loadMinuteCandles(names, leadStartMs, cand.untilMs);
    candleFetchesUsed += needCount;
    if (!candleRes.ok) {
      if (candleRes.cancelled) return CANCELLED;
      skip(`${candleRes.reason} near ${formatUtcMoment(effectiveFrom)}`, WHY_NOT.prices);
      continue;
    }

    const tapes: Tape[] = [];
    for (const coin of names) {
      const spec = listedByCoin.get(coin);
      const bars = candleCache.get(coin)?.bars;
      if (!spec || !bars) continue;
      tapes.push({
        spec,
        bars,
        fills: fillState.lines.filter((f) => f.coin === coin),
        current: currentPositions.get(coin)?.size ?? ZERO,
      });
    }

    const selection = tradeBounds
      ? worstWindowWithMin(tapes, {
          from: effectiveFrom,
          until: candleRes.pricedUntil,
          maxStartMs: tradeBounds.searchStartUntil,
          requiredCoin: tradeBounds.tradeCoin,
          allowAnyChange: true,
        })
      : worstWindow(tapes, effectiveFrom, candleRes.pricedUntil);
    totalCompared += selection.compared;
    totalSkippedWindows += selection.skipped;
    searchedRanges.push({ fromMs: effectiveFrom, untilMs: candleRes.pricedUntil });
    for (const rankedWin of selection.ranked) {
      if (scoredStarts.has(rankedWin.startMs)) continue;
      scoredStarts.add(rankedWin.startMs);
      scoredCandidates.push({ cand, effectiveFrom, pricedUntil: candleRes.pricedUntil, best: rankedWin });
    }
    const best = selection.best;
    if (!best) continue;
    hasVerifiedWinner = true;
    const lossScore = best.rankLoss ?? best.loss;
    if (lossScore < bestVerifiedLoss) bestVerifiedLoss = lossScore;
  }

  // Sort all scored candidates strictly by largest verified 10-minute loss first (tie-break: newer window).
  scoredCandidates.sort((a, b) => {
    const ra = a.best.rankLoss ?? a.best.loss;
    const rb = b.best.rankLoss ?? b.best.loss;
    if (ra !== rb) return ra < rb ? -1 : 1;
    if (a.best.loss !== b.best.loss) return a.best.loss < b.best.loss ? -1 : 1;
    return b.best.startMs - a.best.startMs;
  });

  const unsearchedMiddles = candidates
    .flatMap((c) => (c.unsearchedMiddle ? [c.unsearchedMiddle] : []))
    .filter((mid) => !searchedRanges.some((r) => r.fromMs <= mid.fromMs && r.untilMs >= mid.untilMs));

  // Lazily fetched and reused across candidate windows so we never re-read account funding, ledger moves, or spot pairs.
  let fundingCache: { readonly fromMs: number; readonly untilMs: number; readonly rows: readonly RealFunding[] | null } | null = null;
  let movesCache: { readonly fromMs: number; readonly rows: readonly RealMarginMove[] | null } | null = null;
  let spotPairsCache: ReadonlyMap<string, { readonly token: number; readonly paidIn: number }> | null | undefined;

  const loadAccountFunding = async (
    startMs: number,
    untilMs: number,
  ): Promise<
    | { readonly ok: true; readonly rows: readonly RealFunding[] | null }
    | { readonly ok: false; readonly cancelled?: true; readonly reason: string }
  > => {
    if (!reads.funding) return { ok: false, reason: 'account funding history is unavailable' };
    const wantFrom = Math.floor(startMs / DAY_MS) * DAY_MS;
    if (
      fundingCache !== null &&
      fundingCache.untilMs >= untilMs &&
      ((fundingCache.rows !== null && fundingCache.fromMs <= wantFrom) || (fundingCache.rows === null && fundingCache.fromMs >= wantFrom))
    ) {
      return { ok: true, rows: fundingCache.rows };
    }
    try {
      const rows = await reads.funding(address, { fromMs: wantFrom, untilMs, ...(signal ? { signal } : {}) }, 'replay');
      if (signal?.aborted) return { ok: false, cancelled: true, reason: 'cancelled' };
      fundingCache = { fromMs: wantFrom, untilMs, rows };
      return { ok: true, rows };
    } catch (err) {
      if (isCancelledError(err, signal)) return { ok: false, cancelled: true, reason: 'cancelled' };
      return { ok: false, reason: 'account funding history could not be read' };
    }
  };

  const loadMarginMoves = async (
    startMs: number,
  ): Promise<
    | { readonly ok: true; readonly rows: readonly RealMarginMove[] | null }
    | { readonly ok: false; readonly cancelled?: true; readonly reason: string }
  > => {
    if (!reads.marginMoves && !reads.moves) return { ok: false, reason: 'deposit and transfer history is unavailable' };
    if (
      movesCache !== null &&
      ((movesCache.rows !== null && movesCache.fromMs <= startMs) || (movesCache.rows === null && movesCache.fromMs >= startMs))
    ) {
      return { ok: true, rows: movesCache.rows };
    }
    try {
      let rows: readonly RealMarginMove[] | null;
      if (reads.marginMoves) {
        rows = await reads.marginMoves(address, startMs, { turn: 'replay', ...(signal ? { signal } : {}) });
      } else if (reads.moves) {
        const res = await reads.moves(address, startMs, 'replay');
        rows = res.fromMs !== null && res.fromMs > startMs ? null : marginMovesFromRealMoves(res.lines);
      } else {
        rows = null;
      }
      if (signal?.aborted) return { ok: false, cancelled: true, reason: 'cancelled' };
      movesCache = { fromMs: startMs, rows };
      return { ok: true, rows };
    } catch (err) {
      if (isCancelledError(err, signal)) return { ok: false, cancelled: true, reason: 'cancelled' };
      return { ok: false, reason: 'deposit and transfer history could not be read' };
    }
  };

  const loadSpotPairsIfNeeded = async (
    startMs: number,
    untilMs: number,
  ): Promise<
    | { readonly ok: true; readonly pairs: ReadonlyMap<string, { readonly token: number; readonly paidIn: number }> | null }
    | { readonly ok: false; readonly cancelled: true }
  > => {
    if (money !== 'together') return { ok: true, pairs: null };
    const hasSpotFill = fillState.rawLines.some(
      (f) => f.atMs >= startMs && f.atMs <= untilMs && !isPerpFillCoin(f.coin, listedSet) && !AddressReader.isPrediction(f.coin),
    );
    if (!hasSpotFill) return { ok: true, pairs: null };
    if (spotPairsCache !== undefined) return { ok: true, pairs: spotPairsCache };
    if (!reads.coins) {
      spotPairsCache = null;
      return { ok: true, pairs: null };
    }
    try {
      const coins = await reads.coins('replay', readOpts);
      if (signal?.aborted) return { ok: false, cancelled: true };
      spotPairsCache = coins.pairs;
      return { ok: true, pairs: spotPairsCache };
    } catch (err) {
      if (isCancelledError(err, signal)) return { ok: false, cancelled: true };
      spotPairsCache = null;
      return { ok: true, pairs: null };
    }
  };

  for (const winner of scoredCandidates) {
    if (signal?.aborted) return CANCELLED;
    const { cand, effectiveFrom, pricedUntil, best } = winner;
    const { startMs, endMs, primaryCoin, held, loss } = best;

    const leadFromMs = startMs - LEAD_MINUTES * MINUTE_MS;
    const leadCandles: ReplayMarketCandles[] = [];
    const revealedCandles: ReplayMarketCandles[] = [];
    const validCoins: ListedCoin[] = [];
    const t0OpenByCoin = new Map<string, Amount>();
    let missingOpen = false;
    for (const { spec, bars } of held) {
      const candles = [...bars.values()].sort((a, b) => a.openMs - b.openMs);
      const symbol = symbolOf(spec.coin);
      validCoins.push(spec);
      leadCandles.push({ symbol, candles: candles.filter((c) => c.openMs >= leadFromMs && c.openMs < startMs) });
      revealedCandles.push({ symbol, candles: candles.filter((c) => c.openMs >= startMs && c.openMs < endMs) });
      const start = bars.get(startMs);
      if (!start) {
        missingOpen = true;
        break;
      }
      t0OpenByCoin.set(spec.coin, start.openPrice);
    }
    if (missingOpen) {
      skip(`opening prices at ${formatUtcMoment(startMs)} were incomplete`, WHY_NOT.prices);
      continue;
    }

    const targetDexForSnap = money === 'by list' ? dexOfCoin(validCoins[0]?.coin ?? '') : null;
    const targetSnapAtMs = targetDexForSnap !== null ? (lists.find((l) => l.list === targetDexForSnap)?.atMs ?? snapAtMs) : snapAtMs;
    const fillsUpToSnap = fillState.lines.filter((f) => f.atMs <= targetSnapAtMs);

    // Reconstruct every open position at T0 first (pure in-memory math) before fetching ledger / funding data.
    let anyEntryEstimated = false;
    let anyLeverageEstimated = false;
    const initialPositions: ReplayInitialPosition[] = [];
    let totalUnrealisedAtT0 = ZERO;
    let totalMinMarginNeeded = ZERO;
    let missingCoinEntry: string | null = null;

    for (const coinSpec of validCoins) {
      const t0Open = t0OpenByCoin.get(coinSpec.coin);
      if (t0Open === undefined) continue;
      const currentPos = currentPositions.get(coinSpec.coin) ?? null;
      const recon = reconstructPositionAtT0({ coin: coinSpec.coin, t0Ms: startMs, fills: fillsUpToSnap, currentPos });
      if (!recon) {
        missingCoinEntry = coinSpec.coin;
        break;
      }
      if (recon.entryEstimated) anyEntryEstimated = true;

      const pm = practiceMarket(coinSpec);
      const def = firstSetting(pm);
      const leverage = currentPos?.leverage ?? def.x;
      const marginMode: 'cross' | 'isolated' = currentPos ? (currentPos.isolated ? 'isolated' : 'cross') : def.mode;
      if (!currentPos) anyLeverageEstimated = true;

      const valueAtT0 = mul(recon.size, t0Open);
      const unrealised = sub(valueAtT0, recon.cost);
      const needed = div(abs(valueAtT0), parseAmount(String(leverage)), 'ceil');
      const isoMargin = marginMode === 'isolated' ? max(needed, sub(needed, unrealised)) : ZERO;

      initialPositions.push({
        symbol: pm.symbol,
        size: recon.size,
        cost: recon.cost,
        margin: isoMargin,
        leverage,
        marginMode,
      });
      totalUnrealisedAtT0 = add(totalUnrealisedAtT0, unrealised);
      totalMinMarginNeeded = add(totalMinMarginNeeded, max(needed, isoMargin));
    }

    if (missingCoinEntry !== null) {
      skip(`${nameOf(missingCoinEntry)} entry price at ${formatUtcMoment(startMs)} is unknown in public fills`, WHY_NOT.entry);
      continue;
    }
    if (initialPositions.length === 0) continue;

    // Rebuild exact margin-backing USDC at T0 from now through fills, funding, deposits, withdrawals, and transfers.
    report('Rebuilding starting trading money…');
    const [acctFundingRes, marginMovesRes, spotPairsRes] = await Promise.all([
      loadAccountFunding(startMs, targetSnapAtMs),
      loadMarginMoves(startMs),
      loadSpotPairsIfNeeded(startMs, targetSnapAtMs),
    ]);
    if (signal?.aborted) return CANCELLED;
    if (!acctFundingRes.ok) {
      if (acctFundingRes.cancelled) return CANCELLED;
      skip(acctFundingRes.reason, WHY_NOT.prices);
      continue;
    }
    if (!marginMovesRes.ok) {
      if (marginMovesRes.cancelled) return CANCELLED;
      skip(marginMovesRes.reason, WHY_NOT.prices);
      continue;
    }
    if (!spotPairsRes.ok) return CANCELLED;

    const rebuilt = rebuildMarginAtT0({
      money,
      lists,
      spot,
      snapAtMs: targetSnapAtMs,
      startMs,
      heldCoins: validCoins.map((c) => c.coin),
      unrealisedAtT0: totalUnrealisedAtT0,
      rawFills: fillState.rawLines,
      funding: acctFundingRes.rows,
      moves: marginMovesRes.rows,
      spotPairs: spotPairsRes.pairs,
      isPerpCoin: (coin) => isPerpFillCoin(coin, listedSet),
    });
    if (!rebuilt.ok) {
      skip(rebuilt.reason, WHY_NOT.money);
      continue;
    }

    const isolatedSum = initialPositions.reduce((sum, pos) => add(sum, pos.margin), ZERO);
    const targetEquity = downToStep(rebuilt.equityAtT0, parseAmount('0.000001'));
    if (targetEquity <= ZERO || targetEquity < totalMinMarginNeeded) {
      skip(`rebuilt trading equity at ${formatUtcMoment(startMs)} did not cover reconstructed margin`, WHY_NOT.money);
      continue;
    }

    // Fetch hourly market funding rates only if [startMs, endMs] crosses an hour boundary.
    const fundingRates: ReplayFundingRate[] = [];
    if (hourOf(endMs - 1) > hourOf(startMs)) {
      if (signal?.aborted) return CANCELLED;
      report('Checking hourly funding…');
      const rateReads = await Promise.allSettled(
        validCoins.map(async (coinSpec) => {
          // The account's own rows carry the rate of each hour it held the market: the same number, already here. Older days come added up.
          const paid = (acctFundingRes.rows ?? []).filter(
            (r) => r.coin === coinSpec.coin && r.samples === undefined && r.atMs > startMs && r.atMs < endMs,
          );
          if (paid.length > 0) return paid.map((r) => ({ coin: coinSpec.coin, timeMs: r.atMs, rate: r.rate }));
          const rows = await history.fundingHistory({
            coin: coinSpec.coin,
            startMs: hourOf(startMs),
            endMs,
            turn: 'replay',
            ...(signal ? { signal } : {}),
          });
          return rows.map((r) => ({ coin: coinSpec.coin, timeMs: r.timeMs, rate: parseAmount(r.rate) }));
        }),
      );
      if (signal?.aborted) return CANCELLED;
      let fundingMissing = false;
      for (const r of rateReads) {
        if (r.status === 'rejected' && isCancelledError(r.reason, signal)) return CANCELLED;
        if (r.status !== 'fulfilled' || !r.value.some((rate) => rate.timeMs > startMs && rate.timeMs < endMs)) {
          fundingMissing = true;
          break;
        }
        fundingRates.push(...r.value);
      }
      if (fundingMissing) {
        skip(`the window at ${formatUtcMoment(startMs)} crossed an hour with no public funding rate`, WHY_NOT.prices);
        continue;
      }
    }

    const [volumeMap, ordersTold] = await Promise.all([
      // Optional fee-tier volume read once a complete window is verified; never fails the replay.
      reads.volume(address, 'replay', readOpts).catch((err: unknown) => {
        if (isCancelledError(err, signal)) throw err;
        return null;
      }),
      reads.orders
        ? reads
            .orders(address, [...new Set(validCoins.map((c) => dexOfCoin(c.coin)))], { turn: 'replay', ...(signal ? { signal } : {}) })
            .catch((err: unknown) => {
              if (isCancelledError(err, signal)) throw err;
              return err instanceof AddressReaderError && err.code === 'unreadable' ? null : ('no answer' as const);
            })
        : null,
    ]);
    if (signal?.aborted) return CANCELLED;
    // Doing nothing without the stop they had would end with a wrong amount. An answer that didn't come may come the next time.
    if (ordersTold === 'no answer') {
      return {
        ok: false,
        failure: 'no_answer',
        words: 'Hyperliquid did not answer in time while reading stops and orders. Try again in a moment.',
      };
    }
    const ordersThen =
      ordersTold === null
        ? null
        : ordersStandingAt({
            ...ordersTold,
            fills: fillState.lines,
            tradesFromMs: Math.max(fillState.loadedFromMs, fillState.truncatedSince ?? 0),
            positions: new Map(validCoins.map((c) => [c.coin, initialPositions.find((p) => p.symbol === symbolOf(c.coin))?.size ?? ZERO])),
            startMs,
          });

    const partialSearch =
      !tradeBounds &&
      (!scannedFullReach ||
        fillState.truncatedSince !== null ||
        skippedForBudget ||
        unsearchedMiddles.length > 0 ||
        skippedNotes.length > 0 ||
        totalSkippedWindows > 0 ||
        pricedUntil < cand.untilMs);

    const gaps: string[] = [
      'Historical order book depth and tick-by-tick trades aren’t published by Hyperliquid. Both futures step through Hyperliquid’s real 1-minute candles (open, high, low and close).',
      ...wordsForOrders(ordersThen, ordersTold?.past.fromMs ?? null),
    ];
    if (skippedNotes.length > 0) {
      gaps.push(
        `Another window could not be verified completely (${skippedNotes.join('; ')}). Showing a verified ten minutes with complete, verified prices and positions.`,
      );
    }
    if (totalSkippedWindows > 0) {
      gaps.push(
        `${totalSkippedWindows} ten-minute ${totalSkippedWindows === 1 ? 'window was' : 'windows were'} skipped because of missing minute bars, non-USDC fees, or fill-sequence mismatches.`,
      );
    }
    if (skippedForBudget) {
      gaps.push(
        isSmallAccount
          ? `Stopped scanning smaller candidate drops after checking ${candleFetchesUsed} market price slices around the steepest verified drops.`
          : `Stopped scanning smaller multi-market candidate drops after checking ${candleFetchesUsed} market price slices around the steepest verified drops.`,
      );
    }
    if (unsearchedMiddles.length > 0) {
      const spans = unsearchedMiddles.map((m) => `${formatUtcMoment(m.fromMs)} to ${formatUtcMoment(m.untilMs)}`).join('; ');
      gaps.push(`A coarse portfolio step exceeded eight hours; minute-by-minute prices inside its middle (${spans}) were not scanned.`);
    }
    const searchedFrom = searchedRanges.reduce((m, r) => Math.min(m, r.fromMs), effectiveFrom);
    const searchedUntil = searchedRanges.reduce((m, r) => Math.max(m, r.untilMs), pricedUntil);
    gaps.push(
      scannedFullReach && fillState.truncatedSince === null
        ? `Compared all ${totalCompared} complete ten-minute windows across active history between ${formatUtcMoment(searchedFrom)} and ${formatUtcMoment(searchedUntil)}. Ranked by opening to closing price changes with all listed perp fills and USDC fees, before funding.`
        : `Compared ${totalCompared} complete ten-minute windows across candidate drops between ${formatUtcMoment(searchedFrom)} and ${formatUtcMoment(searchedUntil)}. Ranked by opening to closing price changes with all listed perp fills and USDC fees, before funding.`,
      money === 'together'
        ? `Starting trading money is rebuilt from the current shared USDC balance back to ${formatUtcMoment(startMs)} through perp and spot fills, funding, deposits, withdrawals and transfers. Vaults, staking and non-USDC spot coins are excluded.`
        : `Starting trading money is rebuilt from the current perpetuals balance back to ${formatUtcMoment(startMs)} through fills, funding, deposits, withdrawals and transfers. Vaults, staking and spot coins are excluded.`,
    );
    if (rebuilt.movesCash < ZERO) {
      gaps.push(
        `$${formatDollarShort(rebuilt.movesCash)} left this trading balance after ${formatUtcMoment(startMs)} (withdrawals, vault moves, or transfers), so starting trading equity at that minute was higher than now.`,
      );
    } else if (rebuilt.movesCash > ZERO) {
      gaps.push(
        `$${formatDollarShort(rebuilt.movesCash)} entered this trading balance after ${formatUtcMoment(startMs)} (deposits, vault withdrawals, or transfers), so starting trading equity at that minute was lower than now.`,
      );
    }
    gaps.push(
      'Simulated fills assume unlimited depth at the bid or ask. Candle extremes are ordered low then high for up minutes and high then low for down minutes.',
    );
    if (pricedUntil < cand.untilMs) {
      gaps.push(`New prices are still arriving. All markets use complete minutes through ${formatUtcMoment(pricedUntil)}.`);
    }
    if (anyEntryEstimated) {
      gaps.push('Some entries and open profits are estimated from reported profit and fill prices. Later additions are backed out.');
    }
    if (anyLeverageEstimated) {
      gaps.push(
        'Hyperliquid’s public history doesn’t record past leverage or margin mode for closed positions. Default exchange leverage is used.',
      );
    }
    if (!volumeMap) gaps.push('Historical trading volume is unavailable. Fees use the base simulation tier.');

    const initialCash = downToStep(sub(rebuilt.bookedAtT0, isolatedSum), parseAmount('0.000001'));
    const volume14d = volumeMap ? [...volumeMap.values()].reduce(add, ZERO) : ZERO;
    const actualEvents: ReplayEvent[] = fillState.lines
      .filter((f) => f.atMs >= startMs && f.atMs < endMs && listedSet.has(f.coin))
      .map((f) => ({
        atMs: f.atMs,
        symbol: symbolOf(f.coin),
        what: f.liquidates ? 'liquidation' : 'fill',
        side: f.side,
        size: f.size,
        price: f.price,
        fee: f.fee,
        realisedPnl: f.made,
        words: `${f.liquidates ? 'Liquidated' : f.side === 'buy' ? 'Bought' : 'Sold'} ${formatAmount(f.size)} ${f.coin} at $${formatAmount(f.price)}`,
      }));

    const steps = buildStepsFromCandles({ coins: validCoins, tenMinCandles: revealedCandles, startMs, endMs });
    const who = shown ? shortAddress(address) : 'Public trader';
    const moveTag =
      rebuilt.movesCash < ZERO
        ? ` · Before $${formatDollarShort(rebuilt.movesCash)} left`
        : rebuilt.movesCash > ZERO
          ? ` · Before $${formatDollarShort(rebuilt.movesCash)} entered`
          : '';
    return {
      ok: true,
      scenario: {
        id,
        title: tradeBounds ? `Your ${nameOf(tradeBounds.tradeCoin)} trade` : `${who} · ${nameOf(primaryCoin)} ten minutes`,
        subtitle: `${formatUtcMoment(startMs)}${moveTag}`,
        source: shown ? 'address' : 'borrowed',
        address: shown ? address : null,
        ...(tradeBounds ? { tradeScoped: true } : {}),
        ...(partialSearch ? { partialSearch: true } : {}),
        startMs,
        endMs,
        primaryMarket: tradeBounds ? tradeBounds.tradeSymbol : symbolOf(primaryCoin),
        listedCoins: validCoins,
        leadCandles,
        revealedCandles,
        steps,
        fundingRates,
        initialCash,
        initialPositions,
        initialOrders: ordersThen?.orders ?? [],
        ordersWhole: ordersThen !== null && ordersThen.whole && ordersThen.leftOut === 0,
        volume14d,
        actualEvents,
        selectionNote: tradeBounds
          ? `This was the costliest ten-minute window starting while your ${nameOf(tradeBounds.tradeCoin)} trade was open (across ${totalCompared} eligible windows). A and B start from those holdings and make their own decisions.`
          : partialSearch
            ? `This was the largest ten-minute drop across the ${totalCompared} candidate windows checked (part of the three-day history was not scanned), including public trades and USDC fees before funding. A and B start from those holdings and make their own decisions.`
            : `This was the largest ten-minute drop across all ${totalCompared} eligible windows in the verified history, including public trades and USDC fees before funding. A and B start from those holdings and make their own decisions.`,
        traderChangeBeforeFunding: loss,
        gaps,
      },
    };
  }

  if (skippedNotes.length > 0) {
    // Prices that didn't arrive may arrive the next time, so that isn't kept as an answer about the account.
    if (whyNot.includes(WHY_NOT.prices)) return { ok: false, failure: 'no_answer', words: notExactly(WHY_NOT.prices) };
    return unavailable(notExactly(whyNot.find((why) => why !== WHY_NOT.trades) ?? WHY_NOT.trades));
  }
  if (tradeBounds) {
    return unavailable(`No complete ten minutes were found while your ${nameOf(tradeBounds.tradeCoin)} trade was open.`);
  }
  return unavailable('In the last three days it had no ten minutes with a loss in an open trade.');
}
