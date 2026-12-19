import { dates } from '../../../data';
import type { Preferences } from '../../../shared/preferences';

type Zone = Preferences['timeZone'];

export function clockTime(at: number, zone: Zone): string {
  return dates.clock(at, zone);
}

export function axisTime(iso: string, zone: Zone, withinDay: boolean): string {
  return withinDay ? dates.clock(iso, zone, { bare: true }) : dates.day(iso, zone);
}

export function dayTime(iso: string, zone: Zone): string | null {
  if (!Number.isFinite(Date.parse(iso))) return null;
  return dates.stamp(iso, zone);
}
