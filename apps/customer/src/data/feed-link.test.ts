// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readArrived, watchLink, type LinkEvent } from './feed-link';

describe('feed-link wake detection', () => {
  afterEach(() => {
    vi.useRealTimers();
    Reflect.deleteProperty(document, 'visibilityState');
  });

  // Catches: sleeping for 1 hour immediately after page load (before the first 2.5s tick) failing to emit 'woke' on visibilitychange.
  it('emits woke on visibilitychange after sleep even when hidden before the first interval tick', () => {
    vi.useFakeTimers({ now: Date.parse('2026-12-25T10:00:00.000Z') });
    const events: LinkEvent[] = [];
    const stop = watchLink((event) => events.push(event));
    try {
      readArrived();
      vi.advanceTimersByTime(1_000);
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));

      // Sleep 1 hour while hidden
      vi.setSystemTime(Date.now() + 3_600_000);
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
      document.dispatchEvent(new Event('visibilitychange'));

      expect(events).toEqual(['woke']);
    } finally {
      stop();
    }
  });

  // Catches: hiding before readArrived() leaving seenAt = Infinity and missing 'woke' after sleep.
  it('records hide time even before readArrived() so waking after sleep emits woke', () => {
    vi.useFakeTimers({ now: Date.parse('2026-12-25T12:00:00.000Z') });
    const events: LinkEvent[] = [];
    const stop = watchLink((event) => events.push(event));
    try {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
      readArrived();

      vi.setSystemTime(Date.now() + 3_600_000);
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
      document.dispatchEvent(new Event('visibilitychange'));

      expect(events).toEqual(['woke']);
    } finally {
      stop();
    }
  });

  // Catches: somebody comes to a page that Chrome opened ahead of them, and everything on it is read again in the very moment it should be drawn.
  it('a page opened ahead has missed nothing when somebody comes, and one hidden afterwards still wakes', () => {
    vi.useFakeTimers({ now: Date.parse('2026-12-27T10:00:00.000Z') });
    const events: LinkEvent[] = [];
    const show = (visibilityState: string, prerendering: boolean) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: visibilityState });
      Object.defineProperty(document, 'prerendering', { configurable: true, value: prerendering });
      document.dispatchEvent(new Event('visibilitychange'));
    };
    show('hidden', true);
    const stop = watchLink((event) => events.push(event));
    try {
      readArrived();
      vi.advanceTimersByTime(40_000);
      show('visible', false);
      expect(events).toEqual([]);

      show('hidden', false);
      vi.setSystemTime(Date.now() + 3_600_000);
      show('visible', false);
      expect(events).toEqual(['woke']);
    } finally {
      stop();
      Reflect.deleteProperty(document, 'prerendering');
    }
  });
});
