// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import type { Live, Plug } from '../../plug.ts';
import type { MoneyPreview, Way } from '../../plug/money.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { SEEN } from '../columns/meant.ts';
import { GoBar, SendForm } from './forms.tsx';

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

// Catches: "You can’t undo it." standing twice on the phone's send form, once from the warning Say shows and once from the list of dangers (seen on the beta, 25 Dec 2026).
test('the phone send form says each warning once', () => {
  const partial = <T,>(some: Partial<T>): T => some as T,
    live = <T,>(value: T): Live<T> => {
      const now = { is: 'known', value, at: 0 } as const;
      return { read: () => now, watch: () => () => undefined };
    };
  const undo = 'You can’t undo it.',
    network = 'It arrives on Hyperliquid. Be sure that they take USDC there.';
  const way = partial<Way>({
      id: 'w',
      from: 'wallet',
      to: 'somebody',
      asset: 'USDC',
      most: '10',
      least: null,
      fee: '0',
      feeWords: '',
      takes: null,
      needs: [],
      legs: 1,
      off: null,
      dangers: [undo, network],
    }),
    preview = partial<MoneyPreview>({
      problems: [
        { field: 'amount', words: undo, weight: 'warns' },
        { field: 'amount', words: network, weight: 'warns' },
      ],
      way,
      amount: null,
      fee: null,
      arrives: null,
      takes: null,
      from: null,
      to: null,
      risk: null,
    }),
    plug = partial<Plug>({
      money: partial<NonNullable<Plug['money']>>({
        people: live([]),
        ways: live([way]),
        preview: () => preview,
      }),
      holdings: live([]),
      markets: live([]),
    }),
    box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box);
  try {
    act(() =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug })}>
          <SendForm to={`0x${'a'.repeat(40)}`} name={null} amount="1" at={0} />
        </HouseIs.Provider>,
      ),
    );
    const text = box.textContent ?? '';
    expect(text.split(undo).length - 1).toBe(1);
    expect(text.split(network).length - 1).toBe(1);
  } finally {
    act(() => root.unmount());
    box.remove();
  }
});
