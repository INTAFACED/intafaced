/** Dates, times and numbers in the app's own forms. The new front is written in English, so these are too. */
import { localeNumber as number } from '@intafaced/i18n/display';
import { clockTime, dayIn, monthLong, monthShort, weekdayLong, weekdayShort, yearOf } from '../../base/shared.ts';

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
export const numberWords = (n: number, how?: Intl.NumberFormatOptions): string => number(n, how, 'en-US');
