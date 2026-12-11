// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Candle } from '../../../data/types';
import type { SocketLike } from '../../../shared/live-socket';

const world = vi.hoisted(() => ({
  markets: { status: 'loading' } as unknown,
  candles: { status: 'ready', data: [], asOf: 0 } as unknown,
  asked: [] as string[],
  history: { status: 'idle' } as unknown,
  owner: {} as Record<string, unknown>,
  ownerStatus: 'ready' as 'ready' | 'loading' | 'error',
  lifecycle: { status: 'ready', data: { state: 'OPEN', effectiveAt: 0, evidenceRefs: [] }, asOf: 0 } as unknown,
  bookHalt: {
    status: 'ready',
    data: { halted: false, venueHalted: false, haltedSinceMs: null, venueHaltedSinceMs: null },
    asOf: 0,
  } as unknown,
}));
vi.mock('../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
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
vi.mock('../../session/session', () => ({ useSession: () => session }));
vi.mock('../../trade/screen/desk/data', () => ({
  useDeskMarkets: () => world.markets,
  useDeskApi: () => ({}),
  useOpenOrders: () => ({ status: 'loading' }),
}));
vi.mock('../../trade/screen/chart/candles', async (original) => ({
  ...(await original<typeof import('../../trade')>()),
  useChartCandles: (symbol: string, interval: string) => {
    world.asked.push(`${symbol}:${interval}`);
    return world.candles;
  },
}));
vi.mock('./WorkbenchChart', () => ({
  WorkbenchChart: ({ candles, style, scheme }: { candles: readonly Candle[]; style: string; scheme: string }) => (
    <div data-testid="price-chart" data-mode={style} data-scheme={scheme} data-last={candles[candles.length - 1]?.c ?? ''} />
  ),
}));
vi.mock('./market-state', async (original) => ({
  ...(await original<typeof import('./market-state')>()),
  useMarketLifecycle: () => {
    const life = world.lifecycle as { status: string };
    return life.status === 'ready' ? { ...life, asOf: Date.now() } : life;
  },
  useBookHalt: () => {
    const book = world.bookHalt as { status: string };
    return book.status === 'ready' ? { ...book, asOf: Date.now() } : book;
  },
  useServerClock: () => ({ status: 'ready', data: 0, asOf: Date.now() }),
  useLastTrade: () => ({ status: 'ready', data: Date.now() - 5_000, asOf: 0 }),
}));
vi.mock('./history', async (original) => ({
  ...(await original<typeof import('./history')>()),
  useChartHistory: () => ({ state: world.history, load: async () => world.history, oldestReachable: 0 }),
}));
vi.mock('./venue-charts', async (original) => ({
  ...(await original<typeof import('./venue-charts')>()),
  useVenueChartMarkets: () => ({ status: 'off' }),
}));
vi.mock('./owner-values', async (original) => ({
  ...(await original<typeof import('./owner-values')>()),
  useChartOwnerValues: () =>
    world.ownerStatus === 'ready'
      ? { status: 'ready', data: world.owner, asOf: 0 }
      : world.ownerStatus === 'loading'
        ? { status: 'loading' }
        : { status: 'error', retry: () => undefined },
}));
import ChartsScreen from './index';
import { WATCHLIST_DRAG_TYPE } from '../../watchlists';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root | null = null;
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
const ready = (data: Candle[]) => ({ status: 'ready', data, asOf: Date.now() });

class FakeSocket implements SocketLike {
  onopen: SocketLike['onopen'] = null;
  onmessage: SocketLike['onmessage'] = null;
  onerror: SocketLike['onerror'] = null;
  onclose: SocketLike['onclose'] = null;
  send() {}
  close() {}
}

async function open(pathname = '/charts/BTC-USDT', search = '', socket?: () => SocketLike) {
  history.replaceState(null, '', pathname + search);
  root = createRoot(host);
  const mounted = root;
  const params = { symbol: decodeURIComponent(pathname.split('/')[2] ?? '') };
  await act(async () => mounted.render(<ChartsScreen path={pathname} search={search} params={params} openSocket={socket} />));
}

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  localStorage.clear();
  world.markets = { status: 'ready', data: [market('BTC/USDT'), market('ETH/USDT')] };
  world.candles = ready([bar(0, '1'), bar(60_000, '2')]);
  world.asked = [];
  world.history = { status: 'idle' };
  world.lifecycle = { status: 'ready', data: { state: 'OPEN', effectiveAt: 0, evidenceRefs: [] }, asOf: 0 };
  world.ownerStatus = 'ready';
  world.owner = {
    compareCap: 3,
    chartCountLimit: 4,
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

describe('chart workbench', () => {








  const storedGrid = (layout: string) =>
    localStorage.setItem(
      'charts-grid:u1:main',
      JSON.stringify({
        layout,
        sync: { symbol: true, interval: true, crosshair: false, range: false },
        cells: [],
        sizes: { cols: [1, 1], rows: [1, 1] },
      }),
    );
  const note = () => host.querySelector('.cg-note');
  const layoutOf = () => host.querySelector('.cg-area')?.getAttribute('data-layout');
  const altG = () =>
    act(async () =>
      host.querySelector('.cg')!.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, altKey: true, code: 'KeyG', key: 'g' })),
    );












  it('says so for an interval the stream does not serve', async () => {
    await open('/charts/BTC-USDT', '?interval=3m', () => new FakeSocket());
    expect(host.querySelector('[data-testid="chart-feed"]')?.textContent).toContain('This interval refreshes every 10 seconds');
  });




  it('changes the colour scheme and refuses a price source the service does not publish', async () => {
    await open();
    const select = (label: string) =>
      [...host.querySelectorAll('label')].find((node) => node.textContent?.startsWith(label))!.querySelector('select')!;
    await act(async () => {
      select('Colours').value = 'inverted';
      select('Colours').dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(host.querySelector('[data-testid="price-chart"]')?.getAttribute('data-scheme')).toBe('inverted');
    await act(async () => {
      select('Price source').value = 'bid';
      select('Price source').dispatchEvent(new Event('change', { bubbles: true }));
    });
    const note = host.querySelector('[data-code="trade.chart.basis_unpublished"]');
    expect(note?.textContent).toContain('Best bid is unavailable here');
    expect(select('Price source').value).toBe('last');
  });



  it('keeps the chart drop zone active across a child reload during a watchlist drag and clears it on drop or cancel', async () => {
    world.candles = { status: 'loading' };
    await open('/charts/ETH-USDT', '?interval=1h');
    const split = host.querySelector('.cw-split')!;
    const dropZone = host.querySelector('[data-testid="cw-split-chart"]')!;
    const dragEvent = (type: string, data: Record<string, string>) => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'dataTransfer', {
        value: {
          types: Object.keys(data),
          getData: (key: string) => data[key] ?? '',
        },
      });
      return event;
    };

    await act(async () => {
      split.dispatchEvent(dragEvent('dragstart', { 'text/plain': 'unrelated' }));
    });
    expect(dropZone.getAttribute('data-watchlist-drag')).toBeNull();

    await act(async () => {
      split.dispatchEvent(dragEvent('dragstart', { [WATCHLIST_DRAG_TYPE]: 'BTC/USDT', 'text/plain': 'BTC/USDT' }));
    });
    expect(dropZone.getAttribute('data-watchlist-drag')).toBe('true');

    world.candles = ready([bar(0, '1'), bar(60_000, '2')]);
    await act(async () => {
      root!.render(<ChartsScreen path="/charts/ETH-USDT" search="?interval=1h" params={{ symbol: 'ETH-USDT' }} />);
    });
    expect(host.querySelector('[data-testid="price-chart"]')).not.toBeNull();
    expect(dropZone.getAttribute('data-watchlist-drag')).toBe('true');

    const drop = dragEvent('drop', { [WATCHLIST_DRAG_TYPE]: 'BTC/USDT' });
    await act(async () => {
      dropZone.dispatchEvent(drop);
    });
    expect(drop.defaultPrevented).toBe(true);
    expect(location.pathname).toBe('/charts/BTC-USDT');
    expect(dropZone.getAttribute('data-watchlist-drag')).toBeNull();

    await act(async () => {
      dropZone.dispatchEvent(dragEvent('dragenter', { [WATCHLIST_DRAG_TYPE]: 'ETH/USDT' }));
    });
    expect(dropZone.getAttribute('data-watchlist-drag')).toBe('true');
    await act(async () => {
      window.dispatchEvent(new Event('dragend'));
    });
    expect(dropZone.getAttribute('data-watchlist-drag')).toBeNull();
  });
});
