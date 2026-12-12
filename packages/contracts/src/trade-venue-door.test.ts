import { describe, expect, it } from 'vitest';
import { subAccountAssets, venueStatusSchema, type VenueUp } from './trade-venue-door.js';

const statusOf = (taken: readonly string[] | null): VenueUp => {
  const status = venueStatusSchema.parse({
    enabled: true,
    available: true,
    venue: { id: 'venue-a', displayName: 'TEST venue', proofLevel: 'simulator' },
    test: true,
    chainId: null,
    builder: null,
    venues: [{ venueId: 'venue-a', displayName: 'TEST venue', test: true, health: { state: 'ok' }, subAccountAssets: taken }],
  });
  if (!status.enabled || !status.available) throw new Error('the status must be up');
  return status;
};

describe('the coins offered for a move into a sub-account', () => {
  // Catches: the sub-account panel offering every coin held on a venue that moves only its perpetual dollars, each one then refused.
  it('offers only what the venue moves, and every held coin where the venue names no limit', () => {
    const held = ['USDC', 'PURR', 'USDC-PERP'];
    expect(subAccountAssets(statusOf(['USDC-PERP']), held)).toEqual(['USDC-PERP']);
    expect(subAccountAssets(statusOf(['USDC-PERP']), ['USDC'])).toEqual([]);
    expect(subAccountAssets(statusOf(null), held)).toEqual(held);
  });
});
