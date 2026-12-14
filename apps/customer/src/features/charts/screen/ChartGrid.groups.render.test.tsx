// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Candle } from '../../../data/types';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const world = vi.hoisted(() => ({
  markets: { status: 'loading' } as unknown,
  candles: { status: 'ready', data: [], asOf: 0 } as unknown,
  owner: {} as Record<string, unknown>,
  unloaded: [] as string[],
}));
const { session } = vi.hoisted(() => ({
  session: {
    userId: 'u1',
    api: {
      query: () => new Promise(() => {}),
      mutate: () => new Promise(() => {}),
      rest: () => new Promise(() => {}),
      call(
        this: { query: (...args: never[]) => unknown; mutate: (...args: never[]) => unknown },
        record: { kind: string; module: string; path: string; output: unknown },
        input?: unknown,
        opts?: unknown,
      ) {
        return Reflect.apply(record.kind === 'query' ? this.query : this.mutate, this, [
          record.module,
          record.path,
          input,
          record.output,
          opts,
        ]);
      },
    },
  },
}));
vi.mock('../../trade/screen/desk/data', () => ({
  useDeskMarkets: () => world.markets,
  useDeskApi: () => ({}),
  useOpenOrders: () => ({ status: 'loading' }),
  useRefreshPrivate: () => () => {},
}));
vi.mock('../../trade/screen/chart/candles', async (original) => ({
  ...(await original<typeof import('../../trade')>()),
  useChartCandles: () => world.candles,
}));
vi.mock('./WorkbenchChart', async () => {
  const React = await import('react');
  return {
    WorkbenchChart: ({
      symbol,
      candles,
      children,
    }: {
      symbol: string;
      candles: readonly Candle[];
      children?: (host: unknown, bars: readonly Candle[]) => React.ReactNode;
    }) => {
      const host = React.useMemo(() => stubHost(), []);
      if (world.unloaded.includes(symbol)) return <div data-testid="price-chart" data-symbol={symbol} />;
      return (
        <div data-testid="price-chart" data-symbol={symbol}>
          {children?.(host, candles)}
        </div>
      );
    },
  };
});
vi.mock('./drawings/DrawingsLayer', () => ({ DrawingsLayer: () => null }));
vi.mock('./owner-values', async (original) => ({
  ...(await original<typeof import('./owner-values')>()),
  useChartOwnerValues: () => ({ status: 'ready', data: world.owner, asOf: 0 }),
}));
vi.mock('./history', async (original) => ({
  ...(await original<typeof import('./history')>()),
  useChartHistory: () => ({ state: { status: 'idle' }, load: async () => ({ status: 'idle' }), oldestReachable: 0 }),
}));
vi.mock('./venue-charts', async (original) => ({
  ...(await original<typeof import('./venue-charts')>()),
  useVenueChartMarkets: () => ({ status: 'off' }),
}));
import ChartsScreen from './index';
import { TestSessionProvider } from '../../session';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function stubHost() {
  const chart = {
    addSeries: () => ({ setData() {} }),
    removeSeries() {},
    panes: () => [],
    removePane() {},
    subscribeCrosshairMove() {},
    unsubscribeCrosshairMove() {},
    timeScale: () => ({ subscribeVisibleLogicalRangeChange() {}, unsubscribeVisibleLogicalRangeChange() {} }),
  };
  return {
    lib: { LineSeries: 'LineSeries', HistogramSeries: 'HistogramSeries' },
    chart,
    main: { getPane: () => ({ paneIndex: () => 0 }), coordinateToPrice: () => null },
    element: document.createElement('div'),
    tickSize: '0.01',
    symbol: 'BTC/USDT',
  };
}

const market = (symbol: string) => ({
  symbol,
  base: symbol.split('/')[0]!,
  quote: symbol.split('/')[1]!,
  tickSize: '0.01',
  lotSize: '0.001',
  minAmount: '0.001',
  minCost: '5',
  open: true,
});
const bar = (t: number, c: string): Candle => ({ t, o: '1', h: '3', l: '1', c, v: '5', filled: false });
const EMPTY = JSON.stringify({ studies: [], remembered: {}, legendAlways: false });

let host: HTMLDivElement;
let root: Root | null = null;

async function open() {
  history.replaceState(null, '', '/charts/BTC-USDT');
  root = createRoot(host);
  const mounted = root;
  await act(async () =>
    mounted.render(
      <TestSessionProvider value={session}>
        <ChartsScreen path="/charts/BTC-USDT" search="" params={{ symbol: 'BTC-USDT' }} />
      </TestSessionProvider>,
    ),
  );
}
const q = <T extends Element = HTMLElement>(selector: string, scope: ParentNode = host) => scope.querySelector<T>(selector);
const slot = (i: number) => q(`[data-cell="${i}"]`)!;
const chipsOf = (i: number) => [...slot(i).querySelectorAll('.st-chip')].map((node) => node.textContent);
const labelled = (scope: ParentNode, text: string) =>
  [...scope.querySelectorAll('label')].find((node) => node.querySelector('span')?.textContent === text)?.querySelector('select') ?? null;
const choose = (select: HTMLSelectElement | null, value: string) =>
  act(async () => {
    select!.value = value;
    select!.dispatchEvent(new Event('change', { bubbles: true }));
  });
const setGroup = (i: number, group: string) => choose(labelled(slot(i), 'Group'), group);
const setMarket = (i: number, symbol: string) => choose(labelled(slot(i), 'Market'), symbol);
const chooseLayout = (value: string) => choose(labelled(host, 'Layout'), value);
const rerender = () => act(async () => q<HTMLInputElement>('.cg-sync input')!.dispatchEvent(new MouseEvent('click', { bubbles: true })));

async function addFrom(i: number, search: string, name: string, toGroup: boolean) {
  await act(async () =>
    [...slot(i).querySelectorAll('button')]
      .find((node) => node.textContent === 'Indicators')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true })),
  );
  await act(async () => {
    const input = document.querySelector('.st-search input[role="searchbox"]') as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, search);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  if (toGroup) {
    const box = [...document.querySelectorAll('label.st-check')].find((node) => node.textContent?.includes('sync group'))!;
    await act(async () => box.querySelector('input')!.dispatchEvent(new MouseEvent('click', { bubbles: true })));
  }
  await act(async () =>
    [...document.querySelectorAll('button')]
      .find((node) => node.getAttribute('aria-label') === `Add ${name}`)!
      .dispatchEvent(new MouseEvent('click', { bubbles: true })),
  );
}

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  localStorage.clear();
  for (const key of ['main', 'main:1', 'main:2', 'main:3']) localStorage.setItem(`charts-studies:u1:${key}`, EMPTY);
  world.markets = { status: 'ready', data: [market('BTC/USDT'), market('ETH/USDT')] };
  world.candles = { status: 'ready', data: [bar(0, '1'), bar(60_000, '2')], asOf: TEST_NOW_MS };
  world.unloaded = [];
  world.owner = {
    chartCountLimit: 4,
    compareCap: 3,
    drawingCap: 50,
    brushPointCap: 2000,
    delayedBoundarySeconds: 30,
    renderBudgetMs: 500,
    orderProtectionBps: 500,
    queueFillWindowSeconds: 300,
    dataClass: 'real_time',
  };
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
  document.body.innerHTML = '';
  history.replaceState(null, '', '/');
});

describe('a sync group command', () => {
  it('reaches a chart whose price chart was not loaded when it fired, once it mounts', async () => {
    await open();
    await chooseLayout('two-across');
    await setGroup(1, 'blue');
    await setMarket(1, 'ETH/USDT');
    world.unloaded = ['ETH/USDT'];
    await rerender();
    await addFrom(0, 'sma', 'Simple moving average', true);
    expect(chipsOf(0)).toEqual(['SMA 20']);
    expect(q('[data-cell="1"] [data-testid="price-chart"]')?.textContent).toBe('');
    world.unloaded = [];
    await rerender();
    expect(chipsOf(1)).toEqual(['SMA 20']);
  });

  it('does not reach a chart that joins the group after the command was issued', async () => {
    await open();
    await chooseLayout('grid');
    await setGroup(1, 'blue');
    await setGroup(2, 'none');
    await addFrom(0, 'sma', 'Simple moving average', true);
    expect(chipsOf(0)).toEqual(['SMA 20']);
    expect(chipsOf(1)).toEqual(['SMA 20']);
    expect(chipsOf(2)).toEqual([]);
    await setGroup(2, 'blue');
    expect(chipsOf(2)).toEqual([]);
  });
});
