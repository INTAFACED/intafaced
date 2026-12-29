// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { PathPoint } from '../../plug/markets.ts';

/** Each drawing takes a millisecond here, and a frame comes when the test says so. */
let clock = 0,
  frames: FrameRequestCallback[] = [],
  drawn: Element[] = [];
const sized: { tell: ResizeObserverCallback; els: Element[] }[] = [];
const path = (shift: number): PathPoint[] => Array.from({ length: 20 }, (_, i) => ({ t: i / 19, v: Math.sin(i + shift) / 50, p: 100 }));
const frame = () => {
  const now = frames;
  [frames, drawn] = [[], []];
  for (const one of now) one(clock);
  return drawn.length;
};

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  vi.stubGlobal('requestAnimationFrame', (one: FrameRequestCallback) => frames.push(one));
  vi.stubGlobal(
    'ResizeObserver',
    class {
      els: Element[] = [];
      constructor(tell: ResizeObserverCallback) {
        sized.push({ tell, els: this.els });
      }
      observe(el: Element) {
        this.els.push(el);
      }
      unobserve() {}
    },
  );
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      unobserve() {}
    },
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    const own = { clearRect: () => ((clock += 1), drawn.push(this)) };
    return new Proxy(own, { get: (it, name) => Reflect.get(it, name) ?? (() => ({ width: 1 })), set: () => true }) as never;
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// Catches: Home stays behind its last picture while six small charts wait for a frame each, or every new price takes half a frame (#20003).
it('fills the places somebody looks at together, and gives everything after that a moment of each frame', async () => {
  const { Small } = await import('./small.tsx');
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  const show = (shift: number) => act(() => root.render(Array.from({ length: 12 }, (_, i) => <Small key={i} path={path(shift + i)} />)));
  show(0);
  // Six lie in the window, and six below it, near enough to be drawn already.
  const { tell, els } = sized[0]!;
  els.forEach((el, i) => {
    const top = i < 6 ? 10 : innerHeight + 20;
    el.getBoundingClientRect = () => ({ top, bottom: top + 20, width: 60, height: 20 }) as DOMRect;
  });
  tell(els.map((target) => ({ target, contentRect: { width: 60 } })) as never, null as never);

  expect(frame()).toBeLessThanOrEqual(7);
  expect(drawn.slice(0, 6)).toEqual(els.slice(0, 6));
  expect(frame()).toBeLessThanOrEqual(2);
  while (frames.length) frame();

  show(40);
  expect(frame()).toBeLessThanOrEqual(2);
  act(() => root.unmount());
});
