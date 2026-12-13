import type { Preferences } from '../../shared/preferences';
import { stamp } from '../../shared/time';

export function inviteTimeText(value: string, _locale: string, zone: Preferences['timeZone'] = 'device', now: number = Date.now()): string {
  return Number.isFinite(Date.parse(value)) ? stamp(value, zone, now) : value;
}
