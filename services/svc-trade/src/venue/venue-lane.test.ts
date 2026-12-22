import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { VENUE_LANE_HEADER } from '@intafaced/venue-contracts';
import { HttpUserVenue } from './http-user-venue.js';
import type { Principal } from '@intafaced/auth';
import { orderWrite } from '../route-inventory.js';
import { attachProtectionRoutes } from './protections-rest.js';
import { attachSpotConditionalRoutes } from './spot-conditionals-rest.js';
import { attachUserVenueRoutes } from './user-venue-rest.js';
import { installRequestLane, requestLane } from './venue-lane.js';

describe('svc-trade names the lane of each venue read', () => {
  it("a read made inside a request is a person's, inside an order's request the order's; the same read from a timer names no lane", async () => {
    const lanes: Array<string | null> = [];
    const fetchFake: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname === '/venue')
        return Response.json({ venue: { id: 'fake', displayName: 'Fake', proofLevel: 'simulator' }, chainId: 1, deposit: null });
      lanes.push(new Headers(init?.headers).get(VENUE_LANE_HEADER));
      return Response.json([]);
    };
    const venue = await HttpUserVenue.connect({ baseUrl: 'http://venue.test', timeoutMs: 2_000, fetch: fetchFake });
    const app = Fastify();
    installRequestLane(app);
    const reads = async () => {
      await Promise.resolve();
      await venue.markets(null);
      return { ok: true };
    };
    app.get('/desk', reads);
    app.post('/send', orderWrite, reads);
    expect((await app.inject({ method: 'GET', url: '/desk' })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: '/send', payload: {} })).statusCode).toBe(200);
    await venue.markets(null);
    await app.close();
    expect(lanes).toEqual(['person', 'order', null]);
  });

  // Catches: a close, a cancel or a moved stop added or left outside the order's lane, so the page's own reads can use up the room it needs and the old stop stays at the venue, or a moved limit order leaves the book for seconds while the read of what became of the old one waits behind the page; the route works either way and its types are the same.
  it('each address that sends, moves or cancels an order, or says what became of one, reads in the order lane; a preview and a page read do not', async () => {
    const app = Fastify();
    installRequestLane(app);
    let lane: string | null = null;
    const deps = {
      requirePrincipal: () => {
        lane = requestLane();
        return { userId: 'u-1', sid: 's-1', scopes: ['trade:read', 'trade:write'] } as Principal;
      },
      requireTradeJurisdiction: () => true,
      slippageCapBps: null,
      spreadLimitBps: null,
    };
    attachUserVenueRoutes(app, null, deps);
    attachProtectionRoutes(app, null, deps);
    attachSpotConditionalRoutes(app, null, deps);
    const laneOf = async (asked: string) => {
      const [method, path] = asked.split(' ') as ['GET' | 'POST' | 'PATCH' | 'DELETE', string];
      lane = null;
      await app.inject({ method, url: `/api/v1/venue${path}`, ...(method === 'POST' || method === 'PATCH' ? { payload: {} } : {}) });
      return `${asked}: ${lane}`;
    };
    const orders = [
      'POST /prepare',
      'POST /submit',
      'POST /convert/accept',
      'POST /convert/limit',
      'POST /convert/submit',
      'POST /protections',
      'POST /protections/move',
      'POST /protections/breakeven',
      'DELETE /protections/p-1',
      'POST /spot-orders',
      'PATCH /spot-orders/o-1',
      'DELETE /spot-orders/o-1',
      'GET /orders/by-client-id',
    ];
    const pages = [
      'POST /preview',
      'POST /convert/quote',
      'POST /spot-orders/review',
      'GET /orders',
      'GET /orders/open',
      'GET /protections',
    ];
    for (const asked of orders) expect(await laneOf(asked)).toBe(`${asked}: order`);
    for (const asked of pages) expect(await laneOf(asked)).toBe(`${asked}: person`);
    await app.close();
  });
});
