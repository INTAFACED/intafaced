import http from 'node:http';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { seedTestVenue, startTestVenueServer, type TestVenueSimulator } from '@intafaced/venue-sim';
import { HttpUserVenue } from './http-user-venue.js';
import { listedTestStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate, type ShownListing, type VenueRoutingGate } from './venue-listing.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { UserVenueDoor } from './user-venue-door.js';
import { attachUserVenueRoutes } from './user-venue-rest.js';
import { UserVenueRouter } from './venue-router.js';

/**
 * J-cex-spot-14 #1 #2 through svc-trade's venue door: `GET /api/v1/venue/market-states`, signed in or not, answers each
 * market we show with the venue's own state and session and our listing beside them (opening time, delisting date,
 * routing), as of the venue read's time. A market we do not list is not there, and with the door off the read refuses
 * `trade.user_venue_off` so the app keeps its own reads. Every figure is TEST.
 */

const NOW = new Date('2026-11-24T10:00:00.000Z');
const HOUR = 3_600_000;

let app: FastifyInstance;
let server: http.Server;
let url: string;
let sim: TestVenueSimulator;
beforeAll(async () => {
  ({ server, url, sim } = await startTestVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', chainId: 84532 }));
  await seedTestVenue(sim);
});
afterAll(async () => new Promise<void>((r) => server.close(() => r())));
afterEach(async () => {
  sim.setMarketStatus('BTC-USDC', 'trading');
  await app?.close();
});

/** BTC-USDC open, BTC-PERP opening in an hour, ETH-PERP open and delisting in a day; nothing else listed. */
function gate(): VenueRoutingGate {
  const shown = (opensAt: Date, delistsAt: Date | null): ShownListing => ({
    version: 1,
    opensAt,
    delistsAt,
    routing: 'show',
    open: opensAt.getTime() <= NOW.getTime(),
    delisted: delistsAt !== null && delistsAt.getTime() <= NOW.getTime(),
    maxOrderQty: null,
    maxOrderNotional: null,
  });
  const map = new Map<string, ShownListing>([
    ['BTC-USDC', shown(new Date(NOW.getTime() - HOUR), null)],
    ['BTC-PERP', shown(new Date(NOW.getTime() + HOUR), null)],
    ['ETH-PERP', shown(new Date(NOW.getTime() - HOUR), new Date(NOW.getTime() + 24 * HOUR))],
  ]);
  const real = new StoreVenueRoutingGate(listedTestStore([]));
  return { shown: async () => map, admitPlace: (venueId, intent, at) => real.admitPlace(venueId, intent, at) };
}

async function mount(
  on = true,
  opts: {
    maintenanceBoard?: () => Promise<{
      windows: { id: string; title: string; markets: string[]; startsAt: string | null; endsAt: string | null }[];
    } | null>;
    signedIn?: boolean;
  } = {},
) {
  app = Fastify();
  const door = new UserVenueDoor({
    connect: () => HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 }),
    appEnv: 'test',
    store: new InMemoryPreparedActionStore(),
    stepUp: { require: async () => ({ stepUpEventId: 'x', consumedAt: null, replayed: false }) },
    builder: null,
    slippageCapBps: null,
    closeSlippageBps: 1000,
    spreadLimitBps: 100,
    now: () => NOW,
    listings: gate(),
    ...(opts.maintenanceBoard ? { maintenanceBoard: opts.maintenanceBoard } : {}),
  });
  const router = new UserVenueRouter({ doors: [door], store: new InMemoryPreparedActionStore(), now: () => NOW });
  attachUserVenueRoutes(app, on ? router : null, {
    // Signed out by default: public reads never ask for a principal.
    requirePrincipal: (_req, reply) => {
      if (opts.signedIn) return { userId: 'u-test', kycLevel: 2, jurisdiction: 'US', scopes: ['trade:read', 'trade:write'] } as never;
      void reply.code(401).send({ code: 'AuthenticationError' });
      return null;
    },
    requireTradeJurisdiction: () => true,
    slippageCapBps: null,
  });
  await app.ready();
  return app;
}

describe('/api/v1/venue/market-states (J-cex-spot-14 #1 #2)', () => {
  // The read carries each perpetual's facts as the venue publishes them, the ones the desk shows, and none on a spot market.
  it("carries each perpetual's maximum leverage, hourly funding and open interest as the venue publishes them (#12317)", async () => {
    const a = await mount();
    const res = await a.inject({ url: '/api/v1/venue/market-states' });
    expect(res.statusCode, res.body).toBe(200);
    const bySymbol = new Map(res.json().value.markets.map((m: { symbol: string }) => [m.symbol, m]));
    // TEST BTC-PERP: 20x (200 000 bps), funding 0.00125% an hour; the venue publishes no open interest there.
    expect(bySymbol.get('BTC-PERP')).toMatchObject({ maxLeverage: '20', funding1h: '0.0000125', openInterest: null });
    // TEST ETH-PERP: 20x, and the venue publishes no funding rate for it: null, never zero.
    expect(bySymbol.get('ETH-PERP')).toMatchObject({ maxLeverage: '20', funding1h: null, openInterest: null });
    const spot = bySymbol.get('BTC-USDC') as Record<string, unknown>;
    expect(spot.maxLeverage ?? null).toBeNull();
    expect(spot.funding1h ?? null).toBeNull();
    expect(spot.openInterest ?? null).toBeNull();
  });
});
