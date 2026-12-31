import type { LiveChannel } from './live-market';

type Watch = { readonly channel: LiveChannel };

// One connection. Bound the client's live set separately from how fast it changes.
// Practice accepts 32 simultaneous subscriptions and charges every channel in every
// operation against 32/s. Leave headroom for messages arriving closer together.
const LIVE_SLOTS = 32;
const PACE = 24;

/** The watchlist also wants hourly candles for each sparkline. Keep the mark
 * feed, books, trades and chart intervals in front of that background work.
 * Stable order within each group avoids moving a quiet row in and out. */
export function selected<T extends Watch>(watched: Iterable<T>): Set<T> {
  const list = [...watched];
  const front = new Set<string>();
  for (const { channel } of list) if (channel.ch === 'book' || channel.ch === 'trades') front.add(channel.market);
  const rank = ({ channel }: Watch) => {
    if (channel.ch === 'marks') return 0;
    if (channel.ch !== 'candles') return 1;
    return channel.interval === '1h' && !front.has(channel.market) ? 3 : 2;
  };
  return new Set(list.sort((a, b) => rank(a) - rank(b)).slice(0, LIVE_SLOTS));
}

/** A timer schedules another look at today's watchers, never a saved message.
 * A channel can disappear or gain priority while waiting for room. */
export function channelPace(flush: () => void) {
  let tokens = PACE,
    at = performance.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    take<T>(wanted: T[]): T[] {
      const now = performance.now();
      tokens = Math.min(PACE, tokens + ((now - at) * PACE) / 1000);
      at = now;
      const list = wanted.slice(0, Math.floor(tokens));
      tokens -= list.length;
      if (list.length < wanted.length && timer === undefined) {
        timer = setTimeout(() => {
          timer = undefined;
          flush();
        }, 125);
      }
      return list;
    },
    reset() {
      clearTimeout(timer);
      timer = undefined;
      tokens = PACE;
      at = performance.now();
    },
  };
}
