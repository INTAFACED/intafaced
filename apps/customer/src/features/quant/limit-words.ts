import { dateTimeFormatter } from '@intafaced/i18n/display';

export function grouped(value: string): string {
  return /^\d+$/.test(value) ? value.replace(/\B(?=(\d{3})+(?!\d))/g, ',') : value;
}

function scaled(value: string, places: number): string {
  const padded = value.padStart(places + 1, '0');
  const whole = grouped(padded.slice(0, -places).replace(/^0+(?=\d)/, ''));
  const fraction = padded.slice(-places).replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole;
}

export type LimitUnit = 'milliseconds' | 'bytes' | 'characters' | 'count';

export interface LimitWords {
  seconds: (n: string) => string;
  oneSecond: string;
  bytes: (n: string) => string;
  kb: (n: string) => string;
  mb: (n: string) => string;
  characters: (n: string) => string;
}

export function limitText(value: string, unit: LimitUnit, words: LimitWords): string {
  if (!/^\d+$/.test(value)) return value;
  if (unit === 'milliseconds') {
    const seconds = scaled(value, 3);
    return seconds === '1' ? words.oneSecond : words.seconds(seconds);
  }
  if (unit === 'characters') return words.characters(grouped(value));
  if (unit === 'count') return grouped(value);
  if (value.length > 6) return words.mb(scaled(value, 6));
  if (value.length > 3) return words.kb(scaled(value, 3));
  return words.bytes(value);
}

export function readTime(iso: string, locale: string, seconds = false): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return iso;
  return dateTimeFormatter({ dateStyle: 'medium', timeStyle: seconds ? 'medium' : 'short' }, locale).format(at);
}
