/**
 * What can be spent changes on other devices too: rent set aside on the laptop, a coffee paid with the phone. While somebody looks at the figure, what it
 * is made of is asked for again and again, and at once when they come back to this page. Nobody looks: nothing is asked beyond the usual.
 */
import { askQuietly } from '../../../features/trade/venue/shared-read';
import { pageAway } from '../../../data/page-away';
import type { Store } from '../store';

/** With the way there and back it stands on the other device within five seconds. */
export const FOLLOWS_MS = 4_000;
export function followed<T>(
  figure: Store<T>,
  /** The reads it is made of. */
  made: () => readonly string[],
  /** What tells that the bank's part of it changed, and what else says something about that then. */
  bank: { readonly part: (now: T) => string | null; readonly tells: () => readonly string[] },
): Store<T> {
  const lookers = new Set<object>();
  let stop: (() => void) | null = null;
  function begin(): () => void {
    let was = bank.part(figure.read());
    const ask = (): void => askQuietly(...made());
    const seen = (): void => {
      if (!pageAway()) ask();
    };
    const end = figure.watch(() => {
      const is = bank.part(figure.read());
      if (is === null || is === was) return;
      if (was !== null) askQuietly(...bank.tells());
      was = is;
    });
    const beat = setInterval(ask, FOLLOWS_MS);
    const page = typeof document === 'undefined' ? null : document;
    page?.addEventListener('visibilitychange', seen);
    return () => {
      clearInterval(beat);
      page?.removeEventListener('visibilitychange', seen);
      end();
    };
  }
  return {
    read: figure.read,
    watch(onChange) {
      const looker = {};
      const end = figure.watch(onChange);
      lookers.add(looker);
      stop ??= begin();
      return () => {
        if (!lookers.delete(looker)) return;
        end();
        if (lookers.size > 0) return;
        stop?.();
        stop = null;
      };
    },
  };
}
