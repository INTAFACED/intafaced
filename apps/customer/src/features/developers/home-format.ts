import { dateTimeFormatter, localeNumber } from '@intafaced/i18n/display';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export function shortDay(at: string, now: number = Date.now()): string {
  const ms = Date.parse(DAY.test(at) ? `${at}T00:00:00Z` : at);
  if (Number.isNaN(ms)) return '—';
  const sameYear = new Date(ms).getUTCFullYear() === new Date(now).getUTCFullYear();
  return dateTimeFormatter({ day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }), timeZone: 'UTC' }, 'en-GB').format(
    ms,
  );
}

export const utcToday = (now: number = Date.now()): string => new Date(now).toISOString().slice(0, 10);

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
