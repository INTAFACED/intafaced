/**
 * Everything they have, over all their wallets: one answer, whichever of them is open. Each wallet is counted as if it were the open one, with the trading
 * account behind it, and what is on its way between two of them once. What belongs to the person and to no wallet, such as their savings, counts with the
 * one we made. Trading, paying and every limit go on asking the open wallet alone (`index.ts`).
 */
import { add, dec, str, sub, sumOf, ZERO, type Scaled } from '../../../data/decimal';
import { CENT, centsNear, sharedCents } from '../../base/cents.ts';
import { lacks } from '../../base/total';
import type { Account, Change, Dec, Known, Live, Point, Range, Time } from '../../plug';
import type { Elsewhere, ElsewhereCoin, Gap } from '../../plug/money';
import * as account from '../account';
import { owner, userId } from '../services';
import { asIn, derive, has, lensOn, live, LOADING, map, perKey, through, type Answer, type Get, type Lens, type Store } from '../store';
import { copyStands, isUnconnected } from './copied';
import { crossing, type Crossing } from './crossing';
import type { Have } from './have';
import * as open from './index';
import { asAnswer, elsewhereOf, have, type LiesElsewhere } from './index';
import { listed } from './lists';
import { calledWallet, type Moved } from './moved';
import { createPlaceMemory } from './place-memory';
import { homeNow, walletsRead } from './reads';
import { changeIn, HOLE, isAbout, lineOf, notesIn, pointsIn, spanOf, type Span } from './spans';
import { holed, within, type Moment } from './past';
import * as then from './then';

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
  /** Whether they have more wallets couldn't be read. */
  readonly unread: boolean;
}
/** The same store, as that wallet sees it. */
export const seenBy = <T>(one: Their, store: Store<T>): Store<T> => (one.as ? asIn(one.as, store) : store);
export const called = (one: Their): string => calledWallet(one);

const memory = createPlaceMemory('wallets-at');
const copies = derive((get) => copyStands(get));
const unconnected = derive((get) => isUnconnected(get));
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
    // nearly everybody has one wallet, and doesn't wait for an answer that says so. Whoever had more would see a part of it first
    const hasMore = (home !== null && home !== address) || memory.last(user)?.some((one) => one !== address) === true;
    if (!hasMore) return alone;
    return read.missing === 'loading' ? LOADING : { value: { all: [{ ...ours, as: null }], copies: [], unread: true }, at: Date.now() };
  }
  const known = read.value.all;
  memory.keep(
    user,
    known.map((one) => one.address),
  );
  const named = [...known, ...(known.some((one) => one.address === address) ? [] : [{ address, ours: false }])];
  if (named.length < 2) return alone;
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
  return { value: { all: of(stand.filter((one) => !isCopy(one))), copies: of(stand.filter(isCopy)), unread: false }, at: read.at };
});
const theirs = (get: Get): readonly Their[] | null => {
  const now = get(wallets);
  return has(now) ? (now.value?.all ?? null) : null;
};
/** What a sum over all of them belongs to. It is the same one after they switched to another of their wallets. */
const whose = (get: Get): string => {
  const all = theirs(get);
  if (all === null) return account.whose(get);
  return all.map((one) => get(seenBy(one, whoseNow))).join(' ');
};
const whoseNow = derive((get) => account.whose(get));

interface Flying extends Crossing {
  /** By the wallet that isn't the open one, where one of its two ends is. */
  readonly with: ReadonlyMap<string, Scaled>;
}
/** What is on its way between any two of them. */
const flying: Store<Answer<Flying>> = derive((get): Answer<Flying> => {
  const all = theirs(get) ?? [];
  const pairs = all.flatMap((to) => all.flatMap((from) => (from === to ? [] : [{ from, to }])));
  const read = pairs.map(({ from, to }) => ({
    from,
    to,
    is: get(seenBy(to, crossing(from.as ?? lensOn(from.address, isHome(from, all))))),
  }));
  if (read.some(({ is }) => !has(is) && is.missing === 'loading')) return LOADING;
  const told = read.flatMap(({ from, to, is }) => (has(is) ? [{ from, to, is: is.value }] : []));
  const by = new Map<string, Scaled>();
  for (const { from, to, is } of told) {
    const other = to.open ? from : to;
    if (is.worth !== ZERO) by.set(other.address, add(by.get(other.address) ?? ZERO, is.worth));
  }
  return {
    value: {
      all: told.flatMap(({ is }) => is.all),
      worth: sumOf(told.map(({ is }) => is.worth)),
      unknown: told.flatMap(({ is }) => is.unknown),
      with: by,
      ...(told.some(({ is }) => is.apart) ? { apart: true as const } : {}),
    },
    at: Math.min(Date.now(), ...read.flatMap(({ is }) => (has(is) ? [is.at] : []))),
  };
});
const isHome = (one: Their, all: readonly Their[]): boolean => one === all[0];

/** A gap of a wallet that isn't the open one, in words that say which one it is. */
function namedFor(words: string, wallet: string): string {
  const whole = wallet[0]!.toUpperCase() + wallet.slice(1);
  if (words.startsWith('Your trading account')) return words.replace('Your trading account', `The trading account of ${wallet}`);
  if (words.startsWith('Your wallet')) return words.replace('Your wallet', whole);
  if (words.includes('in your wallet')) return words.replace('in your wallet', `in ${wallet}`);
  const unread = ' couldn’t be read';
  return words.endsWith(unread) ? `${words.slice(0, -unread.length)} in ${wallet}${unread}` : `${words}, in ${wallet}`;
}
const isOwn = ({ where }: Gap): boolean => where === null || where === 'wallet' || where === 'trading';
/** What of the others isn't counted. What belongs to no wallet is named with the open one already, and what may leave another one is no part of a total. */
const gapsOf = (one: Their, { gaps }: Have): readonly Gap[] =>
  one.open
    ? []
    : gaps
        .filter(
          (gap) =>
            isOwn(gap) && !gap.aside && !gap.unconnected && (lacks(gap.id) || (gap.id.startsWith('price-') && !gap.id.endsWith('-unsure'))),
        )
        .map((gap) => ({ ...gap, id: `${gap.id}-at-${one.address}`, words: namedFor(gap.words, called(one)) }));

export interface Total {
  /** Exact. Null: nobody knows what the open one holds. */
  readonly everything: Dec | null;
  /** A place of one of them doesn't answer: it is the last whole sum then, of this time. */
  readonly since?: Time;
  /** What is missing of it, beside what is missing of the open one (`gaps` in `index.ts`). */
  readonly gaps: readonly Gap[];
  readonly others: readonly Elsewhere[];
  /** What stands in the sum and lies in no wallet. */
  readonly flying: Scaled;
}
const lasts = { one: null as { readonly whose: string; readonly sum: Scaled; readonly at: Time } | null };
/** Null: `have` is all of it. */
export const total: Live<Total | null> = live(whose, (get): Answer<Total | null> => {
  const now = get(wallets);
  if (!has(now) || now.value === null) return now as Answer<null>;
  const { all, copies: apart, unread } = now.value;
  const [ways, rows] = [get(flying), all.map((one) => ({ one, is: asAnswer(get(seenBy(one, have))) }))];
  if ([ways, ...rows.map(({ is }) => is)].some((one) => !has<unknown>(one) && one.missing === 'loading')) return LOADING;
  const since = Date.now();
  const gaps: Gap[] = rows.flatMap(({ one, is }): readonly Gap[] => {
    if (has(is)) return gapsOf(one, is.value);
    const gap = { where: 'wallet' as const, asset: null, amount: null, since };
    return [
      {
        ...gap,
        id: `wallet-at-${one.address}`,
        words: namedFor('Your wallet couldn’t be read', called(one)),
        why: is.missing === 'unread' ? is.why : '',
      },
    ];
  });
  if (unread)
    gaps.push({ id: 'wallet-others', where: 'wallet', words: 'Your other wallets couldn’t be read', asset: null, amount: null, since });
  if (has(ways))
    for (const { id, asset, amount } of ways.value.unknown)
      gaps.push({
        id: `between-${id}`,
        where: null,
        words: `Whether ${amount} ${asset} has arrived in your other wallet is unknown`,
        asset,
        amount,
        since,
      });
  const read = rows.flatMap(({ one, is }) => (has(is) ? [{ one, is: is.value, at: is.at, late: is.late }] : []));
  const fly = has(ways) ? ways.value.worth : ZERO;
  const open = read.find(({ one }) => one.open);
  const sumBy = (of: (have: Have) => Dec | null) => sumOf([fly, ...read.map(({ is }) => dec(of(is)) ?? ZERO)]);
  const exact = open && open.is.everything !== null ? sumBy((is) => is.everything) : null;
  const key = `${whose(get)} ${gaps.map(({ id }) => id).join()}`;
  const before = lasts.one?.whose === key ? lasts.one : null;
  const isApart = has(ways) && ways.value.apart === true;
  // a page that has just been opened has no sum from before, and none that is wrong for a moment
  if (isApart && !before) return LOADING;
  const silent = read.flatMap(({ is }) => (is.stands ? [is.stands.since] : []));
  const stands = isApart ? before!.sum : silent.length > 0 ? sumBy((is) => (is.stands ? is.stands.everything : is.everything)) : null;
  if (exact !== null && stands === null) lasts.one = { whose: key, sum: exact, at: since };
  const everything = exact === null ? null : (stands ?? exact);
  return {
    value: {
      everything: everything === null ? null : str(everything),
      ...(silent.length > 0 ? { since: Math.min(...silent) } : {}),
      gaps,
      others: othersOf(get, everything, { all, copies: apart }, has(ways) ? ways.value.with : new Map()),
      flying: fly,
    },
    at: Math.min(now.at, ...read.map(({ at }) => at)),
    ...(read.some(({ late }) => late) ? { late: true } : {}),
  };
});
/** What one of them is made of, in cents that come to it. */
function coinsIn(made: LiesElsewhere['made']['wallet'], whole: Scaled): readonly ElsewhereCoin[] {
  const cents = sharedCents(
    made.map(({ of }) => ({ of, last: 0 })),
    whole,
  );
  return made.map(({ of, ...coin }, i) => ({ ...coin, value: str(of), cents: str(cents[i]!) }));
}
/** The wallets that aren't open, in cents that come to the total with what the page writes of the open one. */
function othersOf(
  get: Get,
  everything: Scaled | null,
  { all, copies: apart }: Pick<Wallets, 'all' | 'copies'>,
  by: ReadonlyMap<string, Scaled>,
): readonly Elsewhere[] {
  const mine = asAnswer(get(have));
  const rows = all
    .filter((one) => !one.open)
    .map((one) => ({ one, is: asAnswer(get(seenBy(one, have))) }))
    .map(({ one, is }) => ({
      address: one.address,
      ours: one.ours,
      ...elsewhereOf(has(is) ? is.value : null),
      on: by.get(one.address) ?? ZERO,
    }));
  const own = has(mine) && !mine.value.stands ? dec(mine.value.everything) : null;
  if (own !== null && everything !== null && rows[0]) {
    // what is on its way between one of them and the trading account behind it lies in neither
    const rest = sub(sub(everything, own), sumOf(rows.flatMap(({ wallet, trading, on }) => [wallet ?? ZERO, trading ?? ZERO, on])));
    if (rest > ZERO) rows[0] = { ...rows[0], on: add(rows[0].on, rest) };
  }
  const parts = rows.flatMap(({ wallet, trading, on }) => [wallet ?? ZERO, trading ?? ZERO, on]);
  const rest = own !== null && everything !== null ? sub(centsNear(everything), centsNear(own)) : centsNear(sumOf(parts));
  const near = sub(rest, sumOf(parts.map(centsNear)));
  // more than a cent for each is no rounding: a moment apart, each says what it is
  const isClose = near <= CENT * BigInt(parts.length) && -near <= CENT * BigInt(parts.length);
  const cents = isClose
    ? sharedCents(
        parts.map((of) => ({ of, last: 0 })),
        rest,
      )
    : parts.map(centsNear);
  return [
    ...rows.flatMap(({ address, ours, wallet, trading, made, on }, i): Elsewhere[] => {
      const [a, b, c] = cents.slice(i * 3, i * 3 + 3) as [Scaled, Scaled, Scaled];
      if (wallet !== null && trading !== null && a === ZERO && b === ZERO && c === ZERO) return [];
      return [
        {
          address,
          ours,
          wallet: wallet === null ? null : str(a),
          trading: trading === null ? null : str(b),
          ...(on === ZERO ? {} : { onItsWay: str(c) }),
          ...(wallet === null || trading === null ? {} : { coins: [...coinsIn(made.wallet, a), ...coinsIn(made.trading, b)] }),
        },
      ];
    }),
    ...apart.map(({ address, ours }): Elsewhere => ({ address, ours, wallet: null, trading: null, copy: true })),
  ];
}

const withAll = (now: Known<Account>, all: Total, drawn: boolean): Known<Account> => {
  if (!('value' in now)) return now;
  const { everything: here, ...rest } = now.value;
  const isWhole = all.everything !== null && (drawn || all.since === undefined);
  const value = { ...rest, ...(here === undefined ? {} : { here }), ...(isWhole ? { everything: all.everything! } : {}) };
  return drawn && all.since !== undefined ? { is: 'old', value, at: all.since } : { ...now, value };
};
const withTotal = (own: Live<Account>, drawn: boolean): Live<Account> =>
  derive((get): Known<Account> => {
    const [now, all, alone] = [get(own), asAnswer(get(total)), isAlone(get)];
    if (alone === true || !('value' in now)) return now;
    if (has(all) && all.value) return withAll(now, all.value, drawn);
    // a part of it would stand there as all they have
    return withAll(now, { everything: null, gaps: [], others: [], flying: ZERO }, false);
  });
/** The open wallet's account, with `everything` over all of theirs. What it alone holds is in `here`. */
export const ownAccount = withTotal(open.ownAccount, false);
/** The same, only to be drawn (`plug.seen`): while a place doesn't answer it has the last whole total, and says from when that is. */
const drawnTogether = withTotal(open.ownAccount, true);
export const drawnAccount: Live<Account> = derive((get) => get(isAlone(get) === true ? open.drawnAccount : drawnTogether));
const NO_GAPS: readonly Gap[] = [];
/** What is missing of the total: of the open wallet, and of the others by their names. */
export const missing: Live<readonly Gap[]> = derive((get): Known<readonly Gap[]> => {
  const [own, all] = [get(open.gaps), asAnswer(get(total))];
  const more = has(all) && all.value ? all.value.gaps : NO_GAPS;
  if (more.length === 0 || !('value' in own)) return own;
  return { ...own, value: [...own.value, ...more] };
});
const NO_OTHERS: readonly Elsewhere[] = [];
/** Their wallets beside the open one. They are in the total, and in nothing that the open one trades or pays with. */
export const elsewhere: Live<readonly Elsewhere[]> = live(account.whose, (get) =>
  map(asAnswer(get(total)), (all) => all?.others ?? NO_OTHERS),
);

// ---------------------------------------------------------------- what it did

const LATELY_MS = 48 * 60 * 60_000;
/** What each of them has written down of moves to another one, with what it added there. */
const crossedIn = (moved: readonly Moved[]): readonly string[] =>
  moved.flatMap((one) => (one.crosses !== undefined && Date.now() - one.at < LATELY_MS ? [`${one.crosses}`] : []));
type Spanned = { readonly one: Their; readonly is: Span };
/**
 * What the sums of all wallets need beside them, so that what went between two counts once: what is on its way, and what lies in one already, or is gone
 * from it, while its own lists don't say so yet and the other's do.
 */
function looseIn(get: Get, spans: readonly Spanned[]): Scaled {
  const ways = get(flying);
  const fly = has(ways) ? ways.value.worth : ZERO;
  if (!spans.some(({ is }) => is.lies !== undefined)) return fly;
  const lists = new Map(
    spans.map(({ one }) => {
      const now = get(seenBy(one, listed));
      return [one, has(now) ? now.value.moved : []] as const;
    }),
  );
  const ids = new Map([...lists].map(([one, moved]) => [one, new Set(crossedIn(moved))]));
  const late = spans.flatMap(({ one, is }) => {
    if (is.lies === undefined) return [];
    const by = sub(is.lies, is.last.worth);
    const halves = spans.flatMap(({ one: other }) =>
      other === one
        ? []
        : lists.get(other)!.flatMap((move) => {
            const isTold = move.crosses === undefined || Date.now() - move.at >= LATELY_MS || ids.get(one)!.has(move.crosses);
            return isTold || (move.other !== null && move.other.toLowerCase() !== one.address) ? [] : [then.worthOf(get, move)];
          }),
    );
    const missing = sub(ZERO, sumOf(halves));
    return halves.length > 0 && isAbout(by, missing) ? [by] : [];
  });
  return sumOf([fly, ...late]);
}
/** The same span of every wallet, or why the sum of them isn't known. */
function spansOf(get: Get, all: readonly Their[], store: Store<Known<Span>>): Answer<readonly Spanned[]> {
  const rows: Spanned[] = [];
  let [at, late] = [Infinity, false];
  for (const one of all) {
    const is = then.answer(get(seenBy(one, store)));
    if (!has(is)) {
      if (is.missing === 'loading') return LOADING;
      if (isNothing(get, one)) continue;
      return one.open ? is : { ...is, why: `${namedFor('Your trading account', called(one))}: ${is.why}` };
    }
    rows.push({ one, is: is.value });
    [at, late] = [Math.min(at, is.at), late || is.late === true];
  }
  return rows.length === 0 ? LOADING : { value: rows, at, ...(late ? { late } : {}) };
}
/** Nothing lies there and nothing ever did, so it has no past that could be missing. */
function isNothing(get: Get, one: Their): boolean {
  const [now, lists] = [asAnswer(get(seenBy(one, have))), get(seenBy(one, listed))];
  return has(now) && now.value.everything !== null && dec(now.value.everything) === ZERO && has(lists) && lists.value.moved.length === 0;
}
const together = (get: Get, store: Store<Known<Span>>): Answer<Change> => {
  const all = theirs(get);
  if (all === null) return LOADING;
  return map(spansOf(get, all, store), (rows) =>
    changeIn(
      spanOf(
        rows.map(({ is }) => is),
        looseIn(get, rows),
      ),
    ),
  );
};
/** One of theirs alone goes on exactly as before. */
const isAlone = (get: Get): boolean | 'loading' => {
  const now = get(wallets);
  return has(now) ? now.value === null : 'loading';
};
function overAll<T>(own: Store<Known<T>>, work: (get: Get) => Answer<T>): Live<T> {
  const sum = live(whose, work);
  return derive((get): Known<T> => {
    const alone = isAlone(get);
    return alone === 'loading' ? { is: 'loading' } : get(alone ? own : sum);
  });
}
/** The two ends of a range, over all of them. For whoever tells what it is made of line by line (`rooms.ts`). */
const pasts = perKey((range) => {
  const past = live(whose, (get) =>
    map(then.answer(get(then.pastFor(`${range} everything`))), (now) => {
      const rows = within(now, range as Range);
      return { first: rows[0]!, last: rows.at(-1)! };
    }),
  );
  const spans = then.spans(`${range} everything`);
  return overAll(past, (get): Answer<{ readonly first: Moment; readonly last: Moment }> => {
    const all = theirs(get);
    return all === null
      ? LOADING
      : map(spansOf(get, all, spans), (rows) =>
          spanOf(
            rows.map(({ is }) => is),
            looseIn(get, rows),
          ),
        );
  });
});
export const pastOver = (range: Range) => pasts(range);
/** Of each of these lists the moves that an earlier one has too: between two of their own wallets, and so one move. By their ids. */
export function toldOnce(lists: readonly (readonly Moved[])[]): readonly ReadonlySet<string>[] {
  const told = new Set<string>();
  return lists.map((moved) => {
    const again = moved.flatMap((one) => (one.crosses !== undefined && told.has(one.crosses) ? [one.id] : []));
    for (const { crosses } of moved) if (crosses !== undefined) told.add(crosses);
    return new Set(again);
  });
}
const changes = perKey((range) => {
  const spans = then.spans(`${range} everything`);
  return overAll(then.change(range as Range, 'everything'), (get) => together(get, spans));
});
/** What everything did in a range, over all their wallets. */
export const change = (range: Range, of: then.Of = 'trading'): Live<Change> =>
  of === 'everything' ? changes(range) : then.change(range, of);
const sinces = perKey((from) => overAll(then.changeSince(Number(from)), (get) => together(get, then.spansSince(from))));
export const changeSince = (from: Time): Live<Change> => sinces(String(from));
const now: Get = (one) => one.read();
export function changeUntil(range: Range, until: Time, of: then.Of = 'trading'): Change | null {
  const all = of === 'everything' ? theirs(now) : null;
  if (all === null) return then.changeUntil(range, until, of);
  const rows = all.flatMap((one) => {
    if (isNothing(now, one)) return [];
    return [{ one, is: one.as ? through(one.as, () => then.spanUntil(range, until, of)) : then.spanUntil(range, until, of) }];
  });
  const known = rows.flatMap(({ one, is }) => (is ? [{ one, is }] : []));
  if (known.length < rows.length || known.length === 0) return null;
  return changeIn(
    spanOf(
      known.map(({ is }) => is),
      looseIn(now, known),
    ),
  );
}

const lines = perKey((key): Live<readonly Point[]> => {
  const range = key as Range;
  return overAll(then.worth(range, 'everything'), (get): Answer<readonly Point[]> => {
    const all = theirs(get);
    if (all === null) return LOADING;
    const spans = spansOf(get, all, then.spans(`${range} everything`));
    if (!has(spans) && spans.missing === 'loading') return LOADING;
    const rows: Parameters<typeof lineOf>[0][number][] = [];
    for (const one of all) {
      const past = then.answer(get(seenBy(one, then.pastFor(`${range} everything`))));
      if (!has(past)) {
        if (past.missing === 'loading') return LOADING;
        if (isNothing(get, one)) continue;
        return past;
      }
      rows.push({ moments: within(past.value, range), stopped: past.value.stopped });
    }
    const loose = has(spans) ? looseIn(get, spans.value) : ZERO;
    return { value: holed(pointsIn(lineOf(rows, loose, HOLE[range]), str), HOLE[range]), at: Date.now() };
  });
});
export const worth = (range: Range, of: then.Of = 'trading'): Live<readonly Point[]> =>
  of === 'everything' ? lines(range) : then.worth(range, of);

export const fees = perKey((range) =>
  overAll(then.fees(range), (get): Answer<Dec> => {
    const all = theirs(get) ?? [];
    const rows: Scaled[] = [];
    for (const one of all) {
      const is = then.answer(get(seenBy(one, then.fees(range))));
      if (has(is)) rows.push(dec(is.value) ?? ZERO);
      else if (is.missing === 'loading' || !isNothing(get, one)) return is;
    }
    return { value: str(sumOf(rows)), at: Date.now() };
  }),
);
export const began: Live<Time | null> = overAll(then.began, (get): Answer<Time | null> => {
  const firsts: Time[] = [];
  for (const one of theirs(get) ?? []) {
    const is = then.answer(get(seenBy(one, then.began)));
    if (!has(is)) {
      if (is.missing === 'loading' || !isNothing(get, one)) return is;
    } else if (is.value !== null) firsts.push(is.value);
  }
  return { value: firsts.length > 0 ? Math.min(...firsts) : null, at: Date.now() };
});
/** For the months, which come in a file of their own (`statements.ts`). */
export { flying, isNothing, notesIn, overAll, theirs };
