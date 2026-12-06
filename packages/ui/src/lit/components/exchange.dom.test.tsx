// @vitest-environment happy-dom
/**
 * The book ladder's last price, pressed as a person does: with `onPickLast` it is a key named for what it does, handing
 * the price as the wire carries it; without, it is only shown and no key.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BookLadder } from './exchange.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const labels = {
  caption: 'Order book',
  price: 'Price',
  amount: 'Size',
  spread: 'Spread',
  last: 'Last trade',
  pickLast: (price: string) => `Use the last price, ${price}, on the ticket`,
};
const shown = (v: string) => Number(v).toLocaleString('en-US');

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});
const draw = (onPickLast?: (price: string) => void) => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() =>
    root!.render(
      <BookLadder
        asks={[{ price: '58850', amount: '1' }]}
        bids={[{ price: '58840', amount: '2' }]}
        formatPrice={shown}
        formatAmount={(v) => v}
        labels={labels}
        last="58847"
        lastMarks={{ 'data-testid': 'last' }}
        onPickLast={onPickLast}
      />,
    ),
  );
  return host.querySelector<HTMLElement>('[data-testid="last"]')!;
};

describe('BookLadder last price', () => {
  it('is a key that hands the last price, unformatted, to onPickLast', () => {
    const picked = vi.fn();
    const last = draw(picked);
    expect(last.tagName).toBe('BUTTON');
    expect(last.getAttribute('type')).toBe('button');
    expect(last.getAttribute('aria-label')).toBe('Use the last price, 58,847, on the ticket');
    expect(last.textContent).toBe('58,847');
    act(() => last.click());
    expect(picked).toHaveBeenCalledExactlyOnceWith('58847');
  });
  it('is only shown, and no key, without onPickLast', () => {
    const last = draw();
    expect(last.tagName).toBe('SPAN');
    expect(last.textContent).toBe('58,847');
    expect(host!.querySelector('.lt-book-mid button')).toBeNull();
  });
});
