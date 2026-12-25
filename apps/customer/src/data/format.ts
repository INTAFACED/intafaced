import { displayLocale, intlTagFor, numberFormatter } from '@intafaced/i18n/display';
import { SCALE } from '@intafaced/money-math';
import { dec, fractionDigits, roundScaled, toFixedString, type Scaled } from './decimal';
import type { Decimal } from './types';

export const UNKNOWN = '—';
export const MINUS = '−';
export const PLUS = '+';

type Maybe = Decimal | null | undefined;
type LocaleOption = { locale?: string };

const USD_SMALL_PLACES = 4;
const COMPACT_UNITS = ['', 'K', 'M', 'B', 'T'] as const;

function split(value: Scaled): { negative: boolean; abs: Scaled } {
  return value < 0n ? { negative: true, abs: -value } : { negative: false, abs: value };
}

// The caller already rounded the magnitude with bigint. Let Intl place the USD sign,
// groups and decimal separator, then fill the fraction with the exact local digits.
function magnitude(value: string, locale: string, minimum: number, usd = false): string {
  const [whole = '0', fraction = ''] = value.split('.');
  const digits = fraction.replace(/0+$/, '').padEnd(minimum, '0');
  const tag = intlTagFor(locale);
  const format = numberFormatter(
    {
      ...(usd ? { style: 'currency', currency: 'USD' } : {}),
      useGrouping: 'auto',
      minimumFractionDigits: digits.length,
      maximumFractionDigits: digits.length,
    },
    tag,
  );
  if (!digits) return format.format(BigInt(whole));
  const local = numberFormatter({ useGrouping: false, minimumIntegerDigits: digits.length }, tag).format(BigInt(digits));
  return format
    .formatToParts(BigInt(whole))
    .map((part) => (part.type === 'fraction' ? local : part.value))
    .join('');
}

function compactText(abs: Scaled, locale: string): string {
  let unit = 1;
  let tenths = 0n;
  for (; unit < COMPACT_UNITS.length; unit += 1) {
    const divisor = SCALE * 10n ** BigInt(3 * unit);
    tenths = (abs * 10n + divisor / 2n) / divisor;
    if (tenths < 10000n || unit === COMPACT_UNITS.length - 1) break;
  }
  const short = magnitude(`${tenths / 10n}.${tenths % 10n}`, locale, 1);
  return `${short}${COMPACT_UNITS[unit]}`;
}

function signPrefix(negative: boolean, showPlus: boolean, isZero: boolean): string {
  if (isZero) return '';
  return negative ? MINUS : showPlus ? PLUS : '';
}

export interface UsdOptions extends LocaleOption {
  compact?: boolean;
  showPlus?: boolean;
}

export function fmtUsd(value: Maybe, options: UsdOptions = {}): string {
  const parsed = dec(value);
  if (parsed === null) return UNKNOWN;
  const { negative, abs } = split(parsed);
  const locale = options.locale ?? displayLocale();
  const plus = options.showPlus ?? false;

  if (options.compact && abs >= 1000n * SCALE) return `${signPrefix(negative, plus, false)}$${compactText(abs, locale)}`;

  if (abs === 0n) return magnitude('0', locale, 2, true);

  if (abs < SCALE) {
    const rounded = roundScaled(abs, USD_SMALL_PLACES);
    if (rounded === 0n) return `${signPrefix(negative, plus, false)}<$0.0001`;
    const text = magnitude(toFixedString(rounded, USD_SMALL_PLACES), locale, 2, true);
    return `${signPrefix(negative, plus, false)}${text}`;
  }

  const rounded = roundScaled(abs, 2);
  return `${signPrefix(negative, plus, rounded === 0n)}${magnitude(toFixedString(rounded, 2), locale, 2, true)}`;
}

export function fmtPrice(value: Maybe, tickSize: Maybe, options: LocaleOption = {}): string {
  const parsed = dec(value);
  if (parsed === null) return UNKNOWN;
  const locale = options.locale ?? displayLocale();
  const { negative, abs } = split(parsed);
  const places = fractionDigits(tickSize) ?? Math.min(8, fractionDigits(value) ?? 2);
  const rounded = roundScaled(abs, places);
  const sign = negative ? MINUS : '';
  if (rounded === 0n && abs !== 0n) return `${sign}${magnitude(toFixedString(abs, 18), locale, 0)}`;
  return `${sign}${magnitude(toFixedString(rounded, places), locale, places)}`;
}

export interface AmountOptions extends LocaleOption {
  places?: number;
  fixed?: boolean;
  round?: 'half-up' | 'down';
  compact?: boolean;
}

export function fmtAmount(value: Maybe, options: AmountOptions = {}): string {
  const parsed = dec(value);
  if (parsed === null) return UNKNOWN;
  const locale = options.locale ?? displayLocale();
  const places = Math.max(0, Math.min(18, options.places ?? 8));
  const { negative, abs } = split(parsed);
  if (options.compact && abs >= 1000n * SCALE) return `${negative ? MINUS : ''}${compactText(abs, locale)}`;
  let rounded = roundScaled(abs, places, options.round ?? 'half-up');
  let minimum = options.fixed ? places : 0;
  let maximum = places;
  if (rounded === 0n && abs !== 0n) {
    rounded = abs;
    minimum = 0;
    maximum = 18;
  }
  const sign = negative && rounded !== 0n ? MINUS : '';
  return `${sign}${magnitude(toFixedString(rounded, maximum), locale, minimum)}`;
}
