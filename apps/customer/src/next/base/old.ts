import type { Live, Time } from '../plug.ts';
import { clockTime, dayDate } from './shared.ts';

/** What it says may have changed since: it was read before this page was seen again, or the newest read failed. Nobody says from it that something isn't there. */
export const isOld = (live: Live<unknown> | undefined): boolean => live?.read().is === 'old';
/** When the oldest of these was read, of those that are of before. Null: none of them is. */
export function oldSince(...of: readonly (Live<unknown> | undefined)[]): Time | null {
  const at = of.flatMap((one) => {
    const now = one?.read();
    return now?.is === 'old' ? [now.at] : [];
  });
  return at.length ? Math.min(...at) : null;
}
/** "at 14:30", with its day where that isn't today. A time of day and no age: an age would stand still for as long as nothing arrives. */
export const readAt = (at: Time, now: Time = Date.now()): string =>
  `${dayDate(at) === dayDate(now) ? '' : `${dayDate(at)} `}at ${clockTime(at)}`;
