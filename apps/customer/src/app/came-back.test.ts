// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { cameBack } from './came-back';

afterEach(() => {
  cameBack.stop();
  document.documentElement.removeAttribute('style');
  vi.unstubAllGlobals();
});

// Catches: Back in Safari showing the page as it was left, such as the rooms of somebody who has signed out since, or a sign-in sheet
// that stands on a step it had already finished.
it.each([
  ['brought back out of the browser’s memory', true, 1, 'hidden'],
  ['loaded', false, 0, ''],
])('loads a page again only when it was %s', (_what, persisted, times, visibility) => {
  const reload = vi.fn();
  vi.stubGlobal('location', { reload });
  cameBack.start();
  window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted }));
  expect(reload).toHaveBeenCalledTimes(times);
  expect(document.documentElement.style.visibility).toBe(visibility);
});
