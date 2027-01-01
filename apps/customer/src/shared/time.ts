import { dateTimeFormatter, displayLocale } from '@intafaced/i18n/display';

const NO_TIME = '—';

/** The zone we name ourselves, where a stock's day ends. */
export const NEW_YORK = 'America/New_York';

export type Zone = 'UTC' | 'UTC+8' | 'device';
export type When = string | number | Date;

const CALENDAR_DAY = /^\d{4}-\d{2}-\d{2}$/;
const CALENDAR_MONTH = /^\d{4}-\d{2}$/;

let shown: Zone = 'device';
export function setShownZone(zone: Zone): void {
  shown = zone;
}
export const shownZone = (): Zone => shown;

export const zoneName = (zone: Zone): string | undefined => (zone === 'UTC' ? 'UTC' : zone === 'UTC+8' ? 'Etc/GMT-8' : undefined);

const instant = (at: When): number => {
  if (at instanceof Date) return at.getTime();
  if (typeof at === 'number') return at;
  if (CALENDAR_DAY.test(at)) return Date.parse(`${at}T00:00:00Z`);
  if (CALENDAR_MONTH.test(at)) return Date.parse(`${at}-01T00:00:00Z`);
  return Date.parse(at);
};
const calendarOnly = (at: When) => typeof at === 'string' && (CALENDAR_DAY.test(at) || CALENDAR_MONTH.test(at));

type Parts = { year: string; month: string; monthLong: string; day: string; hour: string; minute: string; second: string; weekday: string };

function partsOf(ms: number, timeZone: string | undefined): Parts {
  const locale = displayLocale();
  const pick = (options: Intl.DateTimeFormatOptions) => {
    const out: Record<string, string> = {};
    for (const part of dateTimeFormatter({ ...options, timeZone }, locale).formatToParts(ms)) out[part.type] = part.value;
    return out;
  };
  const date = pick({ year: 'numeric', month: 'short', day: 'numeric', weekday: 'short' });
  const time = pick({ hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
  const long = pick({ month: 'long' });
  return {
    year: date.year ?? '',
    month: (date.month ?? '').replace(/\.$/u, ''),
    monthLong: long.month ?? '',
    day: date.day ?? '',
    weekday: (date.weekday ?? '').replace(/\.$/u, ''),
    hour: time.hour === '24' ? '00' : (time.hour ?? ''),
    minute: time.minute ?? '',
    second: time.second ?? '',
  };
}

const zoneOf = (at: When, zone: Zone) => (calendarOnly(at) ? 'UTC' : zoneName(zone));
const suffix = (zone: Zone) => (zone === 'device' ? '' : ` ${zone}`);

function dateText(ms: number, timeZone: string | undefined, now: number): string {
  const p = partsOf(ms, timeZone);
  const sameYear = partsOf(now, timeZone).year === p.year;
  return sameYear ? `${p.day} ${p.month}` : `${p.day} ${p.month} ${p.year}`;
}

export function clockTime(at: When, zone: Zone = shown, options: { seconds?: boolean; bare?: boolean } = {}): string {
  const ms = instant(at);
  if (Number.isNaN(ms)) return NO_TIME;
  const p = partsOf(ms, zoneName(zone));
  return `${p.hour}:${p.minute}${options.seconds ? `:${p.second}` : ''}${options.bare ? '' : suffix(zone)}`;
}

export function dayDate(at: When, zone: Zone = shown, now: number = Date.now(), options: { year?: boolean } = {}): string {
  const ms = instant(at);
  if (Number.isNaN(ms)) return NO_TIME;
  const timeZone = zoneOf(at, zone);
  if (!options.year) return dateText(ms, timeZone, now);
  const p = partsOf(ms, timeZone);
  return `${p.day} ${p.month} ${p.year}`;
}

export function dayHeading(at: When, zone: Zone = shown, now: number = Date.now()): string {
  const ms = instant(at);
  if (Number.isNaN(ms)) return NO_TIME;
  const timeZone = zoneOf(at, zone);
  const p = partsOf(ms, timeZone);
  return partsOf(now, timeZone).year === p.year ? `${p.day} ${p.monthLong}` : `${p.day} ${p.monthLong} ${p.year}`;
}

export function monthShort(at: When, zone: Zone = shown): string {
  const ms = instant(at);
  return Number.isNaN(ms) ? NO_TIME : partsOf(ms, zoneOf(at, zone)).month;
}

export function monthLong(at: When, zone: Zone = shown): string {
  const ms = instant(at);
  return Number.isNaN(ms) ? NO_TIME : partsOf(ms, zoneOf(at, zone)).monthLong;
}

export function weekdayShort(at: When, zone: Zone = shown): string {
  const ms = instant(at);
  return Number.isNaN(ms) ? NO_TIME : partsOf(ms, zoneOf(at, zone)).weekday;
}

/** New York's own clock, as "Tue 16:00". Where a stock's day ends doesn't move with the reader's zone. */
export function newYorkTime(at: When): string {
  const ms = instant(at);
  if (Number.isNaN(ms)) return NO_TIME;
  const p = partsOf(ms, NEW_YORK);
  return `${p.weekday} ${p.hour}:${p.minute}`;
}

export function weekdayLong(at: When, zone: Zone = shown): string {
  const ms = instant(at);
  if (Number.isNaN(ms)) return NO_TIME;
  return dateTimeFormatter({ weekday: 'long', timeZone: zoneOf(at, zone) }, displayLocale()).format(ms);
}

/** A day in the words of another language than the app's: a screen that speaks it writes its dates in it too. */
export function dayAsSaid(
  at: When,
  locale: string,
  how: Pick<Intl.DateTimeFormatOptions, 'weekday' | 'year'> = {},
  zone: Zone = shown,
): string {
  const ms = instant(at);
  if (Number.isNaN(ms)) return NO_TIME;
  return dateTimeFormatter({ day: 'numeric', month: 'short', ...how, timeZone: zoneOf(at, zone) }, locale).format(ms);
}
export function yearOf(at: When, zone: Zone = shown): string {
  const ms = instant(at);
  return Number.isNaN(ms) ? NO_TIME : partsOf(ms, zoneOf(at, zone)).year;
}

export function dayIn(at: When, zone: Zone = shown): string {
  const ms = instant(at);
  if (Number.isNaN(ms)) return '';
  return dateTimeFormatter({ year: 'numeric', month: '2-digit', day: '2-digit', timeZone: zoneName(zone) }, 'en-CA').format(ms);
}

export function utcDay(at: When): string {
  const ms = instant(at);
  return Number.isNaN(ms) ? '' : new Date(ms).toISOString().slice(0, 10);
}

export const deviceTimeZone = (): string => dateTimeFormatter().resolvedOptions().timeZone;

export function validTimeZone(name: string): string | null {
  const zone = name.trim();
  // Every browser knows our own. Asking makes two date formatters, and that held up the start of every page.
  if (zone === NEW_YORK) return zone;
  try {
    return dateTimeFormatter({ timeZone: zone }, 'en').resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

export function wallClock(
  at: When,
  timeZone: string,
): { year: number; month: number; day: number; hour: number; minute: number; second: number } {
  const out: Record<string, number> = {};
  const parts = dateTimeFormatter(
    {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    },
    'en-US',
  ).formatToParts(instant(at));
  for (const part of parts) if (part.type !== 'literal') out[part.type] = Number(part.value);
  return {
    year: out.year ?? 0,
    month: out.month ?? 0,
    day: out.day ?? 0,
    hour: out.hour === 24 ? 0 : (out.hour ?? 0),
    minute: out.minute ?? 0,
    second: out.second ?? 0,
  };
}
