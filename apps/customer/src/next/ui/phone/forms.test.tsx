// @vitest-environment happy-dom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import type { Live, Plug } from '../../plug.ts';
import type { MoneyPreview, Way } from '../../plug/money.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { SEEN } from '../columns/meant.ts';
import { Amount, End, GoBar, SendForm } from './forms.tsx';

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

function type(field: HTMLInputElement, text: string) {
  act(() => {
    field.dispatchEvent(new Event('beforeinput', { bubbles: true }));
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, text);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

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
    type(price, next);
    expect(set).toHaveBeenCalledWith('57000');
    cursor();
    expect(price.selectionEnd).toBe(0);
  } finally {
    act(() => root.unmount());
    box.remove();
  }
});

// Catches: a comma multiplying a coin amount by 1,000 or a typed amount leaving Max selected.
// A parser alone never sees the available balance, the current price, or the picked share.
test('the phone resolves ambiguous input in its own field when the keyboard closes', () => {
  const box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box);
  function Fields() {
    const [text, set] = useState(''),
      [share, pick] = useState<string | null>('1'),
      [stop, place] = useState<string | null>(null);
    return (
      <>
        <Amount label="Sell" text={text} set={set} unit="BTC" have="10" share={share} pick={pick} />
        <End name="Stop" on pick={() => {}} text={stop} value="42500" far="" set={place} mark="50000" />
      </>
    );
  }
  try {
    act(() => root.render(<Fields />));
    const amount = box.querySelector('input')!,
      price = box.querySelectorAll('input')[1]!,
      enter = (field: HTMLInputElement, text: string) => {
        act(() => field.focus());
        type(field, text);
        expect(field.value).toBe(text);
        act(() => {
          field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        });
        return field.value;
      };
    expect(enter(amount, '1,234')).toBe('1.234');
    expect(box.querySelector('[aria-pressed=true]')).toBeNull();
    act(() => box.querySelector('button')!.click());
    expect(amount.value).toBe('');
    expect(enter(amount, '1,000')).toBe('1000');
    expect(enter(price, '1,234')).toBe('1234');
    expect(enter(price, '')).toBe('42500');
  } finally {
    act(() => root.unmount());
    box.remove();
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
