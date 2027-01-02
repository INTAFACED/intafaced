/**
 * Where a day, a week or a month begins: the one answer to "what is today", for every screen. It is the person's own midnight. What an exchange or a
 * service counts by UTC (a daily candle, the day of a limit) keeps its own beginning, and its label says so.
 */
import type { Time } from '../plug.ts';

export type By = 'day' | 'week' | 'month' | 'year';
/** Where the day, the week from Monday, the month or the year of `at` begins on the person's own clock. */
export function begins(at: Time, by: By): Time {
  const day = new Date(at);
  if (by === 'year') day.setMonth(0, 1);
  if (by === 'month') day.setDate(1);
  if (by === 'week') day.setDate(day.getDate() - ((day.getDay() + 6) % 7));
  return day.setHours(0, 0, 0, 0);
}
/** The beginning of the day `n` days before the one of `at`. A day on which the clocks change has 23 or 25 hours. */
export function daysBefore(at: Time, n: number): Time {
  const day = new Date(begins(at, 'day'));
  day.setDate(day.getDate() - n);
  return begins(day.getTime(), 'day');
}

const HOUR = 3_600_000,
  DAY = 24 * HOUR;
export interface HourDays {
  /** The beginning of today and of the days before it: `days[1]` is yesterday's. */
  readonly days: readonly Time[];
  readonly week: Time;
  readonly lastWeek: Time;
  /** " UTC" where these days are the exchange's and not the person's own, else nothing. It goes behind "Today". */
  readonly zone: '' | ' UTC';
}
/**
 * The days that hourly prices can tell. Where midnight falls inside an hour (India, Nepal), no hourly price belongs to one day alone: there the days
 * are the exchange's, by UTC, and they are called that.
 */
export function hourDays(now: Time, many: number): HourDays {
  const own = Array.from({ length: many }, (_, n) => daysBefore(now, n)),
    week = begins(now, 'week'),
    lastWeek = daysBefore(week, 7);
  if ([...own, week, lastWeek].every((at) => at % HOUR === 0)) return { days: own, week, lastWeek, zone: '' };
  const today = Math.floor(now / DAY) * DAY,
    monday = today - ((new Date(today).getUTCDay() + 6) % 7) * DAY;
  return { days: own.map((_, n) => today - n * DAY), week: monday, lastWeek: monday - 7 * DAY, zone: ' UTC' };
}
