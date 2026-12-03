// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueChartMarket } from '@intafaced/contracts/trade-venue-door';
import type { Candle } from '../../data/types';

const world = vi.hoisted(() => ({
  asked: [] as string[],
  marks: [] as { sampledAt: string; price: string }[],
  markDown: false,
}));
vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
vi.mock('../../features/session/session', () => {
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
          asOf: new Date().toISOString(),
          symbol: opts.query?.symbol,
          kind: 'mark',
          series: world.marks,
          reason: null,
          test: true,
        },
      };
    },
  };
  return { useSession: () => ({ userId: 'u1', api }) };
});
vi.mock('../trade/desk/data', () => ({
  useDeskMarkets: () => ({ status: 'loading' }),
  useDeskApi: () => ({}),
  useOpenOrders: () => ({ status: 'loading' }),
}));
vi.mock('../trade/chart/candles', async (original) => ({
  ...(await original<typeof import('../trade/chart/candles')>()),
  useChartCandles: () => ({
    status: 'ready',
    data: [{ t: Math.floor(Date.now() / 900_000) * 900_000, o: '59000', h: '59000', l: '59000', c: '59000', v: '1', filled: false }],
    asOf: Date.now(),
  }),
}));
vi.mock('./WorkbenchChart', () => ({
  WorkbenchChart: ({ candles }: { candles: readonly Candle[] }) => (
    <div data-testid="price-chart" data-bars={candles.length} data-last={candles[candles.length - 1]?.c ?? ''} />
  ),
}));
vi.mock('./history', async (original) => ({
  ...(await original<typeof import('./history')>()),
  useChartHistory: () => ({ state: { status: 'idle' }, load: async () => ({ status: 'idle' }), oldestReachable: 0 }),
}));
vi.mock('./owner-values', async (original) => ({
  ...(await original<typeof import('./owner-values')>()),
  useChartOwnerValues: () => ({ status: 'ready', data: {}, asOf: 0 }),
  useChartOwnerCounts: () => ({ status: 'ready', data: {}, asOf: 0 }),
}));
import { ChartSourceContext, type ChartSource } from '../trade/chart/chart-source';
import { MarketChartWidget } from './MarketChartWidget';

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
  asOf: Date.now(),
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
  host = document.createElement('div');
  document.body.appendChild(host);
  world.asked = [];
  world.marks = [];
  world.markDown = false;
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
});

async function render(symbol: string) {
  root = createRoot(host);
  const mounted = root;
  await act(async () =>
    mounted.render(
      <ChartSourceContext.Provider value={source}>
        <MarketChartWidget market={deskMarket(symbol)} interval="15m" mode="candles" onInterval={() => {}} onMode={() => {}} />
      </ChartSourceContext.Provider>,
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
    const now = Date.now();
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
