// @vitest-environment happy-dom
// The trade price chart draws only with the page's resolved colours: an empty colour token never reaches the chart
// library, which throws "Failed to parse color" from its own code, outside any caller.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The vendored library sets window.LightweightCharts when it loads; here a recording stand-in is set instead.
vi.mock('../../../features/trade/vendor/lightweight-charts.standalone.production.js', () => ({}));
import { PriceChart } from './PriceChart';
import { inheritedStyle } from '../../../shared/inherited-style.fixtures';
import type { Candle } from '../../../data/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TOKENS = [
  '--if-bg',
  '--if-fg-2',
  '--if-grid',
  '--if-line',
  '--if-up',
  '--if-down',
  '--if-vol-up',
  '--if-vol-down',
  '--if-lime',
  '--if-ma-1',
  '--if-ma-2',
  '--if-ma-3',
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

async function mount(candles: Candle[] = []) {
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
