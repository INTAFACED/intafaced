// @vitest-environment happy-dom
/** Holding a button until it fills, on a machine that is too busy to draw. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { Hold } from './hold.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const go = vi.fn();
let root: Root;
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout'] });
  go.mockClear();
  draws(16);
  Element.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 40, 20);
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  await act(async () =>
    root.render(
      <Hold off={false} go={go}>
        Hold to close
      </Hold>,
    ),
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
/** One picture every so many milliseconds. */
const draws = (every: number): void => {
  vi.stubGlobal('requestAnimationFrame', (run: () => void) => setTimeout(run, every));
  vi.stubGlobal('cancelAnimationFrame', (id: never) => clearTimeout(id));
};
const pass = (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms));
/** Everything stands still: the clock goes on, and what was due comes only afterwards. */
const stands = (ms: number): void => {
  const now = performance.now();
  vi.spyOn(performance, 'now').mockImplementation(() => now + ms);
};
/** `at`: when it truly happened. The page may hear of it later. */
const hand = (type: 'pointerdown' | 'pointerup', at = performance.now()) =>
  act(async () => {
    const e = new PointerEvent(type, { bubbles: true, pointerId: 1, clientX: 5, clientY: 5 });
    Object.defineProperty(e, 'timeStamp', { value: at });
    (type === 'pointerdown' ? document.querySelector('button')! : window).dispatchEvent(e);
  });

// Catches: Half held for 5.84 seconds while the machine drew ten pictures, and no order.
test('what was held long enough goes out, however few pictures were drawn', async () => {
  draws(584);
  await hand('pointerdown');
  await pass(5_840);
  await hand('pointerup');
  expect(go).toHaveBeenCalledTimes(1);
  await pass(5_000);
  expect(go).toHaveBeenCalledTimes(1);
});

test('on a machine that draws it goes out the moment it is full, and letting go before that sends nothing', async () => {
  await hand('pointerdown');
  await pass(600);
  await hand('pointerup');
  await pass(3_000);
  expect(go).not.toHaveBeenCalled();
  await hand('pointerdown');
  await pass(700);
  expect(go).toHaveBeenCalledTimes(1);
});

// Catches: a page that stood still and then sends by itself, while the hand had left after a short touch.
test('a short touch sends nothing when the page stood still and hears late that the hand has left', async () => {
  draws(900);
  const down = performance.now();
  await hand('pointerdown');
  await pass(1_000);
  await hand('pointerup', down + 120);
  await pass(6_000);
  expect(go).not.toHaveBeenCalled();
});

test('and it waits anew when the page stands still again while a full button waits for that news', async () => {
  draws(900);
  const down = performance.now();
  await hand('pointerdown');
  await pass(1_000);
  stands(4_000);
  // The wait is over by the clock, but the page was away for most of it.
  await pass(1_500);
  expect(go).not.toHaveBeenCalled();
  vi.restoreAllMocks();
  await hand('pointerup', down + 120);
  await pass(6_000);
  expect(go).not.toHaveBeenCalled();
});
