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

async function offered(accounts: Record<string, AccountFound>) {
  const books = new BorrowedBooks(
    {
      account: async () => partial<RealAccount>({}),
      coins: async () => partial<RealCoins>({}),
      traders: async () => Object.keys(accounts),
    },
    {
      lent: [],
      keepLent: () => undefined,
      now: () => 0,
      ours: () => false,
      look: ({ address }) => accounts[address!] ?? null,
      warn: vi.fn(),
    },
  );
  books.list();
  await vi.waitFor(() => expect(books.list()).toHaveLength(Math.min(3, Object.keys(accounts).length)));
  return books.list().map(({ id }) => books.addressOf(id));
}

describe('which accounts are lent', () => {
  it('offers the one with the most open first, never the richest whose trades are crumbs or one with an order right at the price', async () => {
    const richest = account('96000', '900'),
      small = account('3600', '3000'),
      restless = account('40000', '60000', { price: '59900' }),
      most = account('50000', '40000');
    expect(await offered({ richest, small, restless, most })).toEqual(['most', 'small', 'restless']);
  });
});
