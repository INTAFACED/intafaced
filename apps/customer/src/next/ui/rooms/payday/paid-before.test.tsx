// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { PaidBefore } from './paid-before.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// Catches: an account that is filled in though nobody can tell which one it was, a choice that can't be taken back, and a chosen one out of sight.
it('fills in whoever was paid before, takes it back, and offers no account it isn’t sure of', () => {
  const box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box),
    pick = vi.fn(),
    of = Array.from({ length: 9 }, (_, i) => ({ id: `p${i}`, name: `Shop ${i}`, tail: `000${i}`, sure: i !== 1 })),
    draw = (on: string | null, off = false) => act(() => root.render(<PaidBefore of={of} on={on} off={off} pick={pick} />)),
    button = (words: string) => [...box.querySelectorAll('button')].find((b) => b.textContent?.startsWith(words));
  draw(null);
  expect(button('Shop 1')!.disabled).toBe(true);
  act(() => button('Shop 0')!.click());
  expect(pick).toHaveBeenLastCalledWith('p0');
  expect(button('Shop 8')).toBeUndefined();
  draw('p8');
  expect(button('Shop 8')!.getAttribute('aria-pressed')).toBe('true');
  act(() => button('Shop 8')!.click());
  expect(pick).toHaveBeenLastCalledWith(null);
  act(() => button('2 more')!.click());
  expect(button('Shop 7')).toBeDefined();
  draw(null, true);
  expect(button('Shop 0')!.disabled).toBe(true);
  act(() => root.unmount());
  box.remove();
});
