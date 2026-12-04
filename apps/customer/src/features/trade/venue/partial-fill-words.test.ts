import { describe, expect, it } from 'vitest';
import type { VenueOrder } from '@intafaced/contracts/trade-venue-door';
import { outcomeText, partialEnd } from './venue-words';
import { venueCopy } from './venue-copy';
import type { ActionResult } from './VenueKit';

// An immediate-or-cancel market order of 0.001 BTC that the book took only 0.0007 of: its answer names what filled
// and what did not, never a bare "Filled on the venue.".

const asOf = '2026-12-05T00:00:00.000Z';
const order = (over: Partial<VenueOrder>): VenueOrder => ({
  venueOrderId: '77',
  venueClientOrderId: '0x00000000000000000000000000000077',
  symbol: 'BTC',
  side: 'buy',
  type: 'market',
  timeInForce: 'IOC',
  price: '99000',
  amount: '0.001',
  filled: '0.001',
  remaining: '0',
  averagePrice: '98000',
  status: 'filled',
  locked: '0',
  lockedAsset: 'USDC',
  reduceOnly: false,
  ...over,
});
const answered = (o: VenueOrder): ActionResult => ({
  kind: 'outcome',
  outcome: { definite: true, accepted: true, venueRef: o.venueOrderId, order: o, asOf },
  reused: false,
  clientOrderId: o.venueClientOrderId,
  nonce: '1',
});
const t = venueCopy.t as Parameters<typeof outcomeText>[0];

describe('an order that filled only in part', () => {
  it('says how much filled and how much did not, whether the venue calls it filled or cancelled', () => {
    const words = 'Filled 0.0007 of 0.001 on the venue. The other 0.0003 did not fill and is cancelled.';
    expect(outcomeText(t, answered(order({ filled: '0.0007', remaining: '0', status: 'filled' })))).toBe(words);
    expect(outcomeText(t, answered(order({ filled: '0.0007', remaining: '0.0003', status: 'canceled' })))).toBe(words);
    expect(outcomeText(t, answered(order({ filled: '0.0007', remaining: '0.0003', status: 'expired' })))).toBe(words);
    expect(partialEnd(order({ filled: '0.0007', status: 'filled' }))).toEqual({ filled: '0.0007', amount: '0.001', unfilled: '0.0003' });
  });

  it('keeps the plain words for an order filled whole, not at all, or still live', () => {
    expect(outcomeText(t, answered(order({})))).toBe('Filled on the venue.');
    expect(outcomeText(t, answered(order({ filled: '0', status: 'canceled', averagePrice: null })))).toBe(
      'Cancelled on the venue; its lock is released.',
    );
    expect(outcomeText(t, answered(order({ filled: '0.0007', remaining: '0.0003', status: 'partially_filled' })))).toBe(
      'Partly filled on the venue.',
    );
    expect(outcomeText(t, answered(order({ filled: '0', status: 'open', averagePrice: null })))).toBe('Open on the venue.');
    expect(partialEnd(order({}))).toBeNull();
    expect(partialEnd(order({ filled: '0.0007', status: 'partially_filled' }))).toBeNull();
    // An answer that names only its status (no amounts) keeps the plain words and never throws.
    const bare = { status: 'filled' } as unknown as VenueOrder;
    expect(partialEnd(bare)).toBeNull();
    expect(outcomeText(t, answered(bare))).toBe('Filled on the venue.');
  });
});
