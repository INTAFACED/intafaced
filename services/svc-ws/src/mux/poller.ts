import type { HubLogger } from '../depth/hub.js';
import { MUX_INTERVAL_MS, type MuxInterval } from './protocol.js';
import type { CandleHub, WireCandle } from './candle-hub.js';
import { lookUpMarket, type CandleSource, type MarketDirectory, type TickerSource } from './sources.js';
import type { TickerHub, TickerRow } from './ticker-hub.js';

const CANDLE_POLL_BUCKETS = 2;

const CANDLE_POLL_LIMIT = CANDLE_POLL_BUCKETS + 1;
const UNLISTED_RETRY_MS = 2_000;
const CANDLE_JITTER_MS = 50;

export interface MuxPollerOptions {
  readonly tickerPollMs: number;
  readonly candlePollMs: number;
  readonly flushMs: number;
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

  #timers: ReturnType<typeof setInterval>[] = [];
  #tickerBusy = false;
  #candlesBusy = false;
  readonly #candleSeeds = new Map<string, Promise<void>>();
  readonly #lastCandleAttemptAt = new Map<string, number>();
  readonly #candleLast = new Map<string, { at: number; candles: readonly WireCandle[] | null }>();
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

  start(): void {
    if (this.#timers.length > 0) return;
    const every = (fn: () => void, ms: number) => {
      const timer = setInterval(fn, ms);
      timer.unref?.();
      this.#timers.push(timer);
    };
    every(() => void this.tickTickers(), this.#options.tickerPollMs);
    every(() => this.#tickers.flush(this.#clock()), this.#options.flushMs);
    every(() => void this.tickCandles(), this.#options.candlePollMs);
  }

  stop(): void {
    for (const timer of this.#timers) clearInterval(timer);
    this.#timers = [];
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
    const key = `${marketId}|${interval}`;
    const inFlight = this.#candleSeeds.get(key);
    if (inFlight) return inFlight;
    const last = this.#candleLast.get(key);
    const now = this.#clock();
    if (last !== undefined && now - last.at < this.#options.candlePollMs) {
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
      await Promise.all(this.#candles.activeKeys.map(({ marketId, interval }) => this.pollCandle(marketId, interval)));
      const horizon = this.#clock() - 2 * this.#options.candlePollMs;
      for (const [key, entry] of this.#candleLast) if (entry.at < horizon) this.#candleLast.delete(key);
      for (const [key, at] of this.#lastCandleAttemptAt) if (at < horizon) this.#lastCandleAttemptAt.delete(key);
    } finally {
      this.#candlesBusy = false;
    }
  }

  pollCandle(marketId: string, interval: MuxInterval): Promise<void> {
    const key = `${marketId}|${interval}`;
    const inFlight = this.#candleSeeds.get(key);
    if (inFlight) return inFlight;
    const now = this.#clock();
    const last = this.#lastCandleAttemptAt.get(key);
    if (last !== undefined && now - last < Math.max(0, this.#options.candlePollMs - CANDLE_JITTER_MS)) return Promise.resolve();
    this.#lastCandleAttemptAt.set(key, now);
    const run = (async () => {
      try {
        const symbol = await lookUpMarket(this.#directory, () => this.#directory.symbolFor(marketId));
        if (symbol === null) {
          this.#candleLast.set(key, { at: this.#clock(), candles: null });
          this.#candles.markUnavailable(marketId, interval);
          this.#log.warn({ marketId }, 'ws: candle poll skipped — market has no listed symbol');
          return;
        }
        const now = this.#clock();
        const span = MUX_INTERVAL_MS[interval];
        const since = Math.floor(now / span) * span - span;
        const candles = await this.#candleSource.latest(symbol, interval, since, CANDLE_POLL_LIMIT);
        this.#candleLast.set(key, { at: now, candles });
        this.#candles.ingest(marketId, interval, candles, now);
      } catch (err) {
        this.#candleLast.set(key, { at: this.#clock(), candles: null });
        this.#candles.markUnavailable(marketId, interval);
        this.#log.warn({ marketId, interval, err: String(err) }, 'ws: candle poll failed — disclosing candles.unavailable');
      } finally {
        this.#candleSeeds.delete(key);
      }
    })();
    this.#candleSeeds.set(key, run);
    return run;
  }
}
