import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DepthSnapshot } from '@intafaced/market-data';
import { DepthHub, type DepthSink } from './hub.js';
import { DepthPoller } from './poller.js';
import type { DepthSource } from './source.js';
import { VenueBookPush } from './venue-push.js';

/**
 * a venue market's book reaches svc-ws as svc-trade pushes it, and the poller reads nothing upstream for it.
 * A small HTTP server stands in for svc-trade's `GET /api/v1/venue/public-book/stream`, so the stream, its refusals and
 * its breaks are real sockets; the hub and poller are the real ones. Every figure is TEST.
 */

const MARKET = 'BTC-PERP';

class RecordingSink implements DepthSink {
  readonly frames: Array<{ at: number; frame: Record<string, unknown> }> = [];
  bufferedBytes = 0;
  send(frame: string): void {
    this.frames.push({ at: performance.now(), frame: JSON.parse(frame) as Record<string, unknown> });
  }
  close(): void {}
}

/** The book as svc-trade's public book answers it: AsOf<VenueBook> on the wire. */
function bookEvent(sequence: number, bid: string): string {
  const body = {
    venueId: 'test-venue',
    value: { symbol: MARKET, bids: [{ price: bid, amount: '1' }], asks: [{ price: '70100', amount: '1' }], sequence },
    asOf: new Date().toISOString(),
    test: true,
  };
  return `data: ${JSON.stringify(body)}\n\n`;
}

/** Counts every read the poller makes. The seed's one read is the book a new subscriber starts from. */
class CountingSource implements DepthSource {
  readonly calls: string[] = [];
  async markets(): Promise<readonly string[]> {
    return [MARKET];
  }
  async snapshot(marketId: string): Promise<DepthSnapshot> {
    this.calls.push(marketId);
    return { type: 'snapshot', marketId, sequence: 1, bids: [['69000', '1']], asks: [['70100', '1']] };
  }
}

interface Stand {
  url: string;
  streams: http.ServerResponse[];
  opened: number;
  answer: { status: number; body: unknown } | null;
  close: () => Promise<void>;
}

const stands: Stand[] = [];
afterEach(async () => {
  for (const s of stands.splice(0)) await s.close();
});

async function svcTrade(): Promise<Stand> {
  const stand: Stand = { url: '', streams: [], opened: 0, answer: null, close: async () => {} };
  const server = http.createServer((req, res) => {
    expect(req.url).toBe(`/api/v1/venue/public-book/stream?symbol=${MARKET}&depth=20`);
    stand.opened += 1;
    if (stand.answer) {
      res.writeHead(stand.answer.status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(stand.answer.body));
      return;
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write(bookEvent(1, '69000'));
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

const log = { info: vi.fn(), warn: vi.fn() };

function rig(stand: Stand) {
  const venue = new CountingSource();
  const engine = new CountingSource();
  const hub = new DepthHub(venue, { depthLimit: 20, highWaterBytes: 1_000_000, maxLagTicks: 5, maxConnections: 10, marketsRefreshMs: 0 });
  let poller: DepthPoller;
  const books = new VenueBookPush(
    { tradeUrl: stand.url, log, retryMs: 20 },
    { book: (s) => poller.pushed(s), down: (m, err) => poller.pushDown(m, err) },
  );
  poller = new DepthPoller(venue, hub, { intervalMs: 250, depthLimit: 20, marketsRefreshMs: 0, push: { books, engine } }, log);
  return { hub, poller, books, venue, engine };
}

const until = (check: () => boolean, timeout = 2000) =>
  vi.waitFor(
    () => {
      if (!check()) throw new Error('not yet');
    },
    { timeout, interval: 1 },
  );

describe('a venue book, pushed', () => {
  it('reaches a subscriber within milliseconds of svc-trade pushing it, with no tick between', async () => {
    const stand = await svcTrade();
    const { hub, poller, books } = rig(stand);
    const sink = new RecordingSink();
    hub.attach(MARKET, sink);
    await until(() => sink.frames.length > 0);
    // The first tick opens the market's stream; no other tick runs in this test.
    await poller.tick();
    await until(() => books.mode(MARKET) === 'push');

    const delays: number[] = [];
    for (let i = 0; i < 20; i += 1) {
      const had = sink.frames.length;
      const sent = performance.now();
      stand.streams[0]!.write(bookEvent(10 + i, i % 2 === 0 ? '69500' : '69000'));
      await until(() => sink.frames.length > had);
      delays.push(sink.frames[sink.frames.length - 1]!.at - sent);
    }
    delays.sort((a, b) => a - b);
    // A 250 ms poll put 110 to 210 ms here; a push is one local hop.
    expect(delays[Math.floor(delays.length / 2)]!).toBeLessThan(25);
    expect(delays[delays.length - 1]!).toBeLessThan(75);
    expect(hub.bookFor(MARKET)?.sequence).toBe(29);
    poller.stop();
  });

  it('reads nothing upstream on a tick for a pushed market: the poll of svc-trade is gone', async () => {
    const stand = await svcTrade();
    const { hub, poller, books, venue, engine } = rig(stand);
    hub.attach(MARKET, new RecordingSink());
    await until(() => venue.calls.length === 1); // the subscriber's seed
    await poller.tick();
    await until(() => books.mode(MARKET) === 'push');
    for (let i = 0; i < 10; i += 1) await poller.tick();
    expect(venue.calls).toEqual([MARKET]);
    expect(engine.calls).toEqual([]);
    expect(stand.opened).toBe(1);
    poller.stop();
  });

  it('reads our own engine only when the venue door is off, and asks for the stream again later', async () => {
    const stand = await svcTrade();
    stand.answer = { status: 404, body: { intafacedCode: 'trade.user_venue_off' } };
    const { hub, poller, books, engine } = rig(stand);
    hub.attach(MARKET, new RecordingSink());
    await poller.tick();
    await until(() => books.mode(MARKET) === 'engine');
    await poller.tick();
    expect(engine.calls).toEqual([MARKET]);
    poller.stop();
  });

  it('names the book unavailable when the stream breaks or svc-trade refuses, never falling back to our own book, and recovers', async () => {
    const stand = await svcTrade();
    const { hub, poller, books, engine } = rig(stand);
    const sink = new RecordingSink();
    hub.attach(MARKET, sink);
    await poller.tick();
    await until(() => books.mode(MARKET) === 'push');

    // svc-trade goes away mid-stream, and answers a venue with no push when it is asked again.
    stand.answer = { status: 501, body: { intafacedCode: 'trade.venue_book_not_pushed' } };
    stand.streams[0]!.destroy();
    await until(() => hub.isEngineUnavailable(MARKET));
    expect(books.mode(MARKET)).toBe('down');
    await until(() => stand.opened >= 2);
    await poller.tick();
    expect(engine.calls).toEqual([]);
    expect(hub.isEngineUnavailable(MARKET)).toBe(true);

    // Back: the reopened stream's first event is the whole book, and the market is up again.
    stand.answer = null;
    await until(() => books.mode(MARKET) === 'push');
    await until(() => !hub.isEngineUnavailable(MARKET));
    poller.stop();
  });

  it("closes a market's stream when its last subscriber leaves", async () => {
    const stand = await svcTrade();
    const { hub, poller, books } = rig(stand);
    const detach = hub.attach(MARKET, new RecordingSink())!;
    await poller.tick();
    await until(() => books.mode(MARKET) === 'push');
    detach();
    await poller.tick();
    expect(books.mode(MARKET)).toBeUndefined();
    await until(() => stand.streams[0]!.destroyed || stand.streams[0]!.writableEnded || stand.streams[0]!.closed);
    poller.stop();
  });
});
