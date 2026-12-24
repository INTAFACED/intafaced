/**
 * What was traded before an account was copied comes behind the copy, seconds or minutes later. Until it is here, a sum over any time before the
 * copy counts only what happened since: "+$4 in 24h" where it was +$303. Then nobody knows it yet, and it is still being read. What was known of
 * the account that stood here before is over at once, and never stays as an old answer.
 */
import type { Time } from '../../plug';
import * as account from '../account';
import { derive, has, type Get, type Store } from '../store';
import { tradingReads } from './lists';

interface Stands {
  /** Counts up with every account that comes to stand here, and with its past. */
  readonly turn: number;
  /** What was read before this moment is about another account, or doesn't hold its past. */
  readonly since: Time;
  /** Its past is still on its way. */
  readonly coming: boolean;
}
let now: Stands = { turn: 0, since: 0, coming: false };
const watchers = new Set<() => void>();
const stands: Store<Stands> = {
  read: () => now,
  watch(onChange) {
    watchers.add(onChange);
    return () => void watchers.delete(onChange);
  },
};
function say(next: Omit<Stands, 'turn'>): void {
  now = { ...next, turn: now.turn + 1 };
  for (const tell of watchers) tell();
}
/** `coming`: the past of a copy is still being read. */
export function pastComes(coming: boolean): void {
  if (coming !== now.coming) say({ since: now.since, coming });
}
/** Another account stands here now, or its past has come. Everything is read again after this. */
export const standsAnew = (): void => say({ since: Date.now(), coming: now.coming });

/** Whose account it is and which one: an answer about the one before goes with it. */
export const whichOne = (get: Get): string => `${account.whose(get)}:${get(stands).turn}`;
export const settled: Store<boolean> = derive((get) => {
  const { since, coming } = get(stands);
  if (coming) return false;
  if (since === 0) return true;
  const reads = [account.historyOf(get, 'day'), account.historyOf(get, 'all'), ...tradingReads(get)];
  return reads.every((one) => (has(one) ? one.at >= since : one.missing !== 'loading'));
});
