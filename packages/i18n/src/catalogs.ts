import { coverage, en, isMessageKey, type MessageKey, type PartialCatalog } from './catalog.js';
import { LOCALE_FILES } from './locale-files.generated.js';
import type { LocaleFile, Provenance } from './locale-file.js';
import { SUPPORTED_LOCALES, locale as findLocale, type LocaleCode } from './locales.js';

export function catalogsFromFiles(files: Readonly<Record<string, LocaleFile>>): Partial<Record<LocaleCode, PartialCatalog>> {
  const written: Partial<Record<LocaleCode, PartialCatalog>> = {};
  for (const [code, file] of Object.entries(files)) {
    const descriptor = findLocale(code);
    if (!descriptor || descriptor.code === 'en') continue;
    const messages = Object.fromEntries(Object.entries(file.messages).filter(([key]) => isMessageKey(key)));
    written[descriptor.code as LocaleCode] = messages as PartialCatalog;
  }
  return written;
}

const WRITTEN: Readonly<Partial<Record<LocaleCode, PartialCatalog>>> = {
  ...catalogsFromFiles(LOCALE_FILES),
  en,
};

export function localeProvenance(code: string): Provenance | null {
  const descriptor = findLocale(code);
  if (!descriptor || descriptor.code === 'en') return null;
  const file = LOCALE_FILES[descriptor.code] ?? LOCALE_FILES[code];
  return file?.meta.provenance ?? null;
}

const NO_CATALOG: PartialCatalog = Object.freeze({});

export const CATALOGS: Readonly<Record<LocaleCode, PartialCatalog>> = Object.freeze(
  Object.fromEntries(SUPPORTED_LOCALES.map((l) => [l.code, WRITTEN[l.code as LocaleCode] ?? NO_CATALOG])) as Record<
    LocaleCode,
    PartialCatalog
  >,
);

export function catalogHasWords(catalog: PartialCatalog | undefined): boolean {
  if (catalog === undefined) return false;
  for (const key of Object.keys(catalog)) {
    if ((catalog as Record<string, unknown>)[key] !== undefined) return true;
  }
  return false;
}

export function catalogFor(code: string): PartialCatalog | undefined {
  const descriptor = findLocale(code);
  return descriptor ? CATALOGS[descriptor.code as LocaleCode] : undefined;
}

export function catalogOrEmpty(code: string): PartialCatalog {
  return catalogFor(code) ?? NO_CATALOG;
}

export function hasCatalog(code: string): boolean {
  return catalogHasWords(catalogFor(code));
}

export const TRANSLATED_LOCALES: readonly LocaleCode[] = SUPPORTED_LOCALES.filter((l) => hasCatalog(l.code)).map(
  (l) => l.code as LocaleCode,
);

export const UNTRANSLATED_LOCALES: readonly LocaleCode[] = SUPPORTED_LOCALES.filter((l) => !hasCatalog(l.code)).map(
  (l) => l.code as LocaleCode,
);

export interface LocaleCoverage {
  readonly code: LocaleCode;
  readonly englishName: string;
  readonly hasCatalog: boolean;
  readonly translated: number;
  readonly total: number;
  readonly missing: readonly MessageKey[];
}

export function localeCoverage(): readonly LocaleCoverage[] {
  return SUPPORTED_LOCALES.map((descriptor) => {
    const catalog = CATALOGS[descriptor.code as LocaleCode];
    const { translated, total, missing } = coverage(catalog ?? NO_CATALOG);
    return {
      code: descriptor.code as LocaleCode,
      englishName: descriptor.englishName,
      hasCatalog: catalogHasWords(catalog),
      translated,
      total,
      missing,
    };
  });
}
