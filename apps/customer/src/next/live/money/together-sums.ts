/** The sums over all their wallets (`together.ts`), in a file of their own: nobody with one wallet ever needs them. */
import { add, dec, str, sub, sumOf, ZERO, type Scaled } from '../../../data/decimal';
import { CENT, centsNear, sharedCents } from '../../base/cents.ts';
import { lacks } from '../../base/total';
import type { Change, Dec, Live, Point, Range, Time } from '../../plug';
import type { Elsewhere, ElsewhereCoin, Gap } from '../../plug/money';
import * as account from '../account';
import { derive, has, lensOn, live, LOADING, map, perKey, reached, through, type Answer, type Get, type Store } from '../store';
import type { Known } from '../../plug';
import { crossing, type Crossing } from './crossing';
import { lacksPlace, type Have } from './have';
import { asAnswer, elsewhereOf, have, HOLD_MS, type LiesElsewhere } from './index';
import { listed } from './lists';
import type { Moved } from './moved';
import { holed, within, type Moment } from './past';
import { changeIn, type Span } from './spans';
import { HOLE, isAbout, lineOf, pointsIn, spanOf } from './spans-sum';
import * as then from './then';
import { called, seenBy, theirs, unconnected, wallets, type Their, type Total, type Wallets } from './together';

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
export const flying: Store<Answer<Flying>> = derive((get): Answer<Flying> => {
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
/**
 * While money between two of them is in both reads or in neither, no sum of that moment is right. So for these seconds the last one that was stays, also
 * through a switch to the other wallet.
 */
export function createSteady<T>(): (get: Get, work: () => Answer<T>) => Answer<T> {
  let last: { readonly whose: string; readonly is: Answer<T> } | null = null;
  return (get, work) => {
    const [ways, of] = [get(flying), whose(get)];
    const isApart = has(ways) && ways.value.apart === true;
    if (isApart && last?.whose === of) return last.is;
    const is = work();
    if (!isApart && has(is)) last = { whose: of, is };
    return is;
  };
}
const isHome = (one: Their, all: readonly Their[]): boolean => one === all[0];

/** A gap of a wallet that isn't the open one, in words that say which one it is. */
function namedFor(words: string, wallet: string): string {
  const whole = wallet[0]!.toUpperCase() + wallet.slice(1);
  if (words.startsWith('Your trading account')) return words.replace('Your trading account', `The trading account of ${wallet}`);
  if (words.startsWith('Your wallet')) return words.replace('Your wallet', whole);
  if (words.includes('of your wallet')) return words.replace('of your wallet', `of ${wallet}`);
  if (words.includes('in your wallet')) return words.replace('in your wallet', `in ${wallet}`);
  const unread = ' couldn’t be read';
  return words.endsWith(unread) ? `${words.slice(0, -unread.length)} in ${wallet}${unread}` : `${words}, in ${wallet}`;
}
const isOwn = ({ where }: Gap): boolean => where === null || where === 'wallet' || where === 'trading' || where === 'orders';
/** What of the others isn't counted. What belongs to no wallet is named with the open one already, and what may leave another one is no part of a total. */
function gapsOf(one: Their, { gaps }: Have): readonly Gap[] {
  if (one.open) return [];
  // whoever hears that an account isn't counted isn't told the same of what is on its way there
  const isOff = gaps.some((gap) => gap.unconnected);
  return gaps
    .filter(
      (gap) =>
        isOwn(gap) &&
        !gap.aside &&
        !(gap.id === 'between' && isOff) &&
        (lacks(gap.id) || (gap.id.startsWith('price-') && !gap.id.endsWith('-unsure'))),
    )
    .map(({ unconnected, ...gap }) => ({
      ...gap,
      id: `${gap.id}-at-${one.address}`,
      // only the open one is offered to be connected
      words: unconnected ? `The trading account of ${called(one)} isn’t connected, so it isn’t counted` : namedFor(gap.words, called(one)),
    }));
}

/** Since when a transfer between two of them lies in both of its places, or in neither. */
const aparts = { one: null as { readonly whose: string; readonly since: Time } | null };
const UNSAID: Partial<Record<Gap['where'] & string, string>> = {
  wallet: 'Your wallet couldn’t be read',
  trading: 'Your trading account couldn’t be read',
  orders: 'Your wallet for orders couldn’t be read',
};
/**
 * What is missing of a wallet that isn't the open one although no line of `said` names it, whatever the cause: a place that nobody read, or a trading
 * account that counts as never used. Without this a cause that nobody thought of would be a smaller total that calls itself all they have.
 */
function unnamedOf(get: Get, one: Their, { places }: Have, said: readonly Gap[]): readonly Gap[] {
  if (one.open) return [];
  const isNever = get(seenBy(one, unconnected));
  return (['wallet', 'trading', 'orders'] as const).flatMap((where) => {
    const place = places.find((at) => at.where === where);
    const isLost = place ? place.read === 'unknown' && !place.aside : where !== 'orders';
    if ((!isLost && !(isNever && where === 'trading')) || said.some((gap) => gap.where === where)) return [];
    const words = namedFor(UNSAID[where]!, called(one));
    return [{ id: `${where}-unsaid-at-${one.address}`, where, words, asset: null, amount: null, since: Date.now() }];
  });
}

const lasts = { one: null as { readonly whose: string; readonly sum: Scaled; readonly at: Time } | null };
/** Null: `have` is all of it. */
const total: Live<Total | null> = live(whose, (get): Answer<Total | null> => {
  const now = get(wallets);
  if (!has(now) || now.value === null) return now as Answer<null>;
  const { all, copies: apart, unread } = now.value;
  const [ways, rows] = [get(flying), all.map((one) => ({ one, is: asAnswer(get(seenBy(one, have))) }))];
  if ([ways, ...rows.map(({ is }) => is)].some((one) => !has<unknown>(one) && one.missing === 'loading')) return LOADING;
  const since = Date.now();
  let lost = false;
  const gaps: Gap[] = rows.flatMap(({ one, is }): readonly Gap[] => {
    if (has(is)) {
      const said = gapsOf(one, is.value);
      const unsaid = unnamedOf(get, one, is.value, said);
      lost ||= unsaid.length > 0;
      return [...said, ...unsaid];
    }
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
  gaps.push(...unread);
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
  if (!isApart) aparts.one = null;
  else if (aparts.one?.whose !== whose(get)) aparts.one = { whose: whose(get), since };
  /** Nobody waits for it any longer: what each holds is said, and there is no sum of now. */
  const isLong = aparts.one !== null && get(reached(aparts.one.since + HOLD_MS));
  // a page that has just been opened has no sum from before, and none that is wrong for a moment
  if (isApart && !before && !isLong) return LOADING;
  if (isLong)
    gaps.push({
      id: 'between',
      where: null,
      words: 'Pending transfers between your wallets couldn’t be read',
      asset: null,
      amount: null,
      since,
    });
  const silent = [...read.flatMap(({ is }) => (is.stands ? [is.stands.since] : [])), ...(isLong && before ? [before.at] : [])];
  const stands = isApart
    ? (before?.sum ?? null)
    : silent.length > 0
      ? sumBy((is) => (is.stands ? is.stands.everything : is.everything))
      : null;
  // one that fell silent was in the sum with what it had said; whatever else is missing was missing in it
  const isPart =
    lost ||
    unread.length > 0 ||
    (has(ways) && ways.value.unknown.length > 0) ||
    rows.some(({ is }) => !has(is) || (is.value.stands ? is.value.stands.part : lacksPlace(is.value)));
  // nobody knows how much one of them has: that is no zero, and without it there is no total
  const lacksOne = read.some(({ is }) => is.undecided === true && (is.stands?.everything ?? null) === null);
  if (exact !== null && stands === null && !isApart && !lacksOne) lasts.one = { whose: key, sum: exact, at: since };
  // the open one has no sum of now either while its transfer can't be placed, and its last whole one is among those that stand
  const hasOpen = exact !== null || (open?.is.undecided === true && stands !== null);
  const everything = !hasOpen || lacksOne || (isApart && !before) ? null : (stands ?? exact);
  return {
    value: {
      everything: everything === null ? null : str(everything),
      ...(silent.length > 0 ? { since: Math.min(...silent) } : {}),
      ...(isPart ? { part: true as const } : {}),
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
export function isNothing(get: Get, one: Their): boolean {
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
/** The two ends of a range, over all of them. */
export interface Ends {
  readonly first: Moment;
  readonly last: Moment;
}
const past = perKey((range) => {
  const spans = then.spans(`${range} everything`);
  const steady = createSteady<Ends>();
  return live(whose, (get) =>
    steady(get, () => {
      const all = theirs(get);
      return all === null
        ? LOADING
        : map(spansOf(get, all, spans), (rows) =>
            spanOf(
              rows.map(({ is }) => is),
              looseIn(get, rows),
            ),
          );
    }),
  );
});
const change = perKey((range) => {
  const spans = then.spans(`${range} everything`);
  const steady = createSteady<Change>();
  return live(whose, (get) => steady(get, () => together(get, spans)));
});
const changeSince = perKey((from) => {
  const steady = createSteady<Change>();
  return live(whose, (get) => steady(get, () => together(get, then.spansSince(from))));
});
const now: Get = (one) => one.read();
function changeUntil(all: readonly Their[], range: Range, until: Time): Change | null {
  const rows = all.flatMap((one) => {
    if (isNothing(now, one)) return [];
    return [
      { one, is: one.as ? through(one.as, () => then.spanUntil(range, until, 'everything')) : then.spanUntil(range, until, 'everything') },
    ];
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

const line = perKey((key): Live<readonly Point[]> => {
  const range = key as Range;
  return live(whose, (get): Answer<readonly Point[]> => {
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
const fees = perKey((range) =>
  live(whose, (get): Answer<Dec> => {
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
const began: Live<Time | null> = live(whose, (get): Answer<Time | null> => {
  const firsts: Time[] = [];
  for (const one of theirs(get) ?? []) {
    const is = then.answer(get(seenBy(one, then.began)));
    if (!has(is)) {
      if (is.missing === 'loading' || !isNothing(get, one)) return is;
    } else if (is.value !== null) firsts.push(is.value);
  }
  return { value: firsts.length > 0 ? Math.min(...firsts) : null, at: Date.now() };
});

export interface Sums {
  readonly total: Live<Total | null>;
  readonly past: (range: string) => Live<Ends>;
  readonly change: (range: string) => Live<Change>;
  readonly changeSince: (from: string) => Live<Change>;
  readonly changeUntil: typeof changeUntil;
  readonly line: (range: string) => Live<readonly Point[]>;
  readonly fees: (range: string) => Live<Dec>;
  readonly began: Live<Time | null>;
}
export const sums: Sums = { total, past, change, changeSince, changeUntil, line, fees, began };
/** For the months, which come in a file of their own too (`statements.ts`). */
export const summed = <T>(work: (get: Get) => Answer<T>): Live<T> => live(whose, work);
