import { dayDate, stamp, type Zone } from '../../../../shared/time';

const UTC = 'UTC';

const zoneOf = (timeZone?: string): Zone | undefined => (timeZone === UTC ? 'UTC' : undefined);

function parse(value: string): Date | null {
  const date = new Date(value);
  return /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(date.getTime()) ? date : null;
}

export function formatDateTime(value: string, _locale: string, timeZone?: string): { short: string; full: string } | null {
  const date = parse(value);
  if (!date) return null;
  return {
    short: stamp(date, zoneOf(timeZone)),
    full: stamp(date, zoneOf(timeZone), Date.now(), true),
  };
}

export function formatDay(value: string, _locale: string, timeZone?: string): string | null {
  const date = parse(value);
  if (!date) return null;
  return dayDate(date, zoneOf(timeZone));
}
