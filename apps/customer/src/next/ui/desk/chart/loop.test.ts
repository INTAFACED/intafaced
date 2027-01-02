import { afterEach, expect, it, vi } from 'vitest';
import { rest, wake } from './loop.ts';

/** All that the loop asks of its page and its window, so no browser is made for it. */
const ahead = (is: boolean) => vi.stubGlobal('document', { prerendering: is });
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// Catches: the desk opens ahead of somebody who comes from the film, and all its charts are drawn only once they look at it.
it('draws the charts of a page that opens ahead before somebody sees it, and by the frames from then on', () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.stubGlobal('window', globalThis);
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => frames.push(f));
  const chart = { frame: vi.fn(() => false) },
    other = { frame: vi.fn(() => true) };
  ahead(true);
  wake(chart, window);
  wake(other, window);
  expect(chart.frame).not.toHaveBeenCalled();
  vi.advanceTimersToNextTimer();
  expect([chart.frame.mock.calls.length, other.frame.mock.calls.length, frames.length]).toEqual([1, 1, 0]);

  ahead(false);
  vi.advanceTimersToNextTimer();
  expect([chart.frame.mock.calls.length, other.frame.mock.calls.length, frames.length]).toEqual([1, 2, 1]);
  rest(other);
  frames[0]!(16);
});

// Catches: charts continuing to schedule animation frames while their window is hidden instead of resuming on visibilitychange.
it('skips drawing while hidden and resumes queued charts when the window becomes visible again', () => {
  const doc = Object.assign(new EventTarget(), { prerendering: false, hidden: true });
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal('document', doc);
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => frames.push(f));
  const chart = { frame: vi.fn(() => false) };
  wake(chart, window);
  expect(frames).toHaveLength(0);

  doc.hidden = false;
  doc.dispatchEvent(new Event('visibilitychange'));
  expect(frames).toHaveLength(1);
  frames[0]!(16);
  expect(chart.frame).toHaveBeenCalledTimes(1);
  rest(chart);
});
