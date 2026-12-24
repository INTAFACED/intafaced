import { describe, expect, it } from 'vitest';
import type { Account } from '../plug.ts';
import { FIRST_RISK, riskOf } from './risk.ts';

const account = (more: Partial<Account> = {}): Account => ({
  equity: '9988.41',
  free: '9000',
  withdrawable: '9000',
  marginUsed: '0',
  openProfit: '0',
  today: null,
  ...more,
});

describe('what a trade may lose, as a share of what somebody trades with', () => {
  it('is never more than the share, to the cent', () => {
    expect(riskOf(account(), FIRST_RISK)).toBe('99.88');
    expect(riskOf(account({ equity: '0.03' }), '0.5')).toBe('0.01');
  });
  // Catches: an account the exchange didn't read whole, sized as if the part it gave was all of it.
  it('says nothing about an account that was only read in part', () => {
    expect(riskOf(account({ unread: ['equity'] }), FIRST_RISK)).toBeNull();
    expect(riskOf(account({ unread: ['equity'], everything: '5000' }), FIRST_RISK)).toBe('50');
  });
  it('is unknown where nothing is known, and nothing where there is less than a cent to lose', () => {
    expect(riskOf(null, FIRST_RISK)).toBeNull();
    for (const equity of ['0', '0.5', '-3']) expect(riskOf(account({ equity }), FIRST_RISK), equity).toBeNull();
  });
});
