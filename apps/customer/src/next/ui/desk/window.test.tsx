// @vitest-environment happy-dom
/** A window that the browser closed by itself. A real person met it: Escape pressed again and again while an order was on its way, and
 * then the whole desk stayed locked behind a window nobody could see. */
import './no-owner-stacks.testkit.ts';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { Window } from './look';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
const gone = vi.fn();
const draw = (busy: boolean) =>
  act(async () =>
    root.render(
      <Window title="Review" kind="review" busy={busy} close={gone}>
        Sending…
      </Window>,
    ),
  );
const dialog = () => document.querySelector('dialog')!;
/** What a browser does at the third Escape: the window closes and the page is only told. */
const closedByTheBrowser = () => act(async () => dialog().close());

beforeEach(() => {
  gone.mockClear();
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
});
afterEach(() => act(async () => root.unmount()));

test('while an answer is awaited the window comes back, every time', async () => {
  await draw(true);
  for (let i = 0; i < 3; i++) {
    await closedByTheBrowser();
    expect(dialog().open).toBe(true);
  }
  expect(gone).not.toHaveBeenCalled();
});

test('otherwise the desk hears once that the window is gone', async () => {
  await draw(true);
  await draw(false);
  await closedByTheBrowser();
  expect(gone).toHaveBeenCalledTimes(1);
});

test('a window the desk takes away itself is not reported again', async () => {
  await draw(false);
  await act(async () => root.render(null));
  expect(gone).not.toHaveBeenCalled();
});

// Catches: the review stays over a chart when the order box moves after resize (#17218). A resize with the new bounds already in place hides the race.
test('an open review follows its order box when the desk moves it on the next frame', async () => {
  const boxes = document.body.appendChild(document.createElement('div')),
    ticket = boxes.appendChild(document.createElement('div'));
  boxes.className = 'boxes';
  ticket.className = 'ticket';
  let bounds = new DOMRect(1580, 42, 293, 960);
  ticket.getBoundingClientRect = () => bounds;
  const placement = () => ['--x', '--y', '--w', '--h'].map((key) => dialog().style.getPropertyValue(key));
  try {
    await draw(false);
    const review = dialog();
    expect(placement()).toEqual(['1580px', '42px', '293px', '960px']);
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] });
    window.dispatchEvent(new Event('resize'));
    requestAnimationFrame(() => {
      bounds = new DOMRect(3028, 48, 344, 1360);
    });
    vi.advanceTimersToNextFrame();
    vi.advanceTimersToNextFrame();
    expect(dialog()).toBe(review);
    expect(review.open).toBe(true);
    expect(placement()).toEqual(['3028px', '48px', '344px', '1360px']);
    expect(gone).not.toHaveBeenCalled();
  } finally {
    boxes.remove();
    vi.useRealTimers();
  }
});
