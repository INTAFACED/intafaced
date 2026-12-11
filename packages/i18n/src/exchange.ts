import { en, type MessageKey, type Message, type PartialCatalog, type PluralCategory, type PluralMessage } from './catalog.js';

/** `{name}` — the same pattern `t()` resolves against, kept identical on purpose. */
const PLACEHOLDER_RE = /\{(\w+)\}/g;

const PLURAL_CATEGORIES: readonly PluralCategory[] = ['zero', 'one', 'two', 'few', 'many', 'other'];

export interface TranslationUnit {
  readonly key: MessageKey;
  readonly source: string | Readonly<Record<string, string>>;
  readonly placeholders: readonly string[];
  readonly plural: boolean;
}

export interface TranslationBundle {
  readonly sourceLocale: string;
  readonly units: readonly TranslationUnit[];
}

export function placeholdersIn(message: Message): readonly string[] {
  const texts = typeof message === 'string' ? [message] : Object.values(message);
  const found = new Set<string>();
  for (const text of texts) {
    for (const match of String(text).matchAll(PLACEHOLDER_RE)) {
      const name = match[1];
      if (name !== undefined) found.add(name);
    }
  }
  return [...found];
}

export function exportSourceBundle(): TranslationBundle {
  const units: TranslationUnit[] = [];

  for (const key of Object.keys(en) as MessageKey[]) {
    const message = en[key] as Message;
    units.push({
      key,
      source: typeof message === 'string' ? message : ({ ...message } as Readonly<Record<string, string>>),
      placeholders: placeholdersIn(message),
      plural: typeof message !== 'string',
    });
  }

  return { sourceLocale: 'en', units };
}

export interface ImportProblem {
  readonly key: string;
  readonly reason: string;
}

export interface ImportResult {
  readonly catalog: PartialCatalog;
  readonly problems: readonly ImportProblem[];
  readonly accepted: number;
}

export function importTranslations(input: Readonly<Record<string, unknown>>): ImportResult {
  const catalog: Record<string, string | PluralMessage> = {};
  const problems: ImportProblem[] = [];

  for (const [key, value] of Object.entries(input)) {
    const source = (en as Readonly<Record<string, Message>>)[key];

    if (source === undefined) {
      problems.push({
        key,
        reason: 'not a key in the English catalog — it can never be rendered, so it is not translation, it is dead weight',
      });
      continue;
    }

    const sourceIsPlural = typeof source !== 'string';
    const valueIsPlural = typeof value === 'object' && value !== null && !Array.isArray(value);

    if (typeof value !== 'string' && !valueIsPlural) {
      problems.push({ key, reason: `expected a string or a plural object, got ${value === null ? 'null' : typeof value}` });
      continue;
    }

    if (sourceIsPlural !== valueIsPlural) {
      problems.push({
        key,
        reason: sourceIsPlural
          ? 'English is count-dependent and this is a single string — a plural collapsed to one form reads wrongly at every count but one'
          : 'English is a single string and this is a plural object — `t()` will not select a category for a key that has no count',
      });
      continue;
    }

    if (valueIsPlural) {
      const categories = value as Readonly<Record<string, unknown>>;
      const unknown = Object.keys(categories).filter((c) => !(PLURAL_CATEGORIES as readonly string[]).includes(c));
      if (unknown.length > 0) {
        problems.push({ key, reason: `unknown plural category: ${unknown.join(', ')} — CLDR defines ${PLURAL_CATEGORIES.join('/')}` });
        continue;
      }
      if (typeof categories.other !== 'string') {
        problems.push({ key, reason: 'missing the `other` category, which every language has and `t()` falls back to' });
        continue;
      }
      const nonString = Object.entries(categories).filter(([, v]) => typeof v !== 'string');
      if (nonString.length > 0) {
        problems.push({ key, reason: `plural categories must be strings: ${nonString.map(([c]) => c).join(', ')}` });
        continue;
      }
    }

    const expected = placeholdersIn(source);
    const actual = placeholdersIn(value as Message);
    const dropped = expected.filter((p) => !actual.includes(p));
    const invented = actual.filter((p) => !expected.includes(p));

    if (dropped.length > 0 || invented.length > 0) {
      const parts: string[] = [];
      if (dropped.length > 0) parts.push(`dropped {${dropped.join('}, {')}}`);
      if (invented.length > 0) parts.push(`invented {${invented.join('}, {')}}`);
      problems.push({
        key,
        reason: `${parts.join(' and ')} — English declares {${expected.join('}, {')}}. A placeholder that is not reproduced renders a sentence with the value missing and raises no error.`,
      });
      continue;
    }

    catalog[key] = value as string | PluralMessage;
  }

  return { catalog: catalog as PartialCatalog, problems, accepted: Object.keys(catalog).length };
}
