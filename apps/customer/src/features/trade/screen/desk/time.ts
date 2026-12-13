import type { Preferences } from '../../../../shared/preferences';
import { dateTimeFormatter } from '@intafaced/i18n/display';

type Zone = Preferences['timeZone'];

export function zoneName(zone: Zone): string | undefined {
  return zone === 'UTC' ? 'UTC' : zone === 'UTC+8' ? 'Etc/GMT-8' : undefined;
}

export function clockSeconds(at: number, zone: Zone): string {
  return dateTimeFormatter(
    {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
      timeZone: zoneName(zone),
    },
    'en-GB',
  ).format(at);
}

export function dayTime(at: number, zone: Zone): string {
  const text = dateTimeFormatter(
    {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone: zoneName(zone),
    },
    'en-GB',
  ).format(at);
  return zone === 'device' ? text : `${text} ${zone}`;
}

export function clockMinutes(at: number, zone: Zone): string {
  const text = dateTimeFormatter({ hour: '2-digit', minute: '2-digit', hour12: false, timeZone: zoneName(zone) }, 'en-GB').format(at);
  return zone === 'device' ? text : `${text} ${zone}`;
}
