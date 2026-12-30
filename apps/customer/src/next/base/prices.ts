/** What the house says about its prices: one thing, true and the same in every room. */
import { clockTime, dayDate, dayIn } from './shared.ts';
import { useCallback, useSyncExternalStore } from 'react';
import type { Known, Live, Plug, Time } from '../plug.ts';
import { still } from './known.ts';
import { usePart, whileSeen } from './use-live.ts';

/** What they are called while they come in: `word` in the line at the foot, `short` within a sentence. A page that plays a recording
 * again changes both before anything is drawn. No screen writes this itself. */
export const prices = { word: 'Live prices', short: 'live prices' };
/** The market moves, and its trades don't come in: said in the room of `prices.word`, so that nothing beside it moves. */
export const TRADES_LATE = 'Trades late';

/** A page opens on what was read last, and the live prices follow within seconds. Until then nothing has colour or calls itself old. */
let waking = typeof window !== 'undefined';
const rouse = new Set<() => void>();
if (waking)
  setTimeout(() => {
    waking = false;
    for (const f of Array.from(rouse)) f();
  }, 10_000);
export const isWaking = (): boolean => waking;
export const onAwake = (f: () => void): (() => void) => {
  rouse.add(f);
  return () => {
    rouse.delete(f);
  };
};

function network(f: () => void): () => void {
  addEventListener('online', f);
  addEventListener('offline', f);
  return () => {
    removeEventListener('online', f);
    removeEventListener('offline', f);
  };
}
/** Prices of less than this long ago are as good as of now. */
const AGO_MS = 60_000;
/** Short, beside a price: the day only when it is another day. */
const clock = (at: Time): string => (dayIn(at) === dayIn(Date.now()) ? clockTime(at) : `${dayDate(at)}, ${clockTime(at)}`);
export function pricesSay(q: Known<unknown>, online: boolean, quiet: boolean, unsure = false, tradesLate = false): string {
  if (!online) return 'at' in q && q.at ? `Offline, prices of ${clock(q.at)}` : 'Offline';
  if (q.is === 'known' && unsure) return 'Checking your account…';
  if (q.is === 'known') return tradesLate ? TRADES_LATE : prices.word;
  // what stands there from the last visit says so from the first moment
  if (quiet && (q.is !== 'old' || Date.now() - q.at < AGO_MS)) return CONNECTING;
  return q.is === 'old' ? `Prices of ${clock(q.at)}` : 'Reading prices…';
}
const CONNECTING = 'Connecting…';
const ANY = (): boolean => true;
export const READY: Live<readonly unknown[]> = still<readonly unknown[]>({ is: 'known', value: [], at: 0 });
/**
 * What they have, what is open or what waits is of a while ago, or still being read: nothing calls itself live over that. Somebody who only looks
 * around has none of it to wait for. A place that can't be read says so itself, and doesn't hold this up.
 * Surfaces that only show trading state (like the desk) may omit `holdings` so wallet chains and bank reads never hold up trading readiness.
 */
export function useUnsure({
  who,
  account,
  holdings,
  positions,
  orders,
}: Pick<Plug, 'who' | 'account' | 'positions' | 'orders'> & { readonly holdings?: Plug['holdings'] }): boolean {
  const theirs = usePart(who, (w) => w.as === 'person' && !w.next?.wallet);
  const [sum, own, open, waits] = [usePart(account, ANY), usePart(holdings ?? READY, ANY), usePart(positions, ANY), usePart(orders, ANY)];
  if (sum.is === 'old' || open.is === 'old' || waits.is === 'old') return true;
  return 'value' in theirs && theirs.value && [sum, own, open, waits].some((one) => one.is === 'loading');
}
/**
 * The one sentence for a foot or a head, and whether the prices move at this moment. `unsure`: the account beside them isn't of now. `tradesLate`: the
 * last price stands still (`Quote.tradesOf`).
 */
export function usePrices(q: Known<unknown>, unsure = false, tradesLate = false): { say: string; live: boolean; quiet: boolean } {
  const online = useSyncExternalStore(
      network,
      () => navigator.onLine,
      () => true,
    ),
    quiet = useSyncExternalStore(onAwake, isWaking, isWaking);
  const checks = online && q.is === 'known' && unsure;
  return {
    say: pricesSay(q, online, quiet, unsure, tradesLate),
    live: online && q.is === 'known' && !unsure && !tradesLate,
    quiet: (quiet && online) || checks,
  };
}
/**
 * The same from the prices themselves. It draws again only when the words change, not at every price: when the prices stop or come back, and once they
 * aren't of now with each minute that a last one still brings.
 */
export function usePricesOf(live: Live<unknown>, unsure = false): ReturnType<typeof usePrices> {
  const read = useCallback((): string => {
    const now = live.read();
    return 'at' in now && (now.is === 'old' || !navigator.onLine) ? `${now.is} ${Math.floor(now.at / 60_000)}` : now.is;
  }, [live]);
  useSyncExternalStore(whileSeen(live.watch), read, read);
  return usePrices(live.read(), unsure);
}
/** The same as `useAge` at this moment, for an answer that is put together as words. Null: that price is of now, or still comes in. */
export function ageNow(live: Live<unknown>): string | null {
  const q = live.read(),
    online = typeof navigator === 'undefined' || navigator.onLine !== false;
  if (online && q.is !== 'old') return null;
  const say = pricesSay(q, online, waking);
  return say === CONNECTING ? null : say;
}
/** Beside one price: the same words, and only once it isn't of now. Null while it moves or comes in, and online also where there is none: the page says that itself. */
export function useAge(live: Live<unknown>): { say: string; quiet: boolean } | null {
  const { say, live: moves, quiet } = usePricesOf(live),
    online = useSyncExternalStore(
      network,
      () => navigator.onLine,
      () => true,
    );
  if (online && (moves || live.read().is !== 'old' || say === CONNECTING)) return null;
  return { say, quiet };
}
