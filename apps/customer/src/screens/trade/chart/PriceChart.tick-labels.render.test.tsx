// @vitest-environment happy-dom
// The desk's price chart on the real chart library, not a stand-in: a tick label on the price scale is never drawn
// under a price tag. The text the library writes on its canvases is read back as it is written. TEST bars, not
// published figures.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PriceChart, type ChartOrderLine } from './PriceChart';
import { inheritedStyle } from '../../../shared/inherited-style.fixtures';
import type { ChartHost } from '../../charts/chart-host';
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
];
const TOKENS_MA = ['--lit-text-1', '--lit-study-1', '--lit-study-2', '--lit-study-3'];

/** Every text the library writes on a canvas, in order. */
let written: string[] = [];
beforeAll(() => {
  // The test DOM has no canvas to draw on: each text written is kept, and every other drawing call goes nowhere.
  const context: Record<string, unknown> = {
    measureText: (text: string) => ({ width: text.length * 7, actualBoundingBoxAscent: 5, actualBoundingBoxDescent: 5 }),
    fillText: (text: string) => void written.push(text),
  };
  HTMLCanvasElement.prototype.getContext = function () {
    return new Proxy(context, { get: (t, k: string) => (k in t ? t[k] : () => undefined), set: () => true });
  } as never;
});

let element: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.spyOn(window, 'getComputedStyle').mockImplementation(inheritedStyle);
  [...TOKENS, ...TOKENS_MA].forEach((token, i) =>
    document.documentElement.style.setProperty(token, `rgb(${i + 10}, ${i + 10}, ${i + 10})`),
  );
  written = [];
  element = document.createElement('div');
  document.body.append(element);
  root = createRoot(element);
});
afterEach(() => {
  act(() => root.unmount());
  element.remove();
  vi.mocked(window.getComputedStyle).mockRestore();
  for (const token of [...TOKENS, ...TOKENS_MA]) document.documentElement.style.removeProperty(token);
});

const HOUR = 3_600_000;
/** 41 hourly TEST candles from 57,000.0 up, the last closing back at 58,800.0: one of the scale's ticks. */
const CANDLES: Candle[] = Array.from({ length: 41 }, (_, i) => {
  const close = i === 40 ? 58_800 : 57_000 + i * 50;
  return {
    t: (i + 1) * HOUR,
    o: String(close - 20),
    h: String(close + 30),
    l: String(close - 30),
    c: String(close),
    v: String(1_000 + i * 100),
    filled: false,
  };
});
const frames = async (n = 6) => {
  for (let i = 0; i < n; i += 1) await act(() => new Promise((done) => requestAnimationFrame(() => done(null))));
};

/** Draws the desk chart at 800 × 400 and returns the texts of one full paint after it settles. */
async function drawn(orderLines: readonly ChartOrderLine[], withVolume = false) {
  let host: ChartHost | null = null;
  await act(async () =>
    root.render(
      <PriceChart
        candles={CANDLES}
        mode="candles"
        interval="1h"
        resetKey="BTC-PERP:1h"
        tickSize="0.1"
        orderLines={orderLines}
        fills={[]}
        timeZone="UTC"
        showVolume={withVolume}
        bare={!withVolume}
        labels={{ buy: 'Buy', sell: 'Sell', open: 'O', high: 'H', low: 'L', close: 'C', change: 'Chg', volume: 'Vol', chart: 'TEST chart' }}
        symbol="BTC-PERP"
        onHost={(next) => (host = next ?? host)}
      />,
    ),
  );
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  const chart = (host as ChartHost | null)?.chart;
  expect(chart).toBeTruthy();
  chart!.applyOptions({ autoSize: false, width: 800, height: 400 });
  await frames();
  written = [];
  chart!.applyOptions({ width: 801 });
  await frames();
  return written;
}
const count = (texts: readonly string[], text: string) => texts.filter((one) => one === text).length;

describe('the desk chart price scale', () => {
  it('writes the last price once, on its tag, with no tick label of the same price under it', async () => {
    const texts = await drawn([]);
    // A tick clear of every tag is written once a paint: the last price, on a tick, is written as often, by its tag alone.
    const clear = count(texts, '57,600.0');
    expect(clear).toBeGreaterThan(0);
    expect(count(texts, '58,800.0')).toBe(clear);
  });

  it('writes no tick label under an order line tag', async () => {
    const texts = await drawn([{ price: '57600', side: 'sell', title: 'Sell 0.05' }]);
    const clear = count(texts, '58,000.0');
    expect(clear).toBeGreaterThan(0);
    expect(count(texts, '57,600.0')).toBe(clear);
  });

  it('leaves the volume pane its own short labels, never written as prices', async () => {
    const texts = await drawn([], true);
    expect(texts.filter((text) => /^\d+K$/.test(text)).length).toBeGreaterThan(0);
    expect(texts.filter((text) => /^\d,\d{3}\.0$/.test(text))).toEqual([]);
  });
});
