// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useChartOverlay, type OverlayHost } from './chart-overlay';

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

function chart() {
  const scale = { top: 100, step: 0.1 };
  const price = { index: 0 };
  const layout = [
    { index: 0, height: 300 },
    { index: 1, height: 120 },
  ];
  const drawnWith = new Set<{ paneViews(): { renderer(): { draw(): void } }[] }>();
  const draw = () =>
    act(() => {
      for (const primitive of drawnWith) for (const view of primitive.paneViews()) view.renderer().draw();
      vi.advanceTimersByTime(20);
    });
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
      attachPrimitive: (primitive) => void drawnWith.add(primitive as never),
      detachPrimitive: (primitive) => void drawnWith.delete(primitive as never),
    },
    element: el,
  };
  return { host, scale, price, layout, draw, drawnWith };
}

function Probe({ host, frames }: { host: OverlayHost; frames: number[] }) {
  frames.push(useChartOverlay(host, {}));
  return null;
}

it('#13028: a chart that does not move draws the overlay no more in 10 seconds, however often it is drawn', () => {
  const { host, draw } = chart();
  const frames: number[] = [];
  act(() => root.render(<Probe host={host} frames={frames} />));
  for (let second = 0; second < 10; second += 1) draw();
  expect(frames.at(-1)).toBe(0);
});

it('#13028: a moved price scale moves the overlay once, a rescale too, and then it rests again', () => {
  const { host, scale, draw } = chart();
  const frames: number[] = [];
  act(() => root.render(<Probe host={host} frames={frames} />));
  scale.top = 105;
  draw();
  expect(frames.at(-1)).toBe(1);
  scale.step = 0.2;
  draw();
  expect(frames.at(-1)).toBe(2);
  for (let second = 0; second < 10; second += 1) draw();
  expect(frames.at(-1)).toBe(2);
});

it('#13076: a study pane moved above the price pane, scale and host size unchanged, moves the overlay once, at the next draw', () => {
  const { host, price, layout, draw } = chart();
  const frames: number[] = [];
  act(() => root.render(<Probe host={host} frames={frames} />));
  layout[0] = { index: 0, height: 120 };
  layout[1] = { index: 1, height: 300 };
  price.index = 1;
  draw();
  expect(frames.at(-1)).toBe(1);
  for (let second = 0; second < 10; second += 1) draw();
  expect(frames.at(-1)).toBe(1);
});

// Catches: order tags left up to a second behind the candles after the price scale moves, or a chart that is gone still being followed; both look right in any still picture and in the types.
it('the overlay moves in the same frame as the scale, by no timer, and lets go of the chart with its last user', () => {
  const { host, scale, draw, drawnWith } = chart();
  const frames: number[] = [];
  act(() => root.render(<Probe host={host} frames={frames} />));
  expect(vi.getTimerCount()).toBe(0);
  scale.top = 105;
  draw();
  expect(frames.at(-1)).toBe(1);
  act(() => root.render(null));
  expect(drawnWith.size).toBe(0);
});
