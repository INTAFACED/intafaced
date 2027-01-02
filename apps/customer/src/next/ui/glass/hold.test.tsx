// @vitest-environment happy-dom
/** Holding a button until it fills, on a machine that is too busy to draw. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { unheld } from '../../base/use-hold.ts';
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

// Catches: a cancelled close firing on the timer (#17539). A pointerup on the button alone misses a slide or cancellation elsewhere.
test('sliding off cancels the close, but a different finger leaving does not', async () => {
  const away = (pointerId: number) =>
    act(() => {
      window.dispatchEvent(new PointerEvent('pointermove', { pointerId, clientX: 140, clientY: 5 }));
    });
  await hand('pointerdown');
  await pass(400);
  away(1);
  await pass(3000);
  expect(go).not.toHaveBeenCalled();
  await hand('pointerdown');
  away(2);
  await pass(3000);
  expect(go).toHaveBeenCalledTimes(1);
});

// Catches: a phone that is locked under the thumb, or a page that is put away, and the full button sends by itself without a hand on it.
test.each(['visibilitychange', 'pagehide'])('a page that nobody sees any more ends the hold: %s', async (type) => {
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  await hand('pointerdown');
  await pass(300);
  act(() => void (type === 'pagehide' ? window : document).dispatchEvent(new Event(type)));
  await pass(5_000);
  expect(go).not.toHaveBeenCalled();
  hidden.mockRestore();
  // Coming back is no letting go.
  await hand('pointerdown');
  await pass(300);
  act(() => void document.dispatchEvent(new Event('visibilitychange')));
  await pass(500);
  expect(go).toHaveBeenCalledTimes(1);
});

// Catches: holding Enter rearming a sent order, or sending after leaving the page. Pointer timing tests never deliver a repeated key.
test('Enter needs one continuous hold in this window, and auto-repeat cannot send it twice', async () => {
  const enter = (repeat = false) =>
    act(() => {
      const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, repeat });
      Object.defineProperty(event, 'timeStamp', { value: performance.now() });
      document.querySelector('button')!.dispatchEvent(event);
    });
  enter();
  await pass(400);
  act(() => {
    window.dispatchEvent(new Event('blur'));
  });
  enter(true);
  await pass(900);
  expect(go).not.toHaveBeenCalled();
  enter();
  // Catches: a fresh review replacing the one under the hand (#17967). The renewal tests inject a synthetic holding flag.
  const replace = vi.fn();
  unheld(replace, Date.now() + 6000);
  await pass(400);
  expect(replace).not.toHaveBeenCalled();
  enter(true);
  await pass(300);
  expect(go).toHaveBeenCalledTimes(1);
  enter(true);
  await pass(900);
  expect(go).toHaveBeenCalledTimes(1);
  expect(replace).toHaveBeenCalledTimes(1);
});

test.each(['Enter', ' '])('holding %s to choose a character does not confirm a trade', async (key) => {
  const press = (isComposing: boolean) =>
    act(() => {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, isComposing });
      Object.defineProperty(event, 'timeStamp', { value: performance.now() });
      document.querySelector('button')!.dispatchEvent(event);
    });
  press(true);
  await pass(1000);
  expect(go).not.toHaveBeenCalled();
  press(false);
  await pass(1000);
  expect(go).toHaveBeenCalledOnce();
});

test('a longer duration requires holding the full slower time and never shortens below HOLD', async () => {
  await act(async () =>
    root.render(
      <Hold off={false} duration={2_500} go={go}>
        Hold to move
      </Hold>,
    ),
  );
  await hand('pointerdown');
  await pass(1_000);
  await hand('pointerup');
  await pass(3_000);
  expect(go).not.toHaveBeenCalled();

  await hand('pointerdown');
  await pass(2_600);
  expect(go).toHaveBeenCalledTimes(1);
});

// Catches: somebody holds "Hold to close SOL" while its review is being read again, nothing goes out, and the button says nothing about it (27 Dec 2026).
test('held while it can’t go out, and gone off under the hand, it says so and sends nothing', async () => {
  const shows = (off: boolean) =>
    act(async () =>
      root.render(
        <Hold off={off} why="Not ready yet" go={go}>
          Hold to close
        </Hold>,
      ),
    );
  const says = () => document.querySelector('button span')!.textContent;
  await shows(true);
  expect(says()).toBe('Hold to close');
  await hand('pointerdown');
  await pass(700);
  expect(says()).toBe('Not ready yet');
  await hand('pointerup');
  await pass(2_400);
  expect(says()).toBe('Hold to close');
  await shows(false);
  await hand('pointerdown');
  await pass(200);
  await shows(true);
  expect(says()).toBe('Not ready yet');
  await pass(3_000);
  await shows(false);
  expect(says()).toBe('Hold to close');
  expect(go).not.toHaveBeenCalled();
});

// Catches: a phone that wakes with its review open. The review is read again under the thumb and is back a blink later, so the reason was gone
// before anybody could read it: the hold sent nothing and the button looked as if nobody had touched it (2 Jan 2027).
test('a hold that came to nothing while its review was read says so until the next one, and never after something went out', async () => {
  const unsent = { current: false };
  const shows = (off: boolean, reads = true) =>
    act(async () =>
      root.render(
        <Hold off={off} why="Not ready yet" unsent={reads ? unsent : undefined} go={go}>
          Hold to close
        </Hold>,
      ),
    );
  const says = () => document.querySelector('button span')!.textContent;
  await shows(false);
  await hand('pointerdown');
  await pass(200);
  await shows(true);
  await shows(false);
  // The thumb still lies there, and what it holds now is another review.
  await pass(3_000);
  await hand('pointerup');
  expect(says()).toBe('Not sent. Hold to close');
  expect(go).not.toHaveBeenCalled();
  // One that came down while it was off.
  await shows(true);
  await hand('pointerdown');
  await shows(false);
  await pass(3_000);
  await hand('pointerup');
  expect(says()).toBe('Not sent. Hold to close');
  expect(go).not.toHaveBeenCalled();
  await hand('pointerdown');
  expect(says()).toBe('Hold to close');
  await pass(700);
  expect(go).toHaveBeenCalledTimes(1);
  await shows(true, false);
  await hand('pointerdown');
  await shows(false);
  await pass(3_000);
  expect(says()).toBe('Hold to close');
  expect(go).toHaveBeenCalledTimes(1);
});
