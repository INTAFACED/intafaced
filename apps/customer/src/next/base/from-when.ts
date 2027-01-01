/** An hour after "from" and "until", always by the person's own clock: a length of time would leave it to them to reckon when it is over. */
import { HOUR, moment } from './moment.ts';
import { clockTime, dayDate } from './shared.ts';
import type { Time } from '../plug.ts';

/** "14:05", "tomorrow 06:00", "4 Jan, 00:27". */
function clockOf(at: Time, now: Time): string {
  const when = moment(at, now);
  return when.startsWith('in ') ? `${dayDate(at)}, ${clockTime(at)}` : when;
}
/** "from 14:05", "from tomorrow 06:00", "from 4 Jan, 00:27". */
export const fromWhen = (at: Time, now: Time): string => `from ${clockOf(at, now)}`;
/** "until 14:05", "until tomorrow 06:00", "until 4 Jan, 00:27". */
export const untilWhen = (at: Time, now: Time): string => `until ${clockOf(at, now)}`;
/**
 * Why a limit for 24 hours can keep something back for days: what is signed counts until nobody can use the signature any more, and a day from then on. Words
 * only where it is so, and not for the minutes that a payment by name can still go. Begins with a space.
 */
export const whySoLong = (at: Time, now: Time): string =>
  at - now > 25 * HOUR ? ' A signed payment counts until its signature runs out, and 24 hours more.' : '';
