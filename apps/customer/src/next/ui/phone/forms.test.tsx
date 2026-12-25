// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import { SEEN } from '../columns/meant.ts';
import { End, GoBar } from './forms.tsx';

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

// Catches: typing 57000 over the offered stop sent 5700058200 to the form (#17765). Both are valid prices. Only the delayed cursor exposes it.
test('the first edit replaces the offered stop, then the cursor is free', () => {
  const box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box),
    set = vi.fn();
  try {
    act(() => root.render(<End name="Stop" on pick={() => {}} text={null} value="58200" far="" set={set} mark="60000" />));
    const price = box.querySelector('input')!,
      cursor = () => {
        price.setSelectionRange(0, 0);
        document.dispatchEvent(new Event('selectionchange'));
      };
    act(() => price.focus());
    cursor();
    const next = price.value.slice(0, price.selectionStart!) + '57000' + price.value.slice(price.selectionEnd!);
    act(() => {
      price.dispatchEvent(new Event('beforeinput', { bubbles: true }));
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(price, next);
      price.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(set).toHaveBeenCalledWith('57000');
    cursor();
    expect(price.selectionEnd).toBe(0);
  } finally {
    act(() => root.unmount());
    box.remove();
  }
});
