import { describe, expect, it, vi } from 'vitest';
import type { RealAccount, RealCoins } from '@intafaced/address-reader';
import type { AccountCopyOrder, AccountCopyPosition, AccountFound } from '@intafaced/venue-contracts';
import { BorrowedBooks } from './books.js';
import { a } from './practice.testkit.js';

const partial = <T>(some: Partial<T>): T => some as T;
/** Made up: an account worth `here`, whose three trades are worth `each`. */
const account = (here: string, each: string, order?: { price: string }): AccountFound =>
  partial<AccountFound>({
    steady: true,
    leftInAll: 0,
    here: a(here),
    positions: ['SOL', 'XRP', 'BTC'].map((symbol) => partial<AccountCopyPosition>({ symbol, side: 'long', size: a('1'), value: a(each) })),
    orders: order
      ? [partial<AccountCopyOrder>({ symbol: 'SOL', side: 'buy', kind: 'limit', trigger: null, price: a(order.price), size: a('1') })]
      : [],
  });

/** Which ones stand in the list now, by the names they have here. `trade`: who trades right now. */
function offered(
  accounts: Record<string, AccountFound>,
  saved: Record<string, string> = {},
  now = () => 0,
  trade = () => Object.keys(accounts),
  /** Its search never ends. */
  hangs = '',
  /** They traded in the middle of their ten minutes. */
  traded: readonly string[] = [],
) {
  const books = new BorrowedBooks(
    {
      account: async () => partial<RealAccount>({}),
      coins: async () => partial<RealCoins>({}),
      traders: async () => trade(),
    },
    {
      lent: [],
      keepLent: () => undefined,
      now,
      ours: () => false,
      look: ({ address }) => accounts[address!] ?? null,
      saves: async (address) =>
        address === hangs
          ? new Promise<never>(() => undefined)
          : saved[address]
            ? { saves: a(saved[address]), heldOn: !traded.includes(address) }
            : null,
      warn: vi.fn(),
    },
  );
  return () => books.list().map(({ id }) => books.addressOf(id));
}

describe('which accounts are lent', () => {
  it('offers the one with the most open first, never the richest whose trades are crumbs or one with an order right at the price', async () => {
    const richest = account('96000', '900'),
      small = account('3600', '3000'),
      restless = account('40000', '60000', { price: '59900' }),
      most = account('50000', '40000');
    const now = offered({ richest, small, restless, most });
    await vi.waitFor(() => expect(now()).toEqual(['most', 'small', 'restless']));
  });

  // Catches: an account in front whose ten minutes cost it $3,790.97 while what it held lost $1,623.54, so that no sum could be named (the beta, 27 Dec 2026).
  it('offers one that only held on in its ten minutes before one that traded in the middle, and that one before one without any', async () => {
    const [trader, holder, none] = [account('50000', '90000'), account('50000', '40000'), account('50000', '95000')];
    const now = offered({ trader, holder, none }, { trader: '900', holder: '700' }, undefined, undefined, '', ['trader']);
    await vi.waitFor(() => expect(now()).toEqual(['holder', 'trader', 'none']));
  });

  // Catches: an account in front whose ten minutes cost it $63.73 of $7,785, before one that lost $1,546.35 (the beta, 27 Dec 2026). Two of two strangers passed it by.
  it('puts one that lost next to nothing behind one that traded in the middle, although it only held on', async () => {
    const [trader, crumb, none] = [account('50000', '40000'), account('50000', '90000'), account('50000', '95000')];
    const now = offered({ crumb, trader, none }, { trader: '900', crumb: '499.99' }, undefined, undefined, '', ['trader']);
    await vi.waitFor(() => expect(now()).toEqual(['trader', 'crumb', 'none']));
  });

  it('offers the one whose costliest ten minutes have the most to tell first, and one that has none last', async () => {
    const [none, crumbs, much, some] = [
      account('50000', '90000'),
      account('50000', '80000'),
      account('50000', '30000'),
      account('9000', '9000'),
    ];
    const now = offered({ none, crumbs, much, some }, { crumbs: '2.49', much: '4212.01', some: '116' });
    await vi.waitFor(() => expect(now()).toEqual(['much', 'some', 'crumbs']));
  });

  it('offers what it knows already while the others are still weighed, and one without such minutes goes behind them', async () => {
    const now = offered(
      { none: account('50000', '90000'), much: account('50000', '80000'), slow: account('50000', '30000') },
      { much: '4212.01' },
      undefined,
      undefined,
      'slow',
    );
    await vi.waitFor(() => expect(now()).toEqual(['much', 'slow', 'none']));
  });

  it('keeps a good one in the next round although others trade by then, until it has nothing open any more', async () => {
    const accounts = { much: account('50000', '30000'), late: account('9000', '9000') };
    let [ms, trade] = [0, ['much']];
    const now = offered(
      accounts,
      { much: '4212.01', late: '116' },
      () => ms,
      () => trade,
    );
    await vi.waitFor(() => expect(now()).toEqual(['much']));
    [ms, trade] = [31 * 60_000, ['late']];
    await vi.waitFor(() => expect(now()).toEqual(['much', 'late']));
    accounts.much = { ...accounts.much, positions: [] };
    ms = 62 * 60_000;
    await vi.waitFor(() => expect(now()).toEqual(['late']));
  });
});
