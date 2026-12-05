// @vitest-environment happy-dom
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { ChartSeries } from './chart-host';
import { tagHeight, tickClearance, ticksUnderTags } from './tick-clearance';

// On the venue desks' chart, the price scale's tick labels 59,000.0 and 61,000.0 sat half under the last-price
// tag and an order line's tag. A tick label is never drawn under a price tag.

describe('which tick labels a tag covers', () => {
  // At 13px type a tag is 13 + 2 × 2.5/12 × 13 tall; a tick label reaches half its type from its row.
  const reach = tagHeight(13) / 2 + 13 / 2;

  it('covers a tick label whose row is within half a tag and half a line of a tag', () => {
    expect(ticksUnderTags([100 - reach + 0.5, 100, 100 + reach - 0.5], [100], 13)).toEqual([true, true, true]);
  });

  it('leaves a tick label clear of every tag, and one off the scale, as it is', () => {
    expect(ticksUnderTags([100 - reach - 0.5, 100 + reach + 0.5, null], [100], 13)).toEqual([false, false, false]);
    expect(ticksUnderTags([10, 50], [], 13)).toEqual([false, false]);
  });
});

// The real chart library, not a stand-in: the labels below are the ones it asked for and drew. TEST bars, not published figures.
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
/** Every text the library writes on a canvas. */
let written: string[] = [];
beforeAll(async () => {
  // The test DOM has no canvas to draw on: each text written is kept, and every other drawing call goes nowhere.
  const nowhere: Record<string, unknown> = {
    measureText: () => ({ width: 10, actualBoundingBoxAscent: 5, actualBoundingBoxDescent: 5 }),
    fillText: (text: string) => void written.push(text),
  };
  HTMLCanvasElement.prototype.getContext = function () {
    return new Proxy(nowhere, { get: (t, k: string) => (k in t ? t[k] : () => undefined), set: () => true });
  } as never;
  await import('../../features/trade/vendor/lightweight-charts.standalone.production.js');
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
/** The main series' own price format: one decimal, as a market with a 0.1 tick. */
const FORMAT = (price: number) => price.toFixed(1);
const frames = async (n = 4) => {
  for (let i = 0; i < n; i += 1) await new Promise((done) => requestAnimationFrame(() => done(null)));
};

/** A chart drawing TEST candles from 57,000 up to a last price of 58,800.0, on a tick, with the clearance in place, and every tick label it drew. */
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
    // Written again through the recording, so what the chart draws after a rewrite is read too.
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
      // The last bar closes back at 58,800.0, which is one of the scale's ticks.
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
    // The volume scale writes its own short figures (4K), never the price format's (4000.0).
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
    // 58,800.0 is a tick and the last price: its label is under the last-price tag.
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
    // A tick far from the last price, so only the order line can cover it.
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
