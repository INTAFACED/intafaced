/** What is said when more has to be set aside than there is, for one market and for the whole account (#19585). */
import { describe, expect, it } from 'vitest';
import type { Account, Short } from '../plug.ts';
import { missingSays, wholeEquity, wholeMissingSays, wholeOf, worthBehind, worthName } from './aside.ts';

const cash = (x: string): string => `$${x}`;
const three = (equity: string | null, marginUsed: string | null, free: string | null): Short => ({ equity, marginUsed, free });
const LISTS = {
  main: { list: '', ...three('0.01', '0', '0.01') },
  stocks: { list: 'xyz', ...three('5975.57', '4377.52', '1120.67') },
  lacks: { list: 'cash', ...three('100', '130', '0') },
};
const account = (together?: Account['together']): Account => ({
  equity: '0.01',
  free: '0.01',
  marginUsed: '0',
  withdrawable: '0.01',
  everything: '5975.58',
  openProfit: '0',
  ...(together ? { together } : {}),
});

describe('one balance behind everything', () => {
  const short = { ...account(), ...three('90', '100', '0') } as Account;
  it('is said as before', () => {
    expect(missingSays({ before: short, after: short }, cash)).toBe(
      'Your trades need $100 set aside, $10 more than you have. Nothing new can be opened.',
    );
    expect(wholeMissingSays(short, cash)).toBe(missingSays({ before: short, after: short }, cash));
    expect([wholeOf(short), wholeEquity(short), worthBehind(short, 'xyz:TSLA-PERP')]).toEqual([short, '90', '90']);
    expect(worthName({ before: short, after: short }, 'Trading account')).toBe('Trading account');
  });
});

describe('each list of markets with money of its own', () => {
  const { main, stocks, lacks } = LISTS;
  it('the account counts all of them, and a market its own', () => {
    const all = account({ ...three('5975.58', '4377.52', '1120.68'), lists: [main, stocks] });
    expect(wholeOf(all)).toMatchObject({ equity: '5975.58', free: '1120.68', marginUsed: '4377.52' });
    expect(['BTC-PERP', 'xyz:TSLA-PERP', 'flx:GOLD-PERP'].map((market) => worthBehind(all, market))).toEqual(['0.01', '5975.57', null]);
    expect(wholeMissingSays(all, cash)).toBeNull();
  });

  // Catches: "Nothing new can be opened" about an account that has $1,120.68 to use elsewhere, and a list that lacks $30 hidden by another that has plenty.
  it('what one list lacks is said by itself, and never that nothing can be opened while another has money', () => {
    const all = account({ ...three('6075.58', '4507.52', '1120.68'), lists: [main, stocks, lacks] });
    expect(wholeMissingSays(all, cash)).toBe('Some of your trades need $130 set aside, $30 more than lies behind them.');
    const here = { ...lacks, apart: true } as const;
    expect(missingSays({ before: here, after: here }, cash)).toBe(
      'Your trades here need $130 set aside, $30 more than lies behind them. Nothing new can be opened here.',
    );
    expect(worthName({ before: here, after: here }, 'Trading account')).toBe('Money behind it');
    const none = account({ ...three('100.01', '130', '0'), lists: [{ ...main, free: '0' }, lacks] });
    expect(wholeMissingSays(none, cash)).toBe(
      'Some of your trades need $130 set aside, $30 more than lies behind them. Nothing new can be opened.',
    );
  });

  it('what isn’t known is said by nobody', () => {
    const some = { ...account({ ...three(null, null, null), lists: [main] }) };
    expect([wholeEquity(some), wholeMissingSays(some, cash)]).toEqual([null, null]);
    expect(wholeEquity({ ...some, unread: ['equity'] })).toBeNull();
  });
});
