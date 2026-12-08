import http from 'node:http';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { readServerEvents, type ServerEvent } from '@intafaced/contracts/push-stream';
import { seedTestVenue, startTestVenueServer, type TestVenueTradeStreams, type TestVenueSimulator } from '@intafaced/venue-sim';
import { HttpUserVenue } from './http-user-venue.js';
import { listedTestStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { UserVenueDoor } from './user-venue-door.js';
import { attachUserVenueRoutes } from './user-venue-rest.js';
import { UserVenueRouter } from './venue-router.js';

/**
 * The venue's prints reach a reader as a push. `GET /api/v1/venue/public-trades/stream` answers the newest
 * prints now, then each new print as the TEST venue makes it, with nobody polling: the TEST venue pushes its own
 * `/trades-stream` to svc-trade, and svc-trade passes each new print on once. Every reader of one market shares one
 * watch on the venue. A refusal before the stream answers as public-book's stream does. Every figure is TEST.
 */

let venueServer: http.Server;
let venueUrl: string;
let sim: TestVenueSimulator;
let trades: TestVenueTradeStreams;
let app: FastifyInstance;
let tradeUrl: string;

beforeAll(async () => {
  ({
    server: venueServer,
    url: venueUrl,
    sim,
    trades,
  } = await startTestVenueServer({
    host: '127.0.0.1',
    port: 0,
    appEnv: 'test',
    chainId: 84532,
  }));
  await seedTestVenue(sim);
});
afterAll(async () => {
  // Book streams stay open until closed: close them so the server can.
  venueServer.closeAllConnections();
  await new Promise<void>((r) => venueServer.close(() => r()));
});
afterEach(async () => {
  app?.server.closeAllConnections();
  await app?.close();
});

async function mount(on = true, connect = () => HttpUserVenue.connect({ baseUrl: venueUrl, timeoutMs: 2000 }), host = '127.0.0.1') {
  app = Fastify();
  const door = new UserVenueDoor({
    connect,
    appEnv: 'test',
    store: new InMemoryPreparedActionStore(),
    stepUp: { require: async () => ({ stepUpEventId: 'x', consumedAt: null, replayed: false }) },
    builder: null,
    slippageCapBps: null,
    closeSlippageBps: 1000,
    spreadLimitBps: 100,
    now: () => new Date(),
    listings: new StoreVenueRoutingGate(listedTestStore(['BTC-PERP', 'BTC-USDC'])),
  });
  const router = new UserVenueRouter({ doors: [door], store: new InMemoryPreparedActionStore(), now: () => new Date() });
  attachUserVenueRoutes(app, on ? router : null, {
    requirePrincipal: (_req, reply) => {
      void reply.code(401).send({ code: 'AuthenticationError' });
      return null;
    },
    requireTradeJurisdiction: () => true,
    slippageCapBps: null,
  });
  tradeUrl = await app.listen({ host, port: 0 });
}

/** Opens the stream; `events` fills as they land, each with the time it landed. */
async function open(symbol: string, baseUrl = tradeUrl) {
  const abort = new AbortController();
  const res = await fetch(`${baseUrl}/api/v1/venue/public-trades/stream?symbol=${symbol}`, { signal: abort.signal });
  const events: Array<ServerEvent & { at: number }> = [];
  const waiters: Array<() => void> = [];
  if (res.ok && res.body)
    void readServerEvents(res.body, (e) => {
      events.push({ ...e, at: performance.now() });
      for (const w of waiters.splice(0)) w();
    }).catch(() => {});
  const next = (count: number) =>
    new Promise<void>((resolve) => {
      const check = () => (events.length >= count ? resolve() : waiters.push(check));
      check();
    });
  return { res, events, next, close: () => abort.abort() };
}

async function seedPrint(symbol: string, price: string) {
  const res = await fetch(`${venueUrl}/test/seed-prints`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ symbol, entries: [{ tradedAt: new Date().toISOString(), price, amount: '0.1', takerSide: 'buy' }] }),
  });
  expect(res.status, await res.clone().text()).toBe(200);
}

const switches = (body: Record<string, unknown>) =>
  fetch(`${venueUrl}/test/switches`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

type Prints = { value: Array<{ tradeId: string; symbol: string; price: string; tradedAt: string }>; test: boolean };
const printsOf = (e: ServerEvent) => JSON.parse(e.data) as Prints;

describe('the public prints, pushed', () => {
  it('sends the newest prints now, then each new print once, as /trades answers it', async () => {
    await mount();
    const s = await open('BTC-PERP');
    expect(s.res.status).toBe(200);
    expect(s.res.headers.get('content-type')).toBe('text/event-stream');
    await s.next(1);
    const first = printsOf(s.events[0]!);
    expect(first.test).toBe(true);
    const rest = (await sim.trades('BTC-PERP', 30)).value.map((p) => p.tradeId);
    expect(first.value.map((p) => p.tradeId)).toEqual([...rest].reverse());

    for (const price of ['61001', '61002']) {
      const had = s.events.length;
      await seedPrint('BTC-PERP', price);
      await s.next(had + 1);
      const heard = printsOf(s.events[had]!);
      expect(heard.value.map((p) => p.price)).toEqual([price]);
      expect(heard.value[0]!.tradeId).toBe((await sim.trades('BTC-PERP', 1)).value[0]!.tradeId);
    }
    s.close();
  });

  it('shares one watch on the venue for every reader of one market, and stops it when the last leaves', async () => {
    await mount();
    await expect.poll(() => trades.open, { timeout: 2000 }).toBe(0);
    const a = await open('BTC-USDC');
    await a.next(1);
    const b = await open('BTC-USDC');
    await b.next(1);
    expect(trades.open).toBe(1);
    // The later reader hears what the watch holds as its first event.
    expect(printsOf(b.events[0]!).value).toEqual(printsOf(a.events[0]!).value);
    await seedPrint('BTC-USDC', '60100');
    await a.next(2);
    await b.next(2);
    expect(printsOf(b.events[1]!).value.map((p) => p.price)).toEqual(['60100']);
    a.close();
    b.close();
    await expect.poll(() => trades.open, { timeout: 2000 }).toBe(0);
  });

  it('refuses before it streams: the door off, an unknown market, a venue that sends its prints only when read', async () => {
    await mount(false);
    const off = await fetch(`${tradeUrl}/api/v1/venue/public-trades/stream?symbol=BTC-PERP`);
    expect(off.status).toBe(404);
    expect(await off.json()).toMatchObject({ intafacedCode: 'trade.user_venue_off' });
    await app.close();
    await mount();
    expect((await fetch(`${tradeUrl}/api/v1/venue/public-trades/stream?symbol=NOPE-PERP`)).status).toBe(422);
    await app.close();
    await mount(true, async () => {
      const venue = await HttpUserVenue.connect({ baseUrl: venueUrl, timeoutMs: 2000 });
      return Object.assign(Object.create(venue) as typeof venue, { watchTrades: undefined });
    });
    const res = await fetch(`${tradeUrl}/api/v1/venue/public-trades/stream?symbol=BTC-PERP`);
    expect(res.status).toBe(501);
    expect(await res.json()).toMatchObject({ intafacedCode: 'trade.venue_trades_not_pushed' });
  });

  it('names the venue down as an event, keeps the stream, and says it is back when it is', async () => {
    await mount();
    const s = await open('BTC-PERP');
    await s.next(1);
    const had = s.events.length;
    await switches({ venueDown: true });
    await s.next(had + 1);
    expect(s.events[had]!.event).toBe('refusal');
    expect(JSON.parse(s.events[had]!.data)).toMatchObject({ code: 'venue_down' });
    await switches({ venueDown: false });
    await s.next(had + 2);
    expect(s.events[had + 1]!.event).toBe('message');
    expect(printsOf(s.events[had + 1]!).value).toEqual([]);
    s.close();
  });

  it('caps open trades streams per client on their own count, with a typed 429', async () => {
    const STREAM_CAP = 64;
    await mount();
    const opened: Array<Awaited<ReturnType<typeof open>>> = [];
    try {
      for (let i = 0; i < STREAM_CAP; i += 1) {
        const s = await open('BTC-PERP');
        expect(s.res.status).toBe(200);
        opened.push(s);
      }
      const over = await fetch(`${tradeUrl}/api/v1/venue/public-trades/stream?symbol=BTC-PERP`);
      expect(over.status).toBe(429);
      expect(await over.json()).toMatchObject({ code: 'RateLimitExceeded', intafacedCode: 'trade.public_trades_stream_limit' });
      // The book's streams are counted apart: this client may still open one.
      const abort = new AbortController();
      const book = await fetch(`${tradeUrl}/api/v1/venue/public-book/stream?symbol=BTC-PERP&depth=10`, { signal: abort.signal });
      expect(book.status).toBe(200);
      abort.abort();
    } finally {
      for (const s of opened) s.close();
    }
  });
});
