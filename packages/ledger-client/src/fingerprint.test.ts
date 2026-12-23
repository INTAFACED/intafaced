import { describe, expect, it } from 'vitest';
import { postFingerprint } from './client.js';

describe('postFingerprint', () => {
  it('is pinned: stored digests outlive code changes, so the encoding must never drift', () => {
    const literal = {
      module: 'pin-module',
      reason: 'pin.reason',
      entries: [
        {
          account: { ownerType: 'user', ownerId: 'u-1', assetId: 'USDT', kind: 'hold', purpose: 'order:1' },
          direction: 'debit',
          amount: 123456789n,
        },
        { account: { ownerType: 'house', ownerId: 'fees', assetId: 'USDT', kind: 'available' }, direction: 'credit', amount: 123456789n },
      ],
    } as never;
    expect(postFingerprint(literal)).toBe('11b33de4b1d81d2b3903623a79b6a63d5bc2bbe74a2d93c12a70b4865cfa2a57');
  });
});
