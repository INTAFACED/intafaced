import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const ready = <T,>(data: T) => ({ status: 'ready' as const, data });
vi.mock('../../../data', async (original) => {
  const real = await original<typeof import('../../../data')>();
  return {
    ...real,
    useMarkets: () =>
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
    useTickers: () => ready({}),
    useSparklines: () => ready({}),
    useVenueMarketStates: () => ({ status: 'empty' }),
    useVenueTickers: () => ({ status: 'empty' }),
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
});
