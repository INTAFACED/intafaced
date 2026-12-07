// @vitest-environment happy-dom
// The desk's price chart draws the account's chart look: the crosshair, gridlines by direction and the zoom
// anchor reach the chart, and the price line, price label, name and the candle's parts reach the main series, in place,
// each time a setting changes. A recording stand-in takes the library's place.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../features/trade/vendor/lightweight-charts.standalone.production.js', () => ({}));
import { PriceChart } from './PriceChart';
import { ChartLookContext, DEFAULT_CHART_LOOK, chartColourToken, type ChartLook, type DeskChartMode } from '../../charts/chart-look';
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
const UP = 'rgb(4, 4, 4)';
const DOWN = 'rgb(5, 5, 5)';

interface Series {
  kind: unknown;
  applied: Record<string, unknown>[];
  lines: Record<string, unknown>[];
  /** The points last handed to the series. */
  data?: unknown;
}
let series: Series[];
let chartApplied: Record<string, unknown>[];
let chartMade: {
  layout?: { background?: unknown; fontSize?: unknown };
  rightPriceScale?: Record<string, unknown>;
  timeScale?: Record<string, unknown>;
} = {};
/** The handler the chart gave the library for its visible range, or null once it took it back. */
let rangeHandler: ((range: { from: number; to: number } | null) => void) | null = null;

function fakeSeries(kind: unknown): Series & Record<string, unknown> {
  const s: Series & Record<string, unknown> = {
    kind,
    applied: [],
    lines: [],
    setData: (data: unknown) => void (s.data = data),
    update: () => undefined,
    applyOptions: (o: Record<string, unknown>) => void s.applied.push(o),
    createPriceLine: (o: Record<string, unknown>) => (s.lines.push(o), o),
    removePriceLine: (o: Record<string, unknown>) => void s.lines.splice(s.lines.indexOf(o), 1),
    attachPrimitive: () => undefined,
  };
  series.push(s);
  return s;
}
const CANDLES = { candles: true };
const win: { LightweightCharts?: unknown } = window;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.spyOn(window, 'getComputedStyle').mockImplementation(inheritedStyle);
  TOKENS.forEach((token, i) => document.documentElement.style.setProperty(token, `rgb(${i}, ${i}, ${i})`));
  series = [];
  chartApplied = [];
  win.LightweightCharts = {
    createChart: (_host: unknown, options: typeof chartMade) => {
      chartMade = options;
      return {
        addSeries: (kind: unknown) => fakeSeries(kind),
        removeSeries: () => undefined,
        panes: () => [{ setStretchFactor: () => undefined }, { setStretchFactor: () => undefined }],
        subscribeCrosshairMove: () => undefined,
        unsubscribeCrosshairMove: () => undefined,
        applyOptions: (o: Record<string, unknown>) => void chartApplied.push(o),
        timeScale: () => ({
          fitContent: () => undefined,
          subscribeVisibleLogicalRangeChange: (handler: typeof rangeHandler) => void (rangeHandler = handler),
          unsubscribeVisibleLogicalRangeChange: (handler: typeof rangeHandler) =>
            void (rangeHandler === handler ? (rangeHandler = null) : undefined),
        }),
        remove: () => undefined,
      };
    },
    CandlestickSeries: CANDLES,
    LineSeries: { line: true },
    AreaSeries: { area: true },
    BarSeries: { bars: true },
    HistogramSeries: { columns: true },
    createSeriesMarkers: () => ({ setMarkers: () => undefined }),
  };
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.mocked(window.getComputedStyle).mockRestore();
  for (const token of TOKENS) document.documentElement.style.removeProperty(token);
  delete win.LightweightCharts;
});

const BAR: Candle = { t: 3_600_000, o: '58000', h: '60100', l: '57900', c: '60030', v: '1', filled: false };

async function draw(look: ChartLook, mode: DeskChartMode = 'candles') {
  await act(async () =>
    root.render(
      <ChartLookContext.Provider value={look}>
        <PriceChart
          candles={[BAR]}
          mode={mode}
          colourToken={chartColourToken({ ...look, mode })}
          interval="1h"
          resetKey="BTC-PERP:1h"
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
            change: 'Chg',
            volume: 'Vol',
            chart: 'TEST chart',
          }}
          symbol="BTC-PERP"
        />
      </ChartLookContext.Provider>,
    ),
  );
  await act(async () => {
    await vi.dynamicImportSettled();
  });
}
/** The main series: the one the look's options (its title among them) are applied to. */
const main = () => series.find((s) => s.applied.some((o) => 'title' in o))!;
const lastChart = () => chartApplied[chartApplied.length - 1]!;
const lastMain = () => main().applied[main().applied.length - 1]!;
const look = (patch: Partial<ChartLook>): ChartLook => ({ ...DEFAULT_CHART_LOOK, ...patch });
const OTHER_AMBER = { ...DEFAULT_CHART_LOOK.candleColours, other: { up: 'amber', down: 'down' } } as const;

describe('the desk chart draws the account’s chart look', () => {
  it('writes the bars in view on its host, as the Charts room does, so an interval switch keeping the right edge is read back (#13043)', async () => {
    await draw(DEFAULT_CHART_LOOK);
    const plot = host.querySelector('[data-testid="pc-host"]')!;
    expect(rangeHandler).not.toBeNull();
    act(() => rangeHandler!({ from: 12.5, to: 251 }));
    expect([plot.getAttribute('data-view-from'), plot.getAttribute('data-view-to')]).toEqual(['12.5', '251']);
    act(() => rangeHandler!(null));
    expect([plot.hasAttribute('data-view-from'), plot.hasAttribute('data-view-to')]).toEqual([false, false]);
    act(() => root.unmount());
    expect(rangeHandler).toBeNull();
    root = createRoot(host);
  });

  it.each([
    ['line', { lineColour: 'amber' }, { line: true }, { color: 'rgb(9, 9, 9)' }],
    ['area', { areaColour: 'cyan' }, { area: true }, { lineColor: 'rgb(11, 11, 11)', topColor: 'rgba(11, 11, 11, 0.4)' }],
    ['bars', {}, { bars: true }, { upColor: UP, downColor: DOWN }],
    ['bars', { barColour: 'pink' }, { bars: true }, { upColor: 'rgb(10, 10, 10)', downColor: 'rgb(10, 10, 10)' }],
    // "All other chart types" (C65): its up colour draws a line, an area and columns left in their own default,
    // and a colour picked for the type itself still wins.
    ['line', { candleColours: OTHER_AMBER }, { line: true }, { color: 'rgb(9, 9, 9)' }],
    ['area', { candleColours: OTHER_AMBER }, { area: true }, { lineColor: 'rgb(9, 9, 9)', topColor: 'rgba(9, 9, 9, 0.4)' }],
    ['columns', { candleColours: OTHER_AMBER }, { columns: true }, { color: 'rgb(9, 9, 9)' }],
    ['line', { candleColours: OTHER_AMBER, lineColour: 'pink' }, { line: true }, { color: 'rgb(10, 10, 10)' }],
  ] as const)('draws the %s type with %o', async (mode, patch, kind, colours) => {
    await draw(look(patch), mode);
    expect(main().kind).toEqual(kind);
    expect(lastMain()).toMatchObject(colours);
  });

  it('draws each column in the "All other chart types" pair, up or down by its own bar (C65)', async () => {
    await draw(look({ candleColours: OTHER_AMBER }), 'columns');
    // The TEST bar closed above its open, so it takes the up colour picked: amber.
    expect(main().data).toEqual([{ time: 3600, value: 60030, color: 'rgb(9, 9, 9)' }]);
  });

  it('its canvas takes the colour of the panel it sits in, and the page colour outside one (#12841)', async () => {
    await draw(DEFAULT_CHART_LOOK);
    expect(chartMade.layout?.background).toEqual({ type: 'solid', color: 'rgb(0, 0, 0)' });
    act(() => root.unmount());
    host.style.setProperty('--lt-ground', 'rgb(77, 77, 77)');
    root = createRoot(host);
    await draw(DEFAULT_CHART_LOOK);
    expect(chartMade.layout?.background).toEqual({ type: 'solid', color: 'rgb(77, 77, 77)' });
  });

  it('its axes carry 13px labels and no border line on either scale, as the redesign draws them (issue 12921)', async () => {
    await draw(DEFAULT_CHART_LOOK);
    expect(chartMade.layout?.fontSize).toBe(13);
    expect(chartMade.rightPriceScale?.borderVisible).toBe(false);
    expect(chartMade.timeScale?.borderVisible).toBe(false);
  });

  it('with the default look: a free crosshair, both gridlines, zoom at the pointer, the price line and label, candles with their border (#13058)', async () => {
    await draw(DEFAULT_CHART_LOOK);
    expect(lastChart()).toMatchObject({
      crosshair: { mode: 0 },
      grid: { vertLines: { visible: true }, horzLines: { visible: true } },
      timeScale: { visible: true, rightBarStaysOnScroll: false },
    });
    expect(lastMain()).toEqual({
      priceLineVisible: true,
      lastValueVisible: true,
      title: '',
      upColor: UP,
      downColor: DOWN,
      borderVisible: true,
      borderUpColor: UP,
      borderDownColor: DOWN,
      wickVisible: true,
      // The wicks' colours, set when the series is made (chart-style.ts), are now named here too: the same pair.
      wickUpColor: UP,
      wickDownColor: DOWN,
    });
  });

  it.each([
    // The library's own magnet (modes 1 and 3) also snaps to the moving averages, so it stays off.
    ['snap to the close, without the library magnet,', { snap: true, snapTo: 'close' }, { crosshair: { mode: 0 } }],
    ['snap to the nearest price, without the library magnet,', { snap: true, snapTo: 'ohlc' }, { crosshair: { mode: 0 } }],
    ['vertical gridlines only', { gridMode: 'vertical' }, { grid: { vertLines: { visible: true }, horzLines: { visible: false } } }],
    ['horizontal gridlines only', { gridMode: 'horizontal' }, { grid: { vertLines: { visible: false }, horzLines: { visible: true } } }],
    ['zoom to the right edge', { zoom: 'right' }, { timeScale: { visible: true, rightBarStaysOnScroll: true } }],
  ] as const)('%s reaches the chart in place', async (_name, patch, expected) => {
    await draw(DEFAULT_CHART_LOOK);
    const made = series.length;
    await draw(look(patch));
    expect(lastChart()).toMatchObject(expected);
    expect(series).toHaveLength(made);
  });

  it.each([
    ['no main markers', { mainMarkers: false }, { priceLineVisible: false, lastValueVisible: false, title: '' }],
    ['no price line', { mainPriceLine: false }, { priceLineVisible: false, lastValueVisible: true }],
    ['no price label', { mainPriceLabel: false }, { priceLineVisible: true, lastValueVisible: false }],
    ['the name beside the label', { mainName: true }, { title: 'BTC-PERP' }],
    ['no candle body', { candleBody: false }, { upColor: 'transparent', downColor: 'transparent' }],
    ['no candle border', { candleBorder: false }, { borderVisible: false, borderUpColor: UP, borderDownColor: DOWN }],
    ['no wicks', { candleWick: false }, { wickVisible: false }],
  ] as const)('%s reaches the main series in place', async (_name, patch, expected) => {
    await draw(DEFAULT_CHART_LOOK);
    const made = series.length;
    await draw(look(patch));
    expect(lastMain()).toMatchObject(expected);
    expect(series).toHaveLength(made);
  });

  // intafaced issue 13043: the desk draws the Charts room's last two types, so a chart saved in either keeps its type there.
  it('draws Heikin Ashi as candles worked from the bars, with the candle look the person set', async () => {
    await draw(look({ candleBody: false }), 'heikin-ashi');
    expect(main().kind).toEqual(CANDLES);
    // One TEST bar: its Heikin Ashi close is the mean of its four prices, (58000 + 60100 + 57900 + 60030) / 4; its open the mean of its own open and close.
    expect(main().data).toEqual([{ time: 3600, open: 59015, high: 60100, low: 57900, close: 59007.5 }]);
    expect(lastMain()).toMatchObject({ upColor: 'transparent', downColor: 'transparent', borderUpColor: UP, borderDownColor: DOWN });
  });

  it('draws columns at each close, in the up colour for a bar that closed above its open', async () => {
    await draw(DEFAULT_CHART_LOOK, 'columns');
    expect(main().kind).toEqual({ columns: true });
    expect(main().data).toEqual([{ time: 3600, value: 60030, color: UP }]);
  });

  it('a line chart leaves the library magnet off too, and gives no candle parts', async () => {
    await draw(look({ snap: true, snapTo: 'high', candleBody: false }), 'line');
    expect(lastChart()).toMatchObject({ crosshair: { mode: 0 } });
    expect(main().kind).not.toBe(CANDLES);
    expect(lastMain()).not.toHaveProperty('upColor');
  });
});
