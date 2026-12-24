// @vitest-environment happy-dom
/** A window that the browser closed by itself. A real person met it: Escape pressed again and again while an order was on its way, and
 * then the whole desk stayed locked behind a window nobody could see. */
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
