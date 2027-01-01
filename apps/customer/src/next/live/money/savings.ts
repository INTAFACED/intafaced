/**
 * What of the wallet's dollars lies in savings, for a person's total and for the list of what moved. It is theirs: what goes in or comes back only changes
 * its place. What reads it comes in a file of its own (`live/rooms/savings`), so it is joined where the page is put together (`live/index.ts`).
 */
import type { Overview } from '@intafaced/savings-contract';
import { add, dec, str, sub, ZERO } from '../../../data/decimal';
import type { Dec, Known, Live } from '../../plug';
import { userId } from '../services';
import { derive, LOADING, reached, type Answer, type Get, type Store } from '../store';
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
/** Money can have gone in since their last answer, so what that said stands nowhere any more. */
const PASSED = { ...AWAY, over: true } as const;
const OLD_MS = 45_000;
/** So many blocks after the one it landed in, or so long after it was decided where no block is known, every other place has been read again. */
const LATELY = 300,
  LATELY_MS = 4 * 60_000;
const isLate = ({ asOf }: Overview, { state, at, transaction }: Overview['moves'][number]): boolean =>
  state !== 'sending' &&
  (asOf && transaction?.block ? Number(asOf.block) - Number(transaction.block) > LATELY : Date.now() - Date.parse(at) > LATELY_MS);
/**
 * They said yes to this plan, and no answer has shown yet what became of it. Until then an answer from before that counts for nothing: money can lie in
 * savings that it doesn't know of. `over`: when the last try to hand the yes in ended. Null: it is on its way.
 */
interface Yes {
  readonly until: string;
  readonly over: number | null;
}
const yes = (() => {
  let all: ReadonlyMap<string, Yes> = new Map();
  const tells = new Set<() => void>();
  return {
    read: () => all,
    watch: (tell: () => void) => (tells.add(tell), () => void tells.delete(tell)),
    set(user: string, one: Yes | null): void {
      const next = new Map(all);
      if (one) next.set(user, one);
      else next.delete(user);
      all = next;
      for (const tell of tells) tell();
    },
  };
})();
const shows = (now: Overview, { until }: Yes): boolean => now.plan?.until === until;
const low = (one: string): string => one.toLowerCase();
/** Switched on counts too: what goes in a moment later would be missing on a page that opens then. */
const isIn = ({ plan, savings, moves }: Overview): boolean =>
  plan !== null ||
  (savings !== null && dec(savings.worth) !== ZERO) ||
  moves.some((one) => one.state === 'sending' || one.state === 'arrived');
/**
 * Their service knows of no yes of theirs and of no dollar that ever went in, and nothing goes in without it. So there is nothing, also while the network
 * can't be seen, as for somebody whose wallet was made a moment ago.
 */
const neverSaved = ({ state, plan, canSignStop, moves, elsewhere }: Overview): boolean =>
  state === 'off' && plan === null && !canSignStop && moves.length === 0 && elsewhere === undefined;
/** Whoever hears from the savings service says it here. What is no longer there needn't be waited for next time. */
export function heardOfSavings(user: string, now: Overview): void {
  if (!now.wallet) without = user;
  else if (without === user) without = null;
  const sent = yes.read().get(user);
  if (sent && !shows(now, sent)) return;
  // While the network can't be seen, nobody says that it is gone.
  if (now.savings !== null || !now.wallet) memory.keep(user, now.wallet && isIn(now) ? now.at.map(low) : []);
}

/**
 * Right before the yes to this plan goes out: from here on nobody knows what lies in savings until they are read again, also when the answer to the yes is
 * lost. Whoever sent it says here when the last try is over.
 */
export function maybeSavings(user: string, { until }: Pick<NonNullable<Overview['plan']>, 'until'>): () => void {
  if (!memory.last(user)?.length) memory.maybe(user);
  yes.set(user, { until, over: null });
  return () => {
    if (yes.read().get(user)?.until === until) yes.set(user, { until, over: performance.now() });
  };
}
/** The savings were read, asked for at this moment of `performance.now()`. Asked after the yes was over, it is what became of it, whatever it says. */
export function readSavings(user: string, now: Overview, asked: number): void {
  const over = yes.read().get(user)?.over ?? null;
  if (over === null || asked < over) return;
  yes.set(user, null);
  heardOfSavings(user, now);
}
/** From when on money can have gone in since this answer, by what it says itself. Null: nothing was due, or it is told among the moves. */
const dueFrom = ({ state, next }: Overview): number | null => (state === 'starting' ? 0 : next && Date.parse(next.from));

const reading: Store<Known<Overview> | null> = derive((get) => {
  const user = get(userId);
  if (user === null || !joined || !get(joined.runs)) return null;
  const now = get(joined.said);
  if (now.is === 'known') heardOfSavings(user, now.value);
  return now;
});

export interface InSavings {
  readonly worth: Dec;
  /** What they made since the beginning: what lies there and all that came back, less all that went in. Left out: nothing ever went in. */
  readonly grown?: Dec;
  /** The block it was read at, and the wallet on the same network. */
  readonly read?: Way['read'];
}
const readAt = ({ asOf, dollars }: Overview): Pick<Way, 'read'> =>
  asOf ? { read: { id: `wallet-${dollars.chainId}`, block: Number(asOf.block) } } : {};
/** All three are of one block, so a move that no list shows yet never looks like something they made. */
export const grownBy = ({ worth, putIn, takenOut }: { readonly worth: Dec; readonly putIn: Dec; readonly takenOut: Dec }): Dec =>
  str(sub(add(dec(worth)!, dec(takenOut)!), dec(putIn)!));
/** Null: nobody needs to hear of them. Somebody who has none finds the way in here once they answer, with nothing in it. */
export function inSavings(get: Get): Answer<InSavings> | null {
  const user = get(userId);
  if (user === null || !joined) return null;
  const [runs, now, last] = [get(joined.runs), get(reading), memory.last(user)];
  const hadNone = last === null ? runs === false && !memory.had(user) : last.length === 0;
  // "None" is from the last time, and since then they may have been switched on, here or on another device. So the total waits for the answer.
  if (now?.is === 'loading') return LOADING;
  if (runs === null) return hadNone ? null : LOADING;
  const sent = get(yes).get(user);
  const passed = sent !== undefined && !(now && 'value' in now && shows(now.value, sent));
  const unread = without === user ? null : passed ? PASSED : AWAY;
  if (!now) {
    const away = joined.away ? get(joined.away) : false;
    // Null: nobody can say whether they are down or were never here. That is told too, also on a device that never heard of them.
    return !hadNone || away !== false ? unread : null;
  }
  if (!('value' in now)) return unread;
  if (passed) return now.is === 'known' ? LOADING : unread;
  if (now.is === 'old') {
    const due = dueFrom(now.value);
    if (due !== null && get(reached(due))) return PASSED;
    if (Date.now() - now.at > OLD_MS) return unread;
  }
  const { savings } = now.value;
  if (savings === null)
    return now.is === 'known' && now.value.wallet && neverSaved(now.value) ? { value: { worth: '0' }, at: now.at } : unread;
  return {
    value: { worth: savings.worth, ...(dec(savings.putIn) === ZERO ? {} : { grown: grownBy(savings) }), ...readAt(now.value) },
    at: now.at,
    ...(now.is === 'old' ? { late: true } : {}),
  };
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
  // At the wallet they had before, none of it leaves the one they have now or comes to it.
  if (!now || !('value' in now) || now.value.elsewhere) return [];
  const read = readAt(now.value);
  return now.value.moves.flatMap((one): Way[] => {
    const { id, way, state, amount, transaction } = one;
    if (state === 'not_done' || isLate(now.value, one)) return [];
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
