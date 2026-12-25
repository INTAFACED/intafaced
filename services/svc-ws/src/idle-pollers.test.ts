import { describe, expect, it, vi } from 'vitest';
import type { DepthSnapshot } from '@intafaced/market-data';
import { DepthHub, type DepthSink } from './depth/hub.js';
import { DepthPoller } from './depth/poller.js';
import type { DepthSource } from './depth/source.js';
import { CandleHub } from './mux/candle-hub.js';
import { candlePollIntervalMs, MuxPoller } from './mux/poller.js';
import { MuxSourceError, type CandleSource, type MarketDirectory, type TickerSource } from './mux/sources.js';
import { TickerHub } from './mux/ticker-hub.js';

const NO_LOG = { info: () => undefined, warn: () => undefined };

function fakeSink(): DepthSink & { readonly frames: string[] } {
  const frames: string[] = [];
  return {
    frames,
    bufferedBytes: 0,
    send(frame) {
      frames.push(frame);
    },
    close() {},
  };
}

describe('svc-ws idle pollers', () => {
  it('DepthPoller skips depth ticks and market refreshes when 0 clients are subscribed, and resumes on attach', async () => {
    vi.useFakeTimers();
    try {
      let marketCalls = 0;
      let snapshotCalls = 0;
      const snapshot: DepthSnapshot = {
        type: 'snapshot',
        marketId: 'BTC-USDC',
        sequence: 1,
        bids: [['100', '1']],
        asks: [['101', '1']],
      };
      const source: DepthSource = {
        async markets() {
          marketCalls += 1;
          return ['BTC-USDC'];
        },
        async snapshot() {
          snapshotCalls += 1;
          return snapshot;
        },
      };
      const hub = new DepthHub(
        source,
        {
          depthLimit: 20,
          highWaterBytes: 1_000_000,
          maxLagTicks: 10,
          maxConnections: 10,
          marketsRefreshMs: 5_000,
        },
        NO_LOG,
      );
      await hub.refreshMarkets();
      expect(marketCalls).toBe(1);

      const poller = new DepthPoller(source, hub, { intervalMs: 250, depthLimit: 20, marketsRefreshMs: 5_000 }, NO_LOG);
      poller.start();

      // Advance well past both depth and market refresh intervals with 0 clients.
      await vi.advanceTimersByTimeAsync(15_000);
      expect(snapshotCalls).toBe(0);
      expect(marketCalls).toBe(1);

      // Attaching a subscriber arms the poller immediately.
      const detach = hub.attach('BTC-USDC', fakeSink());
      expect(detach).not.toBeNull();
      await vi.advanceTimersByTimeAsync(600);
      expect(snapshotCalls).toBeGreaterThanOrEqual(2);

      // Detaching the last subscriber stops polling again.
      detach!();
      const settledSnapshots = snapshotCalls;
      await vi.advanceTimersByTimeAsync(5_000);
      expect(snapshotCalls).toBe(settledSnapshots);

      poller.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  // Catches: cold-market book WS waiting 0-250ms for the poll interval before opening the venue book stream, or an unlisted market id reaching VenueBookPush; types and existing idle-timer tests miss both.
  it('DepthPoller pushes watched markets to VenueBookPush immediately on attach and never forwards unlisted markets', async () => {
    vi.useFakeTimers();
    try {
      const wanted: string[][] = [];
      const source: DepthSource = {
        async markets() {
          return ['BTC-USDC', 'ETH-USDC'];
        },
        async snapshot(marketId) {
          return {
            type: 'snapshot',
            marketId,
            sequence: 1,
            bids: [['100', '1']],
            asks: [['101', '1']],
          };
        },
      };
      const hub = new DepthHub(
        source,
        {
          depthLimit: 20,
          highWaterBytes: 1_000_000,
          maxLagTicks: 10,
          maxConnections: 10,
          marketsRefreshMs: 5_000,
        },
        NO_LOG,
      );
      await hub.refreshMarkets();

      const poller = new DepthPoller(
        source,
        hub,
        {
          intervalMs: 250,
          depthLimit: 20,
          marketsRefreshMs: 5_000,
          push: {
            books: {
              want: (markets) => wanted.push([...markets]),
              mode: () => 'opening',
              last: () => null,
              stop: () => {},
            },
          },
        },
        NO_LOG,
      );
      poller.start();
      wanted.length = 0;

      // Attaching a known market notifies VenueBookPush synchronously without waiting for the 250ms interval.
      const detachBtc = hub.attach('BTC-USDC', fakeSink());
      expect(detachBtc).not.toBeNull();
      expect(wanted).toEqual([['BTC-USDC']]);

      // An unlisted market id never reaches VenueBookPush.
      const detachBad = hub.attach('UNLISTED-MARKET', fakeSink());
      expect(detachBad).not.toBeNull();
      await vi.advanceTimersByTimeAsync(0);
      expect(wanted).toEqual([['BTC-USDC']]);

      // Detaching immediately clears the stream before the next poll tick.
      detachBtc!();
      expect(wanted).toEqual([['BTC-USDC'], []]);

      poller.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it('MuxPoller skips ticker/flush/candle timers when 0 clients are subscribed and activates on attach', async () => {
    vi.useFakeTimers();
    try {
      let tickerFetches = 0;
      let candleFetches = 0;
      const directory: MarketDirectory = {
        async refresh() {},
        idForSymbol: (s) => s,
        symbolFor: (id) => id,
      };
      const tickerSource: TickerSource = {
        async fetch() {
          tickerFetches += 1;
          return [
            {
              symbol: 'BTC-USDC',
              last: '100',
              change24h: '1',
              changePct24h: '1',
              high: '101',
              low: '99',
              volume: '10',
              quoteVolume: '1000',
              bid: '99.5',
              ask: '100.5',
              spread: '1',
            },
          ];
        },
      };
      const candleSource: CandleSource = {
        async latest() {
          candleFetches += 1;
          return [{ t: 0, o: '100', h: '101', l: '99', c: '100', v: '1' }];
        },
      };

      const tickers = new TickerHub({ highWaterBytes: 1_000_000, maxLagTicks: 10, maxConnections: 10, throttleMs: 500 }, NO_LOG);
      const candles = new CandleHub({ highWaterBytes: 1_000_000, maxLagTicks: 10, maxConnections: 10, retainMs: 1_000 }, NO_LOG);
      const poller = new MuxPoller(
        { tickers, candles, tickerSource, candleSource, directory },
        { tickerPollMs: 1_000, candlePollMs: 1_000, flushMs: 250 },
        NO_LOG,
      );
      poller.start();

      // With 0 clients, no timer is armed and nothing polls.
      expect(vi.getTimerCount()).toBe(0);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(tickerFetches).toBe(0);
      expect(candleFetches).toBe(0);

      // Subscribing to tickers arms ticker + flush timers and polls; detaching clears them.
      const detachTicker = tickers.attach(null, fakeSink());
      expect(detachTicker).not.toBeNull();
      expect(vi.getTimerCount()).toBe(2);
      await vi.advanceTimersByTimeAsync(1_100);
      expect(tickerFetches).toBeGreaterThanOrEqual(1);
      detachTicker!();
      expect(vi.getTimerCount()).toBe(0);

      // Subscribing to candles arms candle timer; detaching lets retained cache expire and clears timer.
      const detachCandle = candles.attach('BTC-USDC', '1m', fakeSink());
      expect(detachCandle).not.toBeNull();
      expect(vi.getTimerCount()).toBe(1);
      await vi.advanceTimersByTimeAsync(1_100);
      expect(candleFetches).toBeGreaterThanOrEqual(1);
      detachCandle!();
      await vi.advanceTimersByTimeAsync(5_000);
      expect(vi.getTimerCount()).toBe(0);

      poller.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it('scales candle poll cadence by timeframe so 1h candles do not poll every 2s', async () => {
    expect(candlePollIntervalMs(2_000, '1m')).toBe(2_000);
    expect(candlePollIntervalMs(2_000, '5m')).toBe(10_000);
    expect(candlePollIntervalMs(2_000, '15m')).toBe(15_000);
    expect(candlePollIntervalMs(2_000, '1h')).toBe(30_000);
    expect(candlePollIntervalMs(2_000, '4h')).toBe(30_000);
    expect(candlePollIntervalMs(2_000, '1d')).toBe(60_000);

    vi.useFakeTimers();
    try {
      const calls: string[] = [];
      const directory: MarketDirectory = {
        async refresh() {},
        idForSymbol: (s) => s,
        symbolFor: (id) => id,
      };
      const tickerSource: TickerSource = {
        async fetch() {
          return [];
        },
      };
      const candleSource: CandleSource = {
        async latest(symbol, interval) {
          calls.push(`${symbol}:${interval}`);
          return [{ t: 0, o: '100', h: '101', l: '99', c: '100', v: '1' }];
        },
      };
      const tickers = new TickerHub({ highWaterBytes: 1_000_000, maxLagTicks: 10, maxConnections: 10, throttleMs: 500 }, NO_LOG);
      const candles = new CandleHub({ highWaterBytes: 1_000_000, maxLagTicks: 10, maxConnections: 10, retainMs: 2_000 }, NO_LOG);
      const poller = new MuxPoller(
        { tickers, candles, tickerSource, candleSource, directory },
        { tickerPollMs: 1_000, candlePollMs: 2_000, flushMs: 250 },
        NO_LOG,
      );
      poller.start();

      const d1m = candles.attach('BTC-USDC', '1m', fakeSink());
      const d1h = candles.attach('BTC-USDC', '1h', fakeSink());
      expect(d1m).not.toBeNull();
      expect(d1h).not.toBeNull();

      await vi.advanceTimersByTimeAsync(20_000);
      expect(calls.filter((c) => c === 'BTC-USDC:1m').length).toBe(10);
      expect(calls.filter((c) => c === 'BTC-USDC:1h').length).toBe(1);

      await vi.advanceTimersByTimeAsync(12_000);
      expect(calls.filter((c) => c === 'BTC-USDC:1h').length).toBe(2);

      d1m?.();
      d1h?.();
      poller.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it('backs off exponentially on candle 503 errors and resets on recovery', async () => {
    vi.useFakeTimers();
    try {
      let failing = true;
      let attempts = 0;
      let warns = 0;
      const log = {
        info: () => undefined,
        warn: () => {
          warns += 1;
        },
      };
      const directory: MarketDirectory = {
        async refresh() {},
        idForSymbol: (s) => s,
        symbolFor: (id) => id,
      };
      const tickerSource: TickerSource = {
        async fetch() {
          return [];
        },
      };
      const candleSource: CandleSource = {
        async latest() {
          attempts += 1;
          if (failing) throw new MuxSourceError('upstream answered 503', 503);
          return [{ t: 0, o: '100', h: '101', l: '99', c: '100', v: '1' }];
        },
      };
      const tickers = new TickerHub({ highWaterBytes: 1_000_000, maxLagTicks: 10, maxConnections: 10, throttleMs: 500 }, log);
      const candles = new CandleHub({ highWaterBytes: 1_000_000, maxLagTicks: 10, maxConnections: 10, retainMs: 2_000 }, log);
      const poller = new MuxPoller(
        { tickers, candles, tickerSource, candleSource, directory },
        { tickerPollMs: 1_000, candlePollMs: 2_000, flushMs: 250 },
        log,
      );
      poller.start();

      const detach = candles.attach('xyz:TSLA-PERP', '1m', fakeSink());
      expect(detach).not.toBeNull();

      // First tick at 2s fails -> 5s backoff (retries at 8s tick).
      await vi.advanceTimersByTimeAsync(2_000);
      expect(attempts).toBe(1);
      expect(warns).toBe(1);

      // Demand during backoff discloses unavailable without calling upstream.
      await poller.demandCandle('xyz:TSLA-PERP', '1m');
      expect(attempts).toBe(1);

      // Ticks at 4s and 6s stay quiet; tick at 8s retries -> 15s backoff (next retry at 24s).
      await vi.advanceTimersByTimeAsync(4_000);
      expect(attempts).toBe(1);
      await vi.advanceTimersByTimeAsync(2_000);
      expect(attempts).toBe(2);

      // Next 14s (ticks 10s..22s) stay quiet; tick at 24s retries -> 45s backoff.
      await vi.advanceTimersByTimeAsync(14_000);
      expect(attempts).toBe(2);
      await vi.advanceTimersByTimeAsync(2_000);
      expect(attempts).toBe(3);

      // Recover before the 45s backoff ends; next retry succeeds and restores 2s cadence.
      failing = false;
      await vi.advanceTimersByTimeAsync(44_000);
      expect(attempts).toBe(3);
      await vi.advanceTimersByTimeAsync(2_000);
      expect(attempts).toBe(4);
      await vi.advanceTimersByTimeAsync(2_000);
      expect(attempts).toBe(5);

      detach?.();
      poller.stop();
    } finally {
      vi.useRealTimers();
    }
  });
});
