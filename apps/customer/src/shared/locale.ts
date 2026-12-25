import { SUPPORTED_LOCALES, locale, dir, type LocaleCode } from '@intafaced/i18n/locales';

export type UiLocale = LocaleCode;
export const uiLocales = SUPPORTED_LOCALES;

export function canonicalUiLocale(value: unknown): UiLocale | undefined {
  if (typeof value !== 'string') return undefined;
  try {
    return locale(value)?.code as UiLocale | undefined;
  } catch {
    return undefined;
  }
}

export function uiLocaleDescriptor(code: UiLocale) {
  return locale(code)!;
}

export const uiDirection = dir;
