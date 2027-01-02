// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { useAlertSoundOpens } from './AlertSound.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
function Desk() {
  useAlertSoundOpens(true);
  return null;
}
// Catches: the first press on the desk waiting for the browser to make the sound, and a sound that then never opens, so that no alert is heard.
it('opens the sound after the first press, or inside the next one where the browser wants that', async () => {
  vi.useFakeTimers();
  let inside = false;
  const made = vi.fn(),
    resume = vi.fn(async function (this: { state: string }) {
      if (inside) this.state = 'running';
    });
  vi.stubGlobal(
    'AudioContext',
    class {
      state = 'suspended';
      resume = resume;
      suspend = vi.fn(async () => {});
      constructor() {
        made();
      }
    },
  );
  const root = createRoot(document.createElement('div'));
  act(() => root.render(<Desk />));
  window.dispatchEvent(new Event('keydown'));
  window.dispatchEvent(new Event('pointerup'));
  expect(made).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(999);
  expect(made).toHaveBeenCalledTimes(1);
  expect(resume).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(2_000);
  inside = true;
  window.dispatchEvent(new Event('keydown'));
  expect(resume).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(0);
  // it stands open, so a third press has nothing to do
  window.dispatchEvent(new Event('keydown'));
  await vi.advanceTimersByTimeAsync(999);
  expect(resume).toHaveBeenCalledTimes(2);
  expect(made).toHaveBeenCalledTimes(1);
  act(() => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
