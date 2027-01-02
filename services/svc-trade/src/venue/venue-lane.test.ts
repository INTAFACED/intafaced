import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { attachProtectionRoutes } from './protections-rest.js';
import { attachSpotConditionalRoutes } from './spot-conditionals-rest.js';
import { attachUserVenueRoutes } from './user-venue-rest.js';
import { installRequestLane, requestLane } from './venue-lane.js';

describe('svc-trade names the lane of each venue read', () => {
  // Catches: an order's review, a close, a cancel or a moved stop added or left outside the lane of orders, so the page's own reads can use up the room it needs: the review is refused and the old stop stays at the venue; the route works either way and its types are the same.
  it('each address that reviews, sends, moves or cancels an order reads in the order lane, each that sets, moves or takes back a stop in the exit lane; a quote and a page read do not', async () => {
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
      'POST /preview',
      'POST /prepare',
      'POST /submit',
      'POST /convert/accept',
      'POST /convert/limit',
      'POST /convert/submit',
      'POST /spot-orders',
      'PATCH /spot-orders/o-1',
      'DELETE /spot-orders/o-1',
    ];
    const stops = ['POST /protections', 'POST /protections/move', 'POST /protections/breakeven', 'DELETE /protections/p-1'];
    const pages = ['POST /convert/quote', 'POST /spot-orders/review', 'GET /orders', 'GET /protections'];
    for (const asked of orders) expect(await laneOf(asked)).toBe(`${asked}: order`);
    for (const asked of stops) expect(await laneOf(asked)).toBe(`${asked}: exit`);
    for (const asked of pages) expect(await laneOf(asked)).toBe(`${asked}: person`);
    await app.close();
  });

  // Catches: "You can go", a closed account or a frozen one decided by orders that were read minutes before the press.
  it('a call that changes something has it read anew, whatever its address, and one that only reads does not', async () => {
    const app = Fastify();
    installRequestLane(app);
    const answer = async () => ({ lane: requestLane() });
    app.route({ method: ['GET', 'POST'], url: '/trpc/:path', handler: answer });
    app.delete('/one', answer);
    app.post('/read', { config: { venueLane: 'person' } }, answer);
    const laneOf = async (method: 'GET' | 'POST' | 'DELETE', url: string) =>
      (await app.inject({ method, url })).json<{ lane: string }>().lane;
    expect(await laneOf('POST', '/trpc/walkAway.start')).toBe('order');
    expect(await laneOf('DELETE', '/one')).toBe('order');
    expect(await laneOf('GET', '/trpc/venueOrderLabels.list')).toBe('person');
    expect(await laneOf('POST', '/read')).toBe('person');
    await app.close();
  });
});
