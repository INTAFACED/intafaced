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
  personListing: feed.listing,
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

// Catches: two empty tables and no rate in the bar for whoever isn't signed in, though the exchange tells it to everybody; and an old rate shown as the coming one.
it('tells everybody the coming funding, and somebody signed in what their own list says', () => {
  const next = (ms: number) => new Date(Date.now() + ms).toISOString();
  const markets = (nextFundingAt: string) =>
    feed.markets.set({
      value: { value: { markets: [{ symbol: 'AAA', funding: { rate: '-0.0000125', intervalSeconds: 3_600, nextFundingAt } }] } },
      at: 1,
    });
  const funding = () => {
    const now = quotes.read();
    return 'value' in now ? now.value['AAA']?.funding : undefined;
  };
  feed.firstStep.set('sign-in');
  feed.prices.set({ value: { value: { AAA: { mark: '90', bid: '89', open: '100' } } }, at: 1 });
  const soon = next(600_000);
  markets(soon);
  expect(funding()).toEqual({ rate: '-0.0000125', everyHours: 1, next: Date.parse(soon) });
  markets(next(-3_600_000));
  expect(funding()).toBeNull();

  markets(soon);
  feed.firstStep.set(null);
  feed.listing.set({
    data: {
      value: [{ symbol: 'AAA', mark: { known: true, value: '90' }, feed: { known: false }, funding: { known: false, unread: true } }],
    },
    at: 2,
  });
  expect(funding()).toBeNull();
});
