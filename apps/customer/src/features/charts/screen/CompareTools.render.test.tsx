// @vitest-environment happy-dom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Candle } from '../../../data/types';
import { setDefaultPoller, type Poller } from '../../../data/poll';
import type { DeskMarket } from '../../trade';
import { TestSessionProvider } from '../../session';
import type { ChartHost } from './chart-host';
import { ChartLookContext, DEFAULT_CHART_LOOK } from './chart-look';
import { CompareTools } from './CompareTools';
import { ChartSourceContext, type ChartSource } from '../../trade';

const TEST_NOW_MS = 180_000;
const READY_COUNTS = { status: 'ready' as const, data: { compareCap: 3 }, asOf: 0 };
const LOADING = { status: 'loading' as const };
const listeners = new Set<() => void>();
const world = {
  candles: new Map<string, { status: 'ready'; data: Candle[]; asOf: number }>(),
  ownerReads: [] as Array<{ symbol: string | null; enabled: boolean }>,
  owner: { status: 'ready', data: { compareCap: 3 }, asOf: 0 } as unknown,
};
const setOwner = (next: unknown) => {
  world.owner = next;
  for (const listener of listeners) listener();
};
const snapCache = new Map<string, { sig: string; value: unknown }>();
function stableSnap(slot: string, value: unknown) {
  const sig = JSON.stringify(value);
  const prev = snapCache.get(slot);
  if (prev && prev.sig === sig) return prev.value;
  snapCache.set(slot, { sig, value });
  return value;
}
function ohlcvFor(symbol: string) {
  const entry = world.candles.get(symbol);
  if (!entry) return LOADING;
  const rows = entry.data.map((c) => [c.t, c.o, c.h, c.l, c.c, c.v]);
  return stableSnap(`candles:${symbol}`, { status: 'ready', data: rows, asOf: entry.asOf });
}
const testPoller: Poller = {
  source: ((key: string) => {
    if (key === 'chart-owner-values') world.ownerReads.push({ symbol: null, enabled: true });
    else if (key.startsWith('chart-owner-values:'))
      world.ownerReads.push({ symbol: key.slice('chart-owner-values:'.length), enabled: true });
    return {
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      getSnapshot: () => {
        if (key === 'chart-owner-values') return READY_COUNTS;
        if (key.startsWith('chart-owner-values:')) return world.owner;
        if (key.startsWith('desk-candles:')) return ohlcvFor(key.split(':')[1]!);
        return LOADING;
      },
    };
  }) as Poller['source'],
  refresh: () => undefined,
  recordExternalRequest: () => undefined,
  stats: () => ({ requestsLastMinute: 0, peakPerMinute: 0, totalRequests: 0, deferred: 0, limit: 60, activeKeys: 0 }),
  dispose: () => undefined,
};
const sessionApi = { rest: () => new Promise(() => undefined) };
const withSession = (node: ReactNode) => <TestSessionProvider value={{ userId: null, api: sessionApi }}>{node}</TestSessionProvider>;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const bar = (t: number, c: string): Candle => ({ t, o: c, h: c, l: c, c, v: '1', filled: false });
const market = (symbol: string) => ({ symbol, tickSize: '0.01' }) as DeskMarket;
const bars = (_symbol: string, closes: string[]) => ({
  status: 'ready' as const,
  data: closes.map((c, i) => bar(TEST_NOW_MS - (closes.length - 1 - i) * 60_000, c)),
  asOf: 0,
});

interface FakeSeries {
  options: Record<string, unknown>;
  data: Array<{ time: number; value: number }>;
  removed: boolean;
  setData(data: unknown[]): void;
  applyOptions(options: Record<string, unknown>): void;
  dataByIndex(index: number): unknown;
}

function fakeHost() {
  const lines: FakeSeries[] = [];
  const chart = {
    addSeries(_definition: unknown, options: Record<string, unknown>): FakeSeries {
      const line: FakeSeries = {
        options: { ...options },
        data: [],
        removed: false,
        setData(data) {
          line.data = data as FakeSeries['data'];
        },
        applyOptions(next) {
          Object.assign(line.options, next);
        },
        dataByIndex: (index) => line.data[index] ?? null,
      };
      lines.push(line);
      return line;
    },
    removeSeries(line: FakeSeries) {
      line.removed = true;
    },
    applyOptions() {},
    timeScale: () => ({ getVisibleLogicalRange: () => null }),
    takeScreenshot: () => ({}),
  };
  const host: ChartHost = Object.assign({} as ChartHost, {
    lib: { LineSeries: 'LineSeries' },
    chart,
    element: document.createElement('div'),
  });
  return { host, lines, alive: () => lines.filter((line) => !line.removed) };
}

let container: HTMLDivElement;
let root: Root | null = null;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
  setDefaultPoller(testPoller);
  snapCache.clear();
  container = document.createElement('div');
  document.body.append(container);
  world.candles.set('ETH/USDT', bars('ETH/USDT', ['10', '11']));
  world.candles.set('SOL/USDT', bars('SOL/USDT', ['20', '21', '22']));
  world.ownerReads.length = 0;
  world.owner = { status: 'ready', data: { compareCap: 3 }, asOf: 0 };
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  container.remove();
  setDefaultPoller(null);
  vi.useRealTimers();
});

const button = (name: string) =>
  [...container.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === name || b.textContent === name)!;
const click = (name: string) => act(() => button(name).click());

describe('compare lines', () => {
  it('keeps the remaining line drawn with its own data after an earlier market is removed', () => {
    const { host, alive } = fakeHost();
    const markets = ['BTC/USDT', 'ETH/USDT', 'SOL/USDT'].map(market);
    act(() => {
      root = createRoot(container);
      root.render(
        withSession(
          <ChartLookContext.Provider value={{ ...DEFAULT_CHART_LOOK, compareName: true }}>
            <CompareTools
              host={host}
              market={markets[0]!}
              markets={markets}
              interval="1m"
              style="candles"
              bars={[]}
              percent={false}
              onPercent={() => undefined}
            />
          </ChartLookContext.Provider>,
        ),
      );
    });
    click('Add');
    click('Add');
    expect(container.querySelectorAll('li')).toHaveLength(2);
    expect(alive().map((line) => line.options.title)).toEqual(['ETH/USDT', 'SOL/USDT']);

    click('Remove ETH/USDT');
    const [solLine] = alive();
    expect(alive()).toHaveLength(1);
    expect(solLine!.options.title).toBe('SOL/USDT');
    expect(solLine!.options.priceScaleId).toBe('left');
    expect(solLine!.data.map((point) => point.value)).toEqual([20, 21, 22]);
  });
});

describe('the compare cap still being read (#14513)', () => {
  it('holds Add until the cap is read, so a press is never lost to a refusal, then adds', () => {
    const { host } = fakeHost();
    const markets = ['BTC/USDT', 'ETH/USDT', 'SOL/USDT'].map(market);
    const chart = () =>
      withSession(
        <CompareTools
          host={host}
          market={markets[0]!}
          markets={markets}
          interval="1m"
          style="candles"
          bars={[]}
          percent={false}
          onPercent={() => undefined}
        />,
      );
    setOwner({ status: 'loading' });
    act(() => {
      root = createRoot(container);
      root.render(chart());
    });
    expect(button('Add').disabled).toBe(true);
    expect(button('Add').title).toBe('Reading the compare limit. Try again in a moment.');
    click('Add');
    expect(container.querySelectorAll('li')).toHaveLength(0);
    expect(container.querySelector('[data-testid="compare-note"]')).toBeNull();

    act(() => {
      setOwner({ status: 'ready', data: { compareCap: 3 }, asOf: 0 });
      root!.render(chart());
    });
    expect(button('Add').disabled).toBe(false);
    expect(button('Add').title).toBe('');
    click('Add');
    expect([...container.querySelectorAll('li')].map((li) => li.querySelector('span')?.textContent)).toEqual(['ETH/USDT']);
  });

  it('still refuses with a note, and keeps Add pressable, when the cap is blank or unreadable', () => {
    const { host } = fakeHost();
    const markets = ['BTC/USDT', 'ETH/USDT'].map(market);
    for (const [owner, code] of [
      [{ status: 'ready', data: { compareCap: null }, asOf: 0 }, 'trade.chart.owner_value_unset'],
      [{ status: 'error', reason: 'TEST down' }, 'trade.chart.owner_value_unset'],
    ] as const) {
      world.owner = owner;
      act(() => {
        root?.unmount();
        root = createRoot(container);
        root.render(
          withSession(
            <CompareTools
              host={host}
              market={markets[0]!}
              markets={markets}
              interval="1m"
              style="candles"
              bars={[]}
              percent={false}
              onPercent={() => undefined}
            />,
          ),
        );
      });
      expect(button('Add').disabled).toBe(false);
      click('Add');
      expect(container.querySelector('[data-testid="compare-note"]')?.getAttribute('data-code')).toBe(code);
      expect(container.querySelectorAll('li')).toHaveLength(0);
    }
  });
});

describe('owner values on a venue chart (#12139)', () => {
  it('never asks the engine for the data class of a venue market, so BTC-PERP is no 404', () => {
    const venue: ChartSource = {
      kind: 'venue',
      venueId: 'test-venue',
      venueName: 'TEST venue',
      test: true,
      intervals: ['1m'],
      asOf: 0,
      markets: [],
    };
    const markets = ['BTC-PERP', 'BTC-USDC'].map(market);
    act(() => {
      root = createRoot(container);
      root.render(
        withSession(
          <ChartSourceContext.Provider value={venue}>
            <CompareTools
              host={fakeHost().host}
              market={markets[0]!}
              markets={markets}
              interval="1m"
              style="candles"
              bars={[]}
              percent={false}
              onPercent={() => undefined}
            />
          </ChartSourceContext.Provider>,
        ),
      );
    });
    const asked = world.ownerReads.filter((read) => read.enabled);
    expect(asked.length).toBeGreaterThan(0);
    expect(asked.every((read) => read.symbol === null)).toBe(true);
  });
});
