import { describe, expect, it } from 'vitest';
import { deskState } from './desk';

describe('deskState', () => {
  it('is closed with a plain reason for each missing approval', () => {
    const state = deskState({
      feeSharePublished: false,
      jurisdictionPublished: false,
      leaderShareBps: null,
      autoMirrorPlace: { published: false },
    });
    expect(state?.open).toBe(false);
    expect(state?.reasons).toHaveLength(3);
    expect(state?.reasons.join(' ')).not.toMatch(/DIRECTION|D26|residual/i);
  });
  it('is open only when both approvals exist', () => {
    expect(deskState({ feeSharePublished: true, jurisdictionPublished: true, leaderShareBps: '1337' })?.open).toBe(true);
    expect(deskState({ feeSharePublished: true, jurisdictionPublished: false, leaderShareBps: '1337' })?.open).toBe(false);
  });
});
