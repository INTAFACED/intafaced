import { describe, expect, it } from 'vitest';
import { venueRows, type VenueBalanceRow, type VenueRow } from './where-it-sits';
import { tilesOf } from './where-tiles';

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
  it('adds the venue’s withdrawable and the wallet’s amounts, values only what is priced, and names what is not', () => {
    const tiles = tilesOf({
      venue: [row('USDC', '5591.99', '3747.26'), row('BTC', '0.1', '0'), row('NOPRICE', '3', '0')],
      wallet: [{ asset: 'USDC', amount: '1240' }],
      partner: 'none',
      moving: [{ asset: 'USDC', amount: '500' }],
      priceOf,
    });
    expect(tiles.withdrawable).toEqual({ known: true, valueUsd: '16832.04', unpriced: ['NOPRICE'], any: true, missing: [] });
    expect(tiles.locked.valueUsd).toBe('3747.26');
    expect(tiles.moving.valueUsd).toBe('500');
    expect(tiles.lockedParts).toEqual([{ asset: 'USDC', amount: '3747.26', kind: 'locked' }]);
    const shares = tiles.shares!;
    const sum = ['withdrawable', 'locked', 'moving'].reduce((s, k) => s + Number(shares[k as 'locked']), 0);
    expect(sum).toBeCloseTo(1, 12);
  });

  it('names each part of a lock as the venue splits it, and leaves out parts at zero', () => {
    const tiles = tilesOf({
      venue: [row('USDC', '0', '3747.26', { inOrders: '950', collateral: '2797.26', stake: '0' })],
      wallet: [],
      partner: 'none',
      moving: [],
      priceOf,
    });
    expect(tiles.lockedParts).toEqual([
      { asset: 'USDC', amount: '950', kind: 'in-orders' },
      { asset: 'USDC', amount: '2797.26', kind: 'collateral' },
    ]);
    expect(tiles.moving).toEqual({ known: true, valueUsd: '0', unpriced: [], any: false });
  });

  // Catches: a lock the customer's own open orders explain drawn as one nobody can explain, or a real remainder hidden.
  it('gives a lock to the open orders that hold it, and keeps only the rest as not explained', () => {
    const order = (locked: string) => ({ id: locked, symbol: 'BTC-PERP', side: 'buy' as const, locked });
    const parts = (locked: string, ...orders: string[]) =>
      tilesOf({
        venue: [{ ...row('USDC-PERP', '24', locked), orders: orders.map(order) }],
        wallet: [],
        partner: 'none',
        moving: [],
        priceOf,
      }).lockedParts;
    expect(parts('1', '1')).toEqual([{ asset: 'USDC-PERP', amount: '1', kind: 'in-orders', orders: 1 }]);
    expect(parts('0.333334', '0.333333333333333334')).toEqual([{ asset: 'USDC-PERP', amount: '0.333334', kind: 'in-orders', orders: 1 }]);
    expect(parts('5', '1', '1.5')).toEqual([
      { asset: 'USDC-PERP', amount: '2.5', kind: 'in-orders', orders: 2 },
      { asset: 'USDC-PERP', amount: '2.5', kind: 'locked' },
    ]);
  });

  // Catches: parts that don't add up to the lock, an order's hold drawn as margin, or a real remainder explained away (#16668), and
  // what the venue holds beyond a position's margin called margin too (#16855). All are plain decimals, so types and schemas miss it.
  it('gives a lock to the positions and the orders that hold it, and the parts add up to it', () => {
    const btc = { symbol: 'BTC-PERP', side: 'long' as const, margin: '2.264' };
    const order = {
      venueOrderId: '1',
      venueClientOrderId: null,
      symbol: 'BTC-PERP',
      side: 'buy' as const,
      locked: '1',
      lockedAsset: 'USDC-PERP',
    };
    const parts = (asset: string, locked: string, amount: string, orders: (typeof order)[] = [], lockedBy?: VenueBalanceRow['lockedBy']) =>
      tilesOf({
        venue: venueRows(
          [{ asset, free: '20', locked, total: '25', marginFor: { amount, positions: [btc] }, ...(lockedBy ? { lockedBy } : {}) }],
          orders,
        ),
        wallet: [],
        partner: 'none',
        moving: [],
        priceOf,
      }).lockedParts.map(({ kind, amount: held, uses }) => [kind, held, ...(uses === undefined ? [] : [uses])]);
    expect(parts('USDC-PERP', '2.264', '2.264')).toEqual([['collateral', '2.264']]);
    expect(parts('USDC-PERP', '3.264', '2.264', [order])).toEqual([
      ['in-orders', '1'],
      ['collateral', '2.264'],
    ]);
    expect(parts('USDC', '5.528', '4.528', [order])).toEqual([
      ['in-orders', '1'],
      ['collateral', '2.264'],
      ['kept-back', '2.264'],
    ]);
    expect(parts('USDC-PERP', '2.264001', '2.264001')).toEqual([['collateral', '2.264']]);
    expect(parts('USDC-PERP', '4.264', '2.264', [order])).toEqual([
      ['in-orders', '1'],
      ['collateral', '2.264'],
      ['locked', '1'],
    ]);
    expect(parts('USDC-PERP', '2', '2')).toEqual([['collateral', '2', '2.264']]);
    expect(parts('USDC', '5', '4', [order], { inOrders: '1', margin: '4', staked: '0' })).toEqual([
      ['in-orders', '1'],
      ['collateral', '2.264'],
      ['set-aside', '1.736'],
    ]);
  });

  it('says a tile is not known when no source was read, never zero, and leaves it out of the bar', () => {
    const tiles = tilesOf({ venue: null, wallet: null, partner: 'none', moving: null, priceOf });
    expect(tiles.withdrawable).toEqual({ known: false, valueUsd: null, unpriced: [], any: false, missing: [] });
    expect(tiles.locked.known).toBe(false);
    expect(tiles.moving.known).toBe(false);
    expect(tiles.shares).toBeNull();
  });

  it('adds the withdrawable of the sources that answered and names the one that did not', () => {
    const tiles = tilesOf({ venue: [row('USDC', '10', '0')], wallet: null, partner: 'none', moving: null, priceOf });
    expect(tiles.withdrawable).toEqual({ known: true, valueUsd: '10', unpriced: [], any: true, missing: ['wallet'] });
    expect(tiles.shares).toEqual({ withdrawable: '1', locked: '0', moving: null });
  });

  it('gives no figure for a tile that holds only unpriced assets', () => {
    const tiles = tilesOf({ venue: [row('NOPRICE', '0', '4')], wallet: [], partner: 'none', moving: [], priceOf });
    expect(tiles.locked).toEqual({ known: true, valueUsd: null, unpriced: ['NOPRICE'], any: true });
  });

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
