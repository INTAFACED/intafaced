import { describe, expect, it } from 'vitest';
import { moveInRefusal, partnerFreeOf } from './move-route';

describe('a move in above what the partner reports free (J-derivatives-25 #3, #13864)', () => {
  const held = (kind: string, assetId: string, balance: string, state: 'known' | 'stale' = 'known') => ({
    kind,
    assetId,
    balance,
    heldAt: { label: 'TEST partner bank', figure: { state } },
  });
  it('reads the partner’s own figure for the move’s asset, and none when it holds the person’s money in another asset only', () => {
    expect(partnerFreeOf([held('primary', 'USDC', '1000')], 'USDC')).toEqual({ partner: 'TEST partner bank', free: '1000', others: [] });
    expect(partnerFreeOf([held('primary', 'USDT', '1000')], 'USDC')).toEqual({
      partner: 'TEST partner bank',
      free: null,
      others: ['USDT'],
    });
  });
  it('leaves the bank to decide when the read is not in, the money is not at a partner, or the figure is stale', () => {
    expect(partnerFreeOf(undefined, 'USDC')).toBeNull();
    expect(partnerFreeOf([{ kind: 'primary', assetId: 'USDC', balance: '5', heldAt: null }], 'USDC')).toBeNull();
    expect(partnerFreeOf([held('primary', 'USDC', '1000', 'stale')], 'USDC')).toBeNull();
  });
  it('takes exactly the free figure and refuses the smallest amount above it, or any amount with no figure', () => {
    expect(moveInRefusal('1000', { free: '1000' })).toBeNull();
    expect(moveInRefusal('1000.000001', { free: '1000' })).toBe('above');
    expect(moveInRefusal('5000', { free: '1000' })).toBe('above');
    expect(moveInRefusal('1', { free: null })).toBe('unreported');
    expect(moveInRefusal('1', { free: null, others: [] })).toBe('unreported');
    // The partner holds the money in another asset, so the refusal says which and what to do.
    expect(moveInRefusal('100', { free: null, others: ['USDT'] })).toBe('other_asset');
    expect(moveInRefusal('5000', null)).toBeNull();
  });
});
