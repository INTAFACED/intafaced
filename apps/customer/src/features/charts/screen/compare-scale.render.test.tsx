// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Candle } from '../../../data/types';
import type { DeskMarket } from '../../trade';
import type { ChartHost, ChartLib, ChartSeries } from './chart-host';

import { setDefaultPoller, type Poller } from '../../../data/poll';
import { TestSessionProvider } from '../../session';
import { CompareTools } from './CompareTools';

const world = { candles: new Map<string, { status: 'ready'; data: Candle[]; asOf: number }>() };
vi.mock('../../../shared/box-colours', () => ({ boxColours: () => () => '#112233' }));
const READY_OWNER = { status: 'ready' as const, data: { compareCap: 3 }, asOf: 0 };
const LOADING = { status: 'loading' as const };
const snapCache = new Map<string, { sig: string; value: unknown }>();
function ohlcvFor(symbol: string) {
  const entry = world.candles.get(symbol);
  if (!entry) return LOADING;
  const sig = JSON.stringify(entry);
  const prev = snapCache.get(symbol);
  if (prev && prev.sig === sig) return prev.value;
  const value = { status: 'ready' as const, data: entry.data.map((c) => [c.t, c.o, c.h, c.l, c.c, c.v]), asOf: entry.asOf };
  snapCache.set(symbol, { sig, value });
  return value;
}
const testPoller: Poller = {
  source: ((key: string) => ({
    subscribe: () => () => undefined,
    getSnapshot: () => {
      if (key.startsWith('chart-owner-values')) return READY_OWNER;
      if (key.startsWith('desk-candles:')) return ohlcvFor(key.split(':')[1]!);
      return LOADING;
    },
  })) as Poller['source'],
  refresh: () => undefined,
  recordExternalRequest: () => undefined,
  stats: () => ({ requestsLastMinute: 0, peakPerMinute: 0, totalRequests: 0, deferred: 0, limit: 60, activeKeys: 0 }),
  dispose: () => undefined,
};
const sessionApi = { rest: () => new Promise(() => undefined) };

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Lib = ChartLib & { createChart(element: HTMLElement, options: Record<string, unknown>): ChartHost['chart'] };
let lib: Lib;
let element: HTMLDivElement;
let container: HTMLDivElement;
let root: Root;
let host: ChartHost;
beforeAll(async () => {
  const nowhere: Record<string, unknown> = {
    measureText: () => ({ width: 10, actualBoundingBoxAscent: 5, actualBoundingBoxDescent: 5 }),
  };
  HTMLCanvasElement.prototype.getContext = function () {
    return new Proxy(nowhere, { get: (t, k: string) => (k in t ? t[k] : () => undefined), set: () => true });
  } as never;
  await (await import('../../trade')).loadChartLibrary();
  lib = (globalThis as { LightweightCharts?: Lib }).LightweightCharts!;
});

const hex = (colour: string) => {
  const n = parseInt(/^#([0-9a-f]{6})$/i.exec(colour)?.[1] ?? '000000', 16);
  return [n >> 16, (n >> 8) & 255, n & 255, 1];
};
const MINUTE = 60_000;
const START = 1_700_000_040_000;
const bars = (closes: number[]): Candle[] =>
  closes.map((close, i) => {
    const c = String(close);
    return { t: START + i * MINUTE, o: c, h: c, l: c, c, v: '1', filled: false };
  });
const market = (symbol: string) => ({ symbol, tickSize: '0.1' }) as DeskMarket;
const BTC = bars([50_000, 51_000, 52_000, 53_000]);

beforeEach(() => {
  setDefaultPoller(testPoller);
  vi.useFakeTimers();
  vi.setSystemTime(START + 3 * MINUTE);
  snapCache.clear();
  element = document.createElement('div');
  container = document.createElement('div');
  document.body.append(element, container);
  root = createRoot(container);
  world.candles.set('ETH-PERP', { status: 'ready', data: bars([1_500, 1_530, 1_545, 1_560]), asOf: 0 });
  world.candles.set('PURR-USDC', { status: 'ready', data: bars([4, 5, 4.5, 5.5]), asOf: 0 });
  const chart = lib.createChart(element, { width: 800, height: 400, layout: { colorParsers: [hex] } });
  const main = chart.addSeries(lib.CandlestickSeries);
  main.setData(BTC.map((b) => ({ time: b.t / 1000, open: Number(b.o), high: Number(b.h), low: Number(b.l), close: Number(b.c) })));
  host = { lib, chart, main, element, tickSize: '0.1', symbol: 'BTC-PERP' };
});
afterEach(() => {
  act(() => root.unmount());
  setDefaultPoller(null);
  host.chart.remove();
  element.remove();
  container.remove();
  vi.useRealTimers();
});

const render = (compared: string[], percent = false) =>
  act(() =>
    root.render(
      <TestSessionProvider value={{ userId: null, api: sessionApi }}>
        <CompareTools
          host={host}
          market={market('BTC-PERP')}
          markets={['BTC-PERP', 'ETH-PERP', 'PURR-USDC'].map(market)}
          interval="1m"
          style="candles"
          bars={BTC}
          percent={percent}
          compared={compared}
          onCompared={() => undefined}
        />
      </TestSessionProvider>,
    ),
  );
const view = (from: number, to: number) =>
  act(() => {
    host.chart.timeScale().setVisibleLogicalRange({ from, to });
    vi.advanceTimersByTime(50);
  });
const lines = () =>
  host.chart
    .panes()[0]!
    .getSeries()
    .filter((one) => one !== host.main);
const said = (series: ChartSeries) => {
  const { formatter } = series.options().priceFormat as { formatter: (price: number) => string };
  return (series.data() as Array<{ close?: number; value?: number }>).map((point) => formatter((point.close ?? point.value)!));
};

describe('comparisons on the perp desk (#13388)', () => {
  it('reads every market on one percent scale, from the first bar in view', () => {
    render(['ETH-PERP', 'PURR-USDC']);
    view(0, 3);
    expect([host.main, ...lines()].map((one) => one.options().priceScaleId ?? 'right')).toEqual(['right', 'right', 'right']);
    expect(host.chart.options().leftPriceScale).toMatchObject({ visible: false });
    expect(said(host.main)).toEqual(['0.00%', '2.00%', '4.00%', '6.00%']);
    expect(lines().map(said)).toEqual([
      ['0.00%', '2.00%', '3.00%', '4.00%'],
      ['0.00%', '25.00%', '12.50%', '37.50%'],
    ]);

    view(1, 3);
    expect(said(host.main)[1]).toBe('0.00%');
    expect(lines().map((one) => said(one)[1])).toEqual(['0.00%', '0.00%']);
    expect(said(lines()[1]!)[3]).toBe('10.00%');
  });

  it("keeps the candles' own prices, and writes them again once the last market is taken off", () => {
    render(['ETH-PERP']);
    view(0, 3);
    expect((host.main.data() as Array<{ close: number }>).map((bar) => bar.close)).toEqual([50_000, 51_000, 52_000, 53_000]);
    render([]);
    expect(lines()).toHaveLength(0);
    expect(said(host.main)[0]).toBe('50,000.0');
  });

  it('reads the candles alone in percent from the first bar in view with percent mode on, and in prices once it is off (#13043)', () => {
    render([], true);
    view(0, 3);
    expect(lines()).toHaveLength(0);
    expect(said(host.main)).toEqual(['0.00%', '2.00%', '4.00%', '6.00%']);
    view(2, 3);
    expect(said(host.main)[2]).toBe('0.00%');
    expect((host.main.data() as Array<{ close: number }>).map((bar) => bar.close)).toEqual([50_000, 51_000, 52_000, 53_000]);
    render([], false);
    expect(said(host.main)[0]).toBe('50,000.0');
  });
});
