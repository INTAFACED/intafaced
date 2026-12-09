import http from 'node:http';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { seedTestVenue, startTestVenueServer, type TestVenueSimulator } from '@intafaced/venue-sim';
import { parseAmount } from '@intafaced/ledger-client/money';
import { HttpUserVenue } from './http-user-venue.js';
import { listedTestStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { UserVenueDoor } from './user-venue-door.js';
import { attachUserVenueRoutes } from './user-venue-rest.js';
import { UserVenueRouter } from './venue-router.js';

/**
 * J-charts-desk-01 through svc-trade's public venue chart routes: signed out, `/api/v1/venue/chart-markets` returns the
 * listed venue markets with their tick sizes and offered intervals, and `/api/v1/venue/chart-candles` returns the venue's
 * own candles up to 720 bars with an optional `since`. Door off refuses 404 `trade.user_venue_off`.
 */

let app: FastifyInstance;
let server: http.Server;
let url: string;
let sim: TestVenueSimulator;

beforeAll(async () => {
  ({ server, url, sim } = await startTestVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', chainId: 84532 }));
  await seedTestVenue(sim);
  // Seed 300 one-minute TEST prints spanning 310 minutes in the past so history > 240 bars and `since` filtering are tested.
  const nowBucket = Math.floor(Date.now() / 60_000) * 60_000;
  const entries = Array.from({ length: 300 }, (_, i) => ({
    tradedAt: new Date(nowBucket - (310 - i) * 60_000),
    price: parseAmount(String(60000 + (i % 17))),
    amount: parseAmount('0.01'),
    takerSide: (i % 2 === 0 ? 'buy' : 'sell') as 'buy' | 'sell',
  }));
  sim.testSeedPrints('BTC-USDC', entries);
});
afterAll(async () => new Promise<void>((r) => server.close(() => r())));
afterEach(async () => app?.close());

async function mount(listed: string[] | null) {
  app = Fastify();
  let router: UserVenueRouter | null = null;
  if (listed !== null) {
    const door = new UserVenueDoor({
      connect: () => HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 }),
      appEnv: 'test',
      store: new InMemoryPreparedActionStore(),
      stepUp: { require: async () => ({ stepUpEventId: 'x', consumedAt: null, replayed: false }) },
      builder: null,
      slippageCapBps: null,
      closeSlippageBps: 1000,
      spreadLimitBps: 100,
      now: () => new Date(),
      listings: new StoreVenueRoutingGate(listedTestStore(listed)),
    });
    router = new UserVenueRouter({ doors: [door], store: new InMemoryPreparedActionStore(), now: () => new Date() });
  }
  attachUserVenueRoutes(app, router, {
    // Signed out: both routes are public market data and must never require a principal.
    requirePrincipal: (_req, reply) => {
      void reply.code(401).send({ code: 'AuthenticationError', message: 'signed out', intafacedCode: 'auth.required' });
      return null;
    },
    requireTradeJurisdiction: () => true,
    slippageCapBps: null,
  });
  await app.ready();
  return app;
}

describe('svc-trade: public venue chart markets and candles (J-charts-desk-01)', () => {
  it('pages back with `before` until the venue has no older candle', async () => {
    const serverApp = await mount(['BTC-USDC']);
    const page = async (before: string) => {
      const read = await serverApp.inject({
        method: 'GET',
        url: `/api/v1/venue/chart-candles?symbol=BTC-USDC&interval=1m&limit=100&before=${encodeURIComponent(before)}`,
      });
      expect(read.statusCode, read.body).toBe(200);
      return (read.json().value as Array<{ openAt: string }>).map((c) => c.openAt);
    };
    const venue = await HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 });
    const all = (await venue.candles!('BTC-USDC', '1m', 720)).value.map((c) => c.openAt.toISOString());
    const paged: string[] = all.slice(-1);
    for (let pages = 0; pages < 10; pages += 1) {
      const older = await page(paged[0]!);
      if (older.length === 0) break;
      paged.unshift(...older);
    }
    expect(paged).toEqual(all);
    const bad = await serverApp.inject({ method: 'GET', url: '/api/v1/venue/chart-candles?symbol=BTC-USDC&interval=1m&before=nope' });
    expect(bad.statusCode).toBe(400);
  });
});
