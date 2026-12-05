import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { VENUE_LANE_HEADER } from '@intafaced/venue-contracts';
import { HttpUserVenue } from './http-user-venue.js';
import { installPersonLane } from './venue-lane.js';

/**
 * A venue read made while answering a request says it is a person's; any other (a watch, a poster, a timer) says
 * nothing and is background at the venue, so a new background job never takes the desks' room.
 */
describe('svc-trade names the lane of each venue read', () => {
  it("a read made inside a request is a person's; the same read from a timer names no lane", async () => {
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
    installPersonLane(app);
    app.get('/desk', async () => {
      await Promise.resolve();
      await venue.markets(null);
      return { ok: true };
    });
    expect((await app.inject({ method: 'GET', url: '/desk' })).statusCode).toBe(200);
    await venue.markets(null);
    await app.close();
    expect(lanes).toEqual(['person', null]);
  });
});
