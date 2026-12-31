/** One look at the whole market for every scanner on the desk, every three seconds at most. It listens to what the desk already reads and asks for nothing. */
import type { Candle, Known, Live, Market, MarketId, Plug, Quote, Time } from '../../../plug';
import { still } from '../../../base/known';
import { onAway, unseen } from '../../../base/windows';
import { NO_DAYS } from '../chart';
import { HOUR, Interest, type Rsis } from './scanner-rules';

const EVERY_MS = 3_000;

export interface Look {
  at: Time;
  markets: Known<readonly Market[]>;
  quotes: Known<Readonly<Record<MarketId, Quote>>>;
  days: Known<Readonly<Record<MarketId, readonly Candle[]>>>;
  rsis: Rsis | undefined;
}
export interface Feed {
  interest: Interest;
  read(): Look;
  watch(f: () => void): () => void;
}
/** An exchange of which nobody notes it. */
const NEVER: NonNullable<Plug['interestSince']> = still({ is: 'unknown', why: 'Nobody notes it.' });
/** What our service worked out. Undefined where it doesn't: then the last day has to do. While it is still being read nothing is known yet. */
export function rsisOf({ hourlyRsi }: Pick<Plug, 'hourlyRsi'>): Rsis | undefined {
  const now = hourlyRsi?.read();
  return !now || now.is === 'unknown' ? undefined : 'value' in now ? now.value : {};
}
/** The same markets. A new price makes a new list of the very same ones, and that is no news here. */
function alike(a: Look['markets'], b: Look['markets']): boolean {
  if (a === b) return true;
  if (!('value' in a) || !('value' in b)) return a.is === b.is;
  return a.is === b.is && a.value.length === b.value.length && a.value.every((one, i) => one === b.value[i]);
}

export function feedOf(p: Pick<Plug, 'markets' | 'quotes' | 'lately' | 'interestSince' | 'hourlyRsi'>): Feed {
  const interest = new Interest(),
    lately: NonNullable<Plug['lately']> = p.lately ?? NO_DAYS,
    since: NonNullable<Plug['interestSince']> = p.interestSince ?? NEVER,
    sources: readonly Live<unknown>[] = [p.markets, p.quotes, lately, since, ...(p.hourlyRsi ? [p.hourlyRsi] : [])],
    all = new Set<() => void>();
  const look = (): Look => ({ at: Date.now(), markets: p.markets.read(), quotes: p.quotes.read(), days: lately.read(), rsis: rsisOf(p) });
  let now = look(),
    last = now,
    told = since.read().is,
    fresh = false,
    behind = false,
    stop: (() => void) | null = null;
  const tick = (): void => {
    if (!fresh && !behind && Math.floor(Date.now() / HOUR) === Math.floor(last.at / HOUR)) return;
    const next = look(),
      change = since.read();
    told = change.is;
    if (change.is === 'known') interest.hear(change.value, next.at);
    last = next;
    fresh = false;
    // Noted also in a tab nobody sees: a gap there would be missing later. Prices of before are no prices of now.
    if (next.quotes.is === 'known') interest.take(next.at, next.quotes.value);
    behind = unseen();
    if (behind) return;
    now = next;
    for (const f of all) f();
  };
  const heard = (): void => {
    fresh = true;
    // The first answer, other markets, and prices that stop or come back don't wait for their turn.
    if (
      !alike(p.markets.read(), last.markets) ||
      p.quotes.read().is !== last.quotes.is ||
      lately.read().is !== last.days.is ||
      since.read().is !== told
    )
      tick();
  };
  const start = (): (() => void) => {
    const offs = sources.map((one) => one.watch(heard)),
      timer = setInterval(tick, EVERY_MS),
      off = onAway(tick);
    fresh = true;
    tick();
    return () => {
      for (const one of offs) one();
      clearInterval(timer);
      off();
    };
  };
  return {
    interest,
    read: () => now,
    watch(f) {
      all.add(f);
      stop ??= start();
      return () => {
        all.delete(f);
        if (all.size) return;
        stop?.();
        stop = null;
      };
    },
  };
}
const feeds = new WeakMap<object, Feed>();
export function scannerFeed(p: Plug): Feed {
  let one = feeds.get(p.quotes);
  if (!one) feeds.set(p.quotes, (one = feedOf(p)));
  return one;
}
