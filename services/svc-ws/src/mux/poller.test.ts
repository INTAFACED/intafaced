import { describe, expect, it, vi } from 'vitest';
import type { DepthSink } from '../depth/hub.js';
import { CandleHub, type WireCandle } from './candle-hub.js';
import { MuxPoller } from './poller.js';
import type { CandleSource, MarketDirectory, RawTicker, TickerSource } from './sources.js';
import { TickerHub } from './ticker-hub.js';

class FakeSink implements DepthSink {
  bufferedBytes = 0;
  readonly frames: any[] = [];
  closed: { code: number; reason: string } | null = null;
  send(frame: string): void {
    this.frames.push(JSON.parse(frame));
  }
  close(code: number, reason: string): void {
    this.closed = { code, reason };
  }
}

const directory: MarketDirectory = {
  refresh: async () => undefined,
  idForSymbol: (symbol) => ({ 'BTC/USDT': 'id-btc', 'ETH/USDT': 'id-eth' })[symbol] ?? null,
  symbolFor: (id) => ({ 'id-btc': 'BTC/USDT', 'id-eth': 'ETH/USDT' })[id] ?? null,
};

function build(opts: { tickers?: RawTicker[] | Error; candles?: WireCandle[] | Error; now?: () => number } = {}) {
  const clock = opts.now ?? (() => 10 * 60_000 + 20_000);
  const tickers = new TickerHub({ highWaterBytes: 1000, maxLagTicks: 3, maxConnections: 4, throttleMs: 1000 });
  const candles = new CandleHub({ highWaterBytes: 1000, maxLagTicks: 3, maxConnections: 4 });
  const tickerSource: TickerSource = {
    fetch: vi.fn(async () => {
      if (opts.tickers instanceof Error) throw opts.tickers;
      return opts.tickers ?? [];
    }),
  };
  const candleSource: CandleSource & { latest: ReturnType<typeof vi.fn> } = {
    latest: vi.fn(async () => {
      if (opts.candles instanceof Error) throw opts.candles;
      return opts.candles ?? [];
    }),
  };
  const poller = new MuxPoller(
    { tickers, candles, tickerSource, candleSource, directory },
    { tickerPollMs: 1000, candlePollMs: 2000, flushMs: 250, clock },
    { info: vi.fn(), warn: vi.fn() },
  );
  return { tickers, candles, tickerSource, candleSource, poller };
}

describe('MuxPoller — candles', () => {
  it('reads only watched keys, with a since that covers the previous and current bucket', async () => {
    const { poller, candles, candleSource } = build({ candles: [{ t: 9 * 60_000, o: '1', h: '2', l: '1', c: '2', v: '3' }] });
    await poller.tickCandles();
    expect(candleSource.latest).not.toHaveBeenCalled();

    const sink = new FakeSink();
    candles.attach('id-btc', '1m', sink, 10 * 60_000 + 20_000);
    await poller.tickCandles();
    // now = 10m20s → current bucket starts 10m; previous 9m.
    expect(candleSource.latest).toHaveBeenCalledWith('BTC/USDT', '1m', 9 * 60_000, 3);
    expect(sink.frames.map((f) => [f.t, f.closed])).toEqual([[9 * 60_000, true]]);
  });

  it('uses the interval’s own span for the since window', async () => {
    const { poller, candles, candleSource } = build({ candles: [] });
    candles.attach('id-btc', '1h', new FakeSink(), 0);
    await poller.tickCandles();
    expect(candleSource.latest).toHaveBeenCalledWith('BTC/USDT', '1h', -3_600_000 + 0, 3);
  });

  it('a read sent just before a bucket boundary and answered just after it is still served (#9929)', async () => {
    // svc-trade's rule: refuse when since→now, by its own clock, covers more buckets than `limit`.
    const span = 60_000;
    const sent = 10 * span - 5; // svc-ws reads its clock 5 ms before 10m…
    const answered = 10 * span + 3; // …and svc-trade reads its own 3 ms after it.
    const { poller, candles, candleSource } = build({ now: () => sent });
    candleSource.latest.mockImplementation(async (_symbol: string, _interval: string, since: number, limit: number) => {
      if (Math.ceil((answered - since) / span) > limit) throw new Error('upstream answered 400');
      return [{ t: 9 * span, o: '1', h: '1', l: '1', c: '1', v: '5' }];
    });
    const sink = new FakeSink();
    candles.attach('id-btc', '1m', sink, sent);
    await poller.pollCandle('id-btc', '1m');
    expect(sink.frames).toEqual([expect.objectContaining({ type: 'candle', t: 9 * span, c: '1' })]);
  });
});
