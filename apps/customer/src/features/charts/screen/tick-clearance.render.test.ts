// @vitest-environment happy-dom
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { ChartSeries } from './chart-host';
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
beforeAll(async () => {
  const nowhere: Record<string, unknown> = {
    measureText: () => ({ width: 10, actualBoundingBoxAscent: 5, actualBoundingBoxDescent: 5 }),
    fillText: (text: string) => void written.push(text),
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

async function deskChart(pinned?: () => { above: number; below: number }) {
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
    pinned,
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

  // Catches: axis figures running on behind the levels pinned at the chart's edge, so a pinned stop reads as a price inside the drawn scale.
  it('ends where the pinned levels start: no label in the room they take at the top or the bottom', async () => {
    const { series, read } = await deskChart(() => ({ above: 120, below: 90 }));
    const { prices, labels } = read();
    const rows = prices.map((price) => series.priceToCoordinate(price)!);
    const height = series.getPane().getHeight();
    const pinned = rows.map((row) => row < 120 || row > height - 90);
    expect(pinned).toContain(true);
    expect(pinned).toContain(false);
    labels.forEach((label, i) => pinned[i] && expect(label, String(prices[i])).toBe(''));
    expect(labels.some((label, i) => !pinned[i] && label !== '')).toBe(true);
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
