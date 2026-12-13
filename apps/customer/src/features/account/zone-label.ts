import { dateTimeFormatter } from '@intafaced/i18n/display';

const PLACES: Readonly<Record<string, readonly [place: string, abbreviation: string]>> = {
  'Asia/Makassar': ['Bali', 'WITA'],
  'Asia/Jakarta': ['Jakarta', 'WIB'],
  'Asia/Jayapura': ['Jayapura', 'WIT'],
};

function offset(zone: string, at: Date): string {
  const name = dateTimeFormatter({ timeZone: zone, timeZoneName: 'shortOffset' }, 'en')
    .formatToParts(at)
    .find((part) => part.type === 'timeZoneName')?.value;
  return (name ?? 'GMT').replace(/^GMT/, 'UTC');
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
