import { describe, expect, it } from 'vitest';
import type { UserVenue } from '@intafaced/venue-contracts';
import { TEST_VENUE_MARKETS, TestVenueSimulator } from '@intafaced/venue-sim';
import { MemoryVenueListingStore } from '../venue/venue-listing-store.js';
import {
  LOCAL_TEST_SEED_APPROVER,
  LOCAL_TEST_SEED_OPERATOR,
  assertTestListingsAllowed,
  parseTestListings,
  seedTestListings,
} from '../venue/venue-listing.js';

const VENUE = 'test-venue-sim';

describe('the LOCAL TEST listing seed', () => {
  const sim = () => new TestVenueSimulator({ clock: () => new Date('2026-11-09T12:00:00.000Z'), markets: TEST_VENUE_MARKETS });
  const at = new Date('2026-11-09T12:00:00.000Z');

  it('delists a market it seeded once it leaves the seed, and never one an operator listed or changed (#11105)', async () => {
    const store = new MemoryVenueListingStore();
    expect(await seedTestListings(store, sim(), ['BTC-USDC', 'BTC-PERP'], 'dev', at)).toEqual(['BTC-USDC', 'BTC-PERP']);
    await store.appendListing({
      venueId: VENUE,
      symbol: 'ETH-USDC',
      version: 1,
      change: 'listing',
      opensAt: at,
      delistsAt: null,
      routing: 'show',
      approvalId: 'approval-eth',
      proposerId: 'operator-a',
      approverId: 'operator-b',
      executorId: 'operator-a',
      reason: 'listed by two operators',
      recordedAt: at,
    });
    const later = new Date('2026-11-27T12:00:00.000Z');
    expect(await seedTestListings(store, sim(), ['BTC-PERP'], 'dev', later)).toEqual([]);
    const btc = await store.latestListing(VENUE, 'BTC-USDC');
    expect(btc && [btc.version, btc.change, btc.delistsAt?.toISOString(), btc.proposerId, btc.approverId]).toEqual([
      2,
      'delisting',
      later.toISOString(),
      LOCAL_TEST_SEED_OPERATOR,
      LOCAL_TEST_SEED_APPROVER,
    ]);
    expect((await store.latestListing(VENUE, 'BTC-PERP'))?.version).toBe(1);
    expect((await store.latestListing(VENUE, 'ETH-USDC'))?.version).toBe(1);
    await seedTestListings(store, sim(), ['BTC-PERP'], 'dev', new Date('2026-11-28T12:00:00.000Z'));
    expect((await store.latestListing(VENUE, 'BTC-USDC'))?.version).toBe(2);
  });

  it('is refused outside APP_ENV dev or test and on a venue that is not a TEST venue; blank lists nothing', async () => {
    for (const appEnv of [undefined, '', 'prod', 'staging', ' dev']) {
      expect(() => assertTestListingsAllowed(['BTC-USDC'], appEnv)).toThrow(/LOCAL TEST seed/);
      await expect(seedTestListings(new MemoryVenueListingStore(), sim(), ['BTC-USDC'], appEnv, at)).rejects.toThrow(/LOCAL TEST seed/);
    }
    expect(() => assertTestListingsAllowed([], 'prod')).not.toThrow();
    const s = sim();
    const live = Object.assign(Object.create(s) as UserVenue, { venue: { ...s.venue, proofLevel: 'live' as const } });
    await expect(seedTestListings(new MemoryVenueListingStore(), live, ['BTC-USDC'], 'dev', at)).rejects.toThrow(/not a TEST venue/);
    expect(parseTestListings('')).toEqual([]);
    expect(() => parseTestListings('btc usdc')).toThrow(/comma list/);
    expect(() => parseTestListings('BTC-USDC,,')).toThrow(/comma list/);
    expect(parseTestListings('BTC-PERP,xyz:TSLA-PERP')).toEqual(['BTC-PERP', 'xyz:TSLA-PERP']);
    for (const bad of ['XYZ:TSLA-PERP', 'xyz:', 'xyz:tsla-perp', 'a:b:C-PERP'])
      expect(() => parseTestListings(bad), bad).toThrow(/comma list/);
  });
});
