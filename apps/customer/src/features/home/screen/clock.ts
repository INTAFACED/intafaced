import type { Preferences } from '../../../shared/preferences';
import { clockTime as shownClock, dayDate, stamp } from '../../../shared/time';

type Zone = Preferences['timeZone'];

export function clockTime(at: number, zone: Zone): string {
  return shownClock(at, zone);
}

export function axisTime(iso: string, zone: Zone, withinDay: boolean): string {
  return withinDay ? shownClock(iso, zone, { bare: true }) : dayDate(iso, zone);
}

export function dayTime(iso: string, zone: Zone): string | null {
  if (!Number.isFinite(Date.parse(iso))) return null;
  return stamp(iso, zone);
}
