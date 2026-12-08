import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TradeHub, type TradeSink } from './hub.js';
import { VenueTradesPush } from './venue-push.js';

/**
 * A venue market's prints reach svc-ws as svc-trade pushes them, and the trade hub sends each to the market's
 * watchers once, with the venue's trade id, then says the push is live; a refusal or a break says it is unavailable. A
 * small HTTP server stands in for svc-trade's `GET /api/v1/venue/public-trades/stream`, so the stream and its breaks are
 * real sockets; the hub is the real one. Every figure is TEST.
 */

const MARKET = 'BTC-PERP';
const ENGINE = '0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d';

class RecordingSink implements TradeSink {
  readonly frames: Array<Record<string, unknown>> = [];
  bufferedBytes = 0;
  send(frame: string): void {
    this.frames.push(JSON.parse(frame) as Record<string, unknown>);
  }
  close(): void {}
}

const print = (tradeId: string, price: string, side: 'buy' | 'sell' = 'buy') => ({
  tradeId,
  symbol: MARKET,
  price,
  amount: '0.5',
  takerSide: side,
  tradedAt: '2026-12-05T10:00:00.000Z',
});
const event = (prints: unknown[]) => `data: ${JSON.stringify({ value: prints, test: true })}\n\n`;

interface Stand {
  url: string;
  paths: string[];
  streams: http.ServerResponse[];
  first: unknown[];
  answer: { status: number; body: unknown } | null;
  close: () => Promise<void>;
}

const stands: Stand[] = [];
const pushes: VenueTradesPush[] = [];
afterEach(async () => {
  for (const p of pushes.splice(0)) p.stop();
  for (const s of stands.splice(0)) await s.close();
});

async function svcTrade(): Promise<Stand> {
  const stand: Stand = { url: '', paths: [], streams: [], first: [], answer: null, close: async () => {} };
  const server = http.createServer((req, res) => {
    stand.paths.push(req.url ?? '');
    if (stand.answer) {
      res.writeHead(stand.answer.status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(stand.answer.body));
      return;
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write(event(stand.first));
    stand.streams.push(res);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  stand.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  stand.close = async () => {
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  };
  stands.push(stand);
  return stand;
}

function wire(stand: Stand) {
  let hub!: TradeHub;
  const push = new VenueTradesPush(
    { tradeUrl: stand.url, retryMs: 20, log: { info: () => undefined, warn: () => undefined } },
    {
      prints: (_m, prints) => {
        for (const p of prints) hub.ingestVenue(p);
      },
      status: (m, code) => hub.status(m, code),
    },
  );
  pushes.push(push);
  hub = new TradeHub({
    highWaterBytes: 1_048_576,
    maxLagTicks: 20,
    maxConnections: 10,
    recentLimit: 30,
    ensureKnownMarket: async () => true,
    onWatched: (markets) => push.want(markets),
  });
  return hub;
}

const kinds = (sink: RecordingSink) => sink.frames.map((f) => (f.type === 'status' ? f.code : f.tradeId));

describe('a venue market’s trades, pushed', () => {
  it('sends each print once, with the venue’s trade id and taker side, then says the push is live', async () => {
    const stand = await svcTrade();
    stand.first = [print('101', '60000'), print('102', '60001', 'sell')];
    const hub = wire(stand);
    const sink = new RecordingSink();
    const detach = hub.attach(MARKET, sink)!;
    await expect.poll(() => kinds(sink)).toEqual(['101', '102', 'trades.live']);
    expect(stand.paths).toEqual([`/api/v1/venue/public-trades/stream?symbol=${MARKET}`]);
    expect(sink.frames[1]).toMatchObject({
      type: 'trade',
      marketId: MARKET,
      price: '60001',
      quantity: '0.5',
      side: 'sell',
      tradeId: '102',
    });
    expect(sink.frames[0]!.sequence).toBeLessThan(sink.frames[1]!.sequence as number);

    // A new print, and one told before: only the new one goes out.
    stand.streams[0]!.write(event([print('102', '60001', 'sell'), print('103', '60002')]));
    await expect.poll(() => kinds(sink)).toEqual(['101', '102', 'trades.live', '103']);

    // A second watcher of the market hears the replay, then that the push is live; one stream serves both.
    const late = new RecordingSink();
    const detachLate = hub.attach(MARKET, late)!;
    await expect.poll(() => kinds(late)).toEqual(['101', '102', '103', 'trades.live']);
    expect(stand.paths).toHaveLength(1);

    // The last watcher gone, the stream closes.
    detach();
    detachLate();
    await expect.poll(() => stand.streams[0]!.destroyed || stand.streams[0]!.writableEnded || stand.streams[0]!.closed).toBe(true);
  });

  it('says the push is unavailable on a refusal or a break, opens it again, and drops the prints it repeats', async () => {
    const stand = await svcTrade();
    stand.first = [print('201', '61000')];
    const hub = wire(stand);
    const sink = new RecordingSink();
    hub.attach(MARKET, sink);
    await expect.poll(() => kinds(sink)).toEqual(['201', 'trades.live']);

    stand.streams[0]!.write(`event: refusal\ndata: ${JSON.stringify({ code: 'venue_down' })}\n\n`);
    await expect.poll(() => kinds(sink).at(-1)).toBe('trades.unavailable');
    stand.streams[0]!.write(event([]));
    await expect.poll(() => kinds(sink).at(-1)).toBe('trades.live');

    // The stream breaks: unavailable, then opened again; its first event repeats 201, which is not sent twice.
    stand.first = [print('201', '61000'), print('202', '61001')];
    stand.streams[0]!.destroy();
    await expect.poll(() => stand.streams.length).toBe(2);
    await expect.poll(() => kinds(sink).slice(-3)).toEqual(['trades.unavailable', '202', 'trades.live']);
    expect(kinds(sink).filter((k) => k === '201')).toHaveLength(1);
  });

  it('opens nothing for our own engine’s market, and stays quiet where the venue door is off, asking again in 30 s', async () => {
    vi.useFakeTimers();
    try {
      const asked: string[] = [];
      let hub!: TradeHub;
      const push = new VenueTradesPush(
        {
          tradeUrl: 'http://svc-trade.test',
          retryMs: 20,
          log: { info: () => undefined, warn: () => undefined },
          fetch: async (input) => {
            asked.push(String(input));
            return new Response(JSON.stringify({ intafacedCode: 'trade.user_venue_off' }), { status: 404 });
          },
        },
        { prints: (_m, prints) => prints.forEach((p) => hub.ingestVenue(p)), status: (m, code) => hub.status(m, code) },
      );
      pushes.push(push);
      hub = new TradeHub({
        highWaterBytes: 1_048_576,
        maxLagTicks: 20,
        maxConnections: 10,
        recentLimit: 30,
        ensureKnownMarket: async () => true,
        onWatched: (markets) => push.want(markets),
      });
      const engine = new RecordingSink();
      const venue = new RecordingSink();
      hub.attach(ENGINE, engine);
      hub.attach(MARKET, venue);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(asked).toEqual([`http://svc-trade.test/api/v1/venue/public-trades/stream?symbol=${MARKET}`]);
      expect(venue.frames).toEqual([]);
      expect(engine.frames).toEqual([]);
      await vi.advanceTimersByTimeAsync(29_000);
      expect(asked).toHaveLength(2);
      expect(venue.frames).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('says unavailable for a venue that sends its trades only when read', async () => {
    const stand = await svcTrade();
    stand.answer = { status: 501, body: { intafacedCode: 'trade.venue_trades_not_pushed' } };
    const hub = wire(stand);
    const sink = new RecordingSink();
    hub.attach(MARKET, sink);
    await expect.poll(() => kinds(sink)).toEqual(['trades.unavailable']);
  });
});
