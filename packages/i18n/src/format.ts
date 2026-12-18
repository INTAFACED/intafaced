import { fiat } from '@intafaced/config/fiat';
import { DEFAULT_LOCALE, intlTagFor } from './locales.js';

export { fiat, FIAT_CURRENCIES, enabledFiat, isSupportedFiat } from '@intafaced/config/fiat';
export type { FiatCurrency } from '@intafaced/config/fiat';

export const DEFAULT_ASSET_DECIMALS = 8;

export class AmountFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AmountFormatError';
  }
}

interface DecimalParts {
  readonly negative: boolean;
  readonly whole: string;
  readonly frac: string;
}

const DECIMAL_RE = /^([+-])?(\d+)(?:\.(\d*))?$/;

function splitDecimal(input: string): DecimalParts {
  const trimmed = input.trim();
  const match = DECIMAL_RE.exec(trimmed);
  if (!match) {
    throw new AmountFormatError(`Expected a decimal string, got "${input}" — money never crosses this boundary as a number`);
  }
  const [, sign, whole = '0', frac = ''] = match;
  const allZero = /^0*$/.test(whole) && /^0*$/.test(frac);
  return { negative: sign === '-' && !allZero, whole, frac };
}

export type Rounding = 'half-up' | 'floor';

export type SignDisplay = 'auto' | 'exceptZero' | 'always' | 'never';

function roundDecimal(value: DecimalParts, digits: number, rounding: Rounding = 'half-up'): DecimalParts {
  if (value.frac.length <= digits) return value;

  const keep = value.frac.slice(0, digits);
  const roundUp = rounding === 'floor' ? value.negative && /[1-9]/.test(value.frac.slice(digits)) : value.frac.charAt(digits) >= '5';
  if (!roundUp) return { ...value, frac: keep };

  if (digits === 0) {
    return { ...value, whole: (BigInt(value.whole) + 1n).toString(), frac: '' };
  }

  const bumped = BigInt(keep) + 1n;
  const bumpedStr = bumped.toString();
  if (bumpedStr.length > digits) {
    return { ...value, whole: (BigInt(value.whole) + 1n).toString(), frac: '0'.repeat(digits) };
  }
  return { ...value, frac: bumpedStr.padStart(digits, '0') };
}

function shiftRight(value: DecimalParts, places: number): DecimalParts {
  const padded = value.frac.padEnd(places, '0');
  const moved = padded.slice(0, places);
  const rest = padded.slice(places);
  const whole = (value.whole + moved).replace(/^0+(?=\d)/, '');
  return { negative: value.negative, whole, frac: rest };
}

const numberFormatCache = new Map<string, Intl.NumberFormat>();
const dateFormatCache = new Map<string, Intl.DateTimeFormat>();
const relativeFormatCache = new Map<string, Intl.RelativeTimeFormat>();
const digitCache = new Map<string, readonly string[]>();
const separatorCache = new Map<string, string>();

function numberFormat(tag: string, options: Intl.NumberFormatOptions): Intl.NumberFormat {
  const key = `${tag}|${JSON.stringify(options)}`;
  let nf = numberFormatCache.get(key);
  if (!nf) {
    nf = new Intl.NumberFormat(tag, options);
    numberFormatCache.set(key, nf);
  }
  return nf;
}

function localeDigits(tag: string): readonly string[] {
  let digits = digitCache.get(tag);
  if (!digits) {
    const nf = numberFormat(tag, { useGrouping: false });
    digits = Array.from({ length: 10 }, (_, d) => nf.format(BigInt(d)));
    digitCache.set(tag, digits);
  }
  return digits;
}

function decimalSeparator(tag: string): string {
  let sep = separatorCache.get(tag);
  if (sep === undefined) {
    const parts = numberFormat(tag, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).formatToParts(1n);
    sep = parts.find((p) => p.type === 'decimal')?.value ?? '.';
    separatorCache.set(tag, sep);
  }
  return sep;
}

function toLocaleDigits(digits: string, tag: string): string {
  const glyphs = localeDigits(tag);
  if (glyphs[0] === '0') return digits;
  let out = '';
  for (const ch of digits) {
    out += glyphs[ch.charCodeAt(0) - 48] ?? ch;
  }
  return out;
}

const INTL_PART_TYPES = [
  'integer',
  'group',
  'decimal',
  'fraction',
  'minusSign',
  'plusSign',
  'currency',
  'percentSign',
  'compact',
  'literal',
] as const;

export type FormatPartType = (typeof INTL_PART_TYPES)[number] | 'unit';

export interface FormatPart {
  readonly type: FormatPartType;
  readonly value: string;
}

const PART_TYPES = new Set<string>(INTL_PART_TYPES);

function toPart(part: Intl.NumberFormatPart): FormatPart {
  return { type: PART_TYPES.has(part.type) ? (part.type as FormatPartType) : 'literal', value: part.value };
}

export function joinParts(parts: readonly FormatPart[]): string {
  let out = '';
  for (const part of parts) out += part.value;
  return out;
}

type ShownSign = 'minus' | 'plus' | 'none';

function shownSign(negative: boolean, isZero: boolean, display: SignDisplay): ShownSign {
  if (display === 'never') return 'none';
  if (isZero) return display === 'always' ? 'plus' : 'none';
  if (negative) return 'minus';
  return display === 'auto' ? 'none' : 'plus';
}

function signedWhole(whole: bigint, sign: ShownSign): bigint | number {
  if (sign !== 'minus') return whole;
  return whole === 0n ? -0 : -whole;
}

function grouping(on: boolean | undefined): Intl.NumberFormatOptions['useGrouping'] {
  return on === false ? false : 'auto';
}

interface ExactRender {
  readonly parts: FormatPart[];
  readonly isZero: boolean;
  readonly whole: string;
  readonly frac: string;
}

/**
 * External: Render a decimal string exactly: the integer part goes through `Intl` as a
 * BigInt (the locale's grouping, sign and currency placement, none of it
 * invented here), and our own fraction digits are spliced in after the last
 * integer part.
 *
 * `options` give the figure's style; this function adds the digits and the sign
 * handling. A zero integer part has no sign in BigInt, so a signed "0.50"
 * takes its template from the number zero (`-0` for a minus, which `Intl`
 * signs): "-$0.50" in English, "-0,50 $" in German and a direction-marked
 * minus in Arabic each come out where that locale puts them, and a currency
 * name keeps the plural it has for zero.
 *
 * Strings and not `Intl`'s own string input, on purpose: engines before
 * Safari 15.4 (the iOS web view floor is still 14 today) convert a string
 * argument to a float and drop digits without an error.
 */
function renderExact(
  value: DecimalParts,
  tag: string,
  options: Intl.NumberFormatOptions,
  minFrac: number,
  maxFrac: number,
  rounding: Rounding,
  signDisplay: SignDisplay,
): ExactRender {
  const rounded = roundDecimal(value, maxFrac, rounding);

  let frac = rounded.frac.slice(0, maxFrac).replace(/0+$/, '');
  if (frac.length < minFrac) frac = frac.padEnd(minFrac, '0');

  const wholeValue = BigInt(rounded.whole);
  const isZero = wholeValue === 0n && !/[1-9]/.test(frac);
  const sign = shownSign(rounded.negative, isZero, signDisplay);

  const nf = numberFormat(tag, {
    ...options,
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
    signDisplay: sign === 'plus' ? 'always' : 'auto',
  });
  const raw = nf.formatToParts(signedWhole(wholeValue, sign));

  let lastInteger = -1;
  for (let i = 0; i < raw.length; i++) {
    if (raw[i]?.type === 'integer') lastInteger = i;
  }

  const parts: FormatPart[] = [];
  for (let i = 0; i < raw.length; i++) {
    const part = raw[i];
    if (!part) continue;
    parts.push(toPart(part));
    if (i === lastInteger && frac.length > 0) {
      parts.push({ type: 'decimal', value: decimalSeparator(tag) }, { type: 'fraction', value: toLocaleDigits(frac, tag) });
    }
  }
  return { parts, isZero, whole: wholeValue.toString(), frac };
}

const NAME_MAX_FRACTION_DIGITS = 6;

function pluralStandIn(whole: string, frac: string): `${number}` {
  const integer = whole.length > 6 ? `1${whole.slice(-6)}` : whole;
  return (frac ? `${integer}.${frac}` : integer) as `${number}`;
}

export type CurrencyDisplay = 'symbol' | 'narrowSymbol' | 'code' | 'name' | 'none';

export interface MoneyFormatOptions {
  readonly minFractionDigits?: number;
  readonly maxFractionDigits?: number;
  readonly display?: CurrencyDisplay;
  readonly useGrouping?: boolean;
  readonly rounding?: Rounding;
  readonly signDisplay?: SignDisplay;
}

export function formatMoneyToParts(
  amount: string,
  currency: string,
  locale: string = DEFAULT_LOCALE,
  options: MoneyFormatOptions = {},
): FormatPart[] {
  const value = splitDecimal(amount);
  const tag = intlTagFor(locale);
  const code = currency.trim().toUpperCase();
  const known = fiat(code);
  const display = options.display ?? 'symbol';

  const maxFrac = options.maxFractionDigits ?? known?.minorUnits ?? DEFAULT_ASSET_DECIMALS;
  const minFrac = Math.min(options.minFractionDigits ?? known?.minorUnits ?? 0, maxFrac);
  const useGrouping = grouping(options.useGrouping);
  const rounding = options.rounding ?? 'half-up';
  const signDisplay = options.signDisplay ?? 'auto';

  if (display === 'none' || !known) {
    const { parts } = renderExact(value, tag, { style: 'decimal', useGrouping }, minFrac, maxFrac, rounding, signDisplay);
    if (display === 'none') return parts;
    return [...parts, { type: 'literal', value: ' ' }, { type: 'unit', value: code }];
  }

  const style: Intl.NumberFormatOptions = { style: 'currency', currency: known.code, currencyDisplay: display, useGrouping };
  const figure = renderExact(value, tag, style, minFrac, maxFrac, rounding, signDisplay);
  if (display !== 'name') return figure.parts;

  const digits = figure.frac.length;
  if (digits > NAME_MAX_FRACTION_DIGITS) {
    throw new AmountFormatError(
      `A currency name is shown with at most ${NAME_MAX_FRACTION_DIGITS} fraction digits, this figure has ${digits}`,
    );
  }
  const named = numberFormat(tag, { ...style, minimumFractionDigits: digits, maximumFractionDigits: digits })
    .formatToParts(pluralStandIn(figure.whole, figure.frac))
    .find((part) => part.type === 'currency')?.value;
  if (named === undefined || !figure.parts.some((part) => part.type === 'currency')) {
    throw new AmountFormatError(`No currency name for ${known.code} in ${tag}`);
  }
  return figure.parts.map((part) => (part.type === 'currency' ? { ...part, value: named } : part));
}

export function formatMoney(amount: string, currency: string, locale: string = DEFAULT_LOCALE, options: MoneyFormatOptions = {}): string {
  return joinParts(formatMoneyToParts(amount, currency, locale, options));
}

export interface NumberFormatOptions {
  readonly minFractionDigits?: number;
  readonly maxFractionDigits?: number;
  readonly useGrouping?: boolean;
  readonly notation?: 'standard' | 'compact';
  /**
   * External: Defaults to `'half-up'`. Exact for decimal strings; a `number` passes it
   * to `Intl`, which engines before Safari 15.4 ignore. Money is a string.
   */
  readonly rounding?: Rounding;
  readonly signDisplay?: SignDisplay;
}

export function formatNumberToParts(value: string, locale: string = DEFAULT_LOCALE, options: NumberFormatOptions = {}): FormatPart[] {
  const tag = intlTagFor(locale);
  const parts = splitDecimal(value);
  const maxFrac = options.maxFractionDigits ?? parts.frac.length;
  const minFrac = Math.min(options.minFractionDigits ?? 0, maxFrac);
  const style: Intl.NumberFormatOptions = { style: 'decimal', useGrouping: grouping(options.useGrouping) };
  return renderExact(parts, tag, style, minFrac, maxFrac, options.rounding ?? 'half-up', options.signDisplay ?? 'auto').parts;
}

export function formatNumber(value: string | number | bigint, locale: string = DEFAULT_LOCALE, options: NumberFormatOptions = {}): string {
  if (typeof value !== 'string') {
    return numberFormat(intlTagFor(locale), {
      minimumFractionDigits: options.minFractionDigits ?? 0,
      maximumFractionDigits: options.maxFractionDigits ?? Math.max(options.minFractionDigits ?? 0, 3),
      useGrouping: grouping(options.useGrouping),
      notation: options.notation ?? 'standard',
      signDisplay: options.signDisplay ?? 'auto',
      ...(options.rounding === 'floor' ? { roundingMode: 'floor' as const } : {}),
    }).format(value);
  }
  return joinParts(formatNumberToParts(value, locale, options));
}

export interface CompactFormatOptions {
  readonly currency?: string;
  readonly display?: Exclude<CurrencyDisplay, 'none' | 'name'>;
  readonly signDisplay?: SignDisplay;
}

export function formatCompactToParts(value: string, locale: string = DEFAULT_LOCALE, options: CompactFormatOptions = {}): FormatPart[] {
  const parts = splitDecimal(value);
  const tag = intlTagFor(locale);
  const code = options.currency?.trim().toUpperCase();
  const known = code ? fiat(code) : undefined;
  const signDisplay = options.signDisplay ?? 'auto';

  const standardFrac = known ? known.minorUnits : 2;
  if (BigInt(roundDecimal(parts, standardFrac).whole) < 1000n) {
    if (code) return formatMoneyToParts(value, code, locale, { signDisplay, ...(known ? {} : { maxFractionDigits: 2 }) });
    return formatNumberToParts(value, locale, { maxFractionDigits: 2, signDisplay });
  }

  const sign = shownSign(parts.negative, false, signDisplay);
  const style: Intl.NumberFormatOptions = known
    ? { style: 'currency', currency: known.code, currencyDisplay: options.display ?? 'symbol' }
    : { style: 'decimal' };
  const nf = numberFormat(tag, { ...style, notation: 'compact', signDisplay: sign === 'plus' ? 'always' : 'auto' });
  let raw = nf.formatToParts(signedWhole(BigInt(parts.whole), sign));
  if (!raw.some((part) => part.type === 'compact')) {
    raw = nf.formatToParts(signedWhole(BigInt(roundDecimal(parts, 0).whole), sign));
  }
  const out = raw.map(toPart);
  return code && !known ? [...out, { type: 'literal', value: ' ' }, { type: 'unit', value: code }] : out;
}

export function formatCompact(value: string, locale: string = DEFAULT_LOCALE, options: CompactFormatOptions = {}): string {
  return joinParts(formatCompactToParts(value, locale, options));
}

export interface PercentFormatOptions {
  readonly minFractionDigits?: number;
  readonly maxFractionDigits?: number;
  readonly signDisplay?: boolean | SignDisplay;
  readonly rounding?: Rounding;
}

function ratioDigits(ratio: number): string {
  const digits = ratio.toFixed(10);
  if (!/^-?\d+\.\d+$/.test(digits))
    throw new AmountFormatError(`A percent needs a finite ratio under 1e21 as a number, got ${ratio}; pass a decimal string`);
  return digits;
}

export function formatPercentToParts(
  ratio: string | number,
  locale: string = DEFAULT_LOCALE,
  options: PercentFormatOptions = {},
): FormatPart[] {
  const tag = intlTagFor(locale);
  const value = shiftRight(splitDecimal(typeof ratio === 'string' ? ratio : ratioDigits(ratio)), 2);

  const maxFrac = options.maxFractionDigits ?? 2;
  const minFrac = Math.min(options.minFractionDigits ?? 0, maxFrac);
  const signOption = options.signDisplay;
  const signDisplay: SignDisplay =
    signOption === true ? 'exceptZero' : signOption === false || signOption === undefined ? 'auto' : signOption;

  const figure = renderExact(
    value,
    tag,
    { style: 'decimal', useGrouping: grouping(undefined) },
    minFrac,
    maxFrac,
    options.rounding ?? 'half-up',
    'never',
  );
  const sign = shownSign(value.negative, figure.isZero, signDisplay);
  const template = numberFormat(tag, {
    style: 'percent',
    maximumFractionDigits: 0,
    signDisplay: sign === 'plus' ? 'always' : 'auto',
  }).formatToParts(sign === 'minus' ? -0 : 0);

  const parts: FormatPart[] = [];
  let placed = false;
  for (const part of template) {
    if (part.type === 'integer') {
      if (!placed) parts.push(...figure.parts);
      placed = true;
      continue;
    }
    parts.push(toPart(part));
  }
  return parts;
}

export function formatPercent(ratio: string | number, locale: string = DEFAULT_LOCALE, options: PercentFormatOptions = {}): string {
  return joinParts(formatPercentToParts(ratio, locale, options));
}

const ISOLATE_OPEN = { ltr: '\u2066', rtl: '\u2067', auto: '\u2068' } as const;
const POP_ISOLATE = '\u2069';

export function isolate(text: string, direction: 'ltr' | 'rtl' | 'auto' = 'ltr'): string {
  return `${ISOLATE_OPEN[direction]}${text}${POP_ISOLATE}`;
}

export function formatIban(iban: string): string {
  const compact = iban.replace(/\s+/g, '').toUpperCase();
  return compact.replace(/(.{4})(?=.)/g, '$1 ');
}

export function shortenIdentifier(value: string, head = 6, tail = 4): string {
  if (value.length <= head + tail + 1) return value;
  return `${value.slice(0, head)}…${value.slice(value.length - tail)}`;
}

export type DateInput = Date | number | string;

function toDate(value: DateInput): Date {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new AmountFormatError(`Not a date: "${String(value)}"`);
  return date;
}

function dateFormat(tag: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${tag}|${JSON.stringify(options)}`;
  let df = dateFormatCache.get(key);
  if (!df) {
    df = new Intl.DateTimeFormat(tag, options);
    dateFormatCache.set(key, df);
  }
  return df;
}

export function formatDate(
  value: DateInput,
  locale: string = DEFAULT_LOCALE,
  options: Intl.DateTimeFormatOptions = { dateStyle: 'medium' },
): string {
  return dateFormat(intlTagFor(locale), options).format(toDate(value));
}

export function formatDateTime(
  value: DateInput,
  locale: string = DEFAULT_LOCALE,
  options: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short' },
): string {
  return dateFormat(intlTagFor(locale), options).format(toDate(value));
}

export interface RelativeTimeOptions {
  readonly now?: DateInput;
  readonly numeric?: 'auto' | 'always';
}

const RELATIVE_UNITS: ReadonlyArray<{ unit: Intl.RelativeTimeFormatUnit; ms: number }> = [
  { unit: 'year', ms: 365 * 24 * 60 * 60 * 1000 },
  { unit: 'month', ms: 30 * 24 * 60 * 60 * 1000 },
  { unit: 'week', ms: 7 * 24 * 60 * 60 * 1000 },
  { unit: 'day', ms: 24 * 60 * 60 * 1000 },
  { unit: 'hour', ms: 60 * 60 * 1000 },
  { unit: 'minute', ms: 60 * 1000 },
  { unit: 'second', ms: 1000 },
];

export function formatRelativeTime(value: DateInput, locale: string = DEFAULT_LOCALE, options: RelativeTimeOptions = {}): string {
  const tag = intlTagFor(locale);
  const numeric = options.numeric ?? 'auto';
  const key = `${tag}|${numeric}`;
  let rtf = relativeFormatCache.get(key);
  if (!rtf) {
    rtf = new Intl.RelativeTimeFormat(tag, { numeric });
    relativeFormatCache.set(key, rtf);
  }

  const from = toDate(options.now ?? Date.now()).getTime();
  const delta = toDate(value).getTime() - from;
  const magnitude = Math.abs(delta);

  for (const { unit, ms } of RELATIVE_UNITS) {
    if (magnitude >= ms) return rtf.format(Math.round(delta / ms), unit);
  }
  return rtf.format(0, 'second');
}
