// @vitest-environment happy-dom
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { ChartSeries } from './chart-host';
import { stackLabels } from './label-stack';
import { tagHeight } from './tick-clearance';

interface Lib {
  createChart(
    element: HTMLElement,
    options: Record<string, unknown>,
  ): { addSeries(definition: unknown, options?: Record<string, unknown>): ChartSeries; remove(): void };
  CandlestickSeries: unknown;
}

const FONT = 13;
const TAG = tagHeight(FONT);
const frames = async () => {
  for (let i = 0; i < 4; i += 1) await new Promise((done) => requestAnimationFrame(() => done(null)));
};
const hex = (colour: string) => {
  const n = parseInt(/^#([0-9a-f]{6})$/i.exec(colour)?.[1] ?? '000000', 16);
  return [n >> 16, (n >> 8) & 255, n & 255, 1];
};

let lib: Lib;
let written: Array<[string, number]> = [];
let remove: (() => void) | null = null;
beforeAll(async () => {
  const nowhere: Record<string, unknown> = {
    measureText: () => ({ width: 10, actualBoundingBoxAscent: 5, actualBoundingBoxDescent: 5 }),
    fillText: (text: string, _x: number, y: number) => void written.push([text, y]),
  };
  HTMLCanvasElement.prototype.getContext = function () {
    return new Proxy(nowhere, { get: (t, k: string) => (k in t ? t[k] : () => undefined), set: () => true });
  } as never;
  await import('../../trade/vendor/lightweight-charts.standalone.production.js');
  lib = (globalThis as { LightweightCharts?: Lib }).LightweightCharts!;
});
afterEach(() => {
  remove?.();
  remove = null;
});

async function drawnOnTheScale(rowsIn: (height: number) => number[]): Promise<{ rows: number[]; drawn: number[]; height: number }> {
  const element = document.createElement('div');
  document.body.append(element);
  const chart = lib.createChart(element, { width: 800, height: 280, layout: { colorParsers: [hex], fontSize: FONT } });
  remove = () => {
    chart.remove();
    element.remove();
  };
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
  written = [];
  series.attachPrimitive({ priceAxisViews: () => views, attached: (on: { requestUpdate(): void }) => on.requestUpdate() } as never);
  await frames();
  const at = new Map(written.filter(([text]) => /^L\d+$/.test(text)));
  return { rows, drawn: rows.map((_, n) => at.get(`L${n}`) ?? Number.NaN), height };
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
