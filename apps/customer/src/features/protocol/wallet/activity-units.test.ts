import { describe, expect, it } from 'vitest';
import { activityRows } from './ActivityPanel';
import { linkAmount } from './ClaimLinksPanel';
import { groupActivityRows } from './group-activity';
import { transfersCopy } from './transfers-copy';
import { walletCopy } from './copy';

// A token that did not answer decimals() has its amount in base units; they are said as base units, never shown
// as if they were the amount (25 of a 6-decimal token is 25000000 base units, not "25000000 USDC").
const ME = '0x1111111111111111111111111111111111111111';
const OTHER = '0x2222222222222222222222222222222222222222';
const TOKEN = '0x3333333333333333333333333333333333333333';
const { t } = transfersCopy.forLocale('en');
const { t: tw } = walletCopy.forLocale('en');
const rawUnits = (amount: string) => t('rawUnitsOf', { amount });
const words = { sent: t('activitySent'), received: t('activityReceived'), call: t('activityCall'), rawUnits };
const indexed = (decimals: number | null) => ({
  chainId: 84532,
  hash: `0x${'1'.padStart(64, '0')}`,
  blockHeight: 1,
  blockHash: `0x${'2'.padStart(64, '0')}`,
  index: 0,
  timestamp: 1_000,
  from: OTHER,
  to: ME,
  status: 'success' as const,
  revertReason: null,
  transfers: [{ token: { address: TOKEN, symbol: 'USDC', decimals }, from: OTHER, to: ME, amount: '25000000', direction: 'in' as const }],
});

describe('a wallet transfer whose token did not answer decimals()', () => {
  it('Activity says the base units as base units', () => {
    const [row] = activityRows([indexed(null)], [], [], ME, null, words);
    expect(row!.what).toBe('You received 25000000 base units of USDC');
  });

  it('Activity shows a token with decimals in its own unit', () => {
    const [row] = activityRows([indexed(6)], [], [], ME, null, words);
    expect(row!.what).toBe('You received 25 USDC');
  });

  it("the group's combined activity says the base units as base units", () => {
    const [row] = groupActivityRows([{ address: ME, name: 'This wallet', rows: [indexed(null)] }], {
      sent: (wallet) => tw('groupActivitySent', { wallet }),
      received: (wallet) => tw('groupActivityReceived', { wallet }),
      call: tw('groupActivityCall'),
      rawUnits: (amount) => tw('groupActivityRawUnits', { amount }),
    });
    expect(row!.what).toBe('This wallet received 25000000 base units of USDC');
  });

  it('a claim link says the base units as base units', () => {
    const token = { address: TOKEN, symbol: 'USDC', name: null, decimals: null };
    expect(linkAmount({ amount: '25000000', token }, rawUnits)).toBe('25000000 base units of USDC');
    expect(linkAmount({ amount: '25000000', token: { ...token, decimals: 6 } }, rawUnits)).toBe('25 USDC');
  });
});
