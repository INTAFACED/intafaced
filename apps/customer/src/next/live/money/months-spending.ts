/**
 * Spending in the months on paper. The months that are kept count every place but Spending, so what somebody moved there stood under "Went out", as if
 * it were gone. The bank keeps every move of it with its moment, so what lay there when a month began and when it ended is known as exactly as the rest,
 * and is laid over the kept month here. The kept one never changes, and neither does what the bank wrote down about a time that is over.
 */
import { BANK_PARTNER_PAST } from '@intafaced/contracts/bank-partner-past-procedures';
import type { z } from 'zod';
import { add, dec, str, sub, sumOf, ZERO, type Scaled } from '../../../data/decimal';
import { centsNear } from '../../base/cents.ts';
import type { Holding, Time } from '../../plug';
import type { Statement } from '../../plug/money';
import { perKey, type Answer, type Get } from '../store';
import { api, userId } from '../services';
import type { Leg, Moved } from './moved';
import { isDollar } from './past';
import { reloadVenueReads } from '../../../features/trade/venue/shared-read';
import { mine } from './reads';
import { WITHOUT_SPENDING } from './months-shared';

export { WITHOUT_SPENDING };
/** The same in the words months were kept with before. A kept note never changes, so these stay letter for letter. */
const SAID_BEFORE = [
  'Spending isn’t in here. What you moved there is still yours, though it counts as gone out on this page.',
  'Spending isn’t in here: what you move there counts as gone out.',
];
/** The rest of a note, once Spending is counted. */
export const withoutThat = (note: string | undefined): string | undefined => {
  const left = [WITHOUT_SPENDING, ...SAID_BEFORE].reduce((words, one) => words.replace(one, ''), note ?? '');
  return left.replace(/ {2,}/g, ' ').trim() || undefined;
};

type Said = z.infer<typeof BANK_PARTNER_PAST.output>;
/** Everything that ever came into Spending until a moment, and everything that ever left it. */
export interface Until {
  readonly came: Scaled;
  readonly left: Scaled;
}
export type Past = ReadonlyMap<Time, Until>;
const NONE: Until = { came: ZERO, left: ZERO };

/** The bank's own answer. Null: another coin than a dollar was in there, and what that was worth then isn't in the book. */
export function pastOf(said: Said, asked: readonly Time[]): Past | null {
  if (!said.held) return new Map(asked.map((at) => [at, NONE]));
  const past = new Map<Time, Until>();
  for (const { at, assets } of said.moments) {
    let [came, left] = [ZERO, ZERO];
    for (const one of assets) {
      if (!isDollar(one.assetId)) return null;
      came = add(came, dec(one.came) ?? ZERO);
      left = add(left, dec(one.left) ?? ZERO);
    }
    past.set(Date.parse(at), { came, left });
  }
  return asked.every((at) => past.has(at)) ? past : null;
}

const EVERY_MS = 10_000;
const MOST = 60;
const asked = perKey((key) =>
  mine<Said>(
    `money-spending-past:${key}`,
    (signal) => api.read().call(BANK_PARTNER_PAST, { at: key.split(' ').map((one) => new Date(Number(one)).toISOString()) }, { signal }),
    EVERY_MS,
  ),
);
/** Where a month ends. The one that runs ends later than now, so that its question stays the same one. It can have begun before its own first day. */
const endOf = (one: Statement): Time => {
  if (!one.running) return one.to;
  const [year, month] = one.id.split('-').map(Number);
  return Date.UTC(year!, month!);
};
/** The months that are asked about, newest first, and at which moments. */
const momentsOf = (months: readonly Statement[]): readonly Time[] =>
  [...new Set(months.flatMap((one) => [one.from, endOf(one)]))].sort((a, b) => b - a).slice(0, MOST);
/** Asks the bank for its past now, and not at its next turn. */
export const askSpendingThen = (at: readonly Time[]): void => reloadVenueReads(`next-money-spending-past:${at.join(' ')}:${userId.read()}`);
export function spendingThen(get: Get, months: readonly Statement[]): { readonly now: Answer<Said>; readonly at: readonly Time[] } {
  const at = momentsOf(months);
  return { now: asked(at.join(' '))(get), at };
}

/** What a move between the person's own places, or to another wallet of theirs, did to Spending, and what it had done to the month that counts Spending as outside. */
interface Moves {
  readonly into: Scaled;
  readonly out: Scaled;
  /** Taken off "Came in" and "Went out". */
  readonly cameIn: Scaled;
  readonly wentOut: Scaled;
  /** What arrived in another wallet of theirs: gone from Spending, which no kept month saw, and still theirs. */
  readonly apart: Scaled;
  /** Taken from Spending for the move itself. */
  readonly fees: Scaled;
}
const inSpending = (leg: Leg): boolean => leg.where === 'spending';
function ownIn(moved: readonly Moved[], from: Time, to: Time): Moves {
  let [into, out, cameIn, wentOut, apart, fees] = [ZERO, ZERO, ZERO, ZERO, ZERO, ZERO];
  for (const one of moved) {
    const crosses = one.crosses !== undefined;
    if ((one.kind !== 'own' && !crosses) || !(one.at > from && one.at <= to) || !one.legs.some(inSpending)) continue;
    const moves = sumOf(one.legs.filter(inSpending).map((leg) => leg.amount));
    const fee = one.fee && inSpending(one.fee) ? one.fee.amount : ZERO;
    if (moves > ZERO) into = add(into, moves);
    else out = sub(out, moves);
    // the month saw only the other side of it: what left there, or what arrived there
    const seen = -add(moves, fee);
    if (crosses) apart = sub(apart, seen);
    else if (seen > ZERO) cameIn = add(cameIn, seen);
    else wentOut = add(wentOut, seen);
    fees = add(fees, fee);
  }
  return { into, out, cameIn, wentOut, apart, fees };
}

const more = (sum: Scaled): Scaled => (sum > ZERO ? sum : ZERO);
interface Ends {
  readonly a: Until;
  readonly b: Until;
  readonly moved: readonly Moved[];
  readonly now: Scaled;
}
/** What lay in Spending at both ends of a month, and what the person's own moves don't explain of it: that went to somebody else, or came from there. */
function spentIn(one: Statement, { a, b, moved, now }: Ends) {
  const lay = (at: Until): Scaled => centsNear(sub(at.came, at.left));
  const [start, end] = [lay(a), one.running ? centsNear(now) : lay(b)];
  const own = ownIn(moved, one.from, one.running ? Infinity : one.to);
  const net = sub(sub(end, start), centsNear(sub(own.into, own.out)));
  const paid = centsNear(more(sub(sub(b.left, a.left), own.out)));
  return { start, end, own, net, gone: paid > -net ? paid : -net };
}

const LINES = ['in', 'out', 'apart', 'trading', 'coins', 'savings', 'funding', 'fees', 'rounding', 'corrected', 'unlisted'] as const;
/**
 * The same months with Spending in them. `now`: what lies there now, with what is on its way there, as "Everything you have" counts it.
 * What moved between the person's own places is gone from both sums, and what Spending paid or was paid from outside is in them.
 */
export function withSpending(
  months: readonly Statement[],
  { past, moved, now }: { readonly past: Past; readonly moved: readonly Moved[]; readonly now: Scaled },
): readonly Statement[] {
  let wrong = false;
  const all = months.map((one) => {
    const [a, b] = [past.get(one.from), past.get(endOf(one))];
    if (!a || !b) return one;
    const { start, end, own, net, gone } = spentIn(one, { a, b, moved, now });
    const sums = {
      in: add(sub(dec(one.in)!, centsNear(own.cameIn)), add(net, gone)),
      out: sub(sub(dec(one.out)!, centsNear(own.wentOut)), gone),
      fees: sub(dec(one.fees)!, centsNear(own.fees)),
    };
    // a month can have been kept before one of its moves was listed, and that one can't be taken out of it
    if (sums.in < ZERO || sums.out > ZERO) wrong = true;
    const [begins, ends] = [add(dec(one.start)!, start), add(dec(one.end)!, end)];
    const apart = add(dec(one.apart) ?? ZERO, centsNear(own.apart));
    const told = {
      ...one,
      in: str(sums.in),
      out: str(sums.out),
      ...(own.apart === ZERO ? {} : { apart: str(apart) }),
      fees: str(sums.fees),
      start: str(begins),
      end: str(ends),
    };
    const over = sub(ends, add(begins, sumOf(LINES.map((line) => dec(told[line]) ?? ZERO))));
    const rounding = add(dec(one.rounding) ?? ZERO, over);
    const { rounding: _r, note: _n, ...rest } = told;
    const note = withoutThat(one.note);
    return { ...rest, ...(rounding === ZERO ? {} : { rounding: str(rounding) }), ...(note === undefined ? {} : { note }) };
  });
  return wrong ? months : all;
}

/** What lies in Spending and on its way there. Null: some of it is no dollar. */
export function inSpendingNow(holdings: readonly Holding[]): Scaled | null {
  const there = holdings.filter((one) => one.where === 'spending' && dec(one.amount) !== ZERO);
  return there.every((one) => isDollar(one.asset)) ? sumOf(there.map((one) => dec(one.value) ?? ZERO)) : null;
}
/** All of it from what was read. As they are kept, where the past of Spending isn't known in dollars. */
export function withSpendingOf(all: {
  readonly months: readonly Statement[];
  readonly said: Said;
  readonly at: readonly Time[];
  readonly moved: readonly Moved[];
  readonly holdings: readonly Holding[];
}): readonly Statement[] {
  const [past, now] = [pastOf(all.said, all.at), inSpendingNow(all.holdings)];
  return past === null || now === null ? all.months : withSpending(all.months, { past, moved: all.moved, now });
}

/** What came into Spending from outside in the month that runs, and what went out of it to somebody else. */
export interface Strange {
  readonly came: Scaled;
  readonly gone: Scaled;
}
/** `lies`: what lies there now. Null: no month runs, or the past of Spending isn't known in dollars. */
export function strangeIn({
  months,
  said,
  at,
  moved,
  holdings,
}: Parameters<typeof withSpendingOf>[0]): (Strange & { readonly lies: Scaled }) | null {
  const [one, past, now] = [months[0], pastOf(said, at), inSpendingNow(holdings)];
  const [a, b] = one?.running && past ? [past.get(one.from), past.get(endOf(one))] : [];
  if (!one || !a || !b || now === null) return null;
  const { end, net, gone } = spentIn(one, { a, b, moved, now });
  return { came: add(net, gone), gone, lies: end };
}

/** Our service gives a list of the exchange out again for so long, and says of it that it is new (`READ_FRESH_MS.heavy`). */
const GIVEN_AGAIN_MS = 15_000;
/** Every list was read again more than once by then. What they still don't agree on, nobody waits for any more. */
const MOST_MS = 60_000;
interface Look extends Strange {
  /** The person, the account and the month that runs. */
  readonly whose: string;
  readonly value: readonly Statement[];
  /** The months of the other places are of the moment before, or the bank is just sending something to a wallet of theirs. */
  readonly waits: boolean;
  /** When the bank's answers were read, and the lists of the other places: of each the one that was read longest ago. */
  readonly bankAt: Time;
  readonly listsAt: Time;
}
/**
 * What lies in Spending, its book, the list of the person's own moves and the wallet are read at different moments. So for some seconds $600 on its way from
 * Spending to the wallet is gone from one and explained by none: "Went out −$600.00" (#23816). Such a sum counts only once everything that could explain it
 * was read after it was first seen, and until then the months of the moment before stand. Remembers for one person at a time, and believes the first look.
 *
 * Null: what was given is right. `ask`: reads the bank again at once, so that a real payment waits for a second and not for the next turn.
 */
export function createStrange(ask: () => void): (look: Look) => readonly Statement[] | null {
  let last: Pick<Look, 'whose' | 'value' | keyof Strange> | null = null;
  let seen: (Strange & { readonly since: Time }) | null = null;
  let from: Time | null = null;
  return (look) => {
    const { whose, came, gone, waits, bankAt, listsAt } = look;
    if (last?.whose !== whose) [last, seen, from] = [null, null, null];
    const isSame = (one: Strange | null): boolean => one !== null && one.came === came && one.gone === gone;
    const believe = () => {
      [last, seen, from] = [look, null, null];
      return null;
    };
    if (last === null) return waits ? null : believe();
    if (waits) return last.value;
    if (isSame(last)) return believe();
    from ??= Date.now();
    if (!seen || !isSame(seen)) {
      seen = { came, gone, since: Date.now() };
      ask();
    }
    const isRead = bankAt > seen.since && (came <= last.came || listsAt >= seen.since + GIVEN_AGAIN_MS);
    return isRead || Date.now() - from >= MOST_MS ? believe() : last.value;
  };
}
