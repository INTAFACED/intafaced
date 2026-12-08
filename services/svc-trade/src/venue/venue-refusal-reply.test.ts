// A read the venue's request limit holds is a wait with a known end, not a refusal: the door answers it 503,
// as every venue_down, and says when the hold ends, as `retry-after` and `retryAfterSeconds`, so the app asks again by
// itself. Any other venue_down says no such time.
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { VenueRefusalError, type VenueRefusal } from '@intafaced/venue-contracts';
import { venueRefusalReply } from './user-venue-rest.js';

async function answer(refusal: VenueRefusal) {
  const app = Fastify();
  app.get('/x', async (_req, reply) => venueRefusalReply(reply, new VenueRefusalError(refusal)));
  try {
    return await app.inject({ method: 'GET', url: '/x' });
  } finally {
    await app.close();
  }
}

describe('a venue read held for its request limit', () => {
  it('answers 503 with the hold’s end in whole seconds, as a header and in the body', async () => {
    const detail = "info clearinghouseState not sent: the venue's rate limit holds reads for 9 s more";
    const res = await answer({ venueId: 'hyperliquid', code: 'venue_down', detail, retryAfterSeconds: 9 });
    expect(res.statusCode).toBe(503);
    expect(res.headers['retry-after']).toBe('9');
    expect(res.json()).toMatchObject({
      code: 'ExchangeNotAvailable',
      intafacedCode: 'trade.venue.venue_down',
      message: detail,
      retryAfterSeconds: 9,
    });
  });

  it('a venue down with no hold says no time to wait', async () => {
    const res = await answer({ venueId: 'hyperliquid', code: 'venue_down', detail: 'info userFees answered HTTP 502' });
    expect(res.statusCode).toBe(503);
    expect(res.headers['retry-after']).toBeUndefined();
    expect(res.json()).not.toHaveProperty('retryAfterSeconds');
  });

  it('a hold time on any other refusal is not a wait: 422, no time', async () => {
    const res = await answer({ venueId: 'hyperliquid', code: 'venue_rejected', detail: 'TEST', retryAfterSeconds: 5 });
    expect(res.statusCode).toBe(422);
    expect(res.headers['retry-after']).toBeUndefined();
    expect(res.json()).not.toHaveProperty('retryAfterSeconds');
  });
});
