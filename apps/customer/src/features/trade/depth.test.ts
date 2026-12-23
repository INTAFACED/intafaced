import { describe, expect, it } from 'vitest';
import { LinkedDepth } from './depth';

describe('LinkedDepth', () => {
  it('applies snapshots and deltas, maintains descending bids and ascending asks, and deletes zero-qty levels', () => {
    const depth = new LinkedDepth('BTC-PERP');
    expect(
      depth.receive(
        {
          type: 'snapshot',
          marketId: 'BTC-PERP',
          sequence: 10,
          bids: [
            ['59990', '1.5'],
            ['60000', '2'],
          ],
          asks: [
            ['60020', '3'],
            ['60010', '0.5'],
          ],
        },
        1_000,
      ),
    ).toBe('accepted');

    const first = depth.read(1_100);
    expect(first.fresh).toBe(true);
    expect(first.sequence).toBe(10);
    expect(first.bids).toEqual([
      ['60000', '2'],
      ['59990', '1.5'],
    ]);
    expect(first.asks).toEqual([
      ['60010', '0.5'],
      ['60020', '3'],
    ]);

    // Delta modifying only bids keeps cached asks reference
    expect(
      depth.receive(
        {
          type: 'delta',
          marketId: 'BTC-PERP',
          fromSequence: 10,
          sequence: 11,
          bids: [
            ['59990', '0'],
            ['59995.5', '4'],
          ],
          asks: [],
        },
        1_200,
      ),
    ).toBe('accepted');

    const second = depth.read(1_300);
    expect(second.bids).toEqual([
      ['60000', '2'],
      ['59995.5', '4'],
    ]);
    expect(second.asks).toBe(first.asks);
  });

  it('rejects malformed frames atomically without corrupting existing state, and detects gaps/stale/wrong_market', () => {
    const depth = new LinkedDepth('BTC-PERP');
    expect(
      depth.receive(
        {
          type: 'snapshot',
          marketId: 'BTC-PERP',
          sequence: 5,
          bids: [['60000', '1']],
          asks: [['60010', '1']],
        },
        1_000,
      ),
    ).toBe('accepted');

    expect(depth.receive({ type: 'snapshot', marketId: 'ETH-PERP', sequence: 6, bids: [], asks: [] }, 1_100)).toBe('wrong_market');
    expect(depth.receive({ type: 'delta', marketId: 'BTC-PERP', fromSequence: 5, sequence: 5, bids: [], asks: [] }, 1_100)).toBe('stale');
    expect(depth.receive({ type: 'delta', marketId: 'BTC-PERP', fromSequence: 6, sequence: 7, bids: [], asks: [] }, 1_100)).toBe('gap');
    expect(depth.read(1_100).fresh).toBe(false);

    // Re-seed healthy state, then send invalid price (0, negative, number)
    expect(depth.receive({ type: 'snapshot', marketId: 'BTC-PERP', sequence: 8, bids: [['60000', '1']], asks: [] }, 1_200)).toBe(
      'accepted',
    );
    for (const bad of [
      { type: 'delta', marketId: 'BTC-PERP', fromSequence: 8, sequence: 9, bids: [['0', '1']], asks: [] },
      { type: 'delta', marketId: 'BTC-PERP', fromSequence: 8, sequence: 9, bids: [['-10', '1']], asks: [] },
      { type: 'delta', marketId: 'BTC-PERP', fromSequence: 8, sequence: 9, bids: [[60000, '1']], asks: [] },
      { type: 'delta', marketId: 'BTC-PERP', fromSequence: 8, sequence: 9, bids: [['60001', '-1']], asks: [] },
      { type: 'delta', marketId: 'BTC-PERP', fromSequence: 8, sequence: 9, bids: [['60001', '1']], asks: [['bad', '1']] },
    ]) {
      expect(depth.receive(bad, 1_300)).toBe('invalid');
    }
    expect(depth.read(1_300).bids).toEqual([['60000', '1']]);
  });
});
