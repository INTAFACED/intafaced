// @vitest-environment happy-dom
import { act, type JSX } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { leadsAtOnce, whileItRests } from './press.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const went = vi.fn<(where: string) => void>();
const begun = vi.fn<() => void>();
const Row = (): JSX.Element => (
  <>
    <button {...leadsAtOnce(() => went('a'))}>a</button>
    <button {...leadsAtOnce(() => went('b'))}>b</button>
    <button {...whileItRests(begun)}>review</button>
  </>
);
const box = document.createElement('div');
const root = createRoot(box);
const button = (n: number): HTMLElement => box.querySelectorAll('button')[n]!;
const mouse = (on: HTMLElement, type: string, more: MouseEventInit = {}): void =>
  act(() => void on.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, detail: 1, ...more })));
/** React hears a hand that comes and goes through `pointerover` and `pointerout`. */
const hand = (on: HTMLElement, type: 'pointerover' | 'pointerout', pointerType = 'mouse'): void =>
  act(() => void on.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType })));
beforeEach(async () => {
  vi.useFakeTimers();
  document.body.append(box);
  await act(async () => root.render(<Row />));
});
afterEach(() => {
  vi.useRealTimers();
  went.mockClear();
  begun.mockClear();
});

// Catches: a page that opens twice for one press, and one that a keyboard or a screen reader can't open any more.
it('goes when the mouse comes down, once, and is where they are led back to', () => {
  mouse(button(0), 'mousedown');
  expect(went.mock.calls).toEqual([['a']]);
  expect(document.activeElement).toBe(button(0));
  mouse(button(0), 'click');
  expect(went).toHaveBeenCalledTimes(1);
  // Enter, and a screen reader: a click without a mouse
  mouse(button(1), 'click', { detail: 0 });
  expect(went.mock.calls.at(-1)).toEqual(['b']);
});
it('goes with the click for a finger, and not at all for the right button', () => {
  mouse(button(0), 'mousedown', { button: 2 });
  expect(went).not.toHaveBeenCalled();
  mouse(button(0), 'click');
  expect(went).toHaveBeenCalledTimes(1);
});
it('a click on another button than the one the mouse came down on still counts', () => {
  mouse(button(0), 'mousedown');
  mouse(button(1), 'click');
  expect(went.mock.calls).toEqual([['a'], ['b']]);
});

// Catches: every button a hand passes asking the exchange for a review, and a review nobody asked for once the hand has left.
it('begins while a mouse rests on it, once more a little later, and never for a hand that goes past', () => {
  hand(button(2), 'pointerover');
  vi.advanceTimersByTime(60);
  hand(button(2), 'pointerout');
  vi.advanceTimersByTime(5_000);
  expect(begun).not.toHaveBeenCalled();
  hand(button(2), 'pointerover');
  vi.advanceTimersByTime(80);
  expect(begun).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(60_000);
  expect(begun).toHaveBeenCalledTimes(2);
  hand(button(2), 'pointerover', 'touch');
  vi.advanceTimersByTime(5_000);
  expect(begun).toHaveBeenCalledTimes(2);
});
