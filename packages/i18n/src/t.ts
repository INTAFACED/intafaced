import {
  en,
  isPluralMessage,
  type Catalog,
  type Message,
  type MessageKey,
  type ParamsFor,
  type PartialCatalog,
  type PluralCategory,
  type PluralMessage,
} from './catalog.js';
import { catalogFor, catalogHasWords, catalogOrEmpty } from './catalogs.js';
import { formatNumber } from './format.js';
import { DEFAULT_LOCALE, dir, intlTagFor, type Direction } from './locales.js';

export type ParamValue = string | number | bigint;

type ParamsObject<P extends string> = { readonly [K in P]: ParamValue };

export type TranslateArgs<K extends MessageKey> = [ParamsFor<K>] extends [never] ? [] : [params: ParamsObject<ParamsFor<K>>];

export type I18nMode = 'dev' | 'prod';

export type MissingKind =
  | 'missing-key'
  | 'untranslated'
  | 'missing-param'
  | 'missing-plural-form'
  | 'no-catalog';

export interface MissingReport {
  readonly kind: MissingKind;
  readonly key: string;
  readonly locale: string;
  readonly param?: string;
  readonly category?: PluralCategory;
}

export interface TranslatorOptions {
  readonly mode?: I18nMode;
  readonly fallback?: Catalog;
  readonly onMissing?: (report: MissingReport) => void;
}

export class MissingMessageError extends Error {
  readonly key: string;
  readonly locale: string;
  constructor(key: string, locale: string) {
    super(
      `No message for key "${key}" (locale "${locale}"). Add it to packages/i18n/src/catalog.ts — every user-facing string is keyed (§9).`,
    );
    this.name = 'MissingMessageError';
    this.key = key;
    this.locale = locale;
  }
}

export class MissingParamError extends Error {
  readonly key: string;
  readonly param: string;
  constructor(key: string, param: string) {
    super(`Message "${key}" needs the param "{${param}}" and it was not supplied.`);
    this.name = 'MissingParamError';
    this.key = key;
    this.param = param;
  }
}

export interface Translator {
  readonly locale: string;
  readonly dir: Direction;
  readonly hasCatalog: boolean;
  readonly renderedLocale: string;
  t<K extends MessageKey>(key: K, ...args: TranslateArgs<K>): string;
  tUnsafe(key: string, params?: Readonly<Record<string, ParamValue>>): string;
  hasOwn(key: MessageKey): boolean;
}

function detectMode(): I18nMode {
  const env = typeof process !== 'undefined' ? process.env?.NODE_ENV : undefined;
  return env === 'production' ? 'prod' : 'dev';
}

const reported = new Set<string>();

function defaultOnMissing(report: MissingReport): void {
  const signature = `${report.kind}|${report.locale}|${report.key}|${report.param ?? report.category ?? ''}`;
  if (reported.has(signature)) return;
  reported.add(signature);
  const detail = report.param ? ` param "${report.param}"` : report.category ? ` category "${report.category}"` : '';
  console.warn(`[i18n] ${report.kind}: "${report.key}" in "${report.locale}"${detail}`);
}

export function resetMissingReportCache(): void {
  reported.clear();
}

const pluralRulesCache = new Map<string, Intl.PluralRules>();

function pluralRules(tag: string): Intl.PluralRules {
  let rules = pluralRulesCache.get(tag);
  if (!rules) {
    rules = new Intl.PluralRules(tag);
    pluralRulesCache.set(tag, rules);
  }
  return rules;
}

const PLACEHOLDER_RE = /\{(\w+)\}/g;

export function createTranslator(
  localeCode: string = DEFAULT_LOCALE,
  catalog?: PartialCatalog,
  options: TranslatorOptions = {},
): Translator {
  const mode = options.mode ?? detectMode();
  const fallback: Catalog = options.fallback ?? (en as unknown as Catalog);
  const onMissing = options.onMissing ?? defaultOnMissing;
  const tag = intlTagFor(localeCode);

  const own = catalog ?? catalogOrEmpty(localeCode);
  const catalogExists = catalogHasWords(catalog !== undefined ? catalog : catalogFor(localeCode));

  const renderedLocale = catalogExists ? localeCode : DEFAULT_LOCALE;
  const direction = dir(renderedLocale);

  function report(kind: MissingKind, key: string, extra: { param?: string; category?: PluralCategory } = {}): void {
    onMissing({ kind, key, locale: localeCode, ...extra });
  }

  if (!catalogExists) report('no-catalog', '');

  function resolve(key: string): { message: Message; translated: boolean } | undefined {
    const mine = (own as Readonly<Record<string, Message | undefined>>)[key];
    if (mine !== undefined) return { message: mine, translated: true };

    const base = (fallback as Readonly<Record<string, Message | undefined>>)[key];
    if (base !== undefined) {
      if (localeCode !== DEFAULT_LOCALE) report('untranslated', key);
      return { message: base, translated: false };
    }
    return undefined;
  }

  function selectPluralForm(key: string, message: PluralMessage, count: ParamValue): string {
    const n = typeof count === 'bigint' ? Number(count) : typeof count === 'string' ? Number.parseInt(count, 10) : count;
    const category = pluralRules(tag).select(Number.isFinite(n) ? n : 0) as PluralCategory;

    const form = message[category];
    if (form !== undefined) return form;

    report('missing-plural-form', key, { category });
    const baseMessage = (fallback as Readonly<Record<string, Message | undefined>>)[key];
    if (isPluralMessage(baseMessage)) {
      const baseForm = baseMessage[category];
      if (baseForm !== undefined) return baseForm;
    }
    return message.other;
  }

  function interpolate(key: string, template: string, params: Readonly<Record<string, ParamValue>>): string {
    return template.replace(PLACEHOLDER_RE, (match, name: string) => {
      const value = params[name];
      if (value === undefined) {
        if (mode === 'dev') throw new MissingParamError(key, name);
        report('missing-param', key, { param: name });
        // Leave the placeholder visible. It is ugly on purpose — an obviously
        // broken string gets reported; a silent `undefined` gets shipped.
        return match;
      }
      return typeof value === 'string' ? value : formatNumber(value, localeCode);
    });
  }

  function translate(key: string, params: Readonly<Record<string, ParamValue>> = {}): string {
    const resolved = resolve(key);
    if (!resolved) {
      if (mode === 'dev') throw new MissingMessageError(key, localeCode);
      report('missing-key', key);
      return key;
    }

    const { message } = resolved;
    if (isPluralMessage(message)) {
      const count = params['count'];
      if (count === undefined) {
        if (mode === 'dev') throw new MissingParamError(key, 'count');
        report('missing-param', key, { param: 'count' });
        return interpolate(key, message.other, params);
      }
      return interpolate(key, selectPluralForm(key, message, count), params);
    }

    return interpolate(key, message, params);
  }

  return {
    locale: localeCode,
    dir: direction,
    hasCatalog: catalogExists,
    renderedLocale,
    t<K extends MessageKey>(key: K, ...args: TranslateArgs<K>): string {
      return translate(key, (args[0] ?? {}) as Readonly<Record<string, ParamValue>>);
    },
    tUnsafe(key: string, params: Readonly<Record<string, ParamValue>> = {}): string {
      return translate(key, params);
    },
    hasOwn(key: MessageKey): boolean {
      return (own as Readonly<Record<string, Message | undefined>>)[key] !== undefined;
    },
  };
}

export function pluralCategoriesFor(localeCode: string): readonly PluralCategory[] {
  const rules = pluralRules(intlTagFor(localeCode));
  const resolved = rules.resolvedOptions() as { pluralCategories?: string[] };
  if (resolved.pluralCategories) return resolved.pluralCategories as PluralCategory[];

  const found = new Set<PluralCategory>();
  for (const n of [0, 1, 2, 3, 5, 11, 21, 100, 101, 1000000]) {
    found.add(rules.select(n) as PluralCategory);
  }
  return [...found];
}
