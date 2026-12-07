import { describe, expect, it } from 'vitest';
import { applyDelta, bookFromSnapshot } from './depth.js';
import { describeDepthPolicy } from './depth-policy.js';

const MARKET = 'BTC-USDT';

describe('describeDepthPolicy', () => {
  it('matches applyDelta gap and stale refusal semantics', () => {
    const p = describeDepthPolicy();
    const book = bookFromSnapshot({
      type: 'snapshot',
      marketId: MARKET,
      sequence: 10,
      bids: [['100', '5']],
      asks: [],
    });

    const gap = applyDelta(book, {
      type: 'delta',
      marketId: MARKET,
      fromSequence: 12,
      sequence: 13,
      bids: [],
      asks: [],
    });
    expect(gap.ok).toBe(false);
    if (gap.ok) return;
    expect(gap.reason).toBe(p.gapRefuseReason);

    const stale = applyDelta(book, {
      type: 'delta',
      marketId: MARKET,
      fromSequence: 9,
      sequence: 10,
      bids: [],
      asks: [],
    });
    expect(stale.ok).toBe(false);
    if (stale.ok) return;
    expect(stale.reason).toBe(p.staleRefuseReason);
  });
});
