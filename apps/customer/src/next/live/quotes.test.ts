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

// Catches: a coin, a metal, an index or a share of another country counted from New York's close; a share whose close nobody knows said as 0% or under
// the wrong label; and a request of its own for each share. TEST prices.
it('gives what a share did since New York closed, to US shares alone and from the one read of all prices', () => {
  const at = '2026-12-24T18:00:00.000Z',
    asked = vi.spyOn(globalThis, 'fetch'),
    stocks = { known: true, value: { schedule: { covers: 'stocks' } } },
    covers = (what: string) => ({ known: true, value: { schedule: { covers: what } } });
  const all = [
    { symbol: 'xyz:NVDA-PERP', baseAsset: 'xyz:NVDA', session: stocks },
    { symbol: 'xyz:AAPL-PERP', baseAsset: 'xyz:AAPL', session: stocks },
    { symbol: 'xyz:SMSN-PERP', baseAsset: 'xyz:SMSN', session: stocks },
    { symbol: 'xyz:GOLD-PERP', baseAsset: 'xyz:GOLD', session: covers('commodities') },
    { symbol: 'xyz:SP500-PERP', baseAsset: 'xyz:SP500', session: covers('indices') },
    { symbol: 'BTC-PERP', baseAsset: 'BTC', session: { known: false }, assetClass: 'crypto' },
  ].map((one) => ({ kind: 'perpetual', ...one }));
  const row = { mark: '201.3', bid: '1', open: '200' };
  feed.firstStep.set('sign-in');
  feed.markets.set({ value: { value: { markets: all } }, at: 1 });
  feed.prices.set({
    value: {
      value: Object.fromEntries(
        all.map(({ symbol }) => [symbol, { ...row, sinceClose: { at, price: symbol.includes('AAPL') ? null : '198' } }]),
      ),
    },
    at: 1,
  });
  const now = quotes.read();
  if (!('value' in now)) throw new Error('no prices');
  for (const { symbol } of all) {
    const one = now.value[symbol]!;
    expect(one.change24h).toBe('0.0065');
    if (symbol === 'xyz:NVDA-PERP') {
      expect(one.sinceClose?.at).toBe(Date.parse(at));
      expect(Number(one.sinceClose?.move)).toBeCloseTo(0.0166667, 7);
    } else expect(one, symbol).not.toHaveProperty('sinceClose');
  }
  expect(asked).not.toHaveBeenCalled();
});
