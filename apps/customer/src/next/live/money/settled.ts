/**
 * What was traded before an account was copied comes with the copy, or some seconds behind it, and its older funding later still. Until something is
 * here, a sum over that time counts only what is: "+$4 in 24h" where it was +$303. Then nobody knows it yet, and it is still being read. A sum over a
 * time that is here whole never waits for an older one. What was known of the account that stood here before is over at once, and never stays as an
 * old answer.
 */
import type { Time } from '../../plug';
import * as account from '../account';
import { ALL_HERE, NONE_YET } from '../copy/words';
import { derive, has, type Answer, type Get, type Store } from '../store';
import { tradingReads } from './lists';

interface Stands {
  /** Counts up with every account that comes to stand here, and with its past. */
  readonly turn: number;
  /** The person and the wallet it is about: nobody else waits for it. */
  readonly whose: string;
  /** When each list was read last as that happened: an answer about the account before, or without its past. The exchange's clock, never the browser's. */
  readonly before: readonly (Time | null)[] | null;
  /** From here on everything is with our service, and what was before is still on its way there. */
  readonly from: Time;
  /** The oldest part has come there since, and the page has it once the funding was read again. */
  readonly grew: { readonly from: Time; readonly before: Time | null } | null;
}
const reads = (get: Get) => [account.historyOf(get, 'day'), account.historyOf(get, 'all'), ...tradingReads(get)];
const paid = (get: Get) => tradingReads(get)[1]!;
const now: Get = (one) => one.read();

let last: Stands = { turn: 0, whose: '', before: null, from: ALL_HERE, grew: null };
const watchers = new Set<() => void>();
const stands: Store<Stands> = {
  read: () => last,
  watch(onChange) {
    watchers.add(onChange);
    return () => void watchers.delete(onChange);
  },
};
function say(next: Omit<Stands, 'whose'>): void {
  last = { ...next, whose: account.holder(now) };
  for (const tell of watchers) tell();
}
/** Since when everything is on the page: the part that came last only counts once the funding was read again. */
const onPage = ({ from, grew }: Pick<Stands, 'from' | 'grew'>, read: Answer<unknown>): Time =>
  grew && !(has(read) && read.at !== grew.before) ? grew.from : from;
/** `from`: since then everything that happened is with our service. */
export function pastComes(from: Time): void {
  if (from === last.from) return;
  // what is on the page stays right while something older comes, so nothing of it starts anew
  const more = from < last.from && last.from !== NONE_YET;
  const read = paid(now);
  // what an earlier part made whole stays whole while the next one is read
  if (more) say({ ...last, from, grew: { from: onPage(last, read), before: has(read) ? read.at : null } });
  else say({ ...last, turn: last.turn + 1, from, grew: null });
}
/** Another account stands here now, or its past has come. Everything is read again after this. */
export const standsAnew = (): void =>
  say({ ...last, turn: last.turn + 1, before: reads(now).map((one) => (has(one) ? one.at : null)), grew: null });

/** Whose account it is and which one: an answer about the one before goes with it. */
export const whichOne = (get: Get): string => `${account.whose(get)}:${get(stands).turn}`;
const since: Store<Time> = derive((get) => {
  const { whose, before, from, grew } = get(stands);
  if (whose !== account.holder(get)) return ALL_HERE;
  if (from === NONE_YET) return NONE_YET;
  if (before && reads(get).some((one, i) => (has(one) ? one.at === before[i] : one.missing === 'loading'))) return NONE_YET;
  return grew ? onPage({ from, grew }, paid(get)) : from;
});
/** Everything that happened since then is on this page. */
export const isHere = (get: Get, from: Time): boolean => get(since) <= from;
export const settled: Store<boolean> = derive((get) => get(since) === ALL_HERE);
