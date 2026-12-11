import { displayLocale, formatMoney, formatNumber, formatPercent } from '@intafaced/i18n';
import { SCALE } from '@intafaced/money-math';
import { dec, decOrNull, fractionDigits, ratio, roundScaled, toFixedString, type Scaled } from './decimal';
import type { Decimal } from './types';

export const UNKNOWN = '—';
export const HIDDEN = '••••';
export const MINUS = '−';
export const PLUS = '+';

type Maybe = Decimal | null | undefined;
type LocaleOption = { locale?: string };

const USD_SMALL_PLACES = 4;
const COMPACT_UNITS = ['', 'K', 'M', 'B', 'T'] as const;

function split(value: Scaled): { negative: boolean; abs: Scaled } {
  return value < 0n ? { negative: true, abs: -value } : { negative: false, abs: value };
}

function compactText(abs: Scaled, locale: string): string {
  let unit = 1;
  let tenths = 0n;
  for (; unit < COMPACT_UNITS.length; unit += 1) {
    const divisor = SCALE * 10n ** BigInt(3 * unit);
    tenths = (abs * 10n + divisor / 2n) / divisor;
    if (tenths < 10000n || unit === COMPACT_UNITS.length - 1) break;
  }
  const short = formatNumber(`${tenths / 10n}.${tenths % 10n}`, locale, { minFractionDigits: 1, maxFractionDigits: 1 });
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

  if (abs === 0n) return formatMoney('0', 'USD', locale, { minFractionDigits: 2, maxFractionDigits: 2 });

  if (abs < SCALE) {
    const rounded = roundScaled(abs, USD_SMALL_PLACES);
    if (rounded === 0n) return `${signPrefix(negative, plus, false)}<$0.0001`;
    const text = formatMoney(toFixedString(rounded, USD_SMALL_PLACES), 'USD', locale, {
      minFractionDigits: 2,
      maxFractionDigits: USD_SMALL_PLACES,
    });
    return `${signPrefix(negative, plus, false)}${text}`;
  }

  const rounded = roundScaled(abs, 2);
  return `${signPrefix(negative, plus, rounded === 0n)}${formatMoney(toFixedString(rounded, 2), 'USD', locale, { minFractionDigits: 2, maxFractionDigits: 2 })}`;
}

export function fmtUsdChange(value: Maybe, options: LocaleOption = {}): string {
  return fmtUsd(value, { ...options, showPlus: true });
}

export function fmtPrice(value: Maybe, tickSize: Maybe, options: LocaleOption = {}): string {
  const parsed = dec(value);
  if (parsed === null) return UNKNOWN;
  const locale = options.locale ?? displayLocale();
  const { negative, abs } = split(parsed);
  const places = fractionDigits(tickSize) ?? Math.min(8, fractionDigits(value) ?? 2);
  const rounded = roundScaled(abs, places);
  const sign = negative && rounded !== 0n ? MINUS : '';
  if (rounded === 0n && abs !== 0n)
    return `${sign}${formatNumber(toFixedString(abs, 18).replace(/0+$/, ''), locale, { maxFractionDigits: 18 })}`;
  return `${sign}${formatNumber(toFixedString(rounded, places), locale, { minFractionDigits: places, maxFractionDigits: places })}`;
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
  return `${sign}${formatNumber(toFixedString(rounded, maximum), locale, { minFractionDigits: minimum, maxFractionDigits: maximum })}`;
}

export interface PctOptions extends LocaleOption {
  places?: number;
  signed?: boolean;
}

export function fmtPct(ratio: Maybe, options: PctOptions = {}): string {
  const parsed = dec(ratio);
  if (parsed === null) return UNKNOWN;
  const locale = options.locale ?? displayLocale();
  const places = options.places ?? 2;
  const { negative, abs } = split(parsed);
  const rounded = roundScaled(abs, places + 2);
  const body = formatPercent(toFixedString(rounded, places + 2), locale, { minFractionDigits: places, maxFractionDigits: places });
  const sign = rounded === 0n ? '' : negative ? MINUS : (options.signed ?? true) ? PLUS : '';
  return `${sign}${body}`;
}

export function fmtPctPoints(percent: Maybe, options: PctOptions = {}): string {
  const parsed = dec(percent);
  if (parsed === null) return UNKNOWN;
  const asRatio = decOrNull(ratio(parsed, 100n * SCALE));
  return fmtPct(asRatio, options);
}

export function fmtChangeLine(usd: Maybe, pct: Maybe, options: LocaleOption = {}): string {
  if (dec(usd) === null) return UNKNOWN;
  const amount = fmtUsdChange(usd, options);
  return dec(pct) === null ? amount : `${amount} (${fmtPct(pct, options)})`;
}

export function direction(value: Maybe): 'up' | 'down' | 'flat' | null {
  const parsed = dec(value);
  if (parsed === null) return null;
  return parsed > 0n ? 'up' : parsed < 0n ? 'down' : 'flat';
}

export const DIRECTION_GLYPH = { up: '▲', down: '▼', flat: '' } as const;
