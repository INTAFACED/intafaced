import type { Preferences } from '../../../shared/preferences';
import { zoneName } from './deps';
import { dateTimeFormatter } from '@intafaced/i18n/display';

export type Zone = Preferences['timeZone'];

export function updatedAt(at: number, zone: Zone, language = 'en-GB'): string {
  const timeZone = zoneName(zone);
  const parts = dateTimeFormatter(
    {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone,
      timeZoneName: 'shortOffset',
    },
    language,
  ).formatToParts(at);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  const offset =
    part('timeZoneName')
      .replace('GMT', 'UTC')
      .replace('−', '-')
      .replace(/^UTC[+-]0$/, 'UTC') || 'UTC';
  return `${part('day')} ${part('month')} ${part('year')}, ${part('hour')}:${part('minute')} (${offset})`;
}

export function dayAndTime(at: number, zone: Zone, language = 'en-GB'): string {
  const parts = dateTimeFormatter(
    {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone: zoneName(zone),
    },
    language,
  ).formatToParts(at);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${part('day')} ${part('month')}, ${part('hour')}:${part('minute')}`;
}

export function axisTime(at: number, zone: Zone, range: '1D' | '1W' | '1M' | '3M' | '1Y', language = 'en-GB'): string {
  const parts = dateTimeFormatter(
    range === '1D'
      ? { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: zoneName(zone) }
      : range === '1W' || range === '1M' || range === '3M'
        ? { day: 'numeric', month: 'short', timeZone: zoneName(zone) }
        : { month: 'short', year: 'numeric', timeZone: zoneName(zone) },
    language,
  ).formatToParts(at);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return range === '1D'
    ? `${part('hour')}:${part('minute')}`
    : range === '1W' || range === '1M' || range === '3M'
      ? `${part('day')} ${part('month')}`
      : `${part('month')} ${part('year')}`;
}
