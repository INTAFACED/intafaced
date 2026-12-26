// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { onceSeen, nextFrame } from '../next/base/windows';
import { whileSeen } from '../next/base/use-live';
import { createPoller } from './poll';

const page = (visibilityState: string, prerendering: boolean) => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: visibilityState });
  Object.defineProperty(document, 'prerendering', { configurable: true, value: prerendering });
};
beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  Reflect.deleteProperty(document, 'visibilityState');
  Reflect.deleteProperty(document, 'prerendering');
});

// Catches: the film's last picture giving way to a desk of empty boxes, because the desk that Chrome opened behind it neither read nor drew nor measured
// anything while nobody saw it. And a tab in the background that goes on reading and drawing for nobody.
it.each([
  ['a page somebody looks at', 'visible', false, true],
  ['a page that opens ahead of somebody', 'hidden', true, true],
  ['a tab in the background', 'hidden', false, false],
])('%s reads and draws: %s, opened ahead %s', async (_what, state, ahead, works) => {
  page(state, ahead);
  const poller = createPoller(),
    asked = vi.fn(async () => ({ ok: true as const, data: 1 }));
  const stop = poller.source('TEST', asked, { intervalMs: 5_000 }).subscribe(() => undefined);
  await vi.advanceTimersByTimeAsync(3_000);
  expect(asked.mock.calls.length > 0).toBe(works);
  stop();
  poller.dispose();

  let tell = (): void => undefined;
  const drawn = vi.fn(),
    off = whileSeen((heard) => ((tell = heard), () => undefined))(drawn);
  tell();
  expect(drawn).toHaveBeenCalledTimes(works ? 1 : 0);
  off();
});

it('takes the next moment for the next frame where a page has none yet, and begins its extras only once somebody is there', async () => {
  page('hidden', true);
  vi.stubGlobal('requestAnimationFrame', () => 0);
  const frame = vi.fn(),
    seen = vi.fn(),
    never = vi.fn();
  nextFrame(frame);
  onceSeen(seen);
  onceSeen(never)();
  await vi.advanceTimersByTimeAsync(1);
  expect([frame, seen].map((one) => one.mock.calls.length)).toEqual([1, 0]);
  page('visible', false);
  document.dispatchEvent(new Event('prerenderingchange'));
  expect([seen, never].map((one) => one.mock.calls.length)).toEqual([1, 0]);
  vi.unstubAllGlobals();
});
