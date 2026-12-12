import type { Preferences } from '../../../shared/preferences';
import { dayIn, stamp } from '../../../shared/time';
import type { accountScreenCopy } from './copy';

type T = ReturnType<typeof accountScreenCopy.useCopy>['t'];
type Zone = Preferences['timeZone'];

const HOUR = 3_600_000;

export const dayWords = (iso: string, zone: Zone, now = Date.now()) => stamp(iso, zone, now).split(',')[0]!;

export function whenWords(iso: string, zone: Zone, t: T, opening: boolean, now = Date.now()): string {
  const [, clock = ''] = stamp(iso, zone, now).split(', ');
  const today = dayIn(iso, zone) === dayIn(new Date(now).toISOString(), zone);
  return today ? t(opening ? 'Today at first' : 'Today at', { time: clock }) : `${dayWords(iso, zone, now)} ${clock}`;
}

export function agoWords(iso: string, zone: Zone, t: T, now = Date.now()): string {
  const past = now - Date.parse(iso);
  if (past < 60_000) return t('Just now');
  if (past < HOUR) return t('Minutes ago', { count: Math.floor(past / 60_000) });
  if (past < 24 * HOUR) return t('Hours ago', { count: Math.floor(past / HOUR) });
  return dayWords(iso, zone, now);
}
