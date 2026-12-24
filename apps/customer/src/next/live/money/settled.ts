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
  /** The person and the wallet it is about: nobody else waits for it. */
  readonly whose: string;
  /** When each list was read last as that happened: an answer about the account before, or without its past. The exchange's clock, never the browser's. */
  readonly before: readonly (Time | null)[] | null;
  /** Its past is still on its way. */
  readonly coming: boolean;
}
const reads = (get: Get) => [account.historyOf(get, 'day'), account.historyOf(get, 'all'), ...tradingReads(get)];
const now: Get = (one) => one.read();

let last: Stands = { turn: 0, whose: '', before: null, coming: false };
const watchers = new Set<() => void>();
const stands: Store<Stands> = {
  read: () => last,
  watch(onChange) {
    watchers.add(onChange);
    return () => void watchers.delete(onChange);
  },
};
function say(next: Pick<Stands, 'before' | 'coming'>): void {
  last = { ...next, whose: account.holder(now), turn: last.turn + 1 };
  for (const tell of watchers) tell();
}
/** `coming`: the past of a copy is still being read. */
export function pastComes(coming: boolean): void {
  if (coming !== last.coming) say({ before: last.before, coming });
}
/** Another account stands here now, or its past has come. Everything is read again after this. */
export const standsAnew = (): void => say({ before: reads(now).map((one) => (has(one) ? one.at : null)), coming: last.coming });

/** Whose account it is and which one: an answer about the one before goes with it. */
export const whichOne = (get: Get): string => `${account.whose(get)}:${get(stands).turn}`;
export const settled: Store<boolean> = derive((get) => {
  const { whose, before, coming } = get(stands);
  if (whose !== account.holder(get)) return true;
  if (coming) return false;
  return before === null || reads(get).every((one, i) => (has(one) ? one.at !== before[i] : one.missing !== 'loading'));
});
