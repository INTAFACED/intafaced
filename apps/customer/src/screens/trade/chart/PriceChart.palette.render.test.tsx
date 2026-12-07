// @vitest-environment happy-dom
// A chart reads its colours from its own box, not the page root (intafaced issue 11370): inside the new perp desk's
// palette (data-palette='lime-a') the candles are Lime A's up and down, as on the page itself since issue 12740, and the
// red-for-up preference still swaps the pair inside it; accessible colours re-value the loss on the box alone, which is
// what tells the box from the root. The page's real sheets are loaded, so the values come from them,
// and custom properties inherit as in a browser (inheritedStyle).
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { limeA, lit } from '@intafaced/ui/lit';

// The vendored library sets window.LightweightCharts when it loads; here a recording stand-in is set instead.
vi.mock('../../../features/trade/vendor/lightweight-charts.standalone.production.js', () => ({}));
import { PriceChart } from './PriceChart';
import type { Candle } from '../../../data/types';
import { savePreferences } from '../../../shared/preferences';
import { inheritedStyle } from '../../../shared/inherited-style.fixtures';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const here = dirname(fileURLToPath(import.meta.url));
const SHEETS = [
  '../../../../../../packages/ui/src/theme/tokens.css',
  '../../../../../../packages/ui/src/lit/lit.css',
  '../../../app/volt.css',
  '../../../app/market-pair.css',
  '../perps/desk-settings.css',
].map((path) => readFileSync(join(here, path), 'utf8'));

interface CandleOptions {
  upColor?: string;
  downColor?: string;
  wickUpColor?: string;
  wickDownColor?: string;
}
const CANDLES = { kind: 'candles' };
// Any method the chart calls on the stand-in returns another stand-in; addSeries records the candle series' options.
const anything: unknown = new Proxy(() => anything, { get: (_t, key) => (key === 'then' ? undefined : anything), apply: () => anything });
const candleOptions: CandleOptions[] = [];
/** The colours of the volume bars, as last drawn. */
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
  win.LightweightCharts = {
    createChart: () => chartApi,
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
  document.documentElement.removeAttribute('data-up-color');
  delete win.LightweightCharts;
  savePreferences({ accessibleColours: false });
});

/** Draws the trade price chart inside a box with `palette` (none: no palette) and returns the candle series' colours. */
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
  // The library's lazy load lands, deterministically, before the assertions.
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
  it("inside the perp desk's Lime A, its candles are #A6D94E up and #FF4D6A down", async () => {
    expect([limeA.up, limeA.down]).toEqual(['#A6D94E', '#FF4D6A']);
    expect(lower(await drawnCandles('lime-a'))).toEqual({ up: '#a6d94e', down: '#ff4d6a', wickUp: '#a6d94e', wickDown: '#ff4d6a' });
  });

  it("outside it, its candles are the page's up and down", async () => {
    const up = lit.up.toLowerCase();
    const down = lit.down.toLowerCase();
    expect(lower(await drawnCandles(null))).toEqual({ up, down, wickUp: up, wickDown: down });
  });

  it('inside Lime A, the red-for-up preference still swaps the pair', async () => {
    document.documentElement.setAttribute('data-up-color', 'red');
    expect(lower(await drawnCandles('lime-a'))).toEqual({ up: '#ff4d6a', down: '#a6d94e', wickUp: '#ff4d6a', wickDown: '#a6d94e' });
  });

  it('accessible colours turned on redraw the open chart: candles and volume bars, no reload (#12737)', async () => {
    const bar = { h: '3', l: '1', v: '1', filled: false };
    const candles: Candle[] = [
      { ...bar, t: 3_600_000, o: '1', c: '2' },
      { ...bar, t: 7_200_000, o: '2', c: '1' },
    ];
    expect(lower(await drawnCandles('lime-a', candles)).down).toBe('#ff4d6a');
    const before = volumeColours;
    // The desk's root marks itself in the same commit (perps/index.tsx); here the box is marked first.
    mountPoint.className = 'pd';
    mountPoint.dataset.accessibleColours = 'on';
    await act(async () => void savePreferences({ accessibleColours: true }));
    const violet = getComputedStyle(mountPoint).getPropertyValue('--lit-link-2').trim().toLowerCase();
    expect(violet).toMatch(/^#/);
    expect(lower(candleOptions.at(-1)!)).toEqual({ up: '#a6d94e', down: violet, wickUp: '#a6d94e', wickDown: violet });
    expect(volumeColours).toHaveLength(2);
    expect(volumeColours[0]).toContain('#a6d94e');
    expect(volumeColours[1]!.toLowerCase()).toContain(violet);
    expect(volumeColours).not.toEqual(before);
  });
});
