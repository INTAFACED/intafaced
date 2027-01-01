// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { useAsked } from './family.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Catches: a till that says "Can't read your shop right now" long after its connection is back, and one that asks without a rest while all is well.
it('asks again soon after nobody answered, and then goes back to its own pace', async () => {
  vi.useFakeTimers();
  const ask = vi.fn<() => Promise<string>>().mockRejectedValueOnce(new Error('cut')).mockResolvedValue('the day'),
    root = createRoot(document.createElement('div')),
    said: string[] = [],
    Till = () => {
      const { is, lost } = useAsked(ask, 10_000);
      said.push(is ?? (lost === null ? 'asking' : 'lost'));
      return null;
    },
    after = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  await act(async () => root.render(<Till />));
  expect(said.at(-1)).toBe('lost');
  await after(3_000);
  expect(said.at(-1)).toBe('the day');
  await after(9_000);
  expect(ask).toHaveBeenCalledTimes(2);
  await after(1_000);
  expect(ask).toHaveBeenCalledTimes(3);
  await act(async () => root.unmount());
  vi.useRealTimers();
});
