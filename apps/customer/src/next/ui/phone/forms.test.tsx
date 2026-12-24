// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import { SEEN } from '../columns/meant.ts';
import { GoBar } from './forms.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Catches: a tap aimed before the phone changed its prompt, delivered after the new one became enabled (#17918).
// The finger hasn't come down yet, so the check between pointerdown and click can't catch it.
test('a pending press on Review cannot grant a fee, nor can a pending fee press open Review', () => {
  vi.useFakeTimers();
  const box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box),
    press = vi.fn(),
    start = vi.fn(async () => {}),
    fee = { words: 'Agree to the fee', start };
  const show = (ask: boolean) => {
    act(() =>
      root.render(
        <GoBar off={false} step={ask ? fee : undefined} press={press}>
          Review
        </GoBar>,
      ),
    );
    return box.querySelector('button')!;
  };
  const tap = (button: HTMLButtonElement) =>
    act(() => {
      button.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      button.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    });
  try {
    const review = show(false);
    const grant = show(true);
    tap(grant);
    expect(start).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(SEEN));
    tap(review);
    expect(start).not.toHaveBeenCalled();
    tap(grant);
    expect(start).toHaveBeenCalledTimes(1);
    const back = show(false);
    act(() => void vi.advanceTimersByTime(SEEN));
    tap(grant);
    expect(press).not.toHaveBeenCalled();
    tap(back);
    expect(press).toHaveBeenCalledTimes(1);
  } finally {
    act(() => root.unmount());
    box.remove();
    vi.useRealTimers();
  }
});
