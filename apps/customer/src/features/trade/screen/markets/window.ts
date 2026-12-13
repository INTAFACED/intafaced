import type { Preferences } from '../../../../shared/preferences';
import { dateTimeFormatter } from '@intafaced/i18n/display';

const DAY_MS = 24 * 60 * 60 * 1000;

export function partialWindowStart(ticker: { windowStart: number | null } | undefined, nowMs: number): number | null {
  const start = ticker?.windowStart ?? null;
  return start !== null && start > nowMs - DAY_MS ? start : null;
}

export function ianaZone(zone: Preferences['timeZone']): string | undefined {
  return zone === 'UTC' ? 'UTC' : zone === 'UTC+8' ? 'Etc/GMT-8' : undefined;
}

export function sinceLabel(at: number, zone: Preferences['timeZone']): string {
  const name = ianaZone(zone);
  const text = dateTimeFormatter({ hour: '2-digit', minute: '2-digit', hour12: false, timeZone: name }, 'en-GB').format(at);
  return zone === 'device' ? text : `${text} ${zone}`;
}
