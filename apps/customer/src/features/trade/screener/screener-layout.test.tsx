import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const ready = <T,>(data: T) => ({ status: 'ready' as const, data, asOf: 0 });
// The venue's reads: off by default (our own book's markets stand), or its markets and prices (intafaced issue 13383).
const venue = vi.hoisted(() => ({
  states: { status: 'refused', code: 'trade.user_venue_off' } as unknown,
  prices: { status: 'refused', code: 'trade.user_venue_off' } as unknown,
}));
vi.mock('../../../data', async (original) => {
  const real = await original<typeof import('../../../data')>();
  return {
    ...real,
    // The one market catalogue, made by its own rule from these reads: our own book's markets while the venue is off.
    useMarketCatalogue: () =>
      real.pickSource(
        venue.states as Parameters<typeof real.pickSource>[0],
        ready([
          {
            symbol: 'BTC-USDT',
            base: 'BTC',
            quote: 'USDT',
            orderable: true,
            tickSize: '0.01',
            lotSize: '0.0001',
            minAmount: null,
            listedAt: null,
          },
        ]),
        ready({}),
        venue.prices as Parameters<typeof real.pickSource>[3],
      ),
    useSparklines: () => ready({}),
    useVenueMarketStates: () => venue.states,
    useVenueTickers: () => venue.prices,
    useVenueDays: () => ({ status: 'empty' }),
  };
});
vi.mock('../../session', () => ({ useSession: () => ({ userId: null, api: {} }) }));
vi.mock('../../watchlists', () => ({
  chartHrefFor: (symbol: string) => `/charts/${symbol}`,
  useWatchlists: () => ({ status: 'ready', value: [] }),
  useSavedScreens: () => ({ status: 'ready', value: [], commit: async () => ({ ok: true }) }),
}));

import { ScreenerRoom } from './ScreenerRoom';

const page = () => renderToString(<ScreenerRoom />);

describe('the screener lays out its parts', () => {
  it('aligns each figure column’s heading with its values, at the end', () => {
    const html = page();
    for (const column of ['last', 'change', 'volume']) {
      expect(html).toMatch(new RegExp(`<td[^>]*data-column="${column}"[^>]*data-align="end"`));
    }
    const heads = html.match(/<thead>[\s\S]*?<\/thead>/)?.[0] ?? '';
    expect(heads.match(/<th scope="col" data-align="end">/g)).toHaveLength(3);
  });
  it('spaces the tools (columns, timeframe, view) as a stack, so the timeframe never sits against the last column box', () => {
    const html = page();
    expect(html).toMatch(/<div class="lt-stack">\s*<div class="lt-stack" role="group" aria-labelledby="screener-columns">/);
  });
  it('screens the venue’s open spot markets on its first view while the venue door is on, not our own book’s (intafaced issue 13383)', () => {
    const spot = (symbol: string, base: string, open = true) => ({
      symbol,
      kind: 'spot',
      baseAsset: base,
      quoteAsset: 'USDC',
      tickSize: '0.001',
      lotSize: '1',
      status: 'trading',
      session: { known: false },
      listing: { opensAt: null, delistsAt: null, routing: 'show', open, delisted: false },
    });
    const markets = [spot('PURR-USDC', 'PURR'), spot('SOON-USDC', 'SOON', false), { ...spot('BTC-PERP', 'BTC'), kind: 'perpetual' }];
    venue.states = {
      status: 'ready',
      asOf: 1,
      data: {
        venueId: 'v',
        asOf: '2026-12-04T00:00:00.000Z',
        value: { venue: { id: 'v', displayName: 'TEST venue' }, markets, test: true },
      },
    };
    venue.prices = { status: 'ready', asOf: 1, data: { venueId: 'v', asOf: '2026-12-04T00:00:00.000Z', test: true, value: {} } };
    try {
      const html = page();
      expect(html).toContain('data-symbol="PURR-USDC"');
      expect(html).not.toContain('No market is listed');
      for (const absent of ['BTC-USDT', 'SOON-USDC', 'BTC-PERP']) expect(html).not.toContain(`data-symbol="${absent}"`);
    } finally {
      venue.states = { status: 'refused', code: 'trade.user_venue_off' };
      venue.prices = { status: 'refused', code: 'trade.user_venue_off' };
    }
  });
});
