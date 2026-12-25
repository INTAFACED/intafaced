import { applyDelta, bookFromSnapshot, type DepthBook, type DepthDelta, type DepthSnapshot } from '@intafaced/market-data';
import { describe, expect, it, vi } from 'vitest';
import { DepthHub, type DepthSink } from '../depth/hub.js';
import type { DepthSource } from '../depth/source.js';
import { TradeHub } from '../trade/hub.js';
import { CandleHub } from './candle-hub.js';
import { MarkHub } from './mark-hub.js';
import { MuxSession, muxEnvelopeCacheFor, type MuxSocket } from './session.js';
import { TickerHub, type TickerRow } from './ticker-hub.js';

const settle = (): Promise<void> => new Promise<void>((resolve) => setImmediate(resolve));

class FakeSink implements DepthSink {
  readonly frames: string[] = [];
  bufferedBytes = 0;
  closed: { code: number; reason: string } | null = null;
  onSend?: (frame: string) => void;

  send(frame: string): void {
    this.frames.push(frame);
    this.onSend?.(frame);
  }

  close(code: number, reason: string): void {
    this.closed ??= { code, reason };
  }
}

class FakeMuxSocket implements MuxSocket {
  readonly frames: string[] = [];
  bufferedBytes = 0;
  closed: { code: number; reason: string } | null = null;

  send(frame: string): void {
    this.frames.push(frame);
  }

  close(code: number, reason: string): void {
    this.closed ??= { code, reason };
  }
}

function depthSnapshot(marketId: string, sequence: number, bidPrice: string, askPrice: string): DepthSnapshot {
  return {
    type: 'snapshot',
    marketId,
    sequence,
    bids: [[bidPrice, '2']],
    asks: [[askPrice, '3']],
  };
}

function rebuildBook(frames: readonly string[]): DepthBook {
  let book: DepthBook | null = null;
  for (const raw of frames) {
    const parsed = JSON.parse(raw) as DepthSnapshot | DepthDelta;
    if (parsed.type === 'snapshot') {
      book = bookFromSnapshot(parsed);
    } else {
      expect(book).not.toBeNull();
      const applied = applyDelta(book!, parsed);
      expect(applied.ok).toBe(true);
      if (applied.ok) book = applied.book;
    }
  }
  expect(book).not.toBeNull();
  return book!;
}

function tickerRow(market: string, symbol: string, last: string): TickerRow {
  return {
    market,
    symbol,
    last,
    change24h: '1',
    changePct24h: '1',
    high: last,
    low: last,
    volume: '10',
    quoteVolume: '100',
    bid: last,
    ask: last,
    spread: '0',
  };
}

describe('svc-ws hub market indexing, snapshot cache, and mux envelope cache', () => {
  // Catches: DepthHub market-indexed fan-out delivering cross-market frames, skipping subscribers when one detaches during delivery, or serving stale cached snapshots after sequence/level updates; types and lint cannot verify runtime Set iteration or cache invalidation.
  it('DepthHub routes per market, handles unsubscribe during delivery, and invalidates cached snapshots on every book change', async () => {
    const books = new Map<string, DepthSnapshot>([
      ['BTC-USDC', depthSnapshot('BTC-USDC', 1, '50000', '50010')],
      ['ETH-USDC', depthSnapshot('ETH-USDC', 1, '3000', '3010')],
    ]);
    const source: DepthSource = {
      markets: async () => ['BTC-USDC', 'ETH-USDC'],
      snapshot: async (marketId) => books.get(marketId)!,
    };
    const hub = new DepthHub(source, {
      depthLimit: 20,
      highWaterBytes: 10_000,
      maxLagTicks: 3,
      maxConnections: 20,
      muxMaxConnections: 20,
      marketsRefreshMs: 30_000,
    });
    await hub.refreshMarkets();

    const btcA = new FakeSink();
    const btcB = new FakeSink();
    const btcC = new FakeSink();
    const eth = new FakeSink();

    const detachA = hub.attach('BTC-USDC', btcA);
    const detachB = hub.attach('BTC-USDC', btcB);
    hub.attach('BTC-USDC', btcC);
    hub.attach('ETH-USDC', eth);
    await settle();

    expect(btcA.frames).toHaveLength(1);
    expect(btcB.frames).toEqual(btcA.frames);
    expect(btcC.frames).toEqual(btcA.frames);
    expect(eth.frames).toHaveLength(1);

    // Unsubscribe self (A) and sibling (B) mid-delivery while C stays subscribed.
    btcA.onSend = () => {
      detachA?.();
      detachB?.();
    };
    hub.ingest(depthSnapshot('BTC-USDC', 2, '50005', '50015'));

    expect(btcA.frames).toHaveLength(2);
    expect(btcB.frames).toHaveLength(1);
    expect(btcC.frames).toHaveLength(2);
    expect(eth.frames).toHaveLength(1);
    expect(rebuildBook(btcC.frames).sequence).toBe(2);
    expect(rebuildBook(eth.frames).sequence).toBe(1);

    // Late subscribers at seq 2 receive fresh snapshot (not stale seq 1).
    const late1 = new FakeSink();
    const late2 = new FakeSink();
    hub.attach('BTC-USDC', late1);
    hub.attach('BTC-USDC', late2);
    await settle();
    expect(late1.frames).toHaveLength(1);
    expect(late2.frames).toEqual(late1.frames);
    expect(rebuildBook(late1.frames).sequence).toBe(2);

    // Same-sequence level change must immediately invalidate cached snapshot.
    hub.ingest(depthSnapshot('BTC-USDC', 2, '50009', '50019'));
    const afterSameSeq = new FakeSink();
    hub.attach('BTC-USDC', afterSameSeq);
    await settle();
    expect(JSON.parse(afterSameSeq.frames[0]!) as DepthSnapshot).toMatchObject({
      type: 'snapshot',
      sequence: 2,
      bids: [['50009', '2']],
      asks: [['50019', '3']],
    });

    // Backwards sequence must immediately invalidate cached snapshot.
    hub.ingest(depthSnapshot('BTC-USDC', 1, '49900', '49910'));
    const afterRollback = new FakeSink();
    hub.attach('BTC-USDC', afterRollback);
    await settle();
    expect(JSON.parse(afterRollback.frames[0]!) as DepthSnapshot).toMatchObject({
      type: 'snapshot',
      sequence: 1,
      bids: [['49900', '2']],
    });
  });

  // Catches: CandleHub market+interval index delivering to wrong interval/market, failing on mid-delivery detach, or serving stale cached candle snapshots after OHLCV/closed updates; types and lint miss cache key collisions and invalidation bugs.
  it('CandleHub routes by market+interval, handles unsubscribe during delivery, and invalidates cached snapshots on update', () => {
    const hub = new CandleHub({ highWaterBytes: 10_000, maxLagTicks: 3, maxConnections: 20 });
    const btc1mA = new FakeSink();
    const btc1mB = new FakeSink();
    const btc5m = new FakeSink();
    const eth1m = new FakeSink();

    const detachA = hub.attach('BTC-USDC', '1m', btc1mA, 60_000);
    hub.attach('BTC-USDC', '1m', btc1mB, 60_000);
    hub.attach('BTC-USDC', '5m', btc5m, 60_000);
    hub.attach('ETH-USDC', '1m', eth1m, 60_000);

    btc1mA.onSend = () => detachA?.();
    hub.ingest('BTC-USDC', '1m', [{ t: 60_000, o: '100', h: '105', l: '99', c: '104', v: '12' }], 65_000);

    expect(btc1mA.frames).toHaveLength(1);
    expect(btc1mB.frames).toHaveLength(1);
    expect(btc5m.frames).toHaveLength(0);
    expect(eth1m.frames).toHaveLength(0);

    // Late attach gets cached snapshot at c=104.
    const late1 = new FakeSink();
    hub.attach('BTC-USDC', '1m', late1, 70_000);
    expect(JSON.parse(late1.frames[0]!)).toMatchObject({ c: '104', closed: false });

    // Update candle close & closed flag -> cached snapshot must immediately reflect c=108, closed=true.
    hub.ingest('BTC-USDC', '1m', [{ t: 60_000, o: '100', h: '109', l: '99', c: '108', v: '20' }], 120_000);
    const late2 = new FakeSink();
    hub.attach('BTC-USDC', '1m', late2, 121_000);
    expect(JSON.parse(late2.frames[0]!)).toMatchObject({ c: '108', closed: true });
  });

  // Catches: TickerHub serving stale cached snapshots after row updates or market removals, or carrying a stale ts across attach timestamps; types and lint cannot verify snapshot cache invalidation.
  it('TickerHub caches snapshot JSON per state and invalidates immediately on update or removal', () => {
    const hub = new TickerHub({ highWaterBytes: 10_000, maxLagTicks: 3, maxConnections: 20, throttleMs: 1_000 });
    const all1 = new FakeSink();
    const btc1 = new FakeSink();
    hub.attach(null, all1, 1_000);
    hub.attach('BTC-USDC', btc1, 1_000);

    hub.ingest([tickerRow('BTC-USDC', 'BTC/USDC', '50000'), tickerRow('ETH-USDC', 'ETH/USDC', '3000')], 1_000);
    expect(JSON.parse(all1.frames[0]!)).toMatchObject({
      type: 'snapshot',
      ts: 1_000,
      tickers: [
        expect.objectContaining({ market: 'BTC-USDC', last: '50000' }),
        expect.objectContaining({ market: 'ETH-USDC', last: '3000' }),
      ],
    });

    // Burst attach at same ts reuses exact frame; attach at later ts preserves exact ts with updated cache.
    const all2 = new FakeSink();
    const btc2 = new FakeSink();
    hub.attach(null, all2, 1_000);
    hub.attach('BTC-USDC', btc2, 1_500);
    expect(all2.frames[0]).toBe(all1.frames[0]);
    expect(JSON.parse(btc2.frames[0]!)).toMatchObject({
      type: 'snapshot',
      ts: 1_500,
      tickers: [expect.objectContaining({ market: 'BTC-USDC', last: '50000' })],
    });

    // Update BTC and remove ETH -> cached all-market and single-market snapshots invalidate immediately.
    hub.ingest([tickerRow('BTC-USDC', 'BTC/USDC', '51000')], 2_000);
    const all3 = new FakeSink();
    const btc3 = new FakeSink();
    hub.attach(null, all3, 2_000);
    hub.attach('BTC-USDC', btc3, 2_000);
    expect(JSON.parse(all3.frames[0]!)).toMatchObject({
      type: 'snapshot',
      ts: 2_000,
      tickers: [expect.objectContaining({ market: 'BTC-USDC', last: '51000' })],
    });
    expect(JSON.parse(btc3.frames[0]!)).toMatchObject({
      type: 'snapshot',
      ts: 2_000,
      tickers: [expect.objectContaining({ market: 'BTC-USDC', last: '51000' })],
    });
  });

  // Catches: MarkHub serving a stale cached snapshot after incremental mark changes, timestamp changes, or down->recovery; types and lint cannot detect stale snapshot reuse.
  it('MarkHub caches current snapshot and invalidates immediately on updates and recovery', () => {
    const hub = new MarkHub({ highWaterBytes: 10_000, maxLagTicks: 3, maxConnections: 20, onWatched: () => undefined });
    const a = new FakeSink();
    hub.attach(a);

    hub.receive(
      {
        whole: true,
        marks: new Map([
          ['BTC-PERP', '100'],
          ['ETH-PERP', '20'],
        ]),
      },
      10,
    );
    const b = new FakeSink();
    hub.attach(b);
    expect(b.frames[0]).toBe(a.frames[0]);

    hub.receive({ whole: false, marks: new Map([['BTC-PERP', '101']]) }, 20);
    const c = new FakeSink();
    hub.attach(c);
    expect(JSON.parse(c.frames[0]!)).toEqual({ type: 'snapshot', at: 20, marks: { 'BTC-PERP': '101', 'ETH-PERP': '20' } });

    hub.down();
    hub.receive({ whole: true, marks: new Map([['BTC-PERP', '99']]) }, 30);
    const d = new FakeSink();
    hub.attach(d);
    expect(JSON.parse(d.frames[0]!)).toEqual({ type: 'snapshot', at: 30, marks: { 'BTC-PERP': '99' } });
  });

  // Catches: MuxSession envelope cache returning stale frames across ticks, bleeding across markets/channels, or leaking cache slots after disconnect; types and lint miss reference-keyed cache lifecycle bugs.
  it('MuxSession caches wrapped envelopes across subscribers for identical frames, invalidates on new frames, and releases slots on close', async () => {
    const source: DepthSource = {
      markets: async () => ['BTC-PERP'],
      snapshot: async () => depthSnapshot('BTC-PERP', 1, '60000', '60010'),
    };
    const depth = new DepthHub(source, {
      depthLimit: 20,
      highWaterBytes: 10_000,
      maxLagTicks: 3,
      maxConnections: 20,
      muxMaxConnections: 20,
      marketsRefreshMs: 30_000,
    });
    await depth.refreshMarkets();
    const trades = new TradeHub({
      highWaterBytes: 10_000,
      maxLagTicks: 3,
      maxConnections: 20,
      muxMaxConnections: 20,
      recentLimit: 5,
      ensureKnownMarket: async () => true,
    });
    const tickers = new TickerHub({ highWaterBytes: 10_000, maxLagTicks: 3, maxConnections: 20, throttleMs: 1_000 });
    const candles = new CandleHub({ highWaterBytes: 10_000, maxLagTicks: 3, maxConnections: 20 });
    const marks = new MarkHub({ highWaterBytes: 10_000, maxLagTicks: 3, maxConnections: 20, onWatched: () => undefined });
    const log = { info: () => undefined, warn: () => undefined };
    const resolver = { resolve: vi.fn(async (input: string) => ({ id: input, symbol: input })) };

    const makeSession = () => {
      const sock = new FakeMuxSocket();
      const session = new MuxSession(sock, {
        depth,
        trades,
        tickers,
        candles,
        marks,
        resolver,
        maxSubscriptions: 10,
        maxOpsPerSecond: 10,
        highWaterBytes: 10_000,
        log,
      });
      expect(session.start()).toBe(true);
      return { sock, session };
    };

    const s1 = makeSession();
    const s2 = makeSession();
    const s3 = makeSession();
    const subMsg = JSON.stringify({ op: 'subscribe', id: '1', channels: [{ ch: 'book', market: 'BTC-PERP' }] });
    s1.session.onMessage(subMsg);
    s2.session.onMessage(subMsg);
    s3.session.onMessage(subMsg);
    await settle();
    await settle();

    const cache = muxEnvelopeCacheFor(depth);
    expect(cache.size).toBe(1);
    const missesBeforeTick = cache.misses;
    const hitsBeforeTick = cache.hits;

    depth.ingest(depthSnapshot('BTC-PERP', 2, '60005', '60015'));
    expect(cache.misses - missesBeforeTick).toBe(1);
    expect(cache.hits - hitsBeforeTick).toBe(2);

    const dataFrames = (sock: FakeMuxSocket) => sock.frames.filter((f) => f.startsWith('{"ch":"book"'));
    expect(dataFrames(s1.sock).at(-1)).toBe(dataFrames(s2.sock).at(-1));
    expect(dataFrames(s1.sock).at(-1)).toBe(dataFrames(s3.sock).at(-1));
    expect(JSON.parse(dataFrames(s1.sock).at(-1)!)).toMatchObject({
      ch: 'book',
      market: 'BTC-PERP',
      data: { type: 'delta', marketId: 'BTC-PERP', sequence: 2 },
    });

    // Next frame must invalidate single-slot cache and deliver seq 3.
    depth.ingest(depthSnapshot('BTC-PERP', 3, '60008', '60018'));
    expect(cache.misses - missesBeforeTick).toBe(2);
    expect(cache.hits - hitsBeforeTick).toBe(4);
    expect(JSON.parse(dataFrames(s2.sock).at(-1)!)).toMatchObject({
      ch: 'book',
      market: 'BTC-PERP',
      data: { type: 'delta', marketId: 'BTC-PERP', sequence: 3 },
    });

    s1.session.onClose();
    s2.session.onClose();
    expect(cache.size).toBe(1);
    s3.session.onClose();
    expect(cache.size).toBe(0);
  });
});
