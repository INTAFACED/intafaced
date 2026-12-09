import http from 'node:http';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { startTestVenueServer, type TestVenueSimulator } from '@intafaced/venue-sim';
import { HttpUserVenue } from './http-user-venue.js';
import { listedTestStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { UserVenueDoor } from './user-venue-door.js';
import { attachUserVenueRoutes } from './user-venue-rest.js';
import { UserVenueRouter } from './venue-router.js';
import { memoryVenueAdlAcks, type VenueAdlAcks } from './venue-adl-acks.js';

/**
 * J-derivatives-07 through svc-trade's venue door: a liquidation's state, parts and fee, the venue's insurance fund, its
 * auto-deleveraging rules with the person's acknowledged version, the person's deleveragings, and the public alerts, each
 * the TEST venue's own figure passed through, never computed here. Every figure is TEST.
 */

const USER = { userId: '11111111-1111-4111-8111-1111111111d7', sid: 's-7', scopes: ['trade:read', 'trade:write'] } as Principal;

let app: FastifyInstance;
let server: http.Server;
let url: string;
let sim: TestVenueSimulator;
beforeAll(async () => {
  ({ server, url, sim } = await startTestVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', chainId: 84532 }));
});
afterAll(async () => new Promise<void>((r) => server.close(() => r())));
afterEach(async () => app?.close());

async function mount(acks: VenueAdlAcks | null = memoryVenueAdlAcks(), fetchVia?: typeof fetch) {
  app = Fastify();
  const door = new UserVenueDoor({
    connect: () => HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000, ...(fetchVia ? { fetch: fetchVia } : {}) }),
    appEnv: 'test',
    store: new InMemoryPreparedActionStore(),
    stepUp: {
      async require() {
        return { stepUpEventId: 'x', consumedAt: null, replayed: false };
      },
    },
    builder: null,
    slippageCapBps: null,
    closeSlippageBps: 1000,
    spreadLimitBps: 100,
    now: () => new Date(),
    listings: new StoreVenueRoutingGate(listedTestStore(['BTC-PERP', 'XLIQ-PERP'])),
  });
  const router = new UserVenueRouter({ doors: [door], store: new InMemoryPreparedActionStore(), now: () => new Date() });
  attachUserVenueRoutes(app, router, {
    requirePrincipal: () => USER,
    requireTradeJurisdiction: () => true,
    venueAdlAcks: acks,
  });
  await app.ready();
  return app;
}

const get = async (path: string) => app.inject({ method: 'GET', url: path });

describe('J-derivatives-07 through the venue door', () => {
  it('#4 an adapter whose venue offers no fund (422 not_offered, as the Hyperliquid adapter answers) reads known: false, never a failure (#13863)', async () => {
    const noFund: typeof fetch = async (input, init) => {
      if (new URL(String(input)).pathname === '/insurance-fund')
        return new Response(
          JSON.stringify({ refusal: { venueId: sim.venue.id, code: 'not_offered', detail: 'TEST venue does not offer insuranceFund' } }),
          { status: 422, headers: { 'content-type': 'application/json' } },
        );
      return fetch(input, init);
    };
    await mount(memoryVenueAdlAcks(), noFund);
    const res = await get('/api/v1/venue/insurance-fund');
    expect(res.statusCode).toBe(200);
    expect(res.json().value).toEqual({ known: false });
    expect(JSON.stringify(res.json())).not.toContain('insuranceFund');
  });
});
