import type { HubLogger } from '../depth/hub.js';
import { MUX_INTERVAL_MS, type MuxInterval } from './protocol.js';
import type { CandleHub, WireCandle } from './candle-hub.js';
import { lookUpMarket, type CandleSource, type MarketDirectory, type TickerSource } from './sources.js';
import type { TickerHub, TickerRow } from './ticker-hub.js';

const CANDLE_POLL_BUCKETS = 2;

const CANDLE_POLL_LIMIT = CANDLE_POLL_BUCKETS + 1;
const UNLISTED_RETRY_MS = 2_000;
const CANDLE_JITTER_MS = 50;
const MAX_SCALED_CANDLE_POLL_MS = 60_000;
const CANDLE_BACKOFF_BASE_MS = 5_000;
const CANDLE_BACKOFF_MAX_MS = 60_000;
const CANDLE_BACKOFF_FACTOR = 3;

const CANDLE_POLL_MULTIPLIER: Readonly<Record<MuxInterval, number>> = {
  '1m': 1,
  '3m': 3,
  '5m': 5,
  '15m': 7.5,
  '30m': 10,
  '1h': 15,
  '2h': 15,
  '4h': 15,
  '12h': 30,
  '1d': 30,
  '1w': 30,
};

export function candlePollIntervalMs(baseMs: number, interval: MuxInterval): number {
  const cap = Math.max(baseMs, MAX_SCALED_CANDLE_POLL_MS);
  return Math.min(cap, Math.max(baseMs, Math.round(baseMs * CANDLE_POLL_MULTIPLIER[interval])));
}

interface CandleBackoff {
  readonly failures: number;
  readonly retryAt: number;
}

export interface MuxPollerOptions {
  readonly tickerPollMs: number;
  readonly candlePollMs: number;
  readonly flushMs: number;
  readonly candleBackoffBaseMs?: number;
  readonly candleBackoffMaxMs?: number;
  readonly clock?: () => number;
}

export class MuxPoller {
  readonly #tickers: TickerHub;
  readonly #candles: CandleHub;
  readonly #tickerSource: TickerSource;
  readonly #candleSource: CandleSource;
  readonly #directory: MarketDirectory;
  readonly #options: MuxPollerOptions;
  readonly #log: HubLogger;
  readonly #clock: () => number;

  #started = false;
  #tickerTimer: ReturnType<typeof setInterval> | null = null;
  #flushTimer: ReturnType<typeof setInterval> | null = null;
  #candleTimer: ReturnType<typeof setInterval> | null = null;
  #unsubTickers: (() => void) | null = null;
  #unsubCandles: (() => void) | null = null;
  #tickerBusy = false;
  #candlesBusy = false;
  readonly #candleSeeds = new Map<string, Promise<void>>();
  readonly #lastCandleAttemptAt = new Map<string, { at: number; intervalMs: number }>();
  readonly #candleLast = new Map<string, { at: number; intervalMs: number; candles: readonly WireCandle[] | null }>();
  readonly #candleBackoff = new Map<string, CandleBackoff>();
  readonly #unlistedAt = new Map<string, number>();
  #tickerLast: { at: number; rows: readonly TickerRow[] | null } | null = null;

  constructor(
    deps: { tickers: TickerHub; candles: CandleHub; tickerSource: TickerSource; candleSource: CandleSource; directory: MarketDirectory },
    options: MuxPollerOptions,
    log: HubLogger,
  ) {
    this.#tickers = deps.tickers;
    this.#candles = deps.candles;
    this.#tickerSource = deps.tickerSource;
    this.#candleSource = deps.candleSource;
    this.#directory = deps.directory;
    this.#options = options;
    this.#log = log;
    this.#clock = options.clock ?? Date.now;
  }

  #syncTickers(): void {
    if (this.#started && this.#tickers.connections > 0) {
      if (!this.#tickerTimer) {
        this.#tickerTimer = setInterval(() => void this.tickTickers(), this.#options.tickerPollMs);
        this.#tickerTimer.unref?.();
      }
      if (!this.#flushTimer) {
        this.#flushTimer = setInterval(() => this.#tickers.flush(this.#clock()), this.#options.flushMs);
        this.#flushTimer.unref?.();
      }
      return;
    }
    if (this.#tickerTimer) {
      clearInterval(this.#tickerTimer);
      this.#tickerTimer = null;
    }
    if (this.#flushTimer) {
      clearInterval(this.#flushTimer);
      this.#flushTimer = null;
    }
  }

  #candlesNeeded(): boolean {
    return (
      this.#candles.connections > 0 ||
      this.#candles.hasRetainedIdle ||
      this.#candleLast.size > 0 ||
      this.#lastCandleAttemptAt.size > 0 ||
      this.#candleBackoff.size > 0
    );
  }

  #recordCandleFailure(key: string, now: number, intervalMs: number): number {
    const prev = this.#candleBackoff.get(key);
    const failures = (prev?.failures ?? 0) + 1;
    const base = this.#options.candleBackoffBaseMs ?? CANDLE_BACKOFF_BASE_MS;
    const max = Math.max(base, this.#options.candleBackoffMaxMs ?? CANDLE_BACKOFF_MAX_MS);
    const backoffMs = Math.min(max, base * CANDLE_BACKOFF_FACTOR ** (failures - 1));
    const delayMs = Math.max(intervalMs, backoffMs);
    this.#candleBackoff.set(key, { failures, retryAt: now + delayMs });
    return delayMs;
  }

  #syncCandles(): void {
    if (this.#started && this.#candlesNeeded()) {
      if (!this.#candleTimer) {
        this.#candleTimer = setInterval(() => void this.tickCandles(), this.#options.candlePollMs);
        this.#candleTimer.unref?.();
      }
      return;
    }
    if (this.#candleTimer) {
      clearInterval(this.#candleTimer);
      this.#candleTimer = null;
    }
  }

  start(): void {
    if (this.#started) return;
    this.#started = true;
    if (typeof this.#tickers.onConnectionsChange === 'function') {
      this.#unsubTickers = this.#tickers.onConnectionsChange(() => this.#syncTickers());
      this.#syncTickers();
    } else {
      this.#tickerTimer = setInterval(() => void this.tickTickers(), this.#options.tickerPollMs);
      this.#tickerTimer.unref?.();
      this.#flushTimer = setInterval(() => this.#tickers.flush(this.#clock()), this.#options.flushMs);
      this.#flushTimer.unref?.();
    }
    if (typeof this.#candles.onConnectionsChange === 'function') {
      this.#unsubCandles = this.#candles.onConnectionsChange(() => this.#syncCandles());
      this.#syncCandles();
    } else {
      this.#candleTimer = setInterval(() => void this.tickCandles(), this.#options.candlePollMs);
      this.#candleTimer.unref?.();
    }
  }

  stop(): void {
    this.#started = false;
    this.#unsubTickers?.();
    this.#unsubTickers = null;
    this.#unsubCandles?.();
    this.#unsubCandles = null;
    if (this.#tickerTimer) clearInterval(this.#tickerTimer);
    if (this.#flushTimer) clearInterval(this.#flushTimer);
    if (this.#candleTimer) clearInterval(this.#candleTimer);
    this.#tickerTimer = null;
    this.#flushTimer = null;
    this.#candleTimer = null;
  }

  async tickTickers(): Promise<void> {
    if (this.#tickerBusy || this.#tickers.connections === 0) return;
    this.#tickerBusy = true;
    try {
      await this.#directory.refresh();
      const raw = await this.#tickerSource.fetch();
      const checkAt = this.#clock();
      const unlisted = () => raw.filter((ticker) => this.#directory.idForSymbol(ticker.symbol) === null).map((ticker) => ticker.symbol);
      const before = unlisted();
      if (
        before.some((symbol) => {
          const seenAt = this.#unlistedAt.get(symbol);
          return seenAt === undefined || checkAt - seenAt >= UNLISTED_RETRY_MS;
        })
      ) {
        await this.#directory.refresh(true);
      }
      const after = new Set(unlisted());
      for (const symbol of this.#unlistedAt.keys()) if (!after.has(symbol)) this.#unlistedAt.delete(symbol);
      for (const symbol of after) {
        const seenAt = this.#unlistedAt.get(symbol);
        if (seenAt === undefined || checkAt - seenAt >= UNLISTED_RETRY_MS) this.#unlistedAt.set(symbol, checkAt);
      }
      const rows: TickerRow[] = [];
      for (const ticker of raw) {
        const market = this.#directory.idForSymbol(ticker.symbol);
        if (market === null) continue;
        rows.push({ market, ...ticker });
      }
      const now = this.#clock();
      this.#tickerLast = { at: now, rows };
      this.#tickers.ingest(rows, now);
    } catch (err) {
      this.#tickerLast = { at: this.#clock(), rows: null };
      this.#tickers.markUnavailable();
      this.#log.warn({ err: String(err) }, 'ws: ticker poll failed — disclosing ticker.unavailable');
    } finally {
      this.#tickerBusy = false;
    }
  }

  async demandTickers(): Promise<void> {
    const last = this.#tickerLast;
    const now = this.#clock();
    if (last !== null && now - last.at < this.#options.tickerPollMs) {
      if (last.rows !== null) this.#tickers.ingest(last.rows, now);
      else this.#tickers.markUnavailable();
      return;
    }
    await this.tickTickers();
  }

  async demandCandle(marketId: string, interval: MuxInterval): Promise<void> {
    this.#syncCandles();
    const key = `${marketId}|${interval}`;
    const inFlight = this.#candleSeeds.get(key);
    if (inFlight) return inFlight;
    const now = this.#clock();
    const backoff = this.#candleBackoff.get(key);
    if (backoff !== undefined && now < backoff.retryAt) {
      this.#candles.markUnavailable(marketId, interval);
      return;
    }
    const intervalMs = candlePollIntervalMs(this.#options.candlePollMs, interval);
    const last = this.#candleLast.get(key);
    if (last !== undefined && now - last.at < intervalMs) {
      if (last.candles !== null) this.#candles.ingest(marketId, interval, last.candles, now);
      else this.#candles.markUnavailable(marketId, interval);
      return;
    }
    await this.pollCandle(marketId, interval);
  }

  async tickCandles(): Promise<void> {
    if (this.#candlesBusy) return;
    this.#candlesBusy = true;
    try {
      this.#candles.sweepIdle(this.#clock());
      const active = this.#candles.activeKeys;
      const activeKeys = new Set(active.map(({ marketId, interval }) => `${marketId}|${interval}`));
      await Promise.all(active.map(({ marketId, interval }) => this.pollCandle(marketId, interval)));
      const now = this.#clock();
      for (const [key, entry] of this.#candleLast) {
        if (!activeKeys.has(key) && now - entry.at >= 2 * entry.intervalMs) this.#candleLast.delete(key);
      }
      for (const [key, entry] of this.#lastCandleAttemptAt) {
        if (!activeKeys.has(key) && now - entry.at >= 2 * entry.intervalMs) this.#lastCandleAttemptAt.delete(key);
      }
      for (const [key, backoff] of this.#candleBackoff) {
        if (!activeKeys.has(key) && now >= backoff.retryAt) this.#candleBackoff.delete(key);
      }
    } finally {
      this.#candlesBusy = false;
      if (this.#unsubCandles) this.#syncCandles();
    }
  }

  pollCandle(marketId: string, interval: MuxInterval): Promise<void> {
    const key = `${marketId}|${interval}`;
    const inFlight = this.#candleSeeds.get(key);
    if (inFlight) return inFlight;
    const now = this.#clock();
    const backoff = this.#candleBackoff.get(key);
    if (backoff !== undefined && now < backoff.retryAt) return Promise.resolve();
    const intervalMs = candlePollIntervalMs(this.#options.candlePollMs, interval);
    const last = this.#lastCandleAttemptAt.get(key);
    if (last !== undefined && now - last.at < Math.max(0, intervalMs - CANDLE_JITTER_MS)) return Promise.resolve();
    this.#lastCandleAttemptAt.set(key, { at: now, intervalMs });
    const run = (async () => {
      try {
        const symbol = await lookUpMarket(this.#directory, () => this.#directory.symbolFor(marketId));
        if (symbol === null) {
          const failedAt = this.#clock();
          const retryInMs = this.#recordCandleFailure(key, failedAt, intervalMs);
          this.#candleLast.set(key, { at: failedAt, intervalMs, candles: null });
          this.#candles.markUnavailable(marketId, interval);
          this.#log.warn({ marketId, retryInMs }, 'ws: candle poll skipped — market has no listed symbol');
          return;
        }
        const fetchedAt = this.#clock();
        const span = MUX_INTERVAL_MS[interval];
        const since = Math.floor(fetchedAt / span) * span - span;
        const candles = await this.#candleSource.latest(symbol, interval, since, CANDLE_POLL_LIMIT);
        this.#candleBackoff.delete(key);
        this.#candleLast.set(key, { at: fetchedAt, intervalMs, candles });
        this.#candles.ingest(marketId, interval, candles, fetchedAt);
      } catch (err) {
        const failedAt = this.#clock();
        const retryInMs = this.#recordCandleFailure(key, failedAt, intervalMs);
        this.#candleLast.set(key, { at: failedAt, intervalMs, candles: null });
        this.#candles.markUnavailable(marketId, interval);
        this.#log.warn({ marketId, interval, retryInMs, err: String(err) }, 'ws: candle poll failed — disclosing candles.unavailable');
      } finally {
        this.#candleSeeds.delete(key);
      }
    })();
    this.#candleSeeds.set(key, run);
    return run;
  }
}
