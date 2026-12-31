/**
 * What of the wallet's dollars lies in savings, for a person's total and for the list of what moved. It is theirs: what goes in or comes back only changes
 * its place. What reads it comes in a file of its own (`live/rooms/savings`), so it is joined where the page is put together (`live/index.ts`).
 */
import type { Overview } from '@intafaced/savings-contract';
import { dec, ZERO } from '../../../data/decimal';
import type { Dec, Known, Live } from '../../plug';
import { userId } from '../services';
import { derive, LOADING, type Answer, type Get, type Store } from '../store';
import type { Way } from './once';
import { createPlaceMemory } from './place-memory';

interface Joined {
  /** The front door says that savings run here. */
  readonly runs: Store<boolean>;
  /** Asking for it fetches the file that reads it. */
  readonly said: Live<Overview>;
}
let joined: Joined | null = null;
/** Said once, where the page is put together. */
export const joinsSavings = (one: Joined | null): void => void (joined = one);

/** Where the savings of this person lay when this browser last read them. Somebody without any must not wait for this read, nor hear that it failed. */
const memory = createPlaceMemory('savings-at');
const AWAY = { missing: 'unread', why: 'Your savings can’t be read right now.' } as const;
const OLD_MS = 45_000;
/** So long after it moved, the other place can still be read as it was before. */
const LATELY_MS = 2 * 60_000;
const low = (one: string): string => one.toLowerCase();
const isIn = ({ savings, moves }: Overview): boolean =>
  (savings !== null && dec(savings.worth) !== ZERO) || moves.some((one) => one.state === 'sending' || one.state === 'arrived');

const reading: Store<Known<Overview> | null> = derive((get) => {
  const user = get(userId);
  if (user === null || !joined || !get(joined.runs)) return null;
  const now = get(joined.said);
  // What is no longer there needn't be waited for next time. While the network can't be seen, nobody says that it is gone.
  if (now.is === 'known' && now.value.savings !== null) memory.keep(user, isIn(now.value) ? now.value.at.map(low) : []);
  return now;
});

export interface InSavings {
  readonly worth: Dec;
}
/** Null: nobody needs to hear of them. Somebody who has none finds the way in here once they answer, with nothing in it. */
export function inSavings(get: Get): Answer<InSavings> | null {
  const [user, now] = [get(userId), get(reading)];
  if (user === null) return null;
  const had = (memory.last(user)?.length ?? 0) > 0;
  if (now?.is === 'loading') return had ? LOADING : null;
  if (!now || !('value' in now)) return had ? AWAY : null;
  if (now.is === 'old' && Date.now() - now.at > OLD_MS) return had ? AWAY : null;
  const { savings } = now.value;
  if (savings === null) return had ? AWAY : null;
  return { value: { worth: savings.worth }, at: now.at, ...(now.is === 'old' ? { late: true } : {}) };
}
/** For the list of what moved. While the savings don't answer, where they were last is enough to know that money went there. */
export const savingsAt: Store<readonly string[]> = derive((get) => {
  const [user, now] = [get(userId), get(reading)];
  if (user === null) return NOWHERE;
  return steady(now && 'value' in now ? now.value.at.map(low) : (memory.last(user) ?? NOWHERE));
});
const NOWHERE: readonly string[] = [];
let last = NOWHERE;
/** The same list while nothing in it changed: the list of every move is made anew from it. */
const steady = (at: readonly string[]): readonly string[] => (last.join() === at.join() ? last : (last = at));

/** What goes into savings or comes back, from the moment our service decides it until both places surely show it. */
export const waysOfSavings = (get: Get): readonly Way[] => {
  const now = get(reading);
  if (!now || !('value' in now)) return [];
  return now.value.moves.flatMap(({ id, way, state, amount, at }): Way[] => {
    if (state === 'not_done' || (state !== 'sending' && Date.now() - Date.parse(at) > LATELY_MS)) return [];
    const [from, to] = way === 'in' ? (['wallet', 'savings'] as const) : (['savings', 'wallet'] as const);
    return [{ id, from, to, asset: 'USDC', amount, takes: amount, ...(state === 'sending' ? { unsaid: true } : { there: true }) }];
  });
};
