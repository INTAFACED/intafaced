import { clockTime, dayDate, dayHeading, monthHeading, shownZone, stamp, zoneLabel, type When, type Zone } from '../shared/time';
import { UNKNOWN } from './format';

function parseMs(at: When): number {
  if (at instanceof Date) return at.getTime();
  if (typeof at === 'number') return at;
  return Date.parse(at);
}

export const dates = {
  stamp: (at: When, zone: Zone = shownZone(), now: number = Date.now(), seconds = false): string => stamp(at, zone, now, seconds),
  clock: (at: When, zone: Zone = shownZone(), options?: { seconds?: boolean; bare?: boolean }): string => clockTime(at, zone, options),
  clockWithZone: (at: When, zone: Zone = shownZone(), options?: { seconds?: boolean }): string => {
    const bare = clockTime(at, zone, { ...options, bare: true });
    if (bare === UNKNOWN) return bare;
    const ms = parseMs(at);
    return `${bare} ${zoneLabel(zone, Number.isNaN(ms) ? Date.now() : ms)}`;
  },
  day: (at: When, zone: Zone = shownZone(), now: number = Date.now()): string => dayDate(at, zone, now),
  fullDay: (at: When, zone: Zone = shownZone(), now: number = Date.now()): string => dayDate(at, zone, now, { year: true }),
  dayHeading: (at: When, zone: Zone = shownZone(), now: number = Date.now()): string => dayHeading(at, zone, now),
  monthHeading: (at: When, zone: Zone = shownZone()): string => monthHeading(at, zone),
};
