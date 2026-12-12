import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import owed from './__fixtures__/copy-owed.json';
import { registeredCopy } from './i18n';

const modules = import.meta.glob(['../**/{copy,*-copy}.ts', '!../**/*.test.*'], { eager: true });
const OWED = new Set(owed.plural);

type Catalog = { namespace: string; forLocale(locale: 'en'): { t(key: string, params?: Record<string, string | number>): string } };
const isCatalog = (value: unknown): value is Catalog =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as Catalog).namespace === 'string' &&
  typeof (value as Catalog).forLocale === 'function';
const catalogs = new Map<string, Catalog>();
for (const exported of Object.values(modules))
  for (const value of Object.values(exported as object)) if (isCatalog(value)) catalogs.set(value.namespace, value);

const isCount = (name: string) => name === 'count' || name === 'n' || name.endsWith('Count');
const NEVER_ONE = new Set(['trade.execution.Confirm ladder body']);

type CountMessage = { at: string; render(n: number): string[] };
const countMessages: CountMessage[] = registeredCopy()
  .filter(({ namespace }) => catalogs.has(namespace))
  .flatMap(({ namespace, messages }) => {
    const en = messages.en ?? {};
    const keys = new Set(Object.keys(en).map((key) => key.replace(/#\w+$/, '')));
    const copy = catalogs.get(namespace)!.forLocale('en');
    return [...keys].flatMap((key) => {
      const plural = `${key}#other` in en;
      const names = [...new Set([...(en[key] ?? en[`${key}#other`] ?? '').matchAll(/\{(\w+)\}/g)].map((m) => m[1]!))];
      if (NEVER_ONE.has(`${namespace}.${key}`) || !(plural || names.some(isCount))) return [];
      return [
        {
          at: `${namespace}.${key}`,
          render: (n: number) =>
            copy.t(key, Object.fromEntries([...names, 'count'].map((name) => [name, isCount(name) ? n : 'X']))).split(/\s+/),
        },
      ];
    });
  });

const NOT_A_PLURAL = new Set(['bps', 'news', 'series', 'its', 'this', 'has', 'was', 'is', 'as', 'plus', 'less', 'across']);
const ENDS_PHRASE = new Set([
  'of',
  'in',
  'to',
  'for',
  'at',
  'on',
  'by',
  'per',
  'from',
  'with',
  'and',
  'or',
  'is',
  'are',
  'was',
  'were',
  'than',
]);
const looksPlural = (word: string) => /^[a-z][a-z-]+s$/.test(word) && !/(?:ss|us|is)$/.test(word) && !NOT_A_PLURAL.has(word);

function sameNounForOne(one: string[], many: string[], n: number): string | null {
  for (let at = 0; at < many.length; at++) {
    if (many[at] !== String(n) || one[at] !== '1') continue;
    for (let next = at + 1; next <= at + 3 && next < many.length; next++) {
      const word = many[next]!.replace(/[.,;:!?)]+$/, '');
      if (ENDS_PHRASE.has(word)) break;
      if (!looksPlural(word)) continue;
      if (one[next]?.replace(/[.,;:!?)]+$/, '') === word) return one.slice(at, next + 1).join(' ');
      break;
    }
  }
  return null;
}

describe('a count and its noun agree in every customer message', () => {
  // Catches: a message added or reworded with one noun form after its count and no #one variant, so the
  // screen says "1 open spot orders"; types and lint never read copy, and the example tests check named messages only.
  // The messages copy-owed.json still owes are left out, and each must still be wrong, so that list only shrinks.
  it('says one thing in the singular: for every other count n, the noun after "1" is not the noun after n', () => {
    expect(countMessages.length).toBeGreaterThan(400);
    const paid = [...OWED].filter((at) => {
      const message = countMessages.find((one) => one.at === at);
      return !message || !sameNounForOne(message.render(1), message.render(2), 2);
    });
    expect(paid, "these read right now: take them out of copy-owed.json's plural list").toEqual([]);
    fc.assert(
      fc.property(
        fc.nat({ max: 1_000_000 }).filter((n) => n !== 1),
        (n) => {
          const wrong = countMessages.flatMap(({ at, render }) => {
            if (OWED.has(at)) return [];
            const said = sameNounForOne(render(1), render(n), n);
            return said ? [`${at}: "${said}"`] : [];
          });
          expect(wrong).toEqual([]);
        },
      ),
      { includeErrorInReport: true, seed: Math.floor(Math.random() * 0x7fffffff) },
    );
  });
});
