// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Candle } from '../../../data/types';
import type { SocketLike } from '../../../shared/live-socket';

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
    return life.status === 'ready' ? { ...life, asOf: TEST_NOW_MS } : life;
  },
  useBookHalt: () => {
    const book = world.bookHalt as { status: string };
    return book.status === 'ready' ? { ...book, asOf: TEST_NOW_MS } : book;
  },
  useServerClock: () => ({ status: 'ready', data: 0, asOf: TEST_NOW_MS }),
  useLastTrade: () => ({ status: 'ready', data: TEST_NOW_MS - 5_000, asOf: 0 }),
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
import { TestSessionProvider } from '../../session';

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
const ready = (data: Candle[]) => ({ status: 'ready', data, asOf: TEST_NOW_MS });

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
  await act(async () =>
    mounted.render(
      <TestSessionProvider value={session}>
        <ChartsScreen path={pathname} search={search} params={params} openSocket={socket} />
      </TestSessionProvider>,
    ),
  );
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
  it('says which way the chart is fed: read every 10 seconds, then live once a frame arrives', async () => {
    const socket = new FakeSocket();
    await open('/charts/BTC-USDT', '', () => socket);
    expect(host.querySelector('[data-testid="chart-feed"]')?.textContent).toContain('every 10 seconds');
    await act(async () =>
      socket.onmessage?.({ data: JSON.stringify({ op: 'ack', for: 'subscribe', results: [{ i: 0, ok: true, market: 'm1' }] }) }),
    );
    await act(async () =>
      socket.onmessage?.({
        data: JSON.stringify({
          ch: 'candles',
          market: 'm1',
          interval: '15m',
          data: { type: 'candle', marketId: 'm1', interval: '15m', t: 60_000, o: '1', h: '9', l: '1', c: '9', v: '5', closed: false },
        }),
      }),
    );
    expect(host.querySelector('[data-testid="chart-feed"]')?.textContent).toContain('Live');
    expect(host.querySelector('[data-testid="price-chart"]')?.getAttribute('data-last')).toBe('9');
    expect(host.querySelector('section.cw')?.getAttribute('data-feed')).toBe('stream');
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
      root!.render(
        <TestSessionProvider value={session}>
          <ChartsScreen path="/charts/ETH-USDT" search="?interval=1h" params={{ symbol: 'ETH-USDT' }} />
        </TestSessionProvider>,
      );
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
