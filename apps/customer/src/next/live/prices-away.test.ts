// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import { markets, quote, quotes } from './market';

const reply = (status: number, body: object) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

// Catches: "Live" over prices of a minute ago, a market called closed because its prices are away, and a list that loses its markets meanwhile.
it('keeps the last prices with their time while the practice exchange hears none, and calls no market closed', async () => {
  vi.useFakeTimers({ now: Date.parse('2026-12-25T06:14:00Z') });
  const last = '2026-12-25T06:13:20.000Z';
  let away: readonly string[] = [];
  const market = (symbol: string) => ({
    symbol,
    kind: 'perpetual',
    baseAsset: symbol.slice(0, 3),
    quoteAsset: 'USDC',
    tickSize: '1',
    lotSize: '0.1',
    session: { known: false },
    listing: { opensAt: last, delistsAt: null, routing: 'show', open: true, delisted: false },
    ...(away.includes(symbol) ? { status: 'cancel_only', pricesOf: last } : { status: 'trading' }),
  });
  const NONE = { last: null, high: null, low: null, baseVolume: null, quoteVolume: null, bid: null, ask: null, spread: null };
  vi.stubGlobal('fetch', async (url: string) => {
    const read = (value: unknown) => reply(200, { venueId: 'TEST', asOf: new Date().toISOString(), test: true, value });
    if (String(url).includes('/venue/market-states'))
      return read({
        venue: { id: 'TEST', displayName: 'Practice', practice: true },
        markets: ['AAA-PERP', 'BBB-PERP'].map(market),
        test: true,
      });
    if (String(url).includes('/venue/tickers'))
      return read(Object.fromEntries(['AAA-PERP', 'BBB-PERP'].map((symbol) => [symbol, { symbol, mark: '100', ...NONE }])));
    return reply(503, { code: 'edge.authority_unavailable', message: 'Unavailable.' });
  });
  const stops = [markets, quotes, quote('AAA-PERP')].map((one) => one.watch(() => undefined));
  const now = async () => {
    await vi.advanceTimersByTimeAsync(31_000);
    const list = markets.read();
    return {
      open: 'value' in list && list.value.map((one) => one.open),
      all: quotes.read(),
      one: quote('AAA-PERP').read(),
    };
  };
  try {
    expect(await now()).toMatchObject({ open: [true, true], all: { is: 'known' }, one: { is: 'known' } });
    away = ['AAA-PERP'];
    expect(await now()).toMatchObject({ open: [true, true], all: { is: 'known' }, one: { is: 'old', at: Date.parse(last) } });
    away = ['AAA-PERP', 'BBB-PERP'];
    expect(await now()).toMatchObject({
      open: [true, true],
      all: { is: 'old', at: Date.parse(last), value: { 'AAA-PERP': { mark: '100' } } },
      one: { is: 'old', value: { mark: '100' } },
    });
    away = [];
    expect(await now()).toMatchObject({ open: [true, true], all: { is: 'known' }, one: { is: 'known' } });
  } finally {
    for (const stop of stops) stop();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
