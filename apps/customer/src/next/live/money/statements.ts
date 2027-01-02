/** Prepare monthly statements when somebody opens them. The price history stays available to the desk independently. */
import type { KeptMonths } from '@intafaced/contracts/trade-kept-months-procedures';
import { add, dec, str, sub, sumOf, ZERO, type Scaled } from '../../../data/decimal';
import { centsNear, usd } from '../../base/cents.ts';
import type { Dec, Known, Live, Time } from '../../plug';
import type { Statement } from '../../plug/money';
import * as account from '../account';
import { countsPersonal, derive, has, kept, live, LOADING, perLens, type Answer, type Get } from '../store';
import { have } from './index';
import { leavesSpending, listed } from './lists';
import { keep, keptMonths } from './months-kept';
import { keptAlone, monthsOf } from './months';
import { savingsIn } from './months-savings';
import { spendingThen, untoldIn, withSpendingOf } from './months-spending';
import { type Past } from './past';
import { spending } from './reads';
import { settled, whichOne } from './settled';
import { answer, overBy, pastFor, usesSpending } from './then';
import { notesIn } from './spans-sum';
import { called, seenBy, theirs, total, unreadOf, wallets } from './together';
import { createSteady, flying, isNothing, summed } from './together-sums';

/** A correction that is gone again a moment later was a list that came late. So a new one waits this long, and until then what was told last stays. */
const STANDS_MS = 20_000;
/**
 * A coin that no list explains and whose past prices nobody has counts at its price of now, so a correction with one in it moves by cents at every price.
 * That is no news of a list: a month that waited for it stood still nearly always, and what the prices did meanwhile was called "Not listed yet" (1 Jan 2027, the beta).
 */
const BY_PRICE = dec('0.05')!;
const isNear = (a: Dec, b: Dec): boolean => {
  const apart = sub(dec(a)!, dec(b)!);
  return apart <= BY_PRICE && -apart <= BY_PRICE;
};
interface Standing {
  /** Whose it is, and after which month. */
  readonly whose: string;
  readonly corrected: Dec;
  readonly value: readonly Statement[];
  readonly other: Dec;
  readonly since: Time;
}
const standings = perLens((): { one: Standing | null } => ({ one: null }));
function standingNow(whose: string, corrected: Dec, value: readonly Statement[]): readonly Statement[] {
  const standing = standings();
  const last = standing.one?.whose === whose ? standing.one : null;
  const since = last && isNear(last.other, corrected) ? last.since : Date.now();
  const waits = last && corrected !== '0' && !isNear(corrected, last.corrected) && Date.now() - since < STANDS_MS;
  standing.one = waits ? { ...last, other: corrected, since } : { whose, corrected, value, other: corrected, since };
  return standing.one.value;
}
/**
 * The month that runs ends on what lies there now, also while the lists don't tell yet what moved: a payment leaves the balance some seconds before it
 * stands in a list, and until then this page would end on another sum than "Everything you have".
 */
function endsOn(months: readonly Statement[], lies: Scaled | undefined): readonly Statement[] {
  const [newest, ...over] = months;
  if (!newest?.running || lies === undefined) return months;
  const end = centsNear(lies);
  const unlisted = sub(end, dec(newest.end)!);
  return unlisted === ZERO ? months : [{ ...newest, unlisted: str(unlisted), end: str(end) }, ...over];
}
const UNREAD: KeptMonths = { opening: null, months: [] };
const COUNTED_ANEW = 'Your saved months can’t be read right now, so these figures were recalculated.';
const monthsNow = kept(({ past, months }: { past: Past; months: KeptMonths | null }) =>
  months ? monthsOf(past, months) : monthsOf({ ...past, note: past.note === null ? COUNTED_ANEW : `${COUNTED_ANEW} ${past.note}` }, UNREAD),
);
/** Every place but Spending, as the months are kept. */
const paper = live(account.whose, (get): Answer<readonly Statement[]> => {
  const [past, own] = [answer(get(pastFor('ALL recorded'))), get(keptMonths)];
  // Nothing is said while the past, or a price of it, is still being read: a month would begin with now.
  if (!get(settled) || own === 'loading' || (has(past) && past.value.waiting)) return LOADING;
  if (!has(past))
    return past.missing === 'loading' || !own?.months?.months.length
      ? past
      : { value: keptAlone(own.months, past.why).statements, at: Date.now() };
  const moves = get(listed);
  const counted = savingsIn(get, past.value, {
    opening: Date.parse(own?.months?.opening?.at ?? '') || (past.value.moments[0]?.t ?? Date.now()),
    months: own?.months?.months ?? [],
    moved: has(moves) ? moves.value.moved : [],
  });
  if (!has(counted)) return LOADING;
  const { statements: told, next, corrected } = monthsNow({ past: counted.value.past, months: own?.months ?? null });
  const value = standingNow(`${whichOne(get)} ${own?.months?.months.at(-1)?.id ?? ''}`, corrected, told);
  const lies = past.value.lies ?? past.value.moments.at(-1)?.worth;
  if (value !== told) return { ...past, value: endsOn(value, lies), late: true };
  // whoever has a first month that is kept has months: an empty list would tell them that no money ever came
  if (told.length === 0 && own?.months?.opening)
    return {
      missing: 'unread',
      why: past.value.stopped ?? past.value.note ?? 'Some prices of that time are missing.',
      ...overBy(past.value.stopped ?? ''),
    };
  // nor whoever has money and no month yet: the exchange's record of a new account begins half a minute later
  if (told.length === 0 && (past.value.moments.at(-1)?.worth ?? ZERO) > ZERO)
    return { missing: 'unread', why: past.value.stopped ?? 'Your first month has only just begun.', ...overBy(past.value.stopped ?? '') };
  if (own?.months && next && !past.late && !past.value.partial && !counted.value.lacks) keep(own.whose, next);
  return { ...past, value: endsOn(value, lies) };
});
const whole = kept(withSpendingOf);
interface Told {
  readonly whose: string;
  readonly untold: string;
  readonly value: readonly Statement[];
  readonly other: string;
  readonly since: Time;
}
const tolds = perLens((): { one: Told | null } => ({ one: null }));
/**
 * Money that goes from Spending to the wallet leaves the one some seconds before any list says that it is theirs, and then the month had it as "Went out"
 * beside as much that "Came in" (#23816). So what the lists don't tell yet waits as a correction does, and until then what was told last stays. Null:
 * nothing was told before, and something is leaving.
 */
function toldNow(whose: string, untold: string, leaves: boolean, value: readonly Statement[]): readonly Statement[] | null {
  const told = tolds();
  const last = told.one?.whose === whose ? told.one : null;
  if (!last && leaves) return null;
  const since = last && last.other === untold ? last.since : Date.now();
  const waits = last && (leaves || (untold !== last.untold && Date.now() - since < STANDS_MS));
  told.one = waits ? { ...last, other: untold, since } : { whose, untold, value, other: untold, since };
  return told.one.value;
}
/** The same with Spending in them. While the bank can't tell its past, the months stay as they are kept, and their note says what is missing. */
const ofOne = live(account.whose, (get): Answer<readonly Statement[]> => {
  const told = answer(get(paper));
  if (!has(told) || told.value.length === 0) return told;
  const [bank, lists, seen] = [countsPersonal() ? spending(get) : null, get(listed), answer(get(have))];
  const whose = `${whichOne(get)} ${told.value[0]!.id}`;
  // emptied a moment ago, it is still a place that money was in
  const isUsed = bank !== null || tolds().one?.whose === whose;
  if (!has(lists) || !has(seen) || seen.value.copied || (!isUsed && !usesSpending(lists.value.moved))) return told;
  // what lies there now is in no total while it can't be read, and zero isn't what lies there
  if (bank !== null && !has(bank)) return bank.missing === 'loading' ? LOADING : told;
  // without one of the lists, a move out of the person's own trading would read as money from somebody else. The picture can be of the moment before
  if (lists.value.gaps.length > 0 || seen.value.gaps.some(({ id }) => id === 'between' || id === 'spending')) return told;
  const { now, at } = spendingThen(get, told.value);
  if (!has(now)) return now.missing === 'loading' ? LOADING : told;
  const all = { months: told.value, said: now.value, at, moved: lists.value.moved, holdings: seen.value.holdings };
  const fresh = whole(all);
  const value = toldNow(whose, untoldIn(all), leavesSpending(get), fresh);
  if (value === null) return LOADING;
  return value === fresh ? { ...told, value } : { ...told, value: endsOn(value, dec(fresh[0]!.end) ?? undefined), late: true };
});

/** What goes up and down with each of them, line by line. */
const LINES = ['in', 'out', 'apart', 'trading', 'coins', 'savings', 'funding', 'fees', 'rounding', 'corrected', 'unlisted'] as const;
const exact = (one: Dec | undefined): Scaled => dec(one ?? '0') ?? ZERO;
const own = (one: Scaled): Dec | undefined => (one === ZERO ? undefined : str(one));
/**
 * The same months of several wallets as one. A wallet that they used later than the others counts from its first month on, and what lay in it then came in
 * with it: nobody knows what it held before. `flying`: what has left one of them and isn't in the other yet.
 */
export function monthsTogether(
  all: readonly { readonly name: string; readonly months: readonly Statement[] }[],
  everything: Scaled | null,
  flying: Scaled,
): readonly Statement[] {
  const told = all.filter(({ months }) => months.length > 0);
  const ids = [...new Set(told.flatMap(({ months }) => months.map(({ id }) => id)))].sort();
  const months = ids.map((id, at): Statement => {
    const here = told.flatMap(({ name, months }) => {
      const one = months.find((each) => each.id === id);
      return one ? [{ name, one, isNew: at > 0 && !months.some((each) => each.id < id) }] : [];
    });
    const rows = here.map(({ one }) => one);
    // one that has no such month, and had one before, has what it ended on
    const idle = sumOf(
      told.flatMap(({ months }) => {
        const before = months.find((each) => each.id < id);
        return before && !months.some((each) => each.id === id) ? [exact(before.end)] : [];
      }),
    );
    const sums = Object.fromEntries(LINES.map((line) => [line, sumOf(rows.map((one) => exact(one[line])))])) as Record<
      (typeof LINES)[number],
      Scaled
    >;
    const came = here.filter(({ isNew, one }) => isNew && exact(one.start) !== ZERO);
    const brought = sumOf(came.map(({ one }) => exact(one.start)));
    const running = rows.some((one) => one.running);
    let end = add(idle, sumOf(rows.map((one) => exact(one.end))));
    if (running) {
      const goes = centsNear(flying);
      sums.apart = add(sums.apart, goes);
      end = add(end, goes);
      // it ends on what stands beside "Everything you have"
      const left = everything === null ? ZERO : sub(centsNear(everything), end);
      if (left <= BY_PRICE && -left <= BY_PRICE) sums.rounding = add(sums.rounding, left);
      else sums.unlisted = add(sums.unlisted, left);
      end = add(end, left);
    }
    const note = notesIn([
      ...rows.map((one) => one.note),
      ...came.map(({ name, one }) => `“Came in” has the ${usd(one.start)} that lay in ${name} when its first month began.`),
    ]);
    const optional = {
      apart: own(sums.apart),
      savings: own(sums.savings),
      rounding: own(sums.rounding),
      corrected: own(sums.corrected),
      unlisted: own(sums.unlisted),
    };
    return {
      id,
      name: rows[0]!.name,
      from: Math.min(...rows.map((one) => one.from)),
      to: Math.max(...rows.map((one) => one.to)),
      running,
      start: str(add(idle, sub(sumOf(rows.map((one) => exact(one.start))), brought))),
      in: str(add(sums.in, brought)),
      out: str(sums.out),
      trading: str(sums.trading),
      coins: str(sums.coins),
      funding: str(sums.funding),
      fees: str(sums.fees),
      ...Object.fromEntries(Object.entries(optional).filter(([, one]) => one !== undefined)),
      end: str(end),
      ...(note === null ? {} : { note }),
    };
  });
  return months.reverse();
}
/** What isn't in them, in every month and in the one that runs: without it a smaller sum would stand there as all they have. */
interface Lacks {
  readonly every: readonly string[];
  readonly running: readonly string[];
}
const noted = (months: readonly Statement[], { every, running }: Lacks): readonly Statement[] =>
  every.length + running.length === 0
    ? months
    : months.map((one) => {
        const note = notesIn([...[...every, ...(one.running ? running : [])].map((words) => `${words}.`), one.note]);
        return note === null ? one : { ...one, note };
      });
const sameMonths = kept(
  ({
    names,
    lacks,
    everything,
    flying: goes,
    ...months
  }: { names: string; lacks: string; everything: Scaled | null; flying: Scaled } & { [at: number]: readonly Statement[] }) => {
    const called = JSON.parse(names) as readonly string[];
    const all = monthsTogether(
      Object.values<readonly Statement[]>(months).map((one, i) => ({ name: called[i]!, months: one })),
      everything,
      goes,
    );
    return noted(all, JSON.parse(lacks) as Lacks);
  },
);
/** Over all their wallets. Each keeps its own months, so a month that is over stays what it was in each of them. */
const lastRight = createSteady<readonly Statement[]>();
const together = summed((get) => lastRight(get, () => overAll(get)));
function overAll(get: Get): Answer<readonly Statement[]> {
  const [all, ways, now] = [theirs(get), get(flying), answer(get(total))];
  if (all === null || !has(ways) || (!has(now) && now.missing === 'loading')) return LOADING;
  const read: { readonly name: string; readonly months: readonly Statement[] }[] = [];
  let [at, late] = [Infinity, false];
  for (const one of all) {
    const is = answer(get(seenBy(one, ofOne)));
    if (!has(is)) {
      if (is.missing === 'loading' || !isNothing(get, one)) return is;
      continue;
    }
    read.push({ name: called(one), months: is.value });
    [at, late] = [Math.min(at, is.at), late || is.late === true];
  }
  const everything = has(now) && now.value && now.value.since === undefined ? dec(now.value.everything) : null;
  const names = JSON.stringify(read.map(({ name }) => name));
  const every = unreadOf(get).map(({ words }) => words);
  const gaps = has(now) && now.value?.part ? now.value.gaps.map(({ words }) => words) : [];
  const lacks = JSON.stringify({ every, running: gaps.filter((words) => !every.includes(words)) } satisfies Lacks);
  const value = sameMonths({ names, lacks, everything, flying: ways.value.worth, ...read.map(({ months }) => months) });
  return { value, at: Math.min(at, Date.now()), ...(late ? { late } : {}) };
}
/** One wallet alone goes on exactly as before. */
export const statements: Live<readonly Statement[]> = derive((get): Known<readonly Statement[]> => {
  const now = get(wallets);
  return has(now) ? get(now.value === null ? ofOne : together) : { is: 'loading' };
});
