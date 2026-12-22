// @vitest-environment happy-dom
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { ChartSeries } from './chart-host';
import { stackLabels } from './label-stack';
import { tagHeight, tickClearance, ticksUnderTags } from './tick-clearance';

describe('which tick labels a tag covers', () => {
  const reach = tagHeight(13) / 2 + 13 / 2;

  it('covers a tick label whose row is within half a tag and half a line of a tag', () => {
    expect(ticksUnderTags([100 - reach + 0.5, 100, 100 + reach - 0.5], [100], 13)).toEqual([true, true, true]);
  });

  it('leaves a tick label clear of every tag, and one off the scale, as it is', () => {
    expect(ticksUnderTags([100 - reach - 0.5, 100 + reach + 0.5, null], [100], 13)).toEqual([false, false, false]);
    expect(ticksUnderTags([10, 50], [], 13)).toEqual([false, false]);
  });
});

interface Lib {
  createChart(
    element: HTMLElement,
    options: Record<string, unknown>,
  ): {
    addSeries(definition: unknown, options?: Record<string, unknown>, pane?: number): ChartSeries;
    applyOptions(options: Record<string, unknown>): void;
    remove(): void;
  };
  CandlestickSeries: unknown;
  LineSeries: unknown;
  HistogramSeries: unknown;
}

let lib: Lib;
let element: HTMLDivElement | null = null;
let remove: (() => void) | null = null;
let written: string[] = [];
const rowOf = new Map<string, number>();
beforeAll(async () => {
  const nowhere: Record<string, unknown> = {
    measureText: () => ({ width: 10, actualBoundingBoxAscent: 5, actualBoundingBoxDescent: 5 }),
    fillText: (text: string, _x: number, y: number) => {
      written.push(text);
      rowOf.set(text, y);
    },
  };
  HTMLCanvasElement.prototype.getContext = function () {
    return new Proxy(nowhere, { get: (t, k: string) => (k in t ? t[k] : () => undefined), set: () => true });
  } as never;
  await (await import('../../trade')).loadChartLibrary();
  lib = (globalThis as { LightweightCharts?: Lib }).LightweightCharts!;
});
afterEach(() => {
  remove?.();
  remove = null;
  element?.remove();
});

const hex = (colour: string) => {
  const n = parseInt(/^#([0-9a-f]{6})$/i.exec(colour)?.[1] ?? '000000', 16);
  return [n >> 16, (n >> 8) & 255, n & 255, 1];
};
const FORMAT = (price: number) => price.toFixed(1);
const frames = async (n = 4) => {
  for (let i = 0; i < n; i += 1) await new Promise((done) => requestAnimationFrame(() => done(null)));
};

async function deskChart() {
  element = document.createElement('div');
  document.body.append(element);
  let series: ReturnType<ReturnType<Lib['createChart']>['addSeries']> | null = null;
  let drawn: { prices: number[]; labels: string[] } = { prices: [], labels: [] };
  const format = { type: 'custom', formatter: FORMAT, minMove: 0.1 };
  const { formatter, primitive } = tickClearance(
    () => series,
    13,
    FORMAT,
    () => series?.applyOptions({ priceFormat: { ...format, tickmarksFormatter: recording } }),
  );
  const recording = (prices: number[]) => {
    const labels = formatter(prices);
    drawn = { prices: [...prices], labels };
    return labels;
  };
  const chart = lib.createChart(element, {
    width: 800,
    height: 400,
    layout: { colorParsers: [hex], fontSize: 13 },
  });
  remove = () => chart.remove();
  series = chart.addSeries(lib.CandlestickSeries, { priceFormat: { ...format, tickmarksFormatter: recording } });
  series.attachPrimitive(primitive);
  const start = 1_700_000_000;
  series.setData(
    Array.from({ length: 41 }, (_, i) => {
      const close = i === 40 ? 58_800 : 57_000 + i * 50;
      return { time: start + i * 60, open: close - 20, high: close + 30, low: close - 30, close };
    }),
  );
  await frames();
  return { chart, series: series!, read: () => drawn, start };
}

describe('the price scale on the real chart', () => {
  it('keeps drawing while an indicator line and a volume pane are added, and the volume scale keeps its own labels', async () => {
    const { chart, series, read, start } = await deskChart();
    const points = Array.from({ length: 41 }, (_, i) => ({ time: start + i * 60, value: 57_500 + i * 10 }));
    const volumes = Array.from({ length: 41 }, (_, i) => ({ time: start + i * 60, value: 1_000 + i * 100 }));
    expect(() => chart.addSeries(lib.LineSeries, { lastValueVisible: true }).setData(points)).not.toThrow();
    expect(() => chart.addSeries(lib.HistogramSeries, { priceFormat: { type: 'volume' } }, 1).setData(volumes)).not.toThrow();
    written = [];
    await frames();
    expect(written.filter((text) => /^\d+K$/.test(text)).length).toBeGreaterThan(0);
    expect(written.filter((text) => /^[1-5]\d{3}\.0$/.test(text))).toEqual([]);
    const { prices, labels } = read();
    expect(prices.length).toBeGreaterThan(1);
    const own = prices.map(FORMAT);
    const lastRow = series.priceToCoordinate(58_800)!;
    labels.forEach((label, i) => {
      const covered = Math.abs(series.priceToCoordinate(prices[i]!)! - lastRow) < tagHeight(13) / 2 + 13 / 2;
      expect(label).toBe(covered ? '' : own[i]);
    });
  });

  it('draws every tick label but the ones a tag covers, each in the series own format', async () => {
    const { series, read } = await deskChart();
    const { prices, labels } = read();
    expect(prices.length).toBeGreaterThan(3);
    const own = prices.map(FORMAT);
    const lastRow = series.priceToCoordinate(58_800)!;
    expect(labels[prices.indexOf(58_800)]).toBe('');
    labels.forEach((label, i) => {
      const covered = Math.abs(series.priceToCoordinate(prices[i]!)! - lastRow) < tagHeight(13) / 2 + 13 / 2;
      expect(label).toBe(covered ? '' : own[i]);
    });
  });

  it('blanks a tick label once an order line is drawn on it, and draws it again once the line goes', async () => {
    const { series, read } = await deskChart();
    const before = read();
    const lastRow = series.priceToCoordinate(58_800)!;
    const index = before.prices.findIndex((price) => Math.abs(series.priceToCoordinate(price)! - lastRow) > 60);
    const price = before.prices[index]!;
    expect(before.labels[index]).toBe(FORMAT(price));

    const line = series.createPriceLine({ price: price + 1, axisLabelVisible: true, title: 'Sell 0.05' });
    await frames();
    const covered = read();
    expect(covered.labels[covered.prices.indexOf(price)]).toBe('');

    series.removePriceLine(line);
    await frames();
    const after = read();
    expect(after.labels[after.prices.indexOf(price)]).toBe(FORMAT(price));
  });
});

const FONT = 13;
const TAG = tagHeight(FONT);

async function drawnOnTheScale(rowsIn: (height: number) => number[]): Promise<{ rows: number[]; drawn: number[]; height: number }> {
  element = document.createElement('div');
  document.body.append(element);
  const chart = lib.createChart(element, { width: 800, height: 280, layout: { colorParsers: [hex], fontSize: FONT } });
  remove = () => chart.remove();
  const series = chart.addSeries(lib.CandlestickSeries, { lastValueVisible: false });
  series.setData([{ time: 1_700_000_000, open: 1, high: 2, low: 0.5, close: 1.5 }]);
  const height = series.getPane().getHeight();
  const wanted = rowsIn(height);
  const top = 1.5 + wanted[0]! / height;
  series.priceScale().applyOptions!({ scaleMargins: { top: 0, bottom: 0 } });
  series.applyOptions({ autoscaleInfoProvider: () => ({ priceRange: { minValue: top - 1, maxValue: top } }) });
  await frames();
  const last = series.priceToCoordinate(1.5)!;
  const rows = wanted.map((row) => row - wanted[0]! + last);
  const views = rows.map((row, n) => ({
    coordinate: () => row,
    text: () => `L${n}`,
    textColor: () => '#ffffff',
    backColor: () => '#000000',
    visible: () => true,
    tickVisible: () => false,
  }));
  rowOf.clear();
  series.attachPrimitive({ priceAxisViews: () => views, attached: (on: { requestUpdate(): void }) => on.requestUpdate() } as never);
  await frames();
  return { rows, drawn: rows.map((_, n) => rowOf.get(`L${n}`) ?? Number.NaN), height };
}

function copied(rows: readonly number[], height: number): number[] {
  const labels = rows.map((at) => ({ at, y: 0 }));
  stackLabels(labels, { height, labelHeight: TAG, centre: rows[0]! });
  return labels.map((label) => label.y);
}

const byHeight = (rows: readonly number[], drawn: readonly number[]) =>
  drawn.map((y, n) => ({ y, at: rows[n]!, n })).sort((a, b) => a.at - b.at || a.y - b.y);

function readable(rows: readonly number[], drawn: readonly number[], height: number) {
  const order = byHeight(rows, drawn);
  const gaps = order.slice(1).map((label, i) => label.y - order[i]!.y);
  expect(Math.min(...gaps)).toBeGreaterThanOrEqual(TAG - 1.01);
  expect(order[0]!.y).toBeGreaterThanOrEqual(TAG / 2 - 1.01);
  expect(order.at(-1)!.y).toBeLessThanOrEqual(height - TAG / 2 + 1.01);
}

const CASES: Array<[string, (height: number) => number[]]> = [
  ['an entry above the last price and a buy at the foot', (h) => [h - 29, h - 28.99, h - 56, h - 8]],
  ['a short’s entry below the last price and a sell at the top', () => [29, 29.01, 56, 8]],
  ['a long with its stop, target and three buys close under the price', (h) => [h - 60, h - 59.99, h - 74, h - 48, h - 44, h - 40, h - 12]],
  [
    'six orders within a few pixels of the price',
    (h) => [h / 2, h / 2 + 0.01, h / 2 - 3, h / 2 - 2, h / 2 - 1, h / 2 + 1, h / 2 + 2, h / 2 + 3],
  ],
  ['orders spread with room to spare', (h) => [h / 2, 40, 90, h - 40]],
];

describe('labels close together on the price scale', () => {
  for (const [name, rowsIn] of CASES) {
    // Catches: an order's label drawn over the last price, or the countdown placed by a rule that no longer matches the chart library's, when several prices sit close; the library is untyped and minified, and only drawing it shows where labels land.
    it(`${name}: none covers another, in the chart and in our copy of its rule`, async () => {
      const { rows, drawn, height } = await drawnOnTheScale(rowsIn);
      readable(rows, drawn, height);
      readable(rows, copied(rows, height), height);
      copied(rows, height).forEach((y, n) => expect(Math.abs(y - drawn[n]!)).toBeLessThanOrEqual(1.5));
    });
  }
});
