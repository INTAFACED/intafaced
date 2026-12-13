import { wallClock } from '../../shared/time';

const PLACES: Readonly<Record<string, readonly [place: string, abbreviation: string]>> = {
  'Asia/Makassar': ['Bali', 'WITA'],
  'Asia/Jakarta': ['Jakarta', 'WIB'],
  'Asia/Jayapura': ['Jayapura', 'WIT'],
};

function offset(zone: string, at: Date): string {
  const wall = wallClock(at, zone);
  const minutes = Math.round(
    (Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second) - Math.floor(at.getTime() / 1000) * 1000) / 60_000,
  );
  if (minutes === 0) return 'UTC';
  const size = Math.abs(minutes);
  const rest = size % 60;
  return `UTC${minutes < 0 ? '-' : '+'}${Math.floor(size / 60)}${rest === 0 ? '' : `:${String(rest).padStart(2, '0')}`}`;
}

export function zoneLabel(zone: string, at: Date = new Date()): string {
  if (zone === 'UTC' || zone === 'Etc/UTC') return 'UTC';
  let shown: string;
  try {
    shown = offset(zone, at);
  } catch {
    return zone;
  }
  const known = PLACES[zone];
  if (known) return `${known[0]}, ${known[1]} (${shown})`;
  const city = (zone.split('/').pop() ?? zone).replaceAll('_', ' ');
  return `${city} (${shown})`;
}
