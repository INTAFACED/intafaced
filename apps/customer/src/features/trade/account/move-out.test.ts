import { describe, expect, it } from 'vitest';
import { aheadOf, dropWithdrawal, keepWithdrawal, moveOutRefusal, parseKeptWithdrawals, payoutChainRefusal } from './move-out';

describe('moveOutRefusal (J-derivatives-25 #10)', () => {
  it('takes exactly the venue’s withdrawable figure and refuses the smallest amount above it', () => {
    expect(moveOutRefusal('451.75', '451.75')).toBeNull();
    expect(moveOutRefusal('451.750001', '451.75')).toBe('above');
    expect(moveOutRefusal('0.01', '0')).toBe('above');
  });
  it('refuses with no figure from the venue, and an amount that is not above zero', () => {
    expect(moveOutRefusal('1', null)).toBe('unreported');
    expect(moveOutRefusal(null, '10')).toBe('amount');
    expect(moveOutRefusal('0', '10')).toBe('amount');
  });
});

describe('payoutChainRefusal (#13178)', () => {
  it('passes a venue paying on the pay-in’s chain, and refuses another chain or none named', () => {
    expect(payoutChainRefusal(84532, 84532)).toBeNull();
    expect(payoutChainRefusal(421614, 84532)).toBe('other');
    expect(payoutChainRefusal(null, 84532)).toBe('undeclared');
  });
});

describe('the withdrawals a move out keeps on their way (#13279)', () => {
  const a = { nonce: '1', amount: '12.5', before: '3000000' };
  const b = { nonce: '2', amount: '10', before: '14500000' };
  it('keeps a second beside the first, from the first one’s starting balance, and drops each by its nonce', () => {
    const both = keepWithdrawal(keepWithdrawal([], a), b);
    expect(both).toEqual([a, { ...b, before: '3000000' }]);
    expect(dropWithdrawal(both, '1')).toEqual([{ ...b, before: '3000000' }]);
    expect(keepWithdrawal([], b)).toEqual([b]);
  });
  it('counts what older, unsent withdrawals may still bring ahead of a newer one', () => {
    const both = [a, b];
    expect(aheadOf(both, '1', () => false)).toBe('0');
    expect(aheadOf(both, '2', () => false)).toBe('12.5');
    expect(aheadOf(both, '2', (n) => n === '1')).toBe('0');
  });
  it('reads a list, and one kept before the room kept a list as a list of one', () => {
    expect(parseKeptWithdrawals(JSON.stringify([a, b]))).toEqual([a, b]);
    expect(parseKeptWithdrawals(JSON.stringify(a))).toEqual([a]);
    expect(parseKeptWithdrawals('not json')).toEqual([]);
    expect(parseKeptWithdrawals(null)).toEqual([]);
  });
});
