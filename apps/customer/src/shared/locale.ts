import { canonicalLocale, type LocaleCode } from '@intafaced/i18n/display';

export type UiLocale = LocaleCode;

export function canonicalUiLocale(value: unknown): UiLocale | undefined {
  return typeof value === 'string' ? canonicalLocale(value) : undefined;
}
