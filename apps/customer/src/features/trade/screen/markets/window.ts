import type { Preferences } from '../../../../shared/preferences';
import { dateTimeFormatter } from '@intafaced/i18n/display';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * When this ticker's "24h" figures cover only part of a day (a market younger than 24 hours), the epoch ms they start
 * at; else null. The column headers always say "24h" (true for every older market); a young market's own row carries
 * a "since 19:29" mark, so one new listing never relabels the figures of the rest (review M2).
 */
export function partialWindowStart(ticker: { windowStart: number | null } | undefined, nowMs: number): number | null {
  const start = ticker?.windowStart ?? null;
  return start !== null && start > nowMs - DAY_MS ? start : null;
}

/** The IANA zone name for a chosen zone; undefined for the device's own. */
export function ianaZone(zone: Preferences['timeZone']): string | undefined {
  return zone === 'UTC' ? 'UTC' : zone === 'UTC+8' ? 'Etc/GMT-8' : undefined;
}

/** "19:29" in the person's zone (named when it is not the device's own, as the desk ticker does). */
export function sinceLabel(at: number, zone: Preferences['timeZone']): string {
  const name = ianaZone(zone);
  const text = dateTimeFormatter({ hour: '2-digit', minute: '2-digit', hour12: false, timeZone: name }, 'en-GB').format(at);
  return zone === 'device' ? text : `${text} ${zone}`;
}
