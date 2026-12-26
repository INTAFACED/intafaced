import { expect, it } from 'vitest';
import { createApiClient } from '../../../shared/api';
import { publicVenueApi } from './public-reads';

// Catches: a visitor's list of trades that says "Verify your identity to use this", though anybody may see what a market traded.
it('reads the trades of a market from the public address, and never from the one for signed-in people', async () => {
  const asked: string[] = [];
  const answers: typeof fetch = async (input) => {
    asked.push(String(input instanceof Request ? input.url : input));
    return Response.json({ venueId: 'v', value: [], asOf: '2026-12-26T03:00:00.000Z', reportedAt: null, test: true });
  };
  const read = await publicVenueApi(createApiClient({ fetch: answers })).trades('BTC-PERP', 60);
  expect(read.ok).toBe(true);
  expect(asked).toHaveLength(1);
  expect(asked[0]).toMatch(/\/venue\/public-trades\?symbol=BTC-PERP&limit=60$/);
});
