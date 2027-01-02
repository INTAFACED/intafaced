// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { cell } from '../../live/cell.ts';
import type { Known, Plug } from '../../plug.ts';
import type { BackWaiting } from '../../plug/rooms/get-paid.ts';
import LeavesAnywhere from './leaves-anywhere.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(fields: Partial<T>): T => fields as T;
const known = (value: readonly BackWaiting[], at: number): Known<readonly BackWaiting[]> => ({ is: 'known', value, at });
const one = (code: string, final = false): BackWaiting => ({
  ...{ back: code, payment: 'p', code, amount: '12.5', until: '2027-01-02T18:40:00.000Z', final, from: `0x${'1'.repeat(40)}` },
  byItself: true,
});

// Catches: a refund that both were told leaves by itself, and that waits until somebody opens the till or Get paid again.
it('sends what waits from whatever page is open, and brings Get paid only when something does', async () => {
  const now = cell(known([], 1)),
    follow = vi.fn<(code: string) => void>(),
    part = vi.fn(async (): Promise<unknown> => ({ follow })),
    plug = partial<Plug>({ backsWait: now, more: partial<NonNullable<Plug['more']>>({ part }) }),
    root = createRoot(document.createElement('div')),
    says = (...of: Parameters<typeof known>) => act(async () => now.set(known(...of)));
  await act(async () => root.render(<LeavesAnywhere plug={plug} />));
  expect(part).not.toHaveBeenCalled();
  // Its file didn't come at the first try, so the next reading tries again.
  part.mockRejectedValueOnce(new Error('offline'));
  await says([one('A')], 2);
  expect(follow).not.toHaveBeenCalled();
  await says([one('A')], 3);
  expect(follow.mock.calls).toEqual([['A']]);
  // The sale is final now: it is tried for that once more, and then not with every reading. Their wallet may have said no.
  for (const at of [4, 5, 6]) await says([one('A', true), one('B', true)], at);
  expect(follow.mock.calls).toEqual([['A'], ['A'], ['B']]);
  await act(async () => root.unmount());
});
