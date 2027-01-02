/**
 * "You can spend", decided here for every screen that says it: Money, Pay, the statement of the day and Search. What there is comes from `plug.spend`; what of
 * it goes at this moment hangs on the freeze, on a stop of their own, on the service that pays and on the limit for 24 hours as well.
 */
import { noBetter } from './cents.ts';
import { cmp, isZero, min, sub } from './dec.ts';
import { fromWhen, theRest, untilWhen, type Frees } from './from-when.ts';
import { NOT_YET } from './known.ts';
import { FROZEN, STOPPED } from './stopped.ts';
import { useLive } from './use-live.ts';
import type { Dec, Known, Plug, Time } from '../plug.ts';
import type { PayNow } from '../plug/pay.ts';
import type { Standing } from '../plug/person.ts';
import type { Pocket, SpendNow } from '../plug/spend.ts';

interface Limited {
  /** What there is, and what of it can go now. */
  readonly all: Dec;
  /** What there is in the cents that Home writes for it. Left out: the same. */
  readonly there?: Dec | undefined;
  readonly now: Dec;
  /** When more of it can go, and how much more. Null: nobody can say. */
  readonly more: Frees | null;
  /** What can go after that, one after the other, each how much more. */
  readonly later?: readonly Frees[] | undefined;
  /** The whole limit, where nothing of it is used: then nothing ends, and only the limit itself says why. */
  readonly unused?: Dec | undefined;
  /** It is the one everybody begins with, so they never set it. `raise`: they can have a higher one. */
  readonly everybodys?: { readonly raise: boolean } | undefined;
}
/** `shown`: an amount as the screen writes it. */
export function limitSays(
  { all, there: home = all, now, more, later = [], unused, everybodys }: Limited,
  shown: (amount: Dec) => string,
  at = Date.now(),
): string {
  const there = `${shown(home)} is there in all.`,
    waits = sub(all, now),
    // From the two sums as they stand on the page, so that the three add up there.
    held = shown(sub(noBetter(home), noBetter(now)));
  // Somebody new read "At most $1,000 can leave" as a limit of theirs that they had never set, and looked for it for five minutes.
  if (more === null && unused && everybodys)
    return `${there} INTAFACED starts everybody with a limit of ${shown(unused)} in 24 hours, so ${held} has to wait. ${everybodys.raise ? 'You can raise it under “What can leave”.' : '“What can leave” shows what is left of it.'}`;
  if (more === null)
    return unused
      ? `${there} At most ${shown(unused)} can leave in 24 hours, so ${held} has to wait.`
      : `${there} Your limit for 24 hours holds back ${held} for now.`;
  // All that waits is one amount, also where it is said a second time.
  const rest = theRest([more, ...later], waits, (amount) => (cmp(amount, waits) === 0 ? held : shown(amount)), at);
  return cmp(more.amount, waits) < 0
    ? `${there} Your limit for 24 hours holds back ${held}. ${shown(more.amount)} of it can go ${fromWhen(more.from, at)}.${rest}`
    : `${there} Your limit for 24 hours holds back ${held} ${untilWhen(more.from, at)}.${rest}`;
}
/** What of it goes now. `held`: what keeps the rest here. `says`: that in words, with amounts as the screen writes them. */
export interface Goes {
  readonly sum: Dec;
  readonly held: 'frozen' | 'stopped' | 'limit' | null;
  says(shown: (amount: Dec) => string): string | null;
  /** Where all of it lies, in the cents that come to what `says` names. */
  readonly parts: SpendNow['parts'];
}
/** `then`: it is an earlier reading, and its words say what was. */
export function goesNow(of: SpendNow, pay: PayNow | null, frozen: boolean, then = false): Goes {
  const parts = of.split ?? of.parts;
  if (frozen) return { sum: '0', held: 'frozen', says: () => FROZEN, parts };
  const some = of.today ?? of.now,
    stopped = of.stopped ?? pay?.stopped ?? false,
    /** The wallet pays nobody. A stop that was just pressed is known here before the sum is. */ only = stopped || !!pay?.off,
    sum = only && !of.stopped ? min(some, of.atShop ?? '0') : some,
    day = pay?.today,
    whole = day?.limit;
  if (cmp(sum, of.now) >= 0) return { sum, held: null, says: () => null, parts };
  const there = of.there ?? { all: of.now, parts };
  if (!only)
    return {
      sum,
      held: 'limit',
      parts: there.parts,
      // The wallet's own limit knows when more fits. Where Spending has one of its own, nobody says when.
      says: (shown) => {
        if (then) return `${shown(there.all)} was there in all. Your limit for 24 hours ${isZero(sum) ? 'was used up' : 'kept the rest'}.`;
        const its = day && cmp(noBetter(day.left), sum) === 0 ? day : null;
        return limitSays(
          {
            all: of.now,
            there: there.all,
            now: sum,
            more: its?.more ?? null,
            later: its?.later,
            unused: its && whole && cmp(its.left, whole) >= 0 ? whole : undefined,
            everybodys: its?.everybodys ? { raise: !!its.raise } : undefined,
          },
          shown,
        );
      },
    };
  const why = !stopped ? pay!.off! : isZero(sum) ? STOPPED : 'You stopped payments from your wallet, so only Spending pays.';
  return { sum, held: 'stopped', parts: there.parts, says: (shown) => `${shown(there.all)} ${then ? 'was' : 'is'} there in all. ${why}` };
}

/** An older reading says nothing about what can go at this moment. */
const LATE_MS = 60_000;
export type CanSpendNow =
  | { readonly is: 'reading' }
  | { readonly is: 'unknown'; readonly why: string }
  /** `sum`: what could go then, without what a stop or the limit kept. */
  | ({ readonly is: 'late'; readonly at: Time; readonly of: SpendNow } & Goes)
  | ({ readonly is: 'now'; readonly of: SpendNow } & Goes);
const NAMED: Readonly<Record<Pocket, string>> = { spending: 'Spending', savings: 'Your savings', wallet: 'Your wallet' };
/** Places that nobody could read, in a sentence. */
function silentSays(of: readonly Pocket[], brought?: string): string {
  const [first, ...more] = of.map((one) => (one === 'wallet' && brought) || NAMED[one]);
  return `${[first, ...more.map((one) => one.replace(/^Your/, 'your'))].join(' and ')} can’t be read right now`;
}
/** Null: whoever looks has no account of their own here. */
export function spendNow(
  spend: Known<SpendNow | null> | undefined,
  pay: Known<PayNow> | undefined,
  standing: Known<Standing> | undefined,
  at = Date.now(),
): CanSpendNow | null {
  if (!spend || ('value' in spend && spend.value === null)) return null;
  // A freeze makes the figure nothing, so no figure stands before somebody has said whether there is one.
  if (spend.is === 'loading' || standing?.is === 'loading') return { is: 'reading' };
  if (spend.is === 'unknown') return { is: 'unknown', why: spend.why };
  const of = spend.value!,
    paying = pay && 'value' in pay ? pay.value : null,
    frozen = !!standing && 'value' in standing && standing.value.is === 'frozen';
  // The sum is as old as the oldest it is made of. Without the connection payments can go silent first, and then the wallet counted for nothing.
  const since = spend.is !== 'old' ? at : of.earlier && pay?.is === 'old' ? Math.min(spend.at, pay.at) : spend.at;
  if (!frozen && spend.is === 'old' && at - since >= LATE_MS) {
    // A stop or an outage since then says nothing about that moment: what held it back then is in the reading itself.
    if (of.earlier) return { is: 'late', ...of.earlier, ...goesNow(of.earlier.of, null, false, true) };
    // What is silent now had something then, and nobody knows what.
    if (paying?.off || of.parts.some(({ amount }) => amount === null))
      return { is: 'unknown', why: 'What you can spend can’t be read right now.' };
    return { is: 'late', at: spend.at, of, ...goesNow(of, paying, false, true) };
  }
  // Nothing was found, and not everything answered: that is no zero.
  const silent = of.parts.flatMap(({ pocket, amount }) => (amount === null ? [pocket] : []));
  // The connection drops and payments can't be reached: what they had a moment ago is told with its time, and isn't gone.
  if (!frozen && isZero(of.now) && (paying?.off || silent.length)) {
    if (of.earlier && !isZero(of.earlier.of.now)) return { is: 'late', ...of.earlier, ...goesNow(of.earlier.of, null, false, true) };
    // Dollars that only a payment by name can take, and nobody can say whether one goes.
    if (paying?.off && of.noFee) return { is: 'unknown', why: paying.off };
  }
  if (!frozen && isZero(of.now) && silent.length) return { is: 'unknown', why: silentSays(silent, of.brought?.name) };
  const goes = goesNow(of, paying, frozen);
  // Dollars lie there and payments can't be reached for a moment, as while a new version comes in. Nobody stopped them, so that is no zero either.
  if (!frozen && paying?.away && !(of.stopped ?? paying.stopped) && isZero(goes.sum) && !isZero(of.today ?? of.now))
    return of.earlier
      ? { is: 'late', ...of.earlier, ...goesNow(of.earlier.of, null, false, true) }
      : { is: 'unknown', why: paying.off ?? 'What you can spend can’t be read right now.' };
  return { is: 'now', of, ...goes };
}
export function useSpendNow(plug: Plug): CanSpendNow | null {
  const spend = useLive<SpendNow | null>(plug.spend?.now ?? NOT_YET),
    pay = useLive<PayNow>(plug.pay?.now ?? NOT_YET),
    // Asked once there is a figure for it to change, and not among the questions the first page waits for.
    standing = useLive<Standing>((spend.is !== 'loading' && plug.person?.standing) || NOT_YET);
  return spendNow(plug.spend && spend, pay, plug.person && standing);
}
