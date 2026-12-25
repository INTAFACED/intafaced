/** While a copied account stands, Home counts it alone and says once that their own money is still there. TEST figures. */
import { expect, test } from 'vitest';
import type { Account, Holding, Live, Plug } from '../../plug.ts';
import { readNow } from '../sheet/rows.ts';
import { dollars } from '../sheet/figures.ts';
import { besideOf } from './beside.tsx';
import { sharesOf } from './home.tsx';

const live = <T>(value: T): Live<T> => ({ read: () => ({ is: 'known', value, at: 0 }), watch: () => () => undefined });
const has = (asset: string, where: Holding['where'], value: string | null, more: Partial<Holding> = {}): Holding => ({
  asset,
  name: null,
  amount: '2',
  price: null,
  value,
  change24h: null,
  where,
  ...more,
});
const aside = { aside: true } as const;
const partial = <T>(some: Partial<T>): T => some as T;
const page = (holdings: Holding[]): Plug =>
  partial<Plug>({
    holdings: live(holdings),
    account: live(partial<Account>({ equity: '900', everything: '1000' })),
    positions: live([]),
    orders: live([]),
    markets: live([]),
    quotes: live({}),
  });

// Catches: the shares of a copy, and what a move of every price would make of it, with the coins of the person's own wallet in them.
test('nothing beside a copy is in what everything is made of, or in what a move of prices would make', () => {
  const plug = page([
    has('USDC', 'trading', '900'),
    has('ETH', 'trading', '100'),
    has('ETH', 'wallet', '7000', aside),
    has('USDC', 'wallet', '29', aside),
  ]);
  expect(sharesOf(plug).map(({ id, v }) => [id, v])).toEqual([
    ['USDC', 900],
    ['ETH', 100],
  ]);
  const now = readNow(plug);
  expect(now.coins.get('ETH')).toMatchObject({ amount: '2', value: '100' });
  expect(now.lying.map(({ value }) => value)).toEqual(['900', '100']);
  expect(now.each).toHaveLength(2);
});

// Catches: one missing price or day turning into a measured zero, or being dropped from a combined balance.
test('a coin split over two places keeps all digits and needs both readings', () => {
  const wallet = has('ETH', 'wallet', '0.005', { amount: '0.2', day: '0.005' }),
    traded = has('ETH', 'trading', '10000000000000000', { amount: '0.1', day: '0' }),
    coin = (...rows: Holding[]) => readNow(page(rows)).coins.get('ETH')!;
  const all = coin(wallet, traded);
  expect(all).toMatchObject({ amount: '0.3', value: '10000000000000000.005', day: '0.005' });
  expect(dollars(all.value)).toBe('$10,000,000,000,000,000.01');
  const blank = has('ETH', 'trading', null);
  for (const rows of [
    [blank, wallet],
    [wallet, blank],
  ]) {
    const some = coin(...rows);
    expect(some).toMatchObject({ value: null, day: null });
    expect(dollars(some.value)).toBe('Not known');
  }
  const zero = coin(has('ETH', 'trading', '0', { day: '0' }));
  expect(dollars(zero.value)).toBe('$0.00');
  expect(zero.day).toBe('0');
});

// Catches: their own money gone from Home without a word.
test('one line says what lies beside a copy, and only then', () => {
  expect(besideOf([has('USDC', 'wallet', '29'), has('ETH', 'wallet', '7731.34')])).toBeNull();
  expect(besideOf([has('USDC', 'trading', '900'), has('USDC', 'wallet', '29', aside), has('ETH', 'wallet', '7731.34', aside)])).toBe(
    'Your own wallet, $7,760.34, isn’t counted here',
  );
  expect(besideOf([has('USDC', 'wallet', '29', aside), has('USDC', 'spending', '1', aside)])).toBe(
    'Your own wallet and spending money, $30.00, aren’t counted here',
  );
  // a sum without the coin that has no price would be too small
  expect(besideOf([has('USDC', 'wallet', '29', aside), has('ABC', 'wallet', null, aside)])).toBe('Your own wallet isn’t counted here');
});
