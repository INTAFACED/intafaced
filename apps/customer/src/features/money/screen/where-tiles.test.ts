import { describe, expect, it } from 'vitest';
import { tilesOf } from './where-tiles';
import type { VenueRow } from './where-it-sits';

const prices: Record<string, string> = { USDC: '1', USDT: '1', BTC: '100000.5' };
const priceOf = (asset: string) => prices[asset] ?? null;

const row = (asset: string, free: string, locked: string, split: VenueRow['split'] = null): VenueRow => ({
  asset,
  free,
  locked,
  total: String(Number(free) + Number(locked)),
  withdrawable: free,
  orders: [],
  split,
});

describe('Assets tiles: withdrawable, locked and moving, only from what the page reads', () => {





  it('adds what the partner says can be withdrawn now, the same figure its Withdraw shows', () => {
    const tiles = tilesOf({ venue: [], wallet: null, partner: [{ asset: 'USDT', amount: '1000' }], moving: null, priceOf });
    expect(tiles.withdrawable).toEqual({ known: true, valueUsd: '1000', unpriced: [], any: true, missing: ['wallet'] });
  });

  it('names the partner as not known when it does not report what can be withdrawn, and adds the rest', () => {
    const tiles = tilesOf({
      venue: [row('USDC', '10', '0')],
      wallet: [],
      partner: [{ asset: 'USDT', amount: null }],
      moving: null,
      priceOf,
    });
    expect(tiles.withdrawable).toEqual({ known: true, valueUsd: '10', unpriced: [], any: true, missing: ['partner'] });
  });

  it('names a partner that did not answer, and leaves out a person the partner holds nothing for', () => {
    expect(tilesOf({ venue: [], wallet: [], partner: null, moving: null, priceOf }).withdrawable.missing).toEqual(['partner']);
    expect(tilesOf({ venue: [], wallet: [], partner: 'none', moving: null, priceOf }).withdrawable.missing).toEqual([]);
  });

  it('is not known when no source that holds the person’s money answered', () => {
    const tiles = tilesOf({ venue: null, wallet: null, partner: null, moving: null, priceOf });
    expect(tiles.withdrawable).toEqual({ known: false, valueUsd: null, unpriced: [], any: false, missing: [] });
  });
});
