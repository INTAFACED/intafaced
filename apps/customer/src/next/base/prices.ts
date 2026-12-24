/** What the house says about its prices: one thing, true and the same in every room. */
import { clockTime, dayDate, dayIn } from './shared.ts';
import { useSyncExternalStore } from 'react';
import type { Known, Plug, Time } from '../plug.ts';
import { usePart } from './use-live.ts';

/** What they are called while they come in: `word` in the line at the foot, `short` within a sentence. A page that plays a recording
 * again changes both before anything is drawn. No screen writes this itself. */
export const prices = { word: 'Live prices', short: 'live prices' };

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
/** Short, beside a price: the day only when it is another day. */
const clock = (at: Time): string => (dayIn(at) === dayIn(Date.now()) ? clockTime(at) : `${dayDate(at)}, ${clockTime(at)}`);
export function pricesSay(q: Known<unknown>, online: boolean, quiet: boolean, unsure = false): string {
  if (!online) return 'at' in q && q.at ? `Offline, prices of ${clock(q.at)}` : 'Offline';
  if (q.is === 'known' && unsure) return 'Checking your account…';
  if (q.is === 'known') return prices.word;
  if (quiet) return 'Connecting…';
  return q.is === 'old' ? `Prices of ${clock(q.at)}` : 'Waiting for prices';
}
const ANY = (): boolean => true;
/** What is open or waits was read a while ago, and may have changed since: nothing calls itself live over that. */
export function useUnsure({ positions, orders }: Pick<Plug, 'positions' | 'orders'>): boolean {
  const [open, waits] = [usePart(positions, ANY), usePart(orders, ANY)];
  return open.is === 'old' || waits.is === 'old';
}
/** The one sentence for a foot or a head, and whether the prices move at this moment. `unsure`: the account beside them isn't of now. */
export function usePrices(q: Known<unknown>, unsure = false): { say: string; live: boolean; quiet: boolean } {
  const online = useSyncExternalStore(
      network,
      () => navigator.onLine,
      () => true,
    ),
    quiet = useSyncExternalStore(onAwake, isWaking, isWaking);
  const checks = online && q.is === 'known' && unsure;
  return { say: pricesSay(q, online, quiet, unsure), live: online && q.is === 'known' && !unsure, quiet: (quiet && online) || checks };
}
