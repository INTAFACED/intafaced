import { MINUS, PLUS, fmtAmount, fmtPct } from '../../../../data/format';
import { dec, ratio, str } from '../../../../data/decimal';
import { displayAmount } from '../../../../shared/money';
import { localeDate, localeDateTime } from '@intafaced/i18n/display';

export const UTC = 'UTC';
const FIAT = new Set(['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'CHF', 'JPY', 'SGD', 'USDT', 'USDC', 'DAI', 'PYUSD', 'EURC']);

export function moneyPlaces(asset: string): 2 | 8 {
  return FIAT.has(asset.toUpperCase()) ? 2 : 8;
}

export type MoneyOptions = { exact?: boolean; sign?: 'minus' | 'plus' };

export function formatMoney(value: string, asset: string, opts: MoneyOptions = {}): string {
  const places = moneyPlaces(asset);
  let body: string;
  if (opts.exact) {
    try {
      const abs = value.startsWith('-') ? value.slice(1) : value;
      body = displayAmount(abs, 2);
      if (value.startsWith('-')) body = `${MINUS}${body}`;
    } catch {
      return '—';
    }
  } else {
    body = fmtAmount(value, { places, fixed: places === 2 });
    if (places === 8 && !body.includes('.') && body !== '—') body = `${body}.00`;
    else if (places === 8 && /\.\d$/.test(body)) body = `${body}0`;
  }
  if (body === '—') return body;
  if (body.startsWith(MINUS)) return body;
  if (opts.sign && /[1-9]/.test(body)) return `${opts.sign === 'minus' ? MINUS : PLUS}${body}`;
  return body;
}

export function isRounded(value: string, asset: string): boolean {
  const exact = formatMoney(value, asset, { exact: true });
  const compact = formatMoney(value, asset);
  return exact !== '—' && exact.replace(/,/g, '') !== compact.replace(/,/g, '');
}

export function effectiveFeeRate(fees: string, gross: string): string | null {
  const f = dec(fees);
  const g = dec(gross);
  if (f === null || g === null || g <= 0n || f < 0n) return null;
  const r = ratio(f, g);
  return r === null ? null : fmtPct(str(r), { signed: false });
}

type Zone = { timeZone?: string };
const zoneOf = (timeZone?: string): Zone => (timeZone ? { timeZone } : {});

function parse(value: string): Date | null {
  const date = new Date(value);
  return /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(date.getTime()) ? date : null;
}

export function formatDateTime(value: string, locale: string, timeZone?: string): { short: string; full: string } | null {
  const date = parse(value);
  if (!date) return null;
  return {
    short: localeDateTime(
      date,
      {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        timeZoneName: 'short',
        ...zoneOf(timeZone),
      },
      locale,
    ),
    full: localeDateTime(date, { dateStyle: 'full', timeStyle: 'long', ...zoneOf(timeZone) }, locale),
  };
}

export function formatDay(value: string, locale: string, timeZone?: string): string | null {
  const date = parse(value);
  if (!date) return null;
  return localeDate(date, { year: 'numeric', month: 'short', day: 'numeric', ...zoneOf(timeZone) }, locale);
}
