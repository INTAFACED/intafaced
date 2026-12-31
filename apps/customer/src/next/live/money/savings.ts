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
  /** The front door says that savings run here. Null: it hasn't said yet. */
  readonly runs: Store<boolean | null>;
  /** They belong here and their service doesn't answer. Null: nobody can say, because the front door can't be read. */
  readonly away?: Store<boolean | null>;
  /** Asking for it fetches the file that reads it. */
  readonly said: Live<Overview>;
}
let joined: Joined | null = null;
/** Said once, where the page is put together. */
export const joinsSavings = (one: Joined | null): void => void (joined = one);

/**
 * Where the savings of this person lay when this browser last read them. "None" is from that time: they can have been switched on elsewhere since. So it
 * holds only while the service answers, or where there is none. A total without them would be too low without a word.
 */
const memory = createPlaceMemory('savings-at');
/** Who trades from a wallet of another app, by the service's last answer: they can't have any. */
let without: string | null = null;
const AWAY = { missing: 'unread', why: 'Your savings can’t be read right now.' } as const;
const OLD_MS = 45_000;
/** So long after it moved, the other place can still be read as it was before. */
const LATELY_MS = 2 * 60_000;
/** Its time is when it was decided, and it can land minutes later. So whoever saw it on its way counts from when it was first seen there. */
const seen = new Map<string, number | null>();
function isLate({ id, state, at }: Overview['moves'][number]): boolean {
  if (state === 'sending') {
    seen.set(id, null);
    return false;
  }
  if (seen.get(id) === null) seen.set(id, Date.now());
  return Date.now() - (seen.get(id) ?? Date.parse(at)) > LATELY_MS;
}
const low = (one: string): string => one.toLowerCase();
/** Switched on counts too: what goes in a moment later would be missing on a page that opens then. */
const isIn = ({ plan, savings, moves }: Overview): boolean =>
  plan !== null ||
  (savings !== null && dec(savings.worth) !== ZERO) ||
  moves.some((one) => one.state === 'sending' || one.state === 'arrived');
/** Whoever hears from the savings service says it here. What is no longer there needn't be waited for next time. */
export function heardOfSavings(user: string, now: Overview): void {
  if (!now.wallet) without = user;
  else if (without === user) without = null;
  // While the network can't be seen, nobody says that it is gone.
  if (now.savings !== null || !now.wallet) memory.keep(user, now.wallet && isIn(now) ? now.at.map(low) : []);
}

/** Right before they are switched on: from here on "there are none" isn't known any more, also when the answer to that is lost. */
export function maybeSavings(user: string): void {
  if (memory.last(user)?.length === 0) memory.forget(user);
}

const reading: Store<Known<Overview> | null> = derive((get) => {
  const user = get(userId);
  if (user === null || !joined || !get(joined.runs)) return null;
  const now = get(joined.said);
  if (now.is === 'known') heardOfSavings(user, now.value);
  return now;
});

export interface InSavings {
  readonly worth: Dec;
  /** The block it was read at, and the wallet on the same network. */
  readonly read?: Way['read'];
}
const readAt = ({ asOf, dollars }: Overview): Pick<Way, 'read'> =>
  asOf ? { read: { id: `wallet-${dollars.chainId}`, block: Number(asOf.block) } } : {};
/** Null: nobody needs to hear of them. Somebody who has none finds the way in here once they answer, with nothing in it. */
export function inSavings(get: Get): Answer<InSavings> | null {
  const user = get(userId);
  if (user === null || !joined) return null;
  const [runs, now, last] = [get(joined.runs), get(reading), memory.last(user)];
  const hadNone = last === null ? runs === false && !memory.had(user) : last.length === 0;
  // "None" is from the last time, and since then they may have been switched on, here or on another device. So the total waits for the answer.
  if (now?.is === 'loading') return LOADING;
  if (runs === null) return hadNone ? null : LOADING;
  const unread = without === user ? null : AWAY;
  if (!now) {
    const away = joined.away ? get(joined.away) : false;
    // Where nobody can say whether they are down or were never here, whoever ever heard of them here is told.
    return !hadNone || away || (away === null && last !== null) ? unread : null;
  }
  if (!('value' in now)) return unread;
  if (now.is === 'old' && Date.now() - now.at > OLD_MS) return unread;
  const { savings } = now.value;
  if (savings === null) return unread;
  return { value: { worth: savings.worth, ...readAt(now.value) }, at: now.at, ...(now.is === 'old' ? { late: true } : {}) };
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
  const read = readAt(now.value);
  return now.value.moves.flatMap((one): Way[] => {
    const { id, way, state, amount, transaction } = one;
    if (state === 'not_done' || isLate(one)) return [];
    const [from, to] = way === 'in' ? (['wallet', 'savings'] as const) : (['savings', 'wallet'] as const);
    return [
      {
        id,
        from,
        to,
        asset: 'USDC',
        amount,
        takes: amount,
        ...read,
        ...(state === 'sending' ? { unsaid: true } : { there: true, ...(transaction?.block ? { block: Number(transaction.block) } : {}) }),
      },
    ];
  });
};
