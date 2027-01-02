// @vitest-environment happy-dom
import '../desk/no-owner-stacks.testkit.ts';
import { act, type JSX } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { Press } from '../glass/stage-parts.tsx';
import type { Step } from './kit.tsx';
import { Go } from './pieces.tsx';
import { SEEN, useMeant } from './meant.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root, box: HTMLElement, did: string[];
function One({ step }: { step?: string }): JSX.Element {
  const go = useMeant(step ?? '', false, () => did.push(step ?? 'Review'));
  return (
    <button type="button" {...go}>
      {step ?? 'Review'}
    </button>
  );
}
const say = (step?: string): void => act(() => root.render(<One {...(step ? { step } : {})} />)),
  one = (): HTMLButtonElement => box.querySelector('button')!,
  down = (): void => act(() => void one().dispatchEvent(new Event('pointerdown', { bubbles: true }))),
  up = (detail = 1): void => act(() => void one().dispatchEvent(new MouseEvent('click', { bubbles: true, detail }))),
  pass = (ms: number): void => act(() => void vi.advanceTimersByTime(ms));
beforeEach(() => {
  vi.useFakeTimers();
  did = [];
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
  vi.useRealTimers();
});

// Catches: a finger on "Review" that asked the wallet for the fee, because the button had just become "Agree to the fee" (#17797).
test('a press never does what the button only said a moment later', () => {
  say();
  down();
  say('Agree to the fee');
  up();
  // The same finger a moment later: the words changed before it came down, and nobody has read them yet.
  down();
  up();
  up(0);
  expect(did).toEqual([]);
  expect(one().getAttribute('aria-disabled')).toBe('true');
  // It changed under a finger that rested on it for longer than that.
  pass(SEEN);
  down();
  say();
  pass(SEEN);
  up();
  expect(did).toEqual([]);
});

test('once its words were there to be read, it does what they say, by finger and by keyboard', () => {
  say();
  down();
  up();
  say('Agree to the fee');
  pass(SEEN);
  expect(one().hasAttribute('aria-disabled')).toBe(false);
  down();
  up();
  up(0);
  expect(did).toEqual(['Review', 'Agree to the fee', 'Agree to the fee']);
});

// Catches: a press targeted before a new permission appeared, but delivered after the guard timed out (#17918).
// A hook test starting at pointerdown cannot see what happened to the old button.
test.each([
  { room: 'Columns', Action: Go },
  { room: 'Glass', Action: Press },
])('$room keeps a delayed press on its original action', ({ Action }) => {
  const press = vi.fn(),
    start = vi.fn(async () => {}),
    show = (step?: Step) => {
      act(() =>
        root.render(
          <Action press={press} step={step}>
            Review
          </Action>,
        ),
      );
      return one();
    },
    tap = (button: HTMLButtonElement) =>
      act(() => {
        button.dispatchEvent(new Event('pointerdown', { bubbles: true }));
        button.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
      });
  const review = show();
  review.focus();
  const grant = show({ words: 'Agree to the fee', start });
  expect(document.activeElement).toBe(grant);
  pass(SEEN);
  tap(review);
  expect(start).not.toHaveBeenCalled();
  tap(grant);
  expect(start).toHaveBeenCalledOnce();
  const back = show();
  expect(document.activeElement).toBe(back);
  pass(SEEN);
  tap(grant);
  expect(press).not.toHaveBeenCalled();
  tap(back);
  expect(press).toHaveBeenCalledOnce();
});
