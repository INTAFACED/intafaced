import { canonicalUiLocale, type UiLocale } from './locale';
import { currentPreferences } from './preferences';

export type { UiLocale } from './locale';
type Dictionary = Record<string, string>;
type Placeholders<S extends string> = S extends `${string}{${infer Name}}${infer Rest}` ? Name | Placeholders<Rest> : never;
type Args<M extends string> = [Placeholders<M>] extends [never] ? [] : [params: Record<Placeholders<M>, string>];
type Written<T> = Partial<Record<Exclude<UiLocale, 'en'>, Partial<Record<keyof T, string>>>>;
type LanguageLoad = () => Promise<{ default: Record<string, Dictionary> }>;

function placeholders(value: string) {
  return [...new Set([...value.matchAll(/\{(\w+)\}/g)].map((match) => match[1]))].sort().join(',');
}

/** The API uses only strings with text substitutions. It can fail before React has loaded. */
export function defineCopy<const T extends Dictionary>(
  namespace: string,
  en: T,
  written: Written<T> = {},
  later?: Partial<Record<UiLocale, readonly string[]>>,
) {
  const dictionaries = new Map<UiLocale, Partial<Dictionary>>();
  function register(code: string, dictionary: Partial<Dictionary>) {
    const language = canonicalUiLocale(code);
    if (!language || language !== code || language === 'en') throw new Error(`Unsupported authored UI locale: ${code}`);
    for (const [key, value] of Object.entries(dictionary)) {
      if (!Object.hasOwn(en, key)) throw new Error(`Unknown authored UI key: ${namespace}.${key}`);
      if (typeof value !== 'string' || !value.trim() || placeholders(value) !== placeholders(en[key]!))
        throw new Error(`Translation placeholder mismatch: ${namespace}.${key} (${code})`);
    }
    dictionaries.set(language, dictionary);
  }
  for (const [key, value] of Object.entries(en)) {
    if (!value.trim()) throw new Error(`Empty authored UI message: ${namespace}.${key}`);
  }
  for (const [code, dictionary] of Object.entries(written)) register(code, dictionary);

  // copy-languages.mjs puts the non-English dictionaries in separate files in production.
  if (later) receivers.set(namespace, register);

  function forLocale(locale: UiLocale) {
    const language = canonicalUiLocale(locale);
    if (!language) throw new Error(`Unsupported interface language: ${locale}`);
    const dictionary = dictionaries.get(language);
    function t<K extends keyof T & string>(key: K, ...args: Args<T[K]>): string {
      const text = dictionary?.[key] ?? en[key]!;
      const params: Dictionary | undefined = args[0];
      return params ? text.replace(/\{(\w+)\}/g, (match, name: string) => params[name] ?? match) : text;
    }
    return { t };
  }
  return { forLocale };
}

const receivers = new Map<string, (code: string, dictionary: Dictionary) => void>();
function shelve(files: Partial<Record<UiLocale, [name: string, load: LanguageLoad]>>, namespaces: readonly string[]) {
  const code = currentPreferences().language;
  const file = files[code];
  if (!file || !namespaces.some((name) => receivers.has(name))) return;
  void file[1]()
    .then(({ default: tables }) => {
      for (const [name, dictionary] of Object.entries(tables)) receivers.get(name)?.(code, dictionary);
    })
    .catch(() => undefined);
}
(globalThis as Record<symbol, unknown>)[Symbol.for('intafaced.copy-files')] = shelve;
