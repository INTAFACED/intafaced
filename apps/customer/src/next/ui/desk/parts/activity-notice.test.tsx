// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { still } from '../../../base/known';
import { isHeld } from '../../../base/renews';
import { ActivityNotice } from './ActivityNotice.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const known = <T,>(value: T) => still({ is: 'known' as const, value, at: 0 });
const plug = { mode: 'live', events: known([]), fills: known([]), daily: { alerts: known({ list: [{ id: 'a', state: 'watching' }] }) } };
vi.mock('../core', async (real) => ({
  ...(await real<object>()),
  usePlug: () => plug,
  useShell: () => ({ tell: () => undefined }),
  useStored: (_: string, first: unknown) => [first, () => undefined],
}));

// Catches: a page that renews itself while somebody waits to hear an alert, and is silent when it rings.
it('keeps an old page as long as an alert could be heard from it', async () => {
  vi.useFakeTimers();
  vi.stubGlobal(
    'AudioContext',
    class {
      state = 'running';
      suspend = async () => undefined;
    },
  );
  const root = createRoot(document.createElement('div'));
  await act(async () => root.render(<ActivityNotice since={Date.now()} />));
  // Nobody has pressed anything here yet, so it is as silent as the next page would be.
  expect(isHeld()).toBe(false);
  window.dispatchEvent(new Event('keydown'));
  await vi.advanceTimersByTimeAsync(999);
  expect(isHeld()).toBe(true);
  act(() => root.unmount());
  expect(isHeld()).toBe(false);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
