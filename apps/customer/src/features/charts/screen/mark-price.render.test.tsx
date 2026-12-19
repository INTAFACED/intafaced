// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueChartMarket } from '@intafaced/contracts/trade-venue-door';
import type { Candle } from '../../../data/types';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

import { ChartSourceContext, type ChartSource } from '../../trade';
import { TestSessionProvider } from '../../session';
import { createPoller, setDefaultPoller, type Poller } from '../../../data/poll';
import { MarketChartWidget } from './MarketChartWidget';

const world = vi.hoisted(() => ({
  asked: [] as string[],
  marks: [] as { sampledAt: string; price: string }[],
  markDown: false,
}));
const api = {
  query: () => new Promise(() => {}),
  mutate: () => new Promise(() => {}),
  call: () => new Promise(() => {}),
  rest: async (path: string, _schema: unknown, opts: { query?: Record<string, string> }) => {
    world.asked.push(`${path}?${new URLSearchParams(opts.query ?? {}).toString()}`);
    if (path !== '/venue/price-history') return new Promise(() => {});
    if (world.markDown) return { ok: false, reason: 'network', status: 503 };
    return {
      ok: true,
      data: {
        venueId: 'test-venue',
        asOf: new Date(TEST_NOW_MS).toISOString(),
        symbol: opts.query?.symbol,
        kind: 'mark',
        series: world.marks,
        reason: null,
        test: true,
      },
    };
  },
};
const READY_OWNER = { status: 'ready' as const, data: {}, asOf: 0 };
const OWNER_SOURCE = { subscribe: () => () => undefined, getSnapshot: () => READY_OWNER };
const LOADING_SNAP = { status: 'loading' as const };
const LOADING_SOURCE = { subscribe: () => () => undefined, getSnapshot: () => LOADING_SNAP };
const VENUE_CANDLES = {
  status: 'ready' as const,
  data: {
    asOf: new Date(TEST_NOW_MS).toISOString(),
    value: [
      {
        openAt: new Date(Math.floor(TEST_NOW_MS / 900_000) * 900_000).toISOString(),
        openPrice: '59000',
        highPrice: '59000',
        lowPrice: '59000',
        closePrice: '59000',
        baseVolume: '1',
      },
    ],
  },
  asOf: TEST_NOW_MS,
};
const VENUE_CANDLES_SOURCE = { subscribe: () => () => undefined, getSnapshot: () => VENUE_CANDLES };
function makeTestPoller(): Poller {
  const real = createPoller();
  return {
    ...real,
    source: ((key, fetcher, options) => {
      if (key.startsWith('chart-owner-values')) return OWNER_SOURCE;
      if (key === 'desk-markets' || key.startsWith('desk-open-orders:')) return LOADING_SOURCE;
      if (key.startsWith('venue-chart-candles:')) return VENUE_CANDLES_SOURCE;
      return real.source(key, fetcher, options);
    }) as Poller['source'],
  };
}
vi.mock('./WorkbenchChart', () => ({
  WorkbenchChart: ({ candles }: { candles: readonly Candle[] }) => (
    <div data-testid="price-chart" data-bars={candles.length} data-last={candles[candles.length - 1]?.c ?? ''} />
  ),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const venueMarket = (symbol: string, kind: 'spot' | 'perpetual'): VenueChartMarket => ({
  symbol,
  kind,
  baseAsset: 'BTC',
  quoteAsset: 'USDC',
  tickSize: '1',
  lotSize: '0.0001',
  status: 'trading',
});
const source: ChartSource = {
  kind: 'venue',
  venueId: 'test-venue',
  venueName: 'TEST venue',
  test: true,
  intervals: ['1m', '15m', '1h'],
  asOf: TEST_NOW_MS,
  markets: [
    venueMarket('BTC-PERP', 'perpetual'),
    venueMarket('ETH-PERP', 'perpetual'),
    venueMarket('XAU-PERP', 'perpetual'),
    venueMarket('BTC-USDC', 'spot'),
  ],
};
const deskMarket = (symbol: string) => ({
  symbol,
  base: 'BTC',
  quote: 'USDC',
  tickSize: '1',
  lotSize: '0.0001',
  minAmount: null,
  minCost: null,
  open: true,
  state: 'OPEN',
});

let host: HTMLDivElement;
let root: Root | null = null;
beforeEach(() => {
  setDefaultPoller(makeTestPoller());
  host = document.createElement('div');
  document.body.appendChild(host);
  world.asked = [];
  world.marks = [];
  world.markDown = false;
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  setDefaultPoller(null);
  host.remove();
});

async function render(symbol: string) {
  root = createRoot(host);
  const mounted = root;
  await act(async () =>
    mounted.render(
      <TestSessionProvider value={{ userId: 'u1', api }}>
        <ChartSourceContext.Provider value={source}>
          <MarketChartWidget market={deskMarket(symbol)} interval="15m" mode="candles" onInterval={() => {}} onMode={() => {}} />
        </ChartSourceContext.Provider>
      </TestSessionProvider>,
    ),
  );
}
const select = () =>
  [...host.querySelectorAll('label')].find((node) => node.textContent?.startsWith('Price source'))!.querySelector('select')!;
async function pick(value: string) {
  await act(async () => {
    select().value = value;
    select().dispatchEvent(new Event('change', { bubbles: true }));
  });
  for (let i = 0; i < 5; i += 1) await act(async () => Promise.resolve());
}
const refusal = () => host.querySelector('[data-code="trade.chart.basis_unpublished"]');
const chart = () => host.querySelector('[data-testid="price-chart"]');

describe('the price source on a venue chart (J-charts-desk-01 #6)', () => {
  it('a perpetual whose venue publishes its mark draws the published marks on Mark price and refuses nothing', async () => {
    const now = TEST_NOW_MS;
    world.marks = [
      { sampledAt: new Date(now - 3 * 3_600_000).toISOString(), price: '60000' },
      { sampledAt: new Date(now - 60_000).toISOString(), price: '60012' },
    ];
    await render('BTC-PERP');
    expect(chart()?.getAttribute('data-last')).toBe('59000');
    await pick('mark');
    expect(refusal()).toBeNull();
    expect(select().value).toBe('mark');
    expect(host.querySelector('[data-testid="cw"]')?.getAttribute('data-basis')).toBe('mark');
    expect(world.asked.some((q) => q.startsWith('/venue/price-history?') && q.includes('symbol=BTC-PERP') && q.includes('kind=mark'))).toBe(
      true,
    );
    expect(chart()?.getAttribute('data-last')).toBe('60012');
    expect(Number(chart()?.getAttribute('data-bars'))).toBeGreaterThan(1);
  });

  it('a cash spot market has no mark: Mark price is refused with its reason and the chart stays on last trades', async () => {
    await render('BTC-USDC');
    await pick('mark');
    expect(refusal()?.textContent).toContain('Mark price is unavailable here');
    expect(select().value).toBe('last');
    expect(chart()?.getAttribute('data-last')).toBe('59000');
    expect(world.asked.some((q) => q.startsWith('/venue/price-history'))).toBe(false);
  });

  it('a perpetual whose venue publishes no mark history refuses Mark price rather than draw a series of ours', async () => {
    world.marks = [];
    await render('ETH-PERP');
    await pick('mark');
    expect(refusal()?.textContent).toContain('Mark price is unavailable here');
    expect(select().value).toBe('last');
    expect(chart()?.getAttribute('data-last')).toBe('59000');
  });

  it('a mark read that fails says the chart could not load, with a retry, never a blank chart', async () => {
    world.markDown = true;
    await render('XAU-PERP');
    await pick('mark');
    expect(select().value).toBe('mark');
    expect(chart()).toBeNull();
    expect(host.textContent).toContain('Couldn’t load the chart');
    expect([...host.querySelectorAll('button')].some((b) => b.textContent === 'Try again')).toBe(true);
  });

  it('Best bid is served by no market and is refused on a perpetual too', async () => {
    await render('BTC-PERP');
    await pick('bid');
    expect(refusal()?.textContent).toContain('Best bid is unavailable here');
    expect(select().value).toBe('last');
  });
});
