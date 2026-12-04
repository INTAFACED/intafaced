// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useChartOverlay, type OverlayHost } from './chart-overlay';

// The chart library's own surface (not a venue answer): a chart whose price scale moves only when the test moves it.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let el: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame'],
  });
  el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
});
afterEach(() => {
  act(() => root.unmount());
  el.remove();
  vi.useRealTimers();
});

/**
 * A chart whose price at a height is `top - y * step`: changing `top` or `step` moves the price scale. Its panes are
 * listed in `layout` (index and height); the price series sits in the pane `price.index`.
 */
function chart() {
  const scale = { top: 100, step: 0.1 };
  const price = { index: 0 };
  const layout = [
    { index: 0, height: 300 },
    { index: 1, height: 120 },
  ];
  const host: OverlayHost = {
    chart: {
      panes: () => layout.map((pane) => ({ paneIndex: () => pane.index, getHeight: () => pane.height })),
      subscribeCrosshairMove: () => undefined,
      unsubscribeCrosshairMove: () => undefined,
      timeScale: () => ({ subscribeVisibleLogicalRangeChange: () => undefined, unsubscribeVisibleLogicalRangeChange: () => undefined }),
    },
    main: {
      createPriceLine: () => ({}),
      removePriceLine: () => undefined,
      applyOptions: () => undefined,
      coordinateToPrice: (y) => scale.top - y * scale.step,
      getPane: () => ({ paneIndex: () => price.index }),
    },
    element: el,
  };
  return { host, scale, price, layout };
}

function Probe({ host, frames }: { host: OverlayHost; frames: number[] }) {
  frames.push(useChartOverlay(host, {}));
  return null;
}

it('#13028: a chart that does not move draws the overlay no more in 10 seconds', () => {
  const { host } = chart();
  const frames: number[] = [];
  act(() => root.render(<Probe host={host} frames={frames} />));
  for (let second = 0; second < 10; second += 1) act(() => vi.advanceTimersByTime(1_000));
  expect(frames.at(-1)).toBe(0);
});

it('#13028: a moved price scale moves the overlay once, a rescale too, and then it rests again', () => {
  const { host, scale } = chart();
  const frames: number[] = [];
  act(() => root.render(<Probe host={host} frames={frames} />));
  scale.top = 105; // new bars shift the scale
  act(() => vi.advanceTimersByTime(1_100));
  expect(frames.at(-1)).toBe(1);
  scale.step = 0.2; // new bars stretch the scale; its top stays
  act(() => vi.advanceTimersByTime(1_100));
  expect(frames.at(-1)).toBe(2);
  for (let second = 0; second < 10; second += 1) act(() => vi.advanceTimersByTime(1_000));
  expect(frames.at(-1)).toBe(2);
});

it('#13076: a study pane moved above the price pane, scale and host size unchanged, moves the overlay once in a second', () => {
  const { host, price, layout } = chart();
  const frames: number[] = [];
  act(() => root.render(<Probe host={host} frames={frames} />));
  // The study pane moves above the price pane; the price pane keeps its 300 px and its scale, the host keeps its size.
  layout[0] = { index: 0, height: 120 };
  layout[1] = { index: 1, height: 300 };
  price.index = 1;
  act(() => vi.advanceTimersByTime(1_100));
  expect(frames.at(-1)).toBe(1);
  for (let second = 0; second < 10; second += 1) act(() => vi.advanceTimersByTime(1_000));
  expect(frames.at(-1)).toBe(1);
});
