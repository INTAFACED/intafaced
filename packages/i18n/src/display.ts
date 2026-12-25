import { canonicalLocale, DEFAULT_LOCALE, intlTagFor, type LocaleCode } from './locale-tags.js';

export { canonicalLocale, intlTagFor, type LocaleCode };

export type Locales = string | readonly string[];

let shown: LocaleCode = DEFAULT_LOCALE;

export function setDisplayLocale(code: string): void {
  const found = canonicalLocale(code);
  if (found === undefined) throw new RangeError(`Unsupported display language: ${code}`);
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
