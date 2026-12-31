import type { Time } from '../plug';
import type { Reading } from './services';
import type { Store } from './store';

/** A line that breaks and is back within this long, as after a sleep, has kept no trade from anybody. */
export const BLIP_MS = 1_000;
/** Without the stream the trades are asked for every two seconds. After a new one they count as arriving for three such turns. */
export const ASKED_MS = 6_000;

/**
 * Since when the trades of a market stand still because their stream was cut; null while they come in. The stream's own state decides and never the time since
 * the last trade, so a market in which nobody trades isn't called old. One whose stream was never there is only asked, and nothing was cut.
 */
export function standingSince(tape: Store<Reading<{ value: readonly { readonly tradeId: string }[] }>>): Store<Time | null> {
  const watchers = new Set<() => void>();
  let since: Time | null = null;
  let wasUp = false;
  /** The last moment that somebody spoke for the trades, once the stream is gone, and how long that holds. */
  let heard: { readonly at: Time; readonly newest: string | undefined } | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stop: (() => void) | null = null;

  const say = (next: Time | null) => {
    if (next === since) return;
    since = next;
    for (const tell of Array.from(watchers)) if (watchers.has(tell)) tell();
  };
  const holds = (newest: string | undefined, forMs: number) => {
    const at = Date.now();
    heard = { at, newest };
    clearTimeout(timer);
    timer = setTimeout(() => say(at), forMs);
  };
  const look = () => {
    const { up, data } = tape.read();
    const newest = data?.value[0]?.tradeId;
    if (up) {
      wasUp = true;
      heard = null;
      clearTimeout(timer);
      say(null);
    } else if (wasUp && heard === null) holds(newest, BLIP_MS);
    else if (heard && newest !== undefined && newest !== heard.newest) {
      holds(newest, ASKED_MS);
      say(null);
    }
  };
  return {
    read: () => since,
    watch(onChange) {
      const own = () => onChange();
      watchers.add(own);
      if (stop === null) {
        stop = tape.watch(look);
        look();
      }
      return () => {
        if (!watchers.delete(own) || watchers.size > 0) return;
        stop?.();
        stop = null;
        clearTimeout(timer);
        [since, wasUp, heard] = [null, false, null];
      };
    },
  };
}
