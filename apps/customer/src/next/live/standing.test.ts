// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { setLiveMarketForTests } from '../../features/trade/venue/shared-read';
import type { LiveMarket, LivePrint, LiveWatcher } from '../../features/trade/venue/live-market';
import { ASKED_MS, BLIP_MS } from './standing';

const T0 = Date.parse('2026-12-27T23:40:11.000Z');
const lines = new Map<string, LiveWatcher>();
let before: LiveMarket;
let rows: LivePrint[];
const print = (tradeId: string, price: string): LivePrint => ({
  tradeId,
  price,
  amount: '1',
  takerSide: 'buy',
  tradedAt: new Date(Date.now()).toISOString(),
});
const json = (body: object) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers({ now: T0 });
  vi.resetModules();
  rows = [print('1', '100')];
  vi.stubGlobal('fetch', (url: unknown) => {
    const path = String(url);
    const all = { venueId: 'TEST', asOf: new Date().toISOString(), test: true };
    if (path.includes('/tickers'))
      return Promise.resolve(
        json({
          ...all,
          value: {
            'AAA-PERP': {
              symbol: 'AAA-PERP',
              last: '90',
              lastAt: null,
              high: '110',
              low: '80',
              baseVolume: '1',
              quoteVolume: '1',
              open: '95',
              bid: '99',
              ask: '101',
              spread: '2',
              mark: '100',
              index: '100',
            },
          },
        }),
      );
    if (path.includes('trades')) return Promise.resolve(json({ ...all, value: rows.map((one) => ({ ...one, symbol: 'AAA-PERP' })) }));
    if (path.includes('book'))
      return Promise.resolve(
        json({ ...all, value: { symbol: 'AAA-PERP', bids: [{ price: '99', amount: '1' }], asks: [{ price: '101', amount: '1' }] } }),
      );
    return new Promise(() => undefined);
  });
});
afterEach(() => {
  setLiveMarketForTests(before);
  lines.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** The desk on one market: its quote, its book and its trades, each on its own line. TEST prices. */
async function desk() {
  const shared = await import('../../features/trade/venue/shared-read');
  before = shared.setLiveMarketForTests({
    watch: (channel, watcher) => {
      lines.set(channel.ch, watcher);
      return () => void lines.delete(channel.ch);
    },
  });
  const market = await import('./market');
  const [quote, prints, book] = [market.quote('AAA-PERP'), market.prints('AAA-PERP'), market.book('AAA-PERP')];
  const stops = [quote, prints, book].map((one) => one.watch(() => undefined));
  await pass(500);
  const levels = () => lines.get('book')!.update({ ch: 'book', bids: [['99', '1']], asks: [['101', '1']], at: Date.now() });
  const trades = (...all: LivePrint[]) => lines.get('trades')!.update({ ch: 'trades', prints: all, at: Date.now() });
  levels();
  rows = [print('2', '102'), ...rows];
  trades(rows[0]!);
  await pass(500);
  const now = () => {
    const [q, p, b] = [quote.read(), prints.read(), book.read()];
    if (!('value' in q)) throw new Error(`no quote: ${JSON.stringify(q)}`);
    return { quote: q.is, last: q.value.last, since: q.value.tradesOf, prints: p.is, book: b.is };
  };
  return { now, levels, trades, end: () => stops.forEach((stop) => stop()) };
}

// Catches: "Live prices" over a last price and a list of trades that stood still for 11 s after a cut, while the book moved again (the beta, 28 Dec 2026).
it('says that the trades stand still after a cut although the book is back, and stops saying so when they arrive', async () => {
  const { now, levels, trades, end } = await desk();
  expect(now()).toEqual({ quote: 'known', last: '102', since: undefined, prints: 'known', book: 'known' });

  const cut = Date.now();
  lines.get('book')!.down();
  lines.get('trades')!.down();
  await pass(BLIP_MS + 400);
  levels();
  for (let second = 0; second < 9; second += 1) {
    await pass(1_000);
    levels();
    // The mark and the book are of now, so an order is judged as before: only the last trade is old.
    expect(now()).toEqual({ quote: 'known', last: '102', since: cut, prints: 'old', book: 'known' });
  }

  trades(print('3', '103'));
  await pass(500);
  expect(now()).toEqual({ quote: 'known', last: '103', since: undefined, prints: 'known', book: 'known' });
  end();
});

// Catches: a market in which simply nobody trades called old, by a clock that counts from the last trade.
it('never calls a quiet market old, nor one whose stream is back before anybody trades again', async () => {
  const { now, levels, trades, end } = await desk();
  const quiet = { quote: 'known', last: '102', since: undefined, prints: 'known' };
  for (let second = 0; second < 25; second += 1) {
    await pass(1_000);
    levels();
    expect(now()).toMatchObject(quiet);
  }
  lines.get('trades')!.down();
  await pass(3_000);
  expect(now().since).toBeDefined();
  trades();
  await pass(500);
  expect(now()).toMatchObject(quiet);
  end();
});

it('takes a line that is back at once for no cut, and trades that are only asked for as arriving while new ones come', async () => {
  const { now, trades, end } = await desk();
  lines.get('trades')!.down();
  await pass(BLIP_MS / 2);
  trades();
  await pass(3_000);
  expect(now().since).toBeUndefined();

  lines.get('trades')!.down();
  await pass(BLIP_MS + 100);
  expect(now().since).toBeDefined();
  rows = [print('4', '104'), ...rows];
  await pass(2_500);
  expect(now()).toMatchObject({ last: '104', since: undefined, prints: 'known' });
  await pass(ASKED_MS + 500);
  expect(now()).toMatchObject({ last: '104', prints: 'old' });
  end();
});
