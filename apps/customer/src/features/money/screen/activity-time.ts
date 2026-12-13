import { dateTimeFormatter } from '@intafaced/i18n/display';
import type { Preferences } from '../../../shared/preferences';
import { dayIn, stamp } from '../../../shared/time';

type Zone = Preferences['timeZone'];

const DAY = 24 * 60 * 60 * 1000;
const INDONESIA: Readonly<Record<string, string>> = { 'GMT+7': 'WIB', 'GMT+8': 'WITA', 'GMT+9': 'WIT' };

export function zoneWord(zone: Zone, at: number = Date.now()): string {
  if (zone !== 'device') return zone;
  const formatter = dateTimeFormatter({ timeZoneName: 'short' }, 'en-GB');
  const name = formatter.formatToParts(at).find((part) => part.type === 'timeZoneName')?.value ?? 'UTC';
  const place = formatter.resolvedOptions().timeZone;
  return /^Asia\/(Jakarta|Pontianak|Makassar|Jayapura)$/.test(place) ? (INDONESIA[name] ?? name) : name;
}

const plain = (iso: string, zone: Zone, now: number) => {
  const text = stamp(iso, zone, now);
  return zone === 'device' ? text : text.slice(0, -(zone.length + 1));
};

export interface When {
  readonly day: string;
  readonly time: string;
  readonly key: string;
}

export function whenOf(iso: string, zone: Zone, words: { today: string; yesterday: string }, now: number = Date.now()): When {
  const key = dayIn(iso, zone);
  const text = plain(iso, zone, now);
  const cut = text.lastIndexOf(', ');
  const time = text.slice(cut + 2);
  const day =
    key === dayIn(new Date(now).toISOString(), zone)
      ? words.today
      : key === dayIn(new Date(now - DAY).toISOString(), zone)
        ? words.yesterday
        : text.slice(0, cut);
  return { day, time, key };
}

export function dayOf(iso: string, zone: Zone, now: number = Date.now()): string {
  const text = plain(iso, zone, now);
  return text.slice(0, text.lastIndexOf(', '));
}

export const monthOf = (iso: string, zone: Zone): string => dayIn(iso, zone).slice(0, 7);

export function monthName(month: string): string {
  return dateTimeFormatter({ month: 'long', timeZone: 'UTC' }, 'en-GB').format(Date.parse(`${month}-15T00:00:00Z`));
}
