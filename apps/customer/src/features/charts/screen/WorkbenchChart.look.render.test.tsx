// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../trade/vendor/lightweight-charts.standalone.production.js', () => ({}));
import { WorkbenchChart } from './WorkbenchChart';
import { ChartLookContext, DEFAULT_CHART_LOOK, type ChartLook } from './chart-look';
import type { ChartStyle } from './chart-style';
import { inheritedStyle } from '../../../shared/inherited-style.fixtures';
import type { Candle } from '../../../data/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TOKENS = ['--lit-page', '--lit-text-2', '--lit-line', '--lit-line-strong', '--market-up', '--market-down', '--lit-text-1'];

interface Series {
  kind: unknown;
  applied: Record<string, unknown>[];
  lines: Array<{ price: number; title: string }>;
}
let series: Series[];
let chartApplied: Record<string, unknown>[];
let crosshairMoves: Array<(param: unknown) => void>;
let setCrosshair: ReturnType<typeof vi.fn>;
let ranges: Array<{ from: number; to: number }>;
let rangeMoves: Array<(range: { from: number; to: number }) => void>;

function fakeSeries(kind: unknown): Series & Record<string, unknown> {
  let data: unknown[] = [];
  const s: Series & Record<string, unknown> = {
    kind,
    applied: [],
    lines: [],
    setData: (d: unknown[]) => void (data = d),
    update: () => undefined,
    data: () => data,
    dataByIndex: (i: number) => data[i],
    options: () => ({}),
    seriesType: () => 'Candlestick',
    priceToCoordinate: (price: number) => 100_000 - price,
    applyOptions: (o: Record<string, unknown>) => void s.applied.push(o),
    createPriceLine: (o: { price: number; title: string }) => (s.lines.push(o), o),
    removePriceLine: (o: { price: number; title: string }) => void s.lines.splice(s.lines.indexOf(o), 1),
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
  crosshairMoves = [];
  setCrosshair = vi.fn();
  ranges = [];
  rangeMoves = [];
  const timeScale = {
    fitContent: () => undefined,
    subscribeVisibleLogicalRangeChange: (f: (range: { from: number; to: number }) => void) => void rangeMoves.push(f),
    unsubscribeVisibleLogicalRangeChange: () => undefined,
    getVisibleLogicalRange: () => null,
    setVisibleLogicalRange: (range: { from: number; to: number }) => void ranges.push(range),
    timeToIndex: (time: number) => 99 + time / 3600,
  };
  win.LightweightCharts = {
    createChart: () => ({
      addSeries: (kind: unknown) => fakeSeries(kind),
      removeSeries: () => undefined,
      subscribeCrosshairMove: (f: (param: unknown) => void) => void crosshairMoves.push(f),
      unsubscribeCrosshairMove: (f: (param: unknown) => void) => void crosshairMoves.splice(crosshairMoves.indexOf(f), 1),
      setCrosshairPosition: setCrosshair,
      applyOptions: (o: Record<string, unknown>) => void chartApplied.push(o),
      options: () => ({}),
      timeScale: () => timeScale,
      remove: () => undefined,
    }),
    CandlestickSeries: CANDLES,
    BarSeries: {},
    LineSeries: {},
    AreaSeries: {},
    HistogramSeries: {},
    BaselineSeries: {},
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

const BARS: Candle[] = [
  { t: 3_600_000, o: '58000', h: '60100', l: '57900', c: '60030', v: '1', filled: false },
  { t: 7_200_000, o: '60030', h: '60250.5', l: '59800', c: '60200', v: '1', filled: false },
];

async function draw(look: ChartLook, style: ChartStyle = 'candles', more: Partial<Parameters<typeof WorkbenchChart>[0]> = {}) {
  await act(async () =>
    root.render(
      <ChartLookContext.Provider value={look}>
        <WorkbenchChart
          candles={BARS}
          style={style}
          scheme="standard"
          resetKey="BTC-USDC:1h"
          symbol="BTC-USDC"
          tickSize="0.01"
          timeZone="UTC"
          labels={{ open: 'O', high: 'H', low: 'L', close: 'C', change: 'Chg', chart: 'TEST chart', keys: 'keys' }}
          {...more}
        />
      </ChartLookContext.Provider>,
    ),
  );
  await act(async () => {
    await vi.dynamicImportSettled();
  });
}
const main = () => series[series.length - 1]!;
const lastChart = () => chartApplied[chartApplied.length - 1]!;
const lastMain = () => main().applied[main().applied.length - 1]!;
const look = (patch: Partial<ChartLook>): ChartLook => ({ ...DEFAULT_CHART_LOOK, ...patch });

describe('the full chart draws the account’s chart look', () => {
  it.each([
    ['horizontal gridlines only', { gridMode: 'horizontal' }, { grid: { vertLines: { visible: false }, horzLines: { visible: true } } }],
    ['zoom to the right edge', { zoom: 'right' }, { timeScale: { rightBarStaysOnScroll: true } }],
  ] as const)('%s reaches the chart', async (_name, patch, expected) => {
    await draw(look(patch));
    expect(lastChart()).toMatchObject(expected);
  });

  it.each([
    ['the name beside the label, no price line', { mainName: true, mainPriceLine: false }, { title: 'BTC-USDC', priceLineVisible: false }],
    ['no candle body, with its border', { candleBody: false, candleBorder: true }, { upColor: 'transparent', borderVisible: true }],
    ['no wicks', { candleWick: false }, { wickVisible: false }],
  ] as const)('%s reaches the main series', async (_name, patch, expected) => {
    await draw(look(patch));
    expect(lastMain()).toMatchObject(expected);
  });

  it('a line style takes the markers but no candle parts', async () => {
    await draw(look({ mainPriceLabel: false, candleBody: false }), 'line');
    expect(lastMain()).toMatchObject({ lastValueVisible: false });
    expect(lastMain()).not.toHaveProperty('upColor');
  });

  it('high and low draw two labelled lines at the highest high and lowest low', async () => {
    await draw(look({ highLow: true }));
    expect(main().lines.map((line) => [line.price, line.title])).toEqual([
      [60250.5, 'H'],
      [57900, 'L'],
    ]);
    await draw(DEFAULT_CHART_LOOK);
    expect(main().lines).toEqual([]);
  });

  it.each([
    ['open', 58000],
    ['high', 60100],
    ['low', 57900],
    ['close', 60030],
    ['ohlc', 60030],
  ] as const)(
    'snapping to the %s sets the crosshair on the candle, never on a moving average nearer the pointer',
    async (snapTo, price) => {
      await draw(look({ snap: true, snapTo }));
      expect(lastChart()).toMatchObject({ crosshair: { mode: 0 } });
      const bar = { open: 58000, high: 60100, low: 57900, close: 60030 };
      const average = { value: 59500 };
      const over = (paneIndex: number) => ({
        time: 3600,
        point: { x: 10, y: 100_000 - 59_500 },
        paneIndex,
        seriesData: new Map<unknown, unknown>([
          [{}, average],
          [main(), bar],
        ]),
      });
      for (const move of crosshairMoves) move(over(0));
      expect(setCrosshair.mock.calls).toEqual([[price, 3600, main()]]);
      setCrosshair.mockClear();
      for (const move of crosshairMoves) move(over(1));
      expect(setCrosshair, 'over the volume or an indicator pane it stays free').not.toHaveBeenCalled();
      await draw(DEFAULT_CHART_LOOK);
      for (const move of crosshairMoves) move(over(0));
      expect(setCrosshair).not.toHaveBeenCalled();
    },
  );

  it('a line style snaps to its value', async () => {
    await draw(look({ snap: true, snapTo: 'high' }), 'line');
    for (const move of crosshairMoves) move({ time: 3600, seriesData: new Map([[main(), { value: 60030 }]]) });
    expect(setCrosshair.mock.calls).toEqual([[60030, 3600, main()]]);
  });
});

describe('with a comparison whose history is longer than the main market’s (#13381)', () => {
  it('Go to date centres the main market’s bar', async () => {
    await draw(DEFAULT_CHART_LOOK);
    await draw(DEFAULT_CHART_LOOK, 'candles', { focus: { index: 1, nonce: 1 } });
    expect(ranges).toEqual([{ from: 101 - 60, to: 101 + 60 }]);
  });

  it('older bars are asked for as the main market’s first bar comes into view', async () => {
    const onReachStart = vi.fn();
    await draw(DEFAULT_CHART_LOOK, 'candles', { onReachStart });
    host.querySelector('[data-testid="wc-host"]')!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    for (const move of rangeMoves) move({ from: 110, to: 200 });
    expect(onReachStart).not.toHaveBeenCalled();
    for (const move of rangeMoves) move({ from: 104, to: 194 });
    expect(onReachStart).toHaveBeenCalledOnce();
  });
});

describe('a replay framed on its whole trade (#15228)', () => {
  const bar = (hour: number): Candle => ({ t: hour * 3_600_000, o: '1', h: '2', l: '1', c: '2', v: '1', filled: false });
  const bars = (n: number) => Array.from({ length: n }, (_, i) => bar(i + 1));

  it('keeps every planned bar in view as the bars arrive, not only the newest two', async () => {
    // Catches: the replay fitting once at its first two bars and then following the newest bar, so the entry scrolls out of view; only the chart's view range shows it, no type does.
    await draw(DEFAULT_CHART_LOOK, 'candles', { candles: bars(2), frame: 13 });
    await draw(DEFAULT_CHART_LOOK, 'candles', { candles: bars(11), frame: 13 });
    expect(ranges.at(-1)).toEqual({ from: 99.5, to: 112.5 });
    expect(ranges).toHaveLength(2);
  });

  it('leaves the view alone once the person moves the chart', async () => {
    // Catches: the replay's framing snapping back over a person's own drag or zoom on every new bar; nothing but the drawn range shows it.
    await draw(DEFAULT_CHART_LOOK, 'candles', { candles: bars(2), frame: 13 });
    host.querySelector('[data-testid="wc-host"]')!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    await draw(DEFAULT_CHART_LOOK, 'candles', { candles: bars(3), frame: 13 });
    expect(ranges).toHaveLength(1);
  });
});
