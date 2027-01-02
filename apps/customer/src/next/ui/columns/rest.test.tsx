// @vitest-environment happy-dom
/** What is drawn in the room that is left never changes how much room that is. */
import '../desk/no-owner-stacks.testkit.ts';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Rest } from './pieces.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

// Catches: the Money page that stood still for good right after "Your wallet" was pressed. The list just fitted, its own space pushed the measured spot
// down by 4 px, so it no longer fitted, went, fitted again, and the browser never got out of that.
it('a list that fits by a hair stands, and doesn’t measure again because of itself', async () => {
  const box = document.createElement('div'),
    root = createRoot(box);
  document.body.append(box);
  Object.defineProperty(box, 'clientHeight', { value: 226 });
  let drawn = 0,
    measured = 0;
  const List = () => (drawn++, (<p>Money you moved</p>));
  const real = HTMLElement.prototype.getBoundingClientRect;
  HTMLElement.prototype.getBoundingClientRect = function () {
    // As the page did it: with the list in it, the spot lies lower by the list's own space.
    const top = this === box ? 0 : 100 + (this.childElementCount ? 4 : 0);
    if (this !== box && ++measured > 50) throw new Error('it never comes to rest');
    return new DOMRect(0, top, 300, 0);
  };
  try {
    await act(async () => root.render(<Rest least={5}>{() => <List />}</Rest>));
    await act(async () => void (await vi.advanceTimersByTimeAsync(1_000)));
    expect(box.textContent).toBe('Money you moved');
    expect(drawn).toBeLessThan(4);
    const before = measured;
    // Something else on the page changes: then it does look again.
    await act(async () => {
      box.append(document.createElement('hr'));
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(measured).toBeGreaterThan(before);
  } finally {
    HTMLElement.prototype.getBoundingClientRect = real;
    act(() => root.unmount());
    box.remove();
  }
});
