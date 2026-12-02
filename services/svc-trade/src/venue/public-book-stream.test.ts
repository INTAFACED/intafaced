import http from 'node:http';
import { formatAmount } from '@intafaced/ledger-client/money';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { readServerEvents, type ServerEvent } from '@intafaced/contracts/push-stream';
import { seedTestVenue, startTestVenueServer, type TestVenueBookStreams, type TestVenueSimulator } from '@intafaced/venue-sim';
import { HttpUserVenue } from './http-user-venue.js';
import { listedTestStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { UserVenueDoor } from './user-venue-door.js';
import {
  attachUserVenueRoutes,
  PUBLIC_BOOK_STREAM_LIMIT_CODE,
  PUBLIC_BOOK_STREAM_MAX_PER_CLIENT,
  PublicBookStreamCap,
} from './user-venue-rest.js';
import { UserVenueRouter } from './venue-router.js';

/**
 * the venue's book reaches a reader as a push. `GET /api/v1/venue/public-book/stream` answers the book now, then
 * the book after each move the TEST venue makes, with nobody polling: the TEST venue pushes its own `/book-stream` to
 * svc-trade, and svc-trade passes each event on. Every reader of one market shares one watch on the venue. A refusal
 * before the stream answers as public-book does. Every figure is TEST.
 */

let venueServer: http.Server;
let venueUrl: string;
let sim: TestVenueSimulator;
let books: TestVenueBookStreams;
let app: FastifyInstance;
let tradeUrl: string;

beforeAll(async () => {
  ({
    server: venueServer,
    url: venueUrl,
    sim,
    books,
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

async function mount(
  on = true,
  connect = () => HttpUserVenue.connect({ baseUrl: venueUrl, timeoutMs: 2000 }),
  publicBookStreamMaxPerClient?: number,
) {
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
    ...(publicBookStreamMaxPerClient === undefined ? {} : { publicBookStreamMaxPerClient }),
  });
  tradeUrl = await app.listen({ host: '127.0.0.1', port: 0 });
}

/** Opens the stream; `events` fills as they land, each with the time it landed. */
async function open(symbol: string) {
  const abort = new AbortController();
  const res = await fetch(`${tradeUrl}/api/v1/venue/public-book/stream?symbol=${symbol}&depth=10`, { signal: abort.signal });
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

async function moveLadder(symbol: string, price: string) {
  const res = await fetch(`${venueUrl}/test/ladder-mid`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ symbol, price }),
  });
  expect(res.status, await res.clone().text()).toBe(200);
}

const bestBid = (e: ServerEvent) => (JSON.parse(e.data) as { value: { bids: Array<{ price: string }> } }).value.bids[0]?.price;

describe('the public book, pushed', () => {
  it('sends the book now, then each move of the venue within milliseconds, with no read of /book on a timer', async () => {
    await mount();
    const mid = formatAmount((await sim.book('BTC-PERP', 1)).value.bids[0]!.price);
    const s = await open('BTC-PERP');
    expect(s.res.status).toBe(200);
    expect(s.res.headers.get('content-type')).toBe('text/event-stream');
    await s.next(1);
    const first = JSON.parse(s.events[0]!.data) as { value: { symbol: string; sequence: number }; test: boolean };
    expect(first.value.symbol).toBe('BTC-PERP');
    expect(Number.isInteger(first.value.sequence)).toBe(true);
    expect(first.test).toBe(true);

    // Ten moves. Here the TEST venue, svc-trade and this reader share one process, so nothing is read until the move's
    // call returns; each move's book still lands within a few milliseconds of that, never a timer's tick (the poll this
    // replaces was 250 ms). Across processes (the desk bench) it lands as the venue makes it.
    const after: number[] = [];
    const base = Number(mid);
    for (let i = 1; i <= 10; i += 1) {
      const target = String(base + (i % 2 === 0 ? 0 : 500));
      const had = s.events.length;
      await moveLadder('BTC-PERP', target);
      const answered = performance.now();
      await s.next(had + 1);
      expect(bestBid(s.events[s.events.length - 1]!)).toBeDefined();
      after.push(s.events[had]!.at - answered);
    }
    expect(Math.max(...after)).toBeLessThan(50);
    // Each event is the book after the move: the sequence only goes up.
    const sequences = s.events.map((e) => (JSON.parse(e.data) as { value: { sequence: number } }).value.sequence);
    expect([...sequences].sort((a, b) => a - b)).toEqual(sequences);
    s.close();
  });

  it('shares one watch on the venue for every reader of one market, and stops it when the last leaves', async () => {
    await mount();
    // The last test's reader is gone, and so is its watch on the venue.
    await expect.poll(() => books.open, { timeout: 2000 }).toBe(0);
    const before = 0;
    const a = await open('BTC-USDC');
    const b = await open('BTC-USDC');
    await a.next(1);
    await b.next(1);
    expect(books.open).toBe(before + 1);
    // The later reader hears the book now as its first event, as the first one did.
    expect(b.events[0]!.data).toBe(a.events[0]!.data);
    a.close();
    b.close();
    await expect.poll(() => books.open, { timeout: 2000 }).toBe(before);
  });

  it('drops the watch of a reader who left before the stream opened', async () => {
    let asking = false;
    let opened: () => void = () => {};
    const slow = new Promise<void>((r) => (opened = r));
    await mount(true, async () => {
      asking = true;
      await slow;
      return HttpUserVenue.connect({ baseUrl: venueUrl, timeoutMs: 2000 });
    });
    await expect.poll(() => books.open, { timeout: 2000 }).toBe(0);
    const abort = new AbortController();
    const asked = fetch(`${tradeUrl}/api/v1/venue/public-book/stream?symbol=BTC-PERP&depth=10`, { signal: abort.signal });
    await expect.poll(() => asking).toBe(true);
    abort.abort();
    await asked.catch(() => {});
    opened();
    // A later reader of the same market shares whatever watch is left; once it goes, none may stay open.
    const later = await open('BTC-PERP');
    await later.next(1);
    later.close();
    await expect.poll(() => books.open, { timeout: 2000 }).toBe(0);
  });

  it('refuses as public-book does before it streams: the door off, an unknown market', async () => {
    await mount(false);
    const off = await fetch(`${tradeUrl}/api/v1/venue/public-book/stream?symbol=BTC-PERP`);
    expect(off.status).toBe(404);
    expect(await off.json()).toMatchObject({ intafacedCode: 'trade.user_venue_off' });
    await app.close();
    await mount();
    const unknown = await fetch(`${tradeUrl}/api/v1/venue/public-book/stream?symbol=NOPE-PERP`);
    expect(unknown.status).toBe(422);
  });

  it('refuses trade.venue_book_not_pushed, never not_offered, for a venue that sends its book only when read', async () => {
    await mount(true, async () => {
      const venue = await HttpUserVenue.connect({ baseUrl: venueUrl, timeoutMs: 2000 });
      return Object.assign(Object.create(venue) as typeof venue, { watchBook: undefined });
    });
    const res = await fetch(`${tradeUrl}/api/v1/venue/public-book/stream?symbol=BTC-PERP`);
    expect(res.status).toBe(501);
    expect(await res.json()).toMatchObject({ intafacedCode: 'trade.venue_book_not_pushed' });
  });

  it('names the venue down as an event, keeps the stream, and sends the book again when it is back', async () => {
    await mount();
    const s = await open('BTC-PERP');
    await s.next(1);
    const had = s.events.length;
    await fetch(`${venueUrl}/test/switches`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ venueDown: true }),
    });
    await s.next(had + 1);
    expect(s.events[had]!.event).toBe('refusal');
    expect(JSON.parse(s.events[had]!.data)).toMatchObject({ code: 'venue_down' });
    await fetch(`${venueUrl}/test/switches`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ venueDown: false }),
    });
    await s.next(had + 2);
    expect(s.events[had + 1]!.event).toBe('message');
    expect(bestBid(s.events[had + 1]!)).toBeDefined();
    s.close();
  });

  it('caps open public book streams per client with a typed 429 and frees slots on close', async () => {
    await mount();
    const opened: Array<Awaited<ReturnType<typeof open>>> = [];
    try {
      for (let i = 0; i < PUBLIC_BOOK_STREAM_MAX_PER_CLIENT; i += 1) {
        const s = await open('BTC-PERP');
        expect(s.res.status).toBe(200);
        opened.push(s);
      }
      const over = await fetch(`${tradeUrl}/api/v1/venue/public-book/stream?symbol=BTC-PERP&depth=10`);
      expect(over.status).toBe(429);
      expect(over.headers.get('retry-after')).toBe('1');
      expect(await over.json()).toMatchObject({
        code: 'RateLimitExceeded',
        intafacedCode: PUBLIC_BOOK_STREAM_LIMIT_CODE,
        retryAfter: 1,
      });

      // Closing one open stream frees its slot for the same client.
      opened.pop()!.close();
      await expect
        .poll(async () => {
          const probe = await open('BTC-PERP');
          if (probe.res.status !== 200) return probe.res.status;
          await probe.next(1);
          opened.push(probe);
          return probe.res.status;
        })
        .toBe(200);
    } finally {
      for (const s of opened) s.close();
    }
  });

  it('ignores spoofed forwarding headers and enforces the cap across concurrent opens', async () => {
    let releaseConnect!: () => void;
    const gate = new Promise<void>((r) => (releaseConnect = r));
    await mount(
      true,
      async () => {
        await gate;
        return HttpUserVenue.connect({ baseUrl: venueUrl, timeoutMs: 2000 });
      },
      2,
    );

    const aborts: AbortController[] = [];
    try {
      const burst = Array.from({ length: 5 }, (_, i) => {
        const abort = new AbortController();
        aborts.push(abort);
        return fetch(`${tradeUrl}/api/v1/venue/public-book/stream?symbol=BTC-PERP&depth=10`, {
          signal: abort.signal,
          headers: {
            'x-forwarded-for': `203.0.113.${i + 1}`,
            'x-real-ip': `203.0.113.${i + 1}`,
            'x-intafaced-client-ip': `203.0.113.${i + 1}`,
          },
        });
      });
      releaseConnect();
      const responses = await Promise.all(burst);
      const statuses = responses.map((r) => r.status).sort((a, b) => a - b);
      expect(statuses).toEqual([200, 200, 429, 429, 429]);

      for (const r of responses) {
        if (r.status === 429) {
          expect(r.headers.get('retry-after')).toBe('1');
          expect(await r.json()).toMatchObject({
            code: 'RateLimitExceeded',
            intafacedCode: PUBLIC_BOOK_STREAM_LIMIT_CODE,
            retryAfter: 1,
          });
        }
      }
    } finally {
      for (const a of aborts) a.abort();
    }
  });

  it('frees the cap slot when a stream refuses before opening or the client disconnects early', async () => {
    let asking = false;
    let releaseConnect!: () => void;
    const gate = new Promise<void>((r) => (releaseConnect = r));
    let slowOnce = true;
    await mount(
      true,
      async () => {
        if (slowOnce) {
          slowOnce = false;
          asking = true;
          await gate;
        }
        return HttpUserVenue.connect({ baseUrl: venueUrl, timeoutMs: 2000 });
      },
      1,
    );

    // 1. Client disconnects while watch is still opening: slot must be released.
    const earlyAbort = new AbortController();
    const pending = fetch(`${tradeUrl}/api/v1/venue/public-book/stream?symbol=BTC-PERP&depth=10`, { signal: earlyAbort.signal });
    await expect.poll(() => asking).toBe(true);
    earlyAbort.abort();
    await pending.catch(() => {});
    releaseConnect();

    // 2. Pre-stream refusal (unlisted market) must not leak the single slot.
    await expect.poll(async () => (await fetch(`${tradeUrl}/api/v1/venue/public-book/stream?symbol=NOPE-PERP`)).status).toBe(422);

    // 3. The single slot is still available for a valid stream.
    const ok = await open('BTC-PERP');
    try {
      expect(ok.res.status).toBe(200);
      await ok.next(1);
    } finally {
      ok.close();
    }
  });

  it('PublicBookStreamCap isolates clients, ignores double-release, evicts idle entries and rejects invalid caps', () => {
    expect(() => new PublicBookStreamCap(0)).toThrow(RangeError);
    expect(() => new PublicBookStreamCap(-1)).toThrow(RangeError);
    expect(() => new PublicBookStreamCap(1.5)).toThrow(RangeError);

    const cap = new PublicBookStreamCap(2);
    const a1 = cap.acquire('198.51.100.1');
    const a2 = cap.acquire('198.51.100.1');
    expect(a1).not.toBeNull();
    expect(a2).not.toBeNull();
    expect(cap.acquire('198.51.100.1')).toBeNull();

    // Another client is unaffected.
    const b1 = cap.acquire('198.51.100.2');
    expect(b1).not.toBeNull();
    expect(cap.openOf('198.51.100.1')).toBe(2);
    expect(cap.openOf('198.51.100.2')).toBe(1);
    expect(cap.trackedClients).toBe(2);

    // Double-releasing a1 must not decrement a2's slot.
    a1!();
    a1!();
    expect(cap.openOf('198.51.100.1')).toBe(1);

    a2!();
    b1!();
    expect(cap.openOf('198.51.100.1')).toBe(0);
    expect(cap.trackedClients).toBe(0);
  });
});
