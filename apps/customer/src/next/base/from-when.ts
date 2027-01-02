/** An hour after "from" and "until", always by the person's own clock: a length of time would leave it to them to reckon when it is over. */
import { add, cmp, min } from './dec.ts';
import { HOUR, moment } from './moment.ts';
import { clockTime, dayDate } from './shared.ts';
import type { Dec, Time } from '../plug.ts';

/** "14:05", "tomorrow 06:00", "4 Jan, 00:27". */
export function clockOf(at: Time, now: Time): string {
  const when = moment(at, now);
  return when.startsWith('in ') ? `${dayDate(at)}, ${clockTime(at)}` : when;
}
/** "from 14:05", "from tomorrow 06:00", "from 4 Jan, 00:27". */
export const fromWhen = (at: Time, now: Time): string => `from ${clockOf(at, now)}`;
/** "until 14:05", "until tomorrow 06:00", "until 4 Jan, 00:27". */
export const untilWhen = (at: Time, now: Time): string => `until ${clockOf(at, now)}`;
/**
 * Why a limit for 24 hours can keep something back for days: what is signed counts until nobody can use the signature any more, and a day from then on. Words
 * only where it is so, and not for the minutes that a payment by name can still go.
 */
const whySoLong = (at: Time, now: Time): string =>
  at - now > 25 * HOUR ? ' A signed payment counts until its signature runs out, and 24 hours more.' : '';
/** What more can go, and from when. */
export interface Frees {
  readonly from: Time;
  readonly amount: Dec;
}
/**
 * Said after the first of several that end one after the other: by when how much can go altogether, and why that is so late. The first alone may be $3.30 of
 * $186.56. `most`: no more than that waits. Null: nobody asks. `already`: what can go now, where that was said just before, or "it is $32.96" after
 * "$967.04 go now" reads as if it became less. Begins with a space.
 */
export function theRest(all: readonly Frees[], most: Dec | null, shown: (amount: Dec) => string, now: Time, already: Dec = '0'): string {
  let sum = already,
    last = all[0];
  for (const one of all) {
    if (most !== null && cmp(sum, most) >= 0) break;
    sum = add(sum, one.amount);
    last = one;
  }
  if (!last) return '';
  const by = last === all[0] ? '' : ` By ${clockOf(last.from, now)} it is ${shown(most === null ? sum : min(sum, most))}.`;
  return by + whySoLong(last.from, now);
}
