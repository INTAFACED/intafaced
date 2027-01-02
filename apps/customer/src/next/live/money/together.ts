/**
 * Everything they have, over all their wallets: one answer, whichever of them is open. Each wallet is counted as if it were the open one, with the trading
 * account behind it, and what is on its way between two of them once. What belongs to the person and to no wallet, such as their savings, counts with the
 * one we made. Trading, paying and every limit go on asking the open wallet alone (`index.ts`).
 */
import type { Scaled } from '../../../data/decimal';
import type { Account, Change, Dec, Known, Live, Point, Range, Time } from '../../plug';
import type { Elsewhere, Gap } from '../../plug/money';
import * as account from '../account';
import { owner, userId } from '../services';
import { still } from '../../base/known';
import { asIn, derive, has, lazyLive, lensOn, live, LOADING, map, perKey, type Answer, type Get, type Lens, type Store } from '../store';
import { copyStands, isUnconnected } from './copied';
import * as open from './index';
import { asAnswer } from './index';
import { calledWallet, type Moved } from './moved';
import { createPlaceMemory } from './place-memory';
import { homeNow, walletsRead } from './reads';
import { within } from './past';
import * as then from './then';
import type { Ends, Sums } from './together-sums';

export interface Their {
  readonly address: string;
  readonly ours: boolean;
  readonly open: boolean;
  /** Null: the open one, which every other figure on the page is of already. */
  readonly as: Lens | null;
}
export interface Wallets {
  /** In the same order whichever is open. */
  readonly all: readonly Their[];
  /** A copied account is a total of its own, so it is in no sum with theirs. */
  readonly copies: readonly Their[];
  /** What nobody reads of their other wallets: that they couldn't be read, or which one is blocked. Whoever adds up says it, and has a part. */
  readonly unread: readonly Gap[];
}
const NO_GAPS: readonly Gap[] = [];
const OTHERS = 'Your other wallets couldn’t be read';
const gapOf = (id: string, words: string, since = 0): Gap => ({ id, where: 'wallet', words, asset: null, amount: null, since });
/** The same store, as that wallet sees it. */
export const seenBy = <T>(one: Their, store: Store<T>): Store<T> => (one.as ? asIn(one.as, store) : store);
export const called = (one: Their): string => calledWallet(one);

const memory = createPlaceMemory('wallets-at');
const copies = derive((get) => copyStands(get));
/** As that wallet sees it: our service says that it was never connected for trading. */
export const unconnected = derive((get) => isUnconnected(get));
/** Null: the open wallet is all there is, or it stands on a copied account, which is everything by itself. */
export const wallets: Store<Answer<Wallets | null>> = derive((get): Answer<Wallets | null> => {
  const [{ address: here }, user, copied] = [get(owner), get(userId), get(copies)];
  const alone = { value: null, at: Date.now() };
  if (here === null || user === null) return alone;
  if (!has(copied)) return copied.missing === 'loading' ? LOADING : alone;
  if (copied.value) return alone;
  const address = here.toLowerCase();
  const read = walletsRead(get);
  const home = homeNow(get);
  const ours = { address, ours: address === home, open: true };
  if (!has(read)) {
    // nearly everybody has one wallet, and where this browser knows that, nobody waits for an answer that says so. Whoever had more would see a part first
    const last = memory.last(user);
    const hasMore = (home !== null && home !== address) || last?.some((one) => one !== address) === true;
    if (read.missing === 'loading') return hasMore || last === null ? LOADING : alone;
    const unread = [gapOf('wallet-others', hasMore ? OTHERS : 'Whether you have other wallets couldn’t be read', Date.now())];
    return { value: { all: [{ ...ours, as: null }], copies: [], unread }, at: Date.now() };
  }
  const known = read.value.all;
  memory.keep(
    user,
    known.map((one) => one.address),
  );
  const named = [...known, ...(known.some((one) => one.address === address) ? [] : [{ address, ours: false }])];
  const unread = read.value.blocked.flatMap((one) =>
    one === address
      ? []
      : [
          gapOf(
            `wallet-blocked-${one}`,
            `Y${calledWallet({ address: one, ours: false }).slice(1)} is blocked, so it isn’t counted`,
            Date.now(),
          ),
        ],
  );
  if (named.length < 2 && unread.length === 0) return alone;
  const main = read.value.home ?? address;
  const isFirst = (one: { readonly address: string }) => (one.address === main ? 0 : 1);
  const all = named
    .toSorted((a, b) => isFirst(a) - isFirst(b) || (a.address < b.address ? -1 : 1))
    .map((one): Their => {
      const open = one.address === address;
      const as = open && one.address === main && !get(unconnected) ? null : lensOn(one.address, one.address === main);
      return { ...one, open, as };
    });
  const stand = all.map((one) => ({ one, is: one.as === null || one.open ? copied : get(seenBy(one, copies)) }));
  if (stand.some(({ is }) => !has(is) && is.missing === 'loading')) return LOADING;
  const isCopy = ({ is }: (typeof stand)[number]) => has(is) && is.value;
  const of = (rows: typeof stand) => rows.map(({ one }) => one);
  return { value: { all: of(stand.filter((one) => !isCopy(one))), copies: of(stand.filter(isCopy)), unread }, at: read.at };
});
export const theirs = (get: Get): readonly Their[] | null => {
  const now = get(wallets);
  return has(now) ? (now.value?.all ?? null) : null;
};
/** What nobody reads of their other wallets. Whoever adds them up, or says that there is nothing, has to say this beside it. */
export const unreadOf = (get: Get): readonly Gap[] => {
  const now = get(wallets);
  return has(now) ? (now.value?.unread ?? NO_GAPS) : NO_GAPS;
};
const isAlone = (get: Get): boolean | 'loading' => {
  const now = get(wallets);
  return has(now) ? now.value === null : 'loading';
};
/** The sums themselves, for whoever has several. Nearly everybody has one wallet, so no page starts with them. */
const sums = lazyLive<Sums>(() => import('./together-sums').then(({ sums: here }) => still({ is: 'known', value: here, at: 0 })));
/** One of theirs alone goes on exactly as before. */
function overAll<T>(own: Store<Known<T>>, sum: (all: Sums) => Store<Known<T>>): Live<T> {
  return derive((get): Known<T> => {
    const alone = isAlone(get);
    if (alone === true) return get(own);
    const all = alone === false ? get(sums) : ({ is: 'loading' } as const);
    return 'value' in all ? get(sum(all.value)) : all;
  });
}

export interface Total {
  /** Exact. Null: nobody knows what the open one holds. */
  readonly everything: Dec | null;
  /** A place of one of them doesn't answer: it is the last whole sum then, of this time. */
  readonly since?: Time;
  /** A place is missing in that sum, so it is less than they have, or had then. */
  readonly part?: true;
  /** What is missing of it, beside what is missing of the open one (`gaps` in `index.ts`). */
  readonly gaps: readonly Gap[];
  readonly others: readonly Elsewhere[];
  /** What stands in the sum and lies in no wallet. */
  readonly flying: Scaled;
}
/** Null: `have` is all of it. */
const NONE = still<null>({ is: 'known', value: null, at: 0 });
export const total: Live<Total | null> = overAll(NONE, (all) => all.total);

const partOf = (all: Total): Pick<Account, 'part'> => (all.part && all.everything !== null ? { part: true } : {});
const withAll = (now: Known<Account>, all: Total, drawn: boolean): Known<Account> => {
  if (!('value' in now)) return now;
  const { everything: here, ...rest } = now.value;
  const isWhole = all.everything !== null && (drawn || all.since === undefined);
  // trading's own answer can grow old by itself, and the sum with it
  const value = {
    ...rest,
    ...(drawn ? partOf(all) : {}),
    ...(here === undefined ? {} : { here }),
    ...(isWhole ? { everything: all.everything! } : {}),
  };
  return drawn && all.since !== undefined ? { is: 'old', value, at: all.since } : { ...now, value };
};
const withTotal = (own: Live<Account>, drawn: boolean): Live<Account> =>
  derive((get): Known<Account> => {
    const [now, all, alone] = [get(own), asAnswer(get(total)), isAlone(get)];
    if (alone === true || !('value' in now)) return now;
    if (has(all) && all.value) return withAll(now, all.value, drawn);
    // a part of it would stand there as all they have
    return withAll(now, { everything: null, gaps: [], others: [], flying: 0n }, false);
  });
/** The open wallet's account, with `everything` over all of theirs. What it alone holds is in `here`. */
export const ownAccount = withTotal(open.ownAccount, false);
/** The same, only to be drawn (`plug.seen`): while a place doesn't answer it has the last whole total, and says from when that is. */
const drawnWhole = withTotal(open.ownAccount, true);
const NO_TRADING = {
  equity: null,
  free: null,
  inTrading: null,
  openProfit: null,
  withdrawable: '0',
  marginUsed: '0',
  unread: ['withdrawable'],
} as const;
/**
 * The open one was never connected for trading, so the exchange tells nothing of it and nobody trades with it. What all of them hold is known all the same,
 * and stands there beside the gap that says so. Whoever trades asks `ownAccount`, which goes on knowing nothing.
 */
const drawnTogether = derive((get): Known<Account> => {
  const now = get(drawnWhole);
  if ('value' in now || !get(unconnected)) return now;
  const [all, here] = [asAnswer(get(total)), theirs(get)?.find((one) => one.open)];
  const own = here && asAnswer(get(seenBy(here, open.have)));
  if (!has(all) || !all.value || all.value.everything === null || !own || !has(own) || own.value.everything === null) return now;
  const value: Account = { ...NO_TRADING, ...partOf(all.value), everything: all.value.everything, here: own.value.everything };
  return all.value.since === undefined ? { is: 'known', value, at: all.at } : { is: 'old', value, at: all.value.since };
});
export const drawnAccount: Live<Account> = derive((get) => get(isAlone(get) === true ? open.drawnAccount : drawnTogether));
const UNREAD: readonly Gap[] = [gapOf('wallet-others', OTHERS)];
/** What is missing of the total: of the open wallet, and of the others by their names. */
export const missing: Live<readonly Gap[]> = derive((get): Known<readonly Gap[]> => {
  const [own, all] = [get(open.gaps), asAnswer(get(total))];
  // without what adds them up nobody can say what they hold
  const more = has(all) ? (all.value?.gaps ?? NO_GAPS) : all.missing === 'unread' ? UNREAD : NO_GAPS;
  if (!('value' in own)) return own;
  // nothing can be on its way in a trading account that there never was
  const isKnown = has(all) && all.value !== null && all.value.everything !== null && get(unconnected);
  const mine = isKnown ? own.value.filter((one) => one.id !== 'between') : own.value;
  return more.length === 0 && mine.length === own.value.length ? own : { ...own, value: [...mine, ...more] };
});
const NO_OTHERS: readonly Elsewhere[] = [];
/** Their wallets beside the open one. They are in the total, and in nothing that the open one trades or pays with. */
export const elsewhere: Live<readonly Elsewhere[]> = live(account.whose, (get) =>
  map(asAnswer(get(total)), (all) => all?.others ?? NO_OTHERS),
);

// ---------------------------------------------------------------- what it did

/** Of each of these lists the moves that an earlier one has too: between two of their own wallets, and so one move. By their ids. */
export function toldOnce(lists: readonly (readonly Moved[])[]): readonly ReadonlySet<string>[] {
  const told = new Set<string>();
  return lists.map((moved) => {
    const again = moved.flatMap((one) => (one.crosses !== undefined && told.has(one.crosses) ? [one.id] : []));
    for (const { crosses } of moved) if (crosses !== undefined) told.add(crosses);
    return new Set(again);
  });
}
/** The two ends of a range, over all of them. For whoever tells what it is made of line by line (`rooms.ts`). */
const pasts = perKey((range) => {
  const own = live(account.whose, (get) =>
    map(then.answer(get(then.pastFor(`${range} everything`))), (now): Ends => {
      const rows = within(now, range as Range);
      return { first: rows[0]!, last: rows.at(-1)! };
    }),
  );
  return overAll(own, (all) => all.past(range));
});
export const pastOver = (range: Range) => pasts(range);
const changes = perKey((range) => overAll(then.change(range as Range, 'everything'), (all) => all.change(range)));
/** What everything did in a range, over all their wallets. */
export const change = (range: Range, of: then.Of = 'trading'): Live<Change> =>
  of === 'everything' ? changes(range) : then.change(range, of);
const sinces = perKey((from) => overAll(then.changeSince(Number(from)), (all) => all.changeSince(from)));
export const changeSince = (from: Time): Live<Change> => sinces(String(from));
export function changeUntil(range: Range, until: Time, of: then.Of = 'trading'): Change | null {
  const all = of === 'everything' ? theirs((one) => one.read()) : null;
  if (all === null) return then.changeUntil(range, until, of);
  const here = sums.read();
  return 'value' in here ? here.value.changeUntil(all, range, until) : null;
}
const lines = perKey((range) => overAll(then.worth(range as Range, 'everything'), (all) => all.line(range)));
export const worth = (range: Range, of: then.Of = 'trading'): Live<readonly Point[]> =>
  of === 'everything' ? lines(range) : then.worth(range, of);
export const fees = perKey((range) => overAll(then.fees(range), (all) => all.fees(range)));
export const began: Live<Time | null> = overAll(then.began, (all) => all.began);
