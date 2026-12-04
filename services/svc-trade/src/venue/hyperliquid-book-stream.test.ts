import http from 'node:http';
import type { AddressInfo } from 'node:net';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { readServerEvents, type ServerEvent } from '@intafaced/contracts/push-stream';
import { HL_TESTNET_WALLET_CHAIN_ID, HyperliquidTestnetUserVenue, userVenueHandler, type FetchLike } from '@intafaced/venue-hyperliquid';
import { HttpUserVenue } from './http-user-venue.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { UserVenueDoor } from './user-venue-door.js';
import { attachUserVenueRoutes } from './user-venue-rest.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
import { listedTestStore } from './venue-listing-store.js';
import { UserVenueRouter } from './venue-router.js';

/**
 * End-to-end Hyperliquid book push: Hyperliquid WebSocket `l2Book` -> Hyperliquid HTTP `/book-stream` ->
 * svc-trade `HttpUserVenue.watchBook` -> `GET /api/v1/venue/public-book/stream` with a monotonic integer sequence,
 * refusing on a dropped socket or regressed time rather than serving a stale book.
 */

interface FakeHlSocket {
  sent: Array<Record<string, unknown>>;
  closed: boolean;
  onopen: (() => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: (() => void) | null;
  onerror: (() => void) | null;
  send(data: string): void;
  close(): void;
  push(channel: string, data: unknown): void;
  confirmAll(): void;
}

function makeSocket(): FakeHlSocket {
  const s: FakeHlSocket = {
    sent: [],
    closed: false,
    onopen: null,
    onmessage: null,
    onclose: null,
    onerror: null,
    send(data) {
      s.sent.push(JSON.parse(data) as Record<string, unknown>);
    },
    close() {
      s.closed = true;
    },
    push(channel, data) {
      s.onmessage?.({ data: JSON.stringify({ channel, data }) });
    },
    confirmAll() {
      for (const m of s.sent) if (m.method === 'subscribe') s.push('subscriptionResponse', m);
    },
  };
  return s;
}

const META = { universe: [{ name: 'BTC', szDecimals: 5, maxLeverage: 40 }] };
const SPOT_META = { tokens: [], universe: [] };
const hlBook = (time: number, bid: string) => ({
  coin: 'BTC',
  time,
  levels: [[{ px: bid, sz: '1.5', n: 1 }], [{ px: '60600.0', sz: '0.8', n: 1 }]],
});

const servers: http.Server[] = [];
const apps: FastifyInstance[] = [];
const venues: HyperliquidTestnetUserVenue[] = [];

afterEach(async () => {
  for (const v of venues.splice(0)) v.closeMarketStream();
  for (const a of apps.splice(0)) {
    a.server.closeAllConnections();
    await a.close();
  }
  for (const s of servers.splice(0)) {
    s.closeAllConnections();
    await new Promise<void>((r) => s.close(() => r()));
  }
});

describe('Hyperliquid book pushed through svc-trade /api/v1/venue/public-book/stream (#12365)', () => {
  it('streams monotonic sequenced Hyperliquid books and emits refusal on a dropped socket or regressed time', async () => {
    const sockets: FakeHlSocket[] = [];
    const fetchInfo: FetchLike = async (_url, init) => {
      const body = JSON.parse(init.body) as { type?: string };
      const answer =
        body.type === 'meta'
          ? META
          : body.type === 'spotMeta'
            ? SPOT_META
            : body.type === 'l2Book'
              ? hlBook(1_762_000_000_000, '60500.0')
              : [];
      return { ok: true, status: 200, text: async () => JSON.stringify(answer) };
    };
    const hlVenue = new HyperliquidTestnetUserVenue({
      appEnv: 'test',
      fetch: fetchInfo,
      shareReads: true,
      warn: () => {},
      marketStream: {
        connect: () => {
          const s = makeSocket();
          sockets.push(s);
          return s;
        },
      },
    });
    venues.push(hlVenue);

    const venueServer = http.createServer(userVenueHandler(hlVenue, { chainId: HL_TESTNET_WALLET_CHAIN_ID, deposit: null }));
    servers.push(venueServer);
    await new Promise<void>((r) => venueServer.listen(0, '127.0.0.1', r));
    const venueUrl = `http://127.0.0.1:${(venueServer.address() as AddressInfo).port}`;

    const app = Fastify();
    apps.push(app);
    const door = new UserVenueDoor({
      connect: () => HttpUserVenue.connect({ baseUrl: venueUrl, timeoutMs: 2_000 }),
      appEnv: 'test',
      store: new InMemoryPreparedActionStore(),
      stepUp: { require: async () => ({ stepUpEventId: 'x', consumedAt: null, replayed: false }) },
      builder: null,
      slippageCapBps: null,
      closeSlippageBps: 1000,
      spreadLimitBps: 100,
      now: () => new Date(),
      listings: new StoreVenueRoutingGate(listedTestStore(['BTC-PERP'], hlVenue.venue.id)),
    });
    const router = new UserVenueRouter({ doors: [door], store: new InMemoryPreparedActionStore(), now: () => new Date() });
    attachUserVenueRoutes(app, router, {
      requirePrincipal: (_req, reply) => {
        void reply.code(401).send({ code: 'AuthenticationError' });
        return null;
      },
      requireTradeJurisdiction: () => true,
      slippageCapBps: null,
    });
    const tradeUrl = await app.listen({ host: '127.0.0.1', port: 0 });

    const abort = new AbortController();
    const res = await fetch(`${tradeUrl}/api/v1/venue/public-book/stream?symbol=BTC-PERP&depth=10`, { signal: abort.signal });
    expect(res.status).toBe(200);
    const events: ServerEvent[] = [];
    const waiters: Array<() => void> = [];
    void readServerEvents(res.body!, (e) => {
      events.push(e);
      for (const w of waiters.splice(0)) w();
    }).catch(() => {});
    const waitFor = (count: number) =>
      new Promise<void>((resolve) => {
        const check = () => (events.length >= count ? resolve() : waiters.push(check));
        check();
      });

    // Wait for the Hyperliquid market stream to ask for the book (its socket may open first for market prices), then push
    // two updates.
    await expect.poll(() => sockets.length, { timeout: 2_000 }).toBe(1);
    sockets[0]!.onopen?.();
    const book = { method: 'subscribe', subscription: { type: 'l2Book', coin: 'BTC' } };
    await expect.poll(() => sockets[0]!.sent, { timeout: 2_000 }).toContainEqual(book);
    sockets[0]!.confirmAll();
    sockets[0]!.push('l2Book', hlBook(1_762_000_010_000, '60510.0'));
    await waitFor(1);
    const first = JSON.parse(events[0]!.data) as {
      value: { symbol: string; sequence: number; bids: Array<{ price: string }> };
      test: boolean;
    };
    expect(first.value.symbol).toBe('BTC-PERP');
    expect(first.value.sequence).toBe(1_762_000_010_000);
    expect(first.value.bids[0]!.price).toBe('60510');
    expect(first.test).toBe(true);

    sockets[0]!.push('l2Book', hlBook(1_762_000_010_500, '60525.0'));
    await waitFor(2);
    const second = JSON.parse(events[1]!.data) as { value: { sequence: number; bids: Array<{ price: string }> } };
    expect(second.value.sequence).toBeGreaterThan(first.value.sequence);
    expect(second.value.bids[0]!.price).toBe('60525');

    // Time regression refuses rather than serving a stale book.
    sockets[0]!.push('l2Book', hlBook(1_762_000_010_100, '60000.0'));
    await waitFor(3);
    expect(events[2]!.event).toBe('refusal');
    expect(JSON.parse(events[2]!.data)).toMatchObject({ code: 'venue_down' });

    // A fresh book clears the refusal, then dropping the socket refuses again.
    sockets[0]!.push('l2Book', hlBook(1_762_000_011_000, '60530.0'));
    await waitFor(4);
    expect(events[3]!.event).toBe('message');
    sockets[0]!.onclose?.();
    await waitFor(5);
    expect(events[4]!.event).toBe('refusal');
    expect(JSON.parse(events[4]!.data)).toMatchObject({ code: 'venue_down' });

    abort.abort();
  });
});
