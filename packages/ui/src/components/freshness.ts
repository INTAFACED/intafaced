import { dateTimeFormatter } from '@intafaced/i18n/display';

export type Freshness = 'live' | 'stale' | 'unknown' | 'refused';

export type AsOf = string | number | null | undefined;

const CLOCK_SKEW_TOLERANCE_MS = 5000;

const MIN_EPOCH_MS = 1e11;
const MAX_EPOCH_MS = 4.1e12;

function parseAsOf(asOf: AsOf): number | null {
  if (asOf == null) return null;
  let ms: number;
  if (typeof asOf === 'number') {
    ms = asOf;
  } else {
    const text = asOf.trim();
    if (text === '') return null;
    ms = /^\d+$/.test(text) ? parseInt(text, 10) : Date.parse(text);
  }
  if (!Number.isFinite(ms) || ms < MIN_EPOCH_MS || ms > MAX_EPOCH_MS) return null;
  return ms;
}

export interface FreshnessInput {
  asOf: AsOf;
  now: number;
  staleAfterMs: number | null | undefined;
  refused?: boolean;
}

export function freshnessOf({ asOf, now, staleAfterMs, refused }: FreshnessInput): Freshness {
  if (refused) return 'refused';
  const at = parseAsOf(asOf);
  if (at == null) return 'unknown';
  if (!Number.isFinite(now)) return 'unknown';
  if (staleAfterMs == null || !Number.isFinite(staleAfterMs) || staleAfterMs < 0) return 'unknown';
  const age = now - at;
  if (age < -CLOCK_SKEW_TOLERANCE_MS) return 'unknown';
  if (age > staleAfterMs) return 'stale';
  return 'live';
}

export function msUntilFreshnessChange({ asOf, now, staleAfterMs, refused }: FreshnessInput): number | null {
  if (refused) return null;
  const at = parseAsOf(asOf);
  if (at == null || !Number.isFinite(now)) return null;
  if (staleAfterMs == null || !Number.isFinite(staleAfterMs) || staleAfterMs < 0) return null;
  const age = now - at;
  if (age > staleAfterMs) return null;
  if (age < -CLOCK_SKEW_TOLERANCE_MS) return Math.ceil(-CLOCK_SKEW_TOLERANCE_MS - age);
  return Math.ceil(staleAfterMs - age + 1);
}

export interface FormatAsOfOptions {
  timeZone?: string;
  locale?: string;
  now?: number;
}

function dayKey(ms: number, timeZone: string | undefined): string {
  return dateTimeFormatter({ timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }, 'en-CA').format(ms);
}

export function formatAsOf(asOf: AsOf, options: FormatAsOfOptions = {}): string | null {
  const ms = parseAsOf(asOf);
  if (ms == null) return null;
  const { timeZone, locale, now } = options;
  try {
    const time = dateTimeFormatter(
      {
        timeZone,
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23',
      },
      locale,
    ).format(ms);
    if (now == null || !Number.isFinite(now) || dayKey(ms, timeZone) === dayKey(now, timeZone)) return time;
    const date = dateTimeFormatter({ timeZone, month: 'short', day: 'numeric' }, locale).format(ms);
    return `${date} ${time}`;
  } catch {
    return null;
  }
}

export function asOfIso(asOf: AsOf): string | null {
  const ms = parseAsOf(asOf);
  return ms == null ? null : new Date(ms).toISOString();
}
