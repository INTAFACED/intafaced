/** A bill that comes every month: when, and the words for it. The bank works the day out by the same rule and refuses a plan whose next month differs. */
import { dayDate, dayIn, deviceTimeZone, utcDay, wallClock, type Zone } from '../../../../shared/time.ts';

const DAY_MS = 86_400_000;
/** The zone somebody reads their days in, by the name it has everywhere. */
export const billZone = (zone: Zone): string => (zone === 'UTC' ? 'UTC' : zone === 'UTC+8' ? 'Asia/Makassar' : deviceTimeZone());

/**
 * The same day of a later month on the same clock. A shorter month has its last day. An hour that a clock change leaves out moves on by as much, and of
 * one that comes twice it is the later.
 */
export function monthLater(first: number, timeZone: string, months = 1): number {
  const wall = (ms: number): number => {
      const { year, month, day, hour, minute, second } = wallClock(ms, timeZone);
      return Date.UTC(year, month - 1, day, hour, minute, second);
    },
    { year, month, day, hour, minute, second } = wallClock(first, timeZone),
    last = new Date(Date.UTC(year, month + months, 0)).getUTCDate(),
    want = Date.UTC(year, month - 1 + months, Math.min(day, last), hour, minute, second),
    before = want - (wall(want - DAY_MS) - (want - DAY_MS)),
    after = want - (wall(want + DAY_MS) - (want + DAY_MS)),
    fits = [before, after].filter((ms) => wall(ms) === want);
  return fits.length ? Math.max(...fits) : before;
}
const nth = (day: number): string => day + (day % 100 > 10 && day % 100 < 14 ? 'th' : (['th', 'st', 'nd', 'rd'][day % 10] ?? 'th'));
/** "On the 3rd", and what becomes of it in a month that has no such day. */
export const onThe = (day: number): string => 'On the ' + nth(day) + (day > 28 ? ', or the last day of shorter months' : ' of every month');
/** The day as whoever set the bill counted it: a traveller's own calendar can already be one day on. */
const noon = (ms: number, timeZone: string): number => {
  const { year, month, day } = wallClock(ms, timeZone);
  return Date.UTC(year, month - 1, day, 12);
};
export const monthDay = (ms: string | number, timeZone: string): string => dayDate(noon(Number(ms), timeZone), 'UTC');
/** The town whose clock the bill keeps, only where the reader's own day is another one. */
export const countedIn = (ms: string | number, timeZone: string): string | null =>
  dayIn(Number(ms)) === utcDay(noon(Number(ms), timeZone)) ? null : timeZone.split('/').at(-1)!.replaceAll('_', ' ');
