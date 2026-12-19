// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../vendor/lightweight-charts.standalone.production.js', () => ({}));
import { PriceChart } from './PriceChart';
import type { Candle } from '../../../../data/types';
import { savePreferences } from '../../../../shared/preferences';
import { inheritedStyle } from '../../../../shared/inherited-style.fixtures';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const here = dirname(fileURLToPath(import.meta.url));
const SHEETS = [
  '../../../../../../../packages/ui/src/theme/tokens.css',
  '../../../../../../../packages/ui/src/lit/lit.css',
  '../../../../app/volt.css',
  '../../../../app/market-pair.css',
  '../perps/desk-settings.css',
].map((path) => readFileSync(join(here, path), 'utf8'));

interface CandleOptions {
  upColor?: string;
  downColor?: string;
  wickUpColor?: string;
  wickDownColor?: string;
}
const CANDLES = { kind: 'candles' };
const anything: unknown = new Proxy(() => anything, { get: (_t, key) => (key === 'then' ? undefined : anything), apply: () => anything });
const candleOptions: CandleOptions[] = [];
interface ChartColours {
  grid: { vertLines: { color: string }; horzLines: { color: string } };
}
let chartOptions: ChartColours | null = null;
let volumeColours: string[] = [];
const VOLUME = { kind: 'volume' };
const volumeSeries = {
  update: () => undefined,
  applyOptions: () => undefined,
  setData: (bars: Array<{ color: string }>) => void (volumeColours = bars.map((bar) => bar.color)),
};
const chartApi = new Proxy(
  {},
  {
    get: (_t, key) =>
      key === 'addSeries'
        ? (definition: unknown, options: CandleOptions) => {
            if (definition === CANDLES) candleOptions.push(options);
            return definition === VOLUME ? volumeSeries : anything;
          }
        : key === 'then'
          ? undefined
          : anything,
  },
);
const win: { LightweightCharts?: unknown } = window;

let styles: HTMLStyleElement[] = [];
let mountPoint: HTMLDivElement;
let root: Root | null = null;
beforeAll(() => {
  vi.spyOn(window, 'getComputedStyle').mockImplementation(inheritedStyle);
  styles = SHEETS.map((text) => {
    const style = document.createElement('style');
    style.textContent = text;
    document.head.append(style);
    return style;
  });
});
afterAll(() => {
  for (const style of styles) style.remove();
  vi.restoreAllMocks();
});
beforeEach(() => {
  candleOptions.length = 0;
  document.documentElement.setAttribute('data-look', 'lit');
  document.documentElement.setAttribute('data-product', 'desk');
  win.LightweightCharts = {
    createChart: (_host: HTMLElement, options: ChartColours) => {
      chartOptions = options;
      return chartApi;
    },
    CandlestickSeries: CANDLES,
    LineSeries: {},
    HistogramSeries: VOLUME,
    createSeriesMarkers: () => anything,
  };
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  mountPoint.remove();
  document.documentElement.removeAttribute('data-look');
  document.documentElement.removeAttribute('data-product');
  document.documentElement.removeAttribute('data-up-color');
  delete win.LightweightCharts;
  savePreferences({ accessibleColours: false });
});

async function drawnCandles(palette: string | null, candles: readonly Candle[] = []): Promise<CandleOptions> {
  mountPoint = document.createElement('div');
  if (palette) mountPoint.setAttribute('data-palette', palette);
  document.body.append(mountPoint);
  root = createRoot(mountPoint);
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
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  expect(candleOptions, 'one candle series drawn').toHaveLength(1);
  return candleOptions[0]!;
}

const lower = (o: CandleOptions) => ({
  up: o.upColor?.toLowerCase(),
  down: o.downColor?.toLowerCase(),
  wickUp: o.wickUpColor?.toLowerCase(),
  wickDown: o.wickDownColor?.toLowerCase(),
});

describe('the trade chart draws the colours of the box it is in (intafaced issue 11370)', () => {
  it('accessible colours turned on redraw the open chart: candles and volume bars, no reload (#12737)', async () => {
    const bar = { h: '3', l: '1', v: '1', filled: false };
    const candles: Candle[] = [
      { ...bar, t: 3_600_000, o: '1', c: '2' },
      { ...bar, t: 7_200_000, o: '2', c: '1' },
    ];
    expect(lower(await drawnCandles('lime-a', candles)).down).toBe('#ff6363');
    const before = volumeColours;
    mountPoint.className = 'pd';
    mountPoint.dataset.accessibleColours = 'on';
    await act(async () => void savePreferences({ accessibleColours: true }));
    const violet = getComputedStyle(mountPoint).getPropertyValue('--lit-link-2').trim().toLowerCase();
    expect(violet).toMatch(/^#/);
    expect(lower(candleOptions.at(-1)!)).toEqual({ up: '#59d499', down: violet, wickUp: '#59d499', wickDown: violet });
    expect(volumeColours).toHaveLength(2);
    expect(volumeColours[0]).toContain('#59d499');
    expect(volumeColours[1]!.toLowerCase()).toContain(violet);
    expect(volumeColours).not.toEqual(before);
  });

  // Catches: gridlines so close to the chart's ground that turning Gridlines off changes nothing a person sees; a palette swap passes types and lint
  it('draws gridlines a person can tell from the chart behind them', async () => {
    await drawnCandles('lime-a');
    const opaque = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.trim().slice(at, at + 2), 16));
    const channels = (colour: string) => {
      const [r = 0, g = 0, b = 0, alpha = 1] = (/^rgba?\(/.test(colour) ? (colour.match(/[\d.]+/g) ?? []) : opaque(colour)).map(Number);
      return [r, g, b].map((channel, i) => channel * alpha + ground[i]! * (1 - alpha));
    };
    const { vertLines, horzLines } = chartOptions!.grid;
    const panel = getComputedStyle(mountPoint).getPropertyValue('--lit-solid-bg');
    const ground = opaque(panel);
    for (const { color } of [vertLines, horzLines]) {
      const apart = channels(color).reduce((sum, channel, i) => sum + Math.abs(channel - ground[i]!), 0);
      expect(apart, `${color} on ${panel}`).toBeGreaterThan(48);
    }
  });
});
