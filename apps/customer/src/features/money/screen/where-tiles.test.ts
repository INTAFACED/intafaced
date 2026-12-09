import { describe, expect, it } from 'vitest';
import { tilesOf } from './where-tiles';

const prices: Record<string, string> = { USDC: '1', USDT: '1', BTC: '100000.5' };
const priceOf = (asset: string) => prices[asset] ?? null;

describe('Assets tiles: withdrawable, locked and moving, only from what the page reads', () => {
  // The tile at the top of Money and the partner's Withdraw dialog name one figure.
  it('adds what the partner says can be withdrawn now, the same figure its Withdraw shows', () => {
    const tiles = tilesOf({ venue: [], wallet: null, partner: [{ asset: 'USDT', amount: '1000' }], moving: null, priceOf });
    expect(tiles.withdrawable).toEqual({ known: true, valueUsd: '1000', unpriced: [], any: true, missing: ['wallet'] });
  });
});
