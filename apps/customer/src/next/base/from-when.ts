/** `moment` after "from" and "until": beyond tomorrow it is a length of time, and then neither of the two words fits. */
import { moment } from './moment.ts';
import type { Time } from '../plug.ts';

/** "from 14:05", "from tomorrow 06:00", "in 24 h 59 min". */
export function fromWhen(at: Time, now: Time): string {
  const when = moment(at, now);
  return when.startsWith('in ') ? when : `from ${when}`;
}
/** "until 14:05", "until tomorrow 06:00", "for 24 h 59 min". */
export function untilWhen(at: Time, now: Time): string {
  const when = moment(at, now);
  return when.startsWith('in ') ? `for ${when.slice(3)}` : `until ${when}`;
}
