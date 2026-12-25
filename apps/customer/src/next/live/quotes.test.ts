// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import { quotes } from './market';

const feed = vi.hoisted(() => {
  const input = (value: unknown) => ({ read: () => value, set: (next: unknown) => void (value = next) });
  return { firstStep: input(null), listing: input(null), markets: input(null), prices: input(null) };
});

vi.mock('./services', async (actual) => ({
  ...(await actual<typeof import('./services')>()),
  firstStep: feed.firstStep,
  listing: feed.listing,
}));
vi.mock('./lists-kept', () => ({ keptList: (name: 'markets' | 'prices') => feed[name] }));

// Catches: a signed-in mark surviving sign-out, or a price change hiding a new public bid or open interest.
it('updates quotes when any of the three sources changes and drops the signed-in mark on sign-out', () => {
  const listed = { symbol: 'AAA', mark: { known: true, value: '105' }, feed: { known: false }, funding: { known: false } };
  const listing = (one: typeof listed, at: number) => feed.listing.set({ data: { value: [one] }, at });
  const prices = (bid: string) => feed.prices.set({ value: { value: { AAA: { mark: '90', bid, open: '100' } } }, at: 1 });
  const markets = (openInterest: string) => feed.markets.set({ value: { value: { markets: [{ symbol: 'AAA', openInterest }] } }, at: 1 });
  const check = (mark: string, change24h: string, bid: string, openInterest: string, at: number) =>
    expect(quotes.read()).toMatchObject({ is: 'known', at, value: { AAA: { mark, change24h, bid, openInterest } } });

  listing(listed, 2);
  prices('89');
  markets('12');
  check('105', '0.05', '89', '12', 2);
  listing(listed, 3);
  check('105', '0.05', '89', '12', 3);
  prices('88');
  check('105', '0.05', '88', '12', 3);
  markets('17');
  check('105', '0.05', '88', '17', 3);
  listing({ ...listed, mark: { known: true, value: '110' } }, 4);
  check('110', '0.1', '88', '17', 4);
  feed.firstStep.set('sign-in');
  check('90', '-0.1', '88', '17', 1);
});
