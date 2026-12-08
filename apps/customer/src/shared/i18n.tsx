import { useSyncExternalStore, type JSX } from 'react';
import { createTranslator, type ParamValue } from '@intafaced/i18n/t';
import { isPluralMessage, type Catalog, type PartialCatalog, type PluralMessage } from '@intafaced/i18n/catalog';
import { currentPreferences, usePreferences } from './preferences';
import { canonicalUiLocale, uiDirection, type UiLocale } from './locale';

export type { UiLocale } from './locale';
export type CopyMessage = string | PluralMessage;
type Placeholders<S extends string> = S extends `${string}{${infer Name}}${infer Rest}` ? Name | Placeholders<Rest> : never;
type Parameters<M> = M extends string ? Placeholders<M> : M extends PluralMessage ? Placeholders<M['other']> | 'count' : never;
type Args<M> = [Parameters<M>] extends [never] ? [] : [params: Record<Parameters<M>, ParamValue>];
type Written<T> = { [K in keyof T]?: T[K] extends string ? string : PluralMessage };
type CopyProps<T extends Record<string, CopyMessage>, K extends keyof T & string> = { k: K } & ([Parameters<T[K]>] extends [never]
  ? { params?: never }
  : { params: Record<Parameters<T[K]>, ParamValue> });
export interface LocaleCopy<T extends Record<string, CopyMessage>> {
  t<K extends keyof T & string>(key: K, ...args: Args<T[K]>): string;
  languageFor(key: keyof T & string): UiLocale;
  directionFor(key: keyof T & string): 'ltr' | 'rtl';
  renderedLocale: UiLocale;
  requestedLocale: UiLocale;
}
export interface CopyCatalog<T extends Record<string, CopyMessage>> {
  namespace: string;
  t: LocaleCopy<T>['t'];
  Copy<K extends keyof T & string>(props: CopyProps<T, K>): JSX.Element;
  useCopy(): LocaleCopy<T> & { Copy: CopyCatalog<T>['Copy'] };
  forLocale(locale: UiLocale): LocaleCopy<T>;
  coverage(locale: UiLocale): { namespace: string; locale: UiLocale; total: number; translated: number; missing: string[] };
}
type Dictionaries<T> = Partial<Record<Exclude<UiLocale, 'en'>, Written<T>>>;
type Registered = { en: Record<string, CopyMessage> } & Partial<Record<UiLocale, Partial<Record<string, CopyMessage>>>>;
/** For a language whose text is in a file of its own, the keys of each catalog it left in English (scripts/copy-languages.mjs). */
type Late = Partial<Record<UiLocale, readonly string[]>>;
type LanguageFile = Record<string, Partial<Record<string, CopyMessage>>>;
const registered = new Map<string, Registered>();
const late = new Map<string, Late>();
const translators = new Map<string, Map<UiLocale, ReturnType<typeof createTranslator>>>();
const listeners = new Set<() => void>();
let revision = 0;
let renderingLanguages: Set<UiLocale> | undefined;
/**
 * A language file the build put beside a script file (scripts/copy-languages.mjs): where it is, and once asked for, its
 * arrival. Each catalog with copy in it names its file in each language.
 */
type LanguageLoad = () => Promise<{ default: LanguageFile }>;
type Shelf = { load: LanguageLoad; language: UiLocale; arrival?: Promise<void>; here: boolean };
const shelves = new Map<string, Shelf>();
/** How many files in each language are not here yet. */
const waiting = new Map<UiLocale, number>();
const languageListeners = new Set<() => void>();

/** Match the enumerable own entries validated and expanded at registration. */
function hasWrittenEntry(values: Partial<Record<string, CopyMessage>> | undefined, key: string): boolean {
  if (values === undefined || !Object.prototype.propertyIsEnumerable.call(values, key)) return false;
  const value = values[key];
  return typeof value === 'string' || isPluralMessage(value);
}
function formsOf(message: CopyMessage): Array<[form: string, text: unknown]> {
  return typeof message === 'string' ? [['', message]] : Object.entries(message);
}

/** Explicit authored render callbacks carry provenance through plain .t text.
 * No output/user/provider text is searched or saved. Mixed/unknown prose is und. */
export function renderAuthoredCopy<T>(render: () => T): { value: T; language: UiLocale | 'und' } {
  const previous = renderingLanguages;
  const languages = new Set<UiLocale>();
  renderingLanguages = languages;
  try {
    const value = render();
    return { value, language: languages.size === 1 ? ([...languages][0] ?? 'und') : 'und' };
  } finally {
    renderingLanguages = previous;
    for (const language of languages) previous?.add(language);
  }
}

/** Authored UI only. A feature owns its namespace and dictionaries. Domain
 * values enter only through explicit parameters; no DOM/user text is scanned. */
export function defineCopy<const T extends Record<string, CopyMessage>>(
  namespace: string,
  en: T,
  written: Dictionaries<T> = {},
  /** Written by the build (scripts/copy-languages.mjs), never by hand: the languages whose text comes in a file of its own. */
  comesLater?: Late,
): CopyCatalog<T> {
  for (const [key, source] of Object.entries(en)) {
    const forms = formsOf(source);
    if (typeof source !== 'string' && !isPluralMessage(source)) throw new Error(`Malformed plural UI message: ${namespace}.${key}`);
    if (forms.some(([, text]) => typeof text !== 'string' || !text.trim()))
      throw new Error(`Empty authored UI message: ${namespace}.${key}`);
  }
  for (const [code, dictionary] of Object.entries(written)) checkWritten(namespace, en, code, dictionary ?? {});
  const messages: Registered = { en, ...written };
  registered.set(namespace, messages);
  const cache = new Map<UiLocale, ReturnType<typeof createTranslator>>();
  translators.set(namespace, cache);
  if (comesLater) late.set(namespace, comesLater);
  revision++;
  for (const changed of listeners) changed();
  const expand = (values: Partial<Record<string, CopyMessage>>) => {
    const entries: Array<[string, CopyMessage]> = [];
    for (const [key, value] of Object.entries(values))
      if (value !== undefined && hasWrittenEntry(values, key)) entries.push([namespace + '.' + key, value]);
    return Object.fromEntries(entries);
  };
  function forLocale(locale: UiLocale): LocaleCopy<T> {
    const canonical = canonicalUiLocale(locale);
    if (!canonical) throw new Error(`Unsupported interface language: ${locale}`);
    locale = canonical;
    let translator = cache.get(locale);
    if (!translator) {
      translator = createTranslator(locale, expand(messages[locale] ?? {}) as PartialCatalog, {
        fallback: expand(en) as unknown as Catalog,
        mode: import.meta.env.DEV ? 'dev' : 'prod',
        // Coverage is exposed explicitly below; avoid one console warning per
        // known fallback on every mounted feature/page.
        onMissing: () => {},
      });
      cache.set(locale, translator);
    }
    const translate = translator.t as unknown as (key: string, params?: Record<string, ParamValue>) => string;
    function t<K extends keyof T & string>(key: K, ...args: Args<T[K]>): string {
      renderingLanguages?.add(languageFor(key));
      return translate(namespace + '.' + key, args[0]);
    }
    function languageFor(key: keyof T & string): UiLocale {
      return hasWrittenEntry(messages[locale], key) ? locale : 'en';
    }
    return {
      t,
      languageFor,
      requestedLocale: locale,
      renderedLocale: locale === 'en' || Object.keys(en).some((key) => hasWrittenEntry(messages[locale], key)) ? locale : 'en',
      directionFor: (key) => uiDirection(languageFor(key)),
    };
  }
  function Copy<K extends keyof T & string>(props: CopyProps<T, K>): JSX.Element {
    const { language } = usePreferences();
    useCopyLanguage(language);
    const current = forLocale(language);
    return (
      <span lang={current.languageFor(props.k)} dir={current.directionFor(props.k)} data-i18n={namespace + '.' + props.k}>
        {current.t(props.k, ...((props.params ? [props.params] : []) as Args<T[K]>))}
      </span>
    );
  }
  function useCopy() {
    const { language } = usePreferences();
    useCopyLanguage(language);
    return { ...forLocale(language), Copy };
  }
  function t<K extends keyof T & string>(key: K, ...args: Args<T[K]>): string {
    return forLocale(currentPreferences().language).t(key, ...args);
  }
  function coverage(locale: UiLocale) {
    const keys = Object.keys(en);
    const missing = missingIn(namespace, messages, locale);
    return { namespace, locale, total: keys.length, translated: keys.length - missing.length, missing };
  }
  return { namespace, t, Copy, useCopy, forLocale, coverage };
}

function placeholders(value: CopyMessage) {
  const text = typeof value === 'string' ? value : value.other;
  return [...new Set([...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]))].sort().join(',');
}

/** A language's text for one catalog is refused unless every key is the English one's, in the same shape and placeholders. */
function checkWritten(namespace: string, en: Record<string, CopyMessage>, code: string, dictionary: Partial<Record<string, CopyMessage>>) {
  if (canonicalUiLocale(code) !== code || code === 'en') throw new Error(`Unsupported authored UI locale: ${code}`);
  for (const [key, translated] of Object.entries(dictionary)) {
    if (!Object.hasOwn(en, key)) throw new Error(`Unknown authored UI key: ${namespace}.${key}`);
    if (
      !hasWrittenEntry(dictionary, key) ||
      typeof translated !== typeof en[key] ||
      formsOf(translated as CopyMessage).some(([, text]) => typeof text !== 'string' || !text.trim()) ||
      placeholders(translated as CopyMessage) !== placeholders(en[key]!)
    ) {
      throw new Error(`Translation placeholder mismatch: ${namespace}.${key} (${code})`);
    }
  }
}

/** The keys a language leaves in English: from its text once it is here, else as the build counted them. */
function missingIn(namespace: string, catalogs: Registered, locale: UiLocale): string[] {
  const coming = catalogs[locale] === undefined ? late.get(namespace)?.[locale] : undefined;
  if (coming) return [...coming];
  return Object.keys(catalogs.en).filter((key) => !hasWrittenEntry(catalogs[locale], key));
}

/** One catalog takes its text in a language that arrived in a file of its own. */
function takeLanguage(namespace: string, code: UiLocale, dictionary: Partial<Record<string, CopyMessage>> | undefined) {
  const catalogs = registered.get(namespace);
  if (!catalogs || !dictionary) return;
  checkWritten(namespace, catalogs.en, code, dictionary);
  (catalogs as Partial<Record<UiLocale, Partial<Record<string, CopyMessage>>>>)[code] = dictionary;
  translators.get(namespace)?.delete(code);
}

/** Fetches one language file, once; each catalog in it takes its part. One that fails leaves the English. */
function fetchShelf(shelf: Shelf): Promise<void> {
  shelf.arrival ??= shelf
    .load()
    .then(({ default: file }) => {
      for (const [namespace, dictionary] of Object.entries(file)) takeLanguage(namespace, shelf.language, dictionary);
    })
    .catch(() => undefined)
    .finally(() => {
      shelf.here = true;
      waiting.set(shelf.language, (waiting.get(shelf.language) ?? 1) - 1);
      revision++;
      for (const changed of [...listeners, ...languageListeners]) changed();
    });
  return shelf.arrival;
}

/**
 * What each script file says as it runs (scripts/copy-languages.mjs): each language's file, by its name (a hash of its
 * text) with its loader, and the catalogs in it. The reader's own language is fetched at once, before the page draws
 * what the file holds.
 */
function shelve(files: Partial<Record<UiLocale, [name: string, load: LanguageLoad]>>, namespaces: readonly string[]) {
  for (const [language, [name, load]] of Object.entries(files) as [UiLocale, [string, LanguageLoad]][]) {
    if (shelves.has(name) || !namespaces.some((namespace) => late.get(namespace)?.[language])) continue;
    shelves.set(name, { load, language, here: false });
    waiting.set(language, (waiting.get(language) ?? 0) + 1);
  }
  void loadCopyLanguage(currentPreferences().language);
}
(globalThis as Record<symbol, unknown>)[Symbol.for('intafaced.copy-files')] = shelve;

/** Whether every catalog loaded so far has its text in this language. English always has. */
export function copyLanguageHere(locale: UiLocale): boolean {
  return !waiting.get(locale);
}

/**
 * Fetches a language's files for every catalog loaded so far, for a person who reads it; settles once all are here (or
 * failed, leaving English). The app's first draw and each part loaded on demand (shared/lazy-room.ts) wait for it, so
 * nothing is drawn in English first.
 */
export function loadCopyLanguage(locale: UiLocale): Promise<void> {
  const waits: Promise<void>[] = [];
  if (copyLanguageHere(locale)) return Promise.resolve();
  for (const shelf of shelves.values()) if (shelf.language === locale && !shelf.here) waits.push(fetchShelf(shelf));
  return Promise.all(waits).then(() => undefined);
}

/** A component drawn in a language whose files have not all arrived (the person just chose it) draws again once they are here. */
function useCopyLanguage(locale: UiLocale) {
  const here = useSyncExternalStore(
    (notify) => {
      languageListeners.add(notify);
      return () => {
        languageListeners.delete(notify);
      };
    },
    () => copyLanguageHere(locale),
    () => true,
  );
  if (!here) void loadCopyLanguage(locale);
}

export function customerCopyCoverage(locale: UiLocale) {
  return [...registered].map(([namespace, catalogs]) => {
    const keys = Object.keys(catalogs.en);
    const missing = missingIn(namespace, catalogs, locale);
    return { namespace, total: keys.length, translated: keys.length - missing.length, missing };
  });
}
/** Every registered catalog with its written text per language. For tests that guard customer wording; the UI never calls it. */
export function registeredCopy(): Array<{ namespace: string; messages: Record<string, Partial<Record<string, string>>> }> {
  const flat = (values: Partial<Record<string, CopyMessage>>) => {
    const entries: Array<[string, string]> = [];
    for (const [key, value] of Object.entries(values)) {
      if (value === undefined || !hasWrittenEntry(values, key)) continue;
      for (const [form, text] of formsOf(value)) if (typeof text === 'string') entries.push([form ? `${key}#${form}` : key, text]);
    }
    return Object.fromEntries(entries);
  };
  return [...registered].map(([namespace, catalogs]) => ({
    namespace,
    messages: Object.fromEntries(Object.entries(catalogs).map(([locale, values]) => [locale, flat(values ?? {})])),
  }));
}
export function renderedUiLanguage(locale: UiLocale): UiLocale {
  return locale === 'en' || customerCopyCoverage(locale).some((row) => row.translated > 0) ? locale : 'en';
}
export function useCopyRevision() {
  return useSyncExternalStore(
    (notify) => {
      listeners.add(notify);
      return () => {
        listeners.delete(notify);
      };
    },
    () => revision,
  );
}
