import type { Preferences } from '../../../shared/preferences';
import { dateTimeFormatter } from '@intafaced/i18n/display';

type Zone = Preferences['timeZone'];

export function clockTime(at: number, zone: Zone): string {
  const timeZone = zone === 'UTC' ? 'UTC' : zone === 'UTC+8' ? 'Etc/GMT-8' : undefined;
  const time = dateTimeFormatter({ hour: '2-digit', minute: '2-digit', hour12: false, timeZone }, 'en-GB').format(at);
  return zone === 'device' ? time : `${time} ${zone}`;
}

export function axisTime(iso: string, zone: Zone, withinDay: boolean): string {
  const timeZone = zone === 'UTC' ? 'UTC' : zone === 'UTC+8' ? 'Etc/GMT-8' : undefined;
  const shown = withinDay
    ? ({ hour: '2-digit', minute: '2-digit', hour12: false } as const)
    : ({ day: 'numeric', month: 'short' } as const);
  return dateTimeFormatter({ ...shown, timeZone }, 'en-GB').format(Date.parse(iso));
}

export function dayTime(iso: string, zone: Zone): string | null {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return null;
  const timeZone = zone === 'UTC' ? 'UTC' : zone === 'UTC+8' ? 'Etc/GMT-8' : undefined;
  const text = dateTimeFormatter(
    {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone,
    },
    'en-GB',
  ).format(at);
  return zone === 'device' ? text : `${text} ${zone}`;
}
