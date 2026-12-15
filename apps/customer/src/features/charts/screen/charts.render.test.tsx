// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Candle } from '../../../data/types';
import type { SocketLike } from '../../../shared/live-socket';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  snapCache.clear();
  setDefaultPoller(testPoller);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  setDefaultPoller(null);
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
vi.mock('./WorkbenchChart', () => ({
  WorkbenchChart: ({ candles, style, scheme }: { candles: readonly Candle[]; style: string; scheme: string }) => (
    <div data-testid="price-chart" data-mode={style} data-scheme={scheme} data-last={candles[candles.length - 1]?.c ?? ''} />
  ),
}));
import { setDefaultPoller, type Poller } from '../../../data/poll';
import ChartsScreen from './index';
import { CHART_TEMPLATES_NAMESPACE, EMPTY_CHART_TEMPLATES } from '@intafaced/contracts/chart-templates-preferences';
import { EMPTY_DOC, makeDrawing } from './drawings/model';
import { EMPTY_STORE } from './studies/model';
import { saveTemplate } from './templates';
import { WATCHLIST_DRAG_TYPE } from '../../watchlists';
import { TestSessionProvider } from '../../session';

const VENUE_OFF = { status: 'ready' as const, data: { kind: 'off' as const }, asOf: 0 };
const CLOCK_READY = { status: 'ready' as const, data: 0, asOf: TEST_NOW_MS };
const LAST_TRADE_READY = { status: 'ready' as const, data: TEST_NOW_MS - 5_000, asOf: 0 };
const OWNER_LOADING = { status: 'loading' as const };
const OWNER_ERROR = { status: 'error' as const, retry: () => undefined };
const snapCache = new Map<string, { sig: string; value: unknown }>();
function stableSnap(slot: string, value: unknown) {
  const sig = JSON.stringify(value);
  const prev = snapCache.get(slot);
  if (prev && prev.sig === sig) return prev.value;
  snapCache.set(slot, { sig, value });
  return value;
}
const BAR_T = Math.floor(TEST_NOW_MS / 900_000) * 900_000;
function candlesToOhlcv(snap: unknown) {
  const s = snap as { status: string; data?: Candle[]; asOf?: number };
  if (s.status !== 'ready' || !s.data) return s;
  const rows = s.data.map((c, i) => [BAR_T - (s.data!.length - 1 - i) * 900_000, c.o, c.h, c.l, c.c, c.v]);
  return { status: 'ready' as const, data: rows, asOf: s.asOf ?? TEST_NOW_MS };
}
const testPoller: Poller = {
  source: ((key: string) => {
    if (key.startsWith('desk-candles:')) {
      const parts = key.split(':');
      world.asked.push(`${parts[1]}:${parts[2]}`);
    }
    return {
      subscribe: () => () => undefined,
      getSnapshot: () => {
        if (key === 'venue-chart-markets') return VENUE_OFF;
        if (key === 'desk-markets') return stableSnap('markets', world.markets);
        if (key.startsWith('desk-candles:')) return stableSnap('candles', candlesToOhlcv(world.candles));
        if (key === 'chart-server-clock') return CLOCK_READY;
        if (key.startsWith('chart-last-trade:')) return LAST_TRADE_READY;
        if (key.startsWith('chart-lifecycle:')) {
          const life = world.lifecycle as { status: string };
          return stableSnap('life', life.status === 'ready' ? { ...life, asOf: TEST_NOW_MS } : life);
        }
        if (key.startsWith('chart-book-halt:')) {
          const book = world.bookHalt as { status: string };
          return stableSnap('book', book.status === 'ready' ? { ...book, asOf: TEST_NOW_MS } : book);
        }
        if (key.startsWith('chart-owner-values')) {
          if (world.ownerStatus === 'loading') return OWNER_LOADING;
          if (world.ownerStatus === 'error') return OWNER_ERROR;
          return stableSnap('owner', { status: 'ready', data: world.owner, asOf: 0 });
        }
        return OWNER_LOADING;
      },
    };
  }) as Poller['source'],
  refresh: () => undefined,
  recordExternalRequest: () => undefined,
  stats: () => ({ requestsLastMinute: 0, peakPerMinute: 0, totalRequests: 0, deferred: 0, limit: 60, activeKeys: 0 }),
  dispose: () => undefined,
};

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
          data: { type: 'candle', marketId: 'm1', interval: '15m', t: BAR_T, o: '1', h: '9', l: '1', c: '9', v: '5', closed: false },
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

describe('a template applied as the page opens, the drawing limit still being read (#15987)', () => {
  const kept = saveTemplate(
    EMPTY_CHART_TEMPLATES,
    {
      name: 'TEST studies',
      studies: EMPTY_STORE,
      style: 'heikin-ashi',
      scheme: 'standard',
      drawings: { symbol: 'BTC/USDT', doc: { ...EMPTY_DOC, drawings: [makeDrawing('d1', 'horizontal', [{ time: 60, price: '2' }])] } },
    },
    new Date(TEST_NOW_MS),
  );
  const call = async (_record: unknown, input: { namespace?: string }) =>
    input?.namespace === CHART_TEMPLATES_NAMESPACE
      ? { ok: true, data: { namespace: CHART_TEMPLATES_NAMESPACE, version: 1, value: kept } }
      : { ok: false, reason: 'refused', message: 'not this test' };
  const person = { userId: 'u1', api: { ...session.api, call } };
  const show = async (symbol: string) => {
    root ??= createRoot(host);
    await act(async () =>
      root!.render(
        <TestSessionProvider value={person}>
          <ChartsScreen path={`/charts/${symbol}`} search="" params={{ symbol }} />
        </TestSessionProvider>,
      ),
    );
  };
  const press = (el: Element | null | undefined) => act(async () => (el as HTMLElement).click());
  const item = () => document.querySelector<HTMLButtonElement>('.cw-templates-item')!;
  const openMenu = () => press(host.querySelector('.cw-templates-btn'));
  const refused = () => host.querySelector('[data-testid="cw-template-refused"]');
  const applied = () => host.querySelector('[data-testid="cw-template"]');

  it('holds the template until the limit is read, so a press is never lost to a refusal, then places its drawing', async () => {
    world.ownerStatus = 'loading';
    await show('BTC-USDT');
    await openMenu();
    await press(item());
    expect(refused()).toBeNull();
    expect(item().disabled).toBe(true);
    expect(item().title).toBe('Reading the drawing limit. Try again in a moment.');

    world.ownerStatus = 'ready';
    await show('BTC-USDT');
    expect(item().disabled).toBe(false);
    await press(item());
    expect(refused()).toBeNull();
    expect(applied()?.getAttribute('data-drawings-placed')).toBe('1');
  });

  it('holds nothing on another market, where no drawing is placed', async () => {
    world.ownerStatus = 'loading';
    await show('ETH-USDT');
    await openMenu();
    await press(item());
    expect(applied()?.getAttribute('data-drawings-kept-for')).toBe('BTC/USDT');
  });

  it('still refuses, pressable, when the limit is blank', async () => {
    world.owner = { ...world.owner, drawingCap: null };
    await show('BTC-USDT');
    await openMenu();
    await press(item());
    expect(refused()?.getAttribute('data-why')).toBe('Drawing cap unset');
  });
});
