import type { Preferences } from './preferences';
import { dateTimeFormatter } from '@intafaced/i18n/display';

type Zone = Preferences['timeZone'];

const zoneName = (zone: Zone): string | undefined => (zone === 'UTC' ? 'UTC' : zone === 'UTC+8' ? 'Etc/GMT-8' : undefined);

export function clockTime(at: number, zone: Zone): string {
  const time = dateTimeFormatter({ hour: '2-digit', minute: '2-digit', hour12: false, timeZone: zoneName(zone) }, 'en-GB').format(at);
  return zone === 'device' ? time : `${time} ${zone}`;
}

export function stamp(iso: string, zone: Zone, now: number = Date.now(), seconds = false): string {
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return '—';
  const timeZone = zoneName(zone);
  const year = (ms: number) => dateTimeFormatter({ year: 'numeric', timeZone }, 'en-GB').format(ms);
  const sameYear = year(at) === year(now);
  const text = dateTimeFormatter(
    {
      day: 'numeric',
      month: 'short',
      ...(sameYear ? {} : { year: 'numeric' }),
      hour: '2-digit',
      minute: '2-digit',
      ...(seconds ? { second: '2-digit' } : {}),
      hour12: false,
      timeZone,
    },
    'en-GB',
  )
    .format(at)
    .replace(',', '');
  const date = text.slice(0, text.lastIndexOf(' '));
  const clock = text.slice(text.lastIndexOf(' ') + 1);
  return `${date}, ${clock}${zone === 'device' ? '' : ` ${zone}`}`;
}

export function dayIn(iso: string, zone: Zone): string {
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return '';
  return dateTimeFormatter({ year: 'numeric', month: '2-digit', day: '2-digit', timeZone: zoneName(zone) }, 'en-CA').format(at);
}

export function dayHeading(iso: string, zone: Zone, now: number = Date.now()): string {
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return '—';
  const timeZone = zoneName(zone);
  const year = (ms: number) => dateTimeFormatter({ year: 'numeric', timeZone }, 'en-GB').format(ms);
  const sameYear = year(at) === year(now);
  return dateTimeFormatter({ day: 'numeric', month: 'long', ...(sameYear ? {} : { year: 'numeric' }), timeZone }, 'en-GB').format(at);
}
