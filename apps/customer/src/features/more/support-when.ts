import { dates } from '../../data';
import type { Preferences } from '../../shared/preferences';
import { dayIn } from '../../shared/time';
import { deskCopy } from './support-desk-copy';

type Zone = Preferences['timeZone'];
const DAY_MS = 86_400_000;

export const clockOf = (iso: string, zone: Zone): string => dates.clock(Date.parse(iso), zone);

function nearDay(iso: string, zone: Zone): 'whenToday' | 'whenYesterday' | null {
  const day = dayIn(iso, zone);
  if (day === dayIn(new Date().toISOString(), zone)) return 'whenToday';
  return day === dayIn(new Date(Date.now() - DAY_MS).toISOString(), zone) ? 'whenYesterday' : null;
}

export function whenWords(iso: string, zone: Zone): string {
  const near = nearDay(iso, zone);
  return near ? deskCopy.t(near, { time: clockOf(iso, zone) }) : dates.stamp(iso, zone);
}

export function whenShort(iso: string, zone: Zone): string {
  return nearDay(iso, zone) ? whenWords(iso, zone) : dates.stamp(iso, zone).replace(/, [^,]*$/, '');
}
