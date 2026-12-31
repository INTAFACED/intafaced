/** Dates and times in the app's own forms. The app is written in English, so these are too. */
import { clockTime, dayIn, monthLong, monthShort, weekdayLong, weekdayShort, yearOf } from './shared.ts';

/** The days of these screens begin where the device is, so their names are read there too. */
const HERE = 'device';
export function dateWords(at: number | Date, how: Pick<Intl.DateTimeFormatOptions, 'weekday' | 'day' | 'month' | 'year'>): string {
  const weekday = how.weekday ? (how.weekday === 'long' ? weekdayLong : weekdayShort)(at, HERE) : '',
    day = how.day ? String(Number(dayIn(at, HERE).slice(8))) : '',
    month = how.month ? (how.month === 'long' ? monthLong : monthShort)(at, HERE) : '';
  return [weekday, day, month, how.year ? yearOf(at, HERE) : ''].filter(Boolean).join(' ');
}
export const timeWords = (at: number | Date, how?: Pick<Intl.DateTimeFormatOptions, 'hour' | 'minute'>): string =>
  clockTime(at, HERE, { seconds: !how });
/** "1 Dec, 00:00 UTC": a moment that is the same for everybody, wherever they are. */
export const everywhere = (at: number): string => {
  const day = dayIn(at, 'UTC');
  return `${Number(day.slice(8))} ${monthShort(at, 'UTC')}, ${clockTime(at, 'UTC')}`;
};

const two = (n: number): string => String(n).padStart(2, '0');
export const hour = (at: number): string => {
  const d = new Date(at);
  return `${two(d.getHours())}:${two(d.getMinutes())}`;
};
export const day = (at: number): string => dateWords(at, { day: 'numeric', month: 'short' });
export const when = (at: number): string => (new Date(at).toDateString() === new Date().toDateString() ? hour(at) : day(at));
