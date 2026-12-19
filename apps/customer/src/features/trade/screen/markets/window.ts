import type { Preferences } from '../../../../shared/preferences';
import { clockTime } from '../../../../shared/time';

const DAY_MS = 24 * 60 * 60 * 1000;

export function partialWindowStart(ticker: { windowStart: number | null } | undefined, nowMs: number): number | null {
  const start = ticker?.windowStart ?? null;
  return start !== null && start > nowMs - DAY_MS ? start : null;
}

export function ianaZone(zone: Preferences['timeZone']): string | undefined {
  return zone === 'UTC' ? 'UTC' : zone === 'UTC+8' ? 'Etc/GMT-8' : undefined;
}

export function sinceLabel(at: number, zone: Preferences['timeZone']): string {
  return clockTime(at, zone);
}
