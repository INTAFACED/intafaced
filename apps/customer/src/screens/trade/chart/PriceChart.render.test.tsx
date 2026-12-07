// @vitest-environment happy-dom
// The trade price chart draws only with the page's resolved colours: an empty colour token never reaches the chart
// library, which throws "Failed to parse color" from its own code, outside any caller.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The vendored library sets window.LightweightCharts when it loads; here a recording stand-in is set instead.
vi.mock('../../../features/trade/vendor/lightweight-charts.standalone.production.js', () => ({}));
import { PriceChart, type ChartView } from './PriceChart';
import { inheritedStyle } from '../../../shared/inherited-style.fixtures';
import type { Candle } from '../../../data/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TOKENS = [
  '--lit-page',
  '--lit-text-2',
  '--lit-line',
  '--lit-line-strong',
  '--market-up',
  '--market-down',
  '--market-vol-up',
  '--market-vol-down',
  '--lit-text-1',
  '--lit-study-1',
  '--lit-study-2',
  '--lit-study-3',
];
interface Options {
  layout: { background: { color: string }; textColor: string };
}
// Any method the chart calls on the stand-in returns another stand-in, so the test asserts only what reaches createChart.
const anything: unknown = new Proxy(() => anything, { get: (_t, key) => (key === 'then' ? undefined : anything), apply: () => anything });
const win: { LightweightCharts?: unknown } = window;
const createChart = vi.fn((_host: HTMLElement, _options: Options) => anything);

let host: HTMLDivElement;
let root: Root | null = null;
// The chart reads its tokens from its own box; the tokens are set on the root, which the box inherits, as in a browser.
beforeEach(() => {
  vi.spyOn(window, 'getComputedStyle').mockImplementation(inheritedStyle);
  createChart.mockClear();
  win.LightweightCharts = {
    createChart,
    CandlestickSeries: {},
    LineSeries: {},
    HistogramSeries: {},
    createSeriesMarkers: () => anything,
  };
  host = document.createElement('div');
  document.body.append(host);
});
afterEach(() => {
  vi.mocked(window.getComputedStyle).mockRestore();
  act(() => root?.unmount());
  root = null;
  host.remove();
  for (const token of TOKENS) document.documentElement.style.removeProperty(token);
  delete win.LightweightCharts;
});

async function mount(candles: Candle[] = [], view?: ChartView, keys?: string) {
  root = createRoot(host);
  const mounted = root;
  await act(async () =>
    mounted.render(
      <PriceChart
        candles={candles}
        mode="candles"
        interval="1h"
        resetKey="BTC-USDT:1h"
        tickSize="0.01"
        orderLines={[]}
        fills={[]}
        timeZone="UTC"
        labels={{
          buy: 'Buy',
          sell: 'Sell',
          open: 'O',
          high: 'H',
          low: 'L',
          close: 'C',
          change: 'Change',
          volume: 'Vol',
          chart: 'TEST chart',
        }}
        view={view}
        keys={keys}
      />,
    ),
  );
  // The library's lazy load lands, deterministically, before the assertions.
  await act(async () => {
    await vi.dynamicImportSettled();
  });
}

describe('trade price chart colours', () => {
  it('creates no chart while its colour tokens read empty, so no empty colour reaches the library', async () => {
    await mount();
    expect(createChart).not.toHaveBeenCalled();
  });

  it('creates the chart with the resolved colours once the tokens have values', async () => {
    TOKENS.forEach((token, i) => document.documentElement.style.setProperty(token, `rgb(${i}, ${i}, ${i})`));
    await mount();
    expect(createChart).toHaveBeenCalledTimes(1);
    const options = createChart.mock.calls[0]![1];
    expect(options.layout.background.color).toBe('rgb(0, 0, 0)');
    expect(options.layout.textColor).toBe('rgb(1, 1, 1)');
  });
});

describe('trade price chart readout', () => {
  it("reads the candle's volume as a number beside its open, high, low and close (#12140)", async () => {
    await mount([{ t: 3_600_000, o: '58000', h: '60100', l: '57900', c: '60030', v: '12.75', filled: false }]);
    const legend = host.querySelector('[data-testid="pc-legend"]')!;
    expect([...legend.querySelectorAll('[data-testid="pc-ohlc"] b')].map((b) => b.textContent)).toEqual([
      '58,000.00',
      '60,100.00',
      '57,900.00',
      '60,030.00',
    ]);
    expect(legend.querySelector('[data-testid="pc-volume"]')?.textContent).toBe('Vol 12.75');
  });
});

describe('trade price chart settings (the perp desk’s, held with the account)', () => {
  const BAR: Candle = { t: 3_600_000, o: '58000', h: '60100', l: '57900', c: '60030', v: '12.75', filled: false };
  const ALL: ChartView = { showTime: true, showChange: true, priceScale: true, timeScale: true, logScale: false, gridLines: true };

  it('the readout drops its time or its change when the settings say so', async () => {
    await mount([BAR], { ...ALL, showTime: false, showChange: false });
    const legend = host.querySelector('[data-testid="pc-legend"]')!;
    expect(legend.textContent).not.toContain('1 Jan, 01:00');
    expect(legend.textContent).not.toContain('Change');
    expect(legend.querySelectorAll('[data-testid="pc-ohlc"]')).toHaveLength(4);
  });

  it('the readout shows both with no settings given, as before', async () => {
    await mount([BAR]);
    const legend = host.querySelector('[data-testid="pc-legend"]')!;
    expect(legend.firstElementChild?.textContent).toBe('1 Jan, 01:00');
    expect(legend.querySelector('.lt-signed')?.textContent).toBe('Change +2,030.00 (+3.50%)');
  });

  it('applies the scales and grid to the chart in place', async () => {
    TOKENS.forEach((token, i) => document.documentElement.style.setProperty(token, `rgb(${i}, ${i}, ${i})`));
    const applied = vi.fn();
    const chart: unknown = new Proxy(() => chart, {
      get: (_t, key) => (key === 'applyOptions' ? applied : key === 'then' ? undefined : anything),
    });
    createChart.mockImplementationOnce(() => chart);
    await mount([BAR], { ...ALL, priceScale: false, timeScale: false, logScale: true, gridLines: false });
    expect(applied).toHaveBeenLastCalledWith({
      crosshair: { mode: 0 },
      rightPriceScale: { visible: false, mode: 1 },
      timeScale: { visible: false, rightBarStaysOnScroll: false },
      grid: { vertLines: { visible: false }, horzLines: { visible: false } },
    });
  });
});

describe('trade price chart keys (J-charts-desk-01 #4: zoom and pan by keyboard on the perp desk)', () => {
  const BAR: Candle = { t: 3_600_000, o: '58000', h: '60100', l: '57900', c: '60030', v: '12.75', filled: false };

  it('with no keys given the plot takes no focus, as before', async () => {
    await mount([BAR]);
    const plot = host.querySelector<HTMLElement>('[data-testid="pc-host"]')!;
    expect(plot.getAttribute('role')).toBeNull();
    expect(plot.hasAttribute('tabindex')).toBe(false);
  });

  it('with keys given the plot is a named, described application: the arrows pan ten bars and + zooms at the right edge', async () => {
    TOKENS.forEach((token, i) => document.documentElement.style.setProperty(token, `rgb(${i}, ${i}, ${i})`));
    let range = { from: 100, to: 200 };
    const asked: { from: number; to: number }[] = [];
    const timeScale = new Proxy(
      {
        getVisibleLogicalRange: () => range,
        setVisibleLogicalRange: (next: { from: number; to: number }) => void asked.push((range = next)),
      },
      { get: (t, key) => (key in t ? t[key as keyof typeof t] : anything) },
    );
    const chart: unknown = new Proxy(() => chart, {
      get: (_t, key) => (key === 'then' ? undefined : key === 'timeScale' ? () => timeScale : anything),
    });
    createChart.mockImplementation(() => chart);
    try {
      await mount([BAR], undefined, 'TEST keys');
      const plot = host.querySelector<HTMLElement>('[data-testid="pc-host"]')!;
      expect([plot.getAttribute('role'), plot.tabIndex, plot.getAttribute('aria-label'), plot.getAttribute('aria-description')]).toEqual([
        'application',
        0,
        'TEST chart',
        'TEST keys',
      ]);
      const left = new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true });
      await act(async () => void plot.dispatchEvent(left));
      expect(left.defaultPrevented).toBe(true);
      await act(async () => void plot.dispatchEvent(new KeyboardEvent('keydown', { key: '+', bubbles: true })));
      expect(asked).toEqual([
        { from: 90, to: 190 },
        { from: 110, to: 190 },
      ]);
    } finally {
      createChart.mockImplementation(() => anything);
    }
  });
});
