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
import { api } from '../services';
import type { Leg, Moved } from './moved';
import { isDollar } from './past';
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

const LINES = ['in', 'out', 'apart', 'trading', 'coins', 'savings', 'funding', 'fees', 'rounding', 'corrected', 'unlisted'] as const;
const more = (sum: Scaled): Scaled => (sum > ZERO ? sum : ZERO);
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
    const lay = (at: Until): Scaled => centsNear(sub(at.came, at.left));
    const [start, end] = [lay(a), one.running ? centsNear(now) : lay(b)];
    const own = ownIn(moved, one.from, one.running ? Infinity : one.to);
    // what the person's own moves don't explain went to somebody else, or came from there
    const net = sub(sub(end, start), centsNear(sub(own.into, own.out)));
    const paid = centsNear(more(sub(sub(b.left, a.left), own.out)));
    const gone = paid > -net ? paid : -net;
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
/**
 * What left or came into Spending in the month that runs and no list tells yet: by what it has paid out, and by what lies there. The bank's balance, its
 * record of the past and its list of moves are each read by themselves, so for some seconds money is gone in one of them and no other says where it went.
 */
export function untoldIn(all: Parameters<typeof withSpendingOf>[0]): string {
  const [past, now, newest] = [pastOf(all.said, all.at), inSpendingNow(all.holdings), all.months[0]];
  const [a, b] = newest?.running ? [past?.get(newest.from), past?.get(endOf(newest))] : [];
  if (!newest || !a || !b || now === null) return '';
  const legs = all.moved.filter((one) => one.at > newest.from).flatMap((one) => one.legs.filter(inSpending).map((leg) => leg.amount));
  const left = add(sub(b.left, a.left), sumOf(legs.filter((one) => one < ZERO)));
  const lies = sub(sub(now, sub(a.came, a.left)), sumOf(legs));
  return [left, lies].map((one) => str(centsNear(one))).join(' ');
}
