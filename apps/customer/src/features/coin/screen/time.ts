import { dates } from '../../../data';
import type { Preferences } from '../../../shared/preferences';
import { monthShort, yearOf } from '../../../shared/time';

export type Zone = Preferences['timeZone'];

export function dayAndTime(at: number, zone: Zone): string {
  return dates.stamp(at, zone);
}

export function axisTime(at: number, zone: Zone, range: '1D' | '1W' | '1M' | '3M' | '1Y'): string {
  if (range === '1D') return dates.clock(at, zone, { bare: true });
  if (range === '1W' || range === '1M' || range === '3M') return dates.day(at, zone);
  return `${monthShort(at, zone)} ${yearOf(at, zone)}`;
}
