import type { Preferences } from '../../../../shared/preferences';
import { clockTime, stamp } from '../../../../shared/time';

export { zoneName } from '../../../../shared/time';

type Zone = Preferences['timeZone'];

export function clockSeconds(at: number, zone: Zone): string {
  return clockTime(at, zone, { seconds: true });
}

export function dayTime(at: number, zone: Zone): string {
  return stamp(at, zone);
}

export function clockMinutes(at: number, zone: Zone): string {
  return clockTime(at, zone);
}
