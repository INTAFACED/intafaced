/**
 * The display language: the one language the customer app and the UI kit write dates, times, numbers and money in.
 *
 * The app sets it from the person's language setting (`setDisplayLocale`); every helper here formats in it unless a
 * caller names a fixed locale on purpose (a machine-readable day key such as `en-CA`'s "2026-11-30"). This is the only
 * place outside the formatters in `format.ts` that touches `toLocale*String` or makes an `Intl` formatter, so
 * `garden/no-bare-locale-format` can refuse them everywhere else in the app and the kit.
 *
 * `localeDate`, `localeTime` and `localeDateTime` call the engine's own `toLocale*String` with the
 * display language's tag, and `localeNumber` is the `Intl.NumberFormat` that `number.toLocaleString` makes, so each
 * gives exactly what the bare call gave in that language. Money stays a decimal string:
 * format it with `formatMoney(amount, currency, displayLocale())`, never `localeNumber`.
 */
import { DEFAULT_LOCALE, intlTagFor, isSupportedLocale, locale, type LocaleCode } from './locales.js';

export type Locales = string | readonly string[];

let shown: LocaleCode = DEFAULT_LOCALE;

export function setDisplayLocale(code: string): void {
  const found = locale(code)?.code;
  if (found === undefined || !isSupportedLocale(found)) throw new RangeError(`Unsupported display language: ${code}`);
  shown = found;
}

export function displayLocale(): LocaleCode {
  return shown;
}

function tags(locales: Locales | undefined): string | string[] {
  if (locales === undefined) return intlTagFor(shown);
  return typeof locales === 'string' ? locales : [...locales];
}

const numbers = new Map<string, Intl.NumberFormat>();
const dates = new Map<string, Intl.DateTimeFormat>();
const relatives = new Map<string, Intl.RelativeTimeFormat>();

function cached<T>(cache: Map<string, T>, key: string, make: () => T): T {
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const made = make();
  cache.set(key, made);
  return made;
}

export function numberFormatter(options: Intl.NumberFormatOptions = {}, locales?: Locales): Intl.NumberFormat {
  const tag = tags(locales);
  return cached(numbers, `${String(tag)}|${JSON.stringify(options)}`, () => new Intl.NumberFormat(tag, options));
}

export function dateTimeFormatter(options: Intl.DateTimeFormatOptions = {}, locales?: Locales): Intl.DateTimeFormat {
  const tag = tags(locales);
  return cached(dates, `${String(tag)}|${JSON.stringify(options)}`, () => new Intl.DateTimeFormat(tag, options));
}

export function relativeTimeFormatter(options: Intl.RelativeTimeFormatOptions = {}, locales?: Locales): Intl.RelativeTimeFormat {
  const tag = tags(locales);
  return cached(relatives, `${String(tag)}|${JSON.stringify(options)}`, () => new Intl.RelativeTimeFormat(tag, options));
}

export function localeNumber(value: number | bigint, options?: Intl.NumberFormatOptions, locales?: Locales): string {
  return numberFormatter(options, locales).format(value);
}

type When = Date | number | string;
const at = (value: When): Date => (value instanceof Date ? value : new Date(value));

export function localeDate(value: When, options?: Intl.DateTimeFormatOptions, locales?: Locales): string {
  return at(value).toLocaleDateString(tags(locales), options);
}

export function localeTime(value: When, options?: Intl.DateTimeFormatOptions, locales?: Locales): string {
  return at(value).toLocaleTimeString(tags(locales), options);
}

export function localeDateTime(value: When, options?: Intl.DateTimeFormatOptions, locales?: Locales): string {
  return at(value).toLocaleString(tags(locales), options);
}
