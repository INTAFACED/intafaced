import { expect, it } from 'vitest';
import { USER_VENUE_READS } from '@intafaced/venue-contracts';
import { answerTestVenue, TEST_VENUE_FEE_TIERS, TEST_VENUE_MARKETS, TestVenueSimulator } from '@intafaced/venue-sim';
import { HYPERLIQUID_NOT_OFFERED } from './refuses.js';

// Catches: a new read that Hyperliquid offers and the TEST exchange doesn't know. Every walk then shows it as unreadable (#21950).
it('the TEST exchange has a route for every read Hyperliquid offers', async () => {
  const sim = new TestVenueSimulator({
    clock: () => new Date(),
    markets: TEST_VENUE_MARKETS,
    feeSchedule: TEST_VENUE_FEE_TIERS,
    chainId: 84532,
  });
  const offered = Object.entries(USER_VENUE_READS).filter(([name]) => !HYPERLIQUID_NOT_OFFERED.reads.some((read) => read === name));
  expect(offered.length).toBeGreaterThan(20);
  const missing: string[] = [];
  for (const [name, { path }] of offered) {
    // What it lacks besides the account is refused by the route itself: only an unknown path is a 404.
    const account = { venueId: sim.venue.id, owner: `0x${'1'.repeat(40)}`, subAccount: null };
    const [status] = await answerTestVenue(sim, 'POST', path, JSON.stringify({ account }), null, 'journey');
    if (status === 404) missing.push(name);
  }
  expect(missing).toEqual([]);
});
