import { describe, expect, it } from 'vitest';
import { venueRows } from './where-it-sits';
import { tilesOf } from './where-tiles';

const prices: Record<string, string> = { USDC: '1', USDT: '1', BTC: '100000.5' };
const priceOf = (asset: string) => prices[asset] ?? null;

describe('Assets tiles: withdrawable, locked and moving, only from what the page reads', () => {
  it('adds what the partner says can be withdrawn now, the same figure its Withdraw shows', () => {
    const tiles = tilesOf({ venue: [], wallet: null, partner: [{ asset: 'USDT', amount: '1000' }], moving: null, priceOf });
    expect(tiles.withdrawable).toEqual({ known: true, valueUsd: '1000', unpriced: [], any: true, missing: ['wallet'] });
  });

  // Catches: Assets counting the venue's whole balance, its locks included, as withdrawable (#15153); free and total are both decimal strings, and no test read a venue row whose locks were not zero.
  it('counts only the venue’s own free figure as withdrawable, never what it holds locked', () => {
    const venue = venueRows([{ asset: 'USDC', free: '60', locked: '40', total: '100' }], []);
    const tiles = tilesOf({ venue, wallet: [], partner: 'none', moving: null, priceOf });
    expect(tiles.withdrawable).toMatchObject({ known: true, valueUsd: '60' });
    expect(tiles.locked).toMatchObject({ known: true, valueUsd: '40' });
  });
});
