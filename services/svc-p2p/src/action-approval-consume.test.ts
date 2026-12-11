import { afterEach, describe, expect, it, vi } from 'vitest';
import { disputeResolvePayloadHash } from './action-approval-consume.js';



describe('p2p action-approval consume', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });




  it('hashes a dispute ruling as actionType, dispute id, winner and note', () => {
    expect(
      disputeResolvePayloadHash({
        disputeId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        winner: 'buyer',
        note: 'paid',
      }),
    ).toBe('sha256:ff6776150a35b57a81d161a01de981927c88070e944b99bbf2da6a709323b65a');
    expect(
      disputeResolvePayloadHash({
        disputeId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        winner: 'seller',
        note: 'paid',
      }),
    ).not.toBe(
      disputeResolvePayloadHash({
        disputeId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        winner: 'buyer',
        note: 'paid',
      }),
    );
  });


});
