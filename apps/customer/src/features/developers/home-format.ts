import { localeNumber } from '@intafaced/i18n/display';
import { dayDate, utcDay } from '../../shared/time';

export const shortDay = (at: string, now: number = Date.now()): string => dayDate(at, undefined, now);

export const utcToday = (now: number = Date.now()): string => utcDay(now);

const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const;

export function fileSize(bytes: number): string {
  let unit = 0;
  let left = bytes;
  while (left >= 1000 && unit < UNITS.length - 1) {
    left /= 1000;
    unit += 1;
  }
  return `${localeNumber(left, { maximumFractionDigits: left < 10 && unit > 0 ? 1 : 0 })} ${UNITS[unit]}`;
}

export const shortHash = (hash: string): string => `${hash.slice(0, 4)}…${hash.slice(-4)}`;
