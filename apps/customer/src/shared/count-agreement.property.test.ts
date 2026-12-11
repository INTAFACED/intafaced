import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { registeredCopy } from './i18n';

/**
 * Every trading-room catalog, wherever its room keeps it (the desk's copy moved from screens/trade to features/trade/screen).
 * Loading a module registers its catalogs; nothing below names a message, so a room's new copy is held the day it lands.
 */
const modules = import.meta.glob(['../features/trade/**/{copy,*-copy}.ts', '../screens/trade/**/{copy,*-copy}.ts'], { eager: true });

type Catalog = { namespace: string; forLocale(locale: 'en'): { t(key: string, params?: Record<string, string | number>): string } };
const isCatalog = (value: unknown): value is Catalog =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as Catalog).namespace === 'string' &&
  typeof (value as Catalog).forLocale === 'function';
const catalogs = new Map<string, Catalog>();
for (const exported of Object.values(modules))
  for (const value of Object.values(exported as object)) if (isCatalog(value)) catalogs.set(value.namespace, value);

/** The placeholder a count fills: a plural message's {count}, or a plain message's {count}, {n} or {…Count}. */
const isCount = (name: string) => name === 'count' || name === 'n' || name.endsWith('Count');
/** A count the room never says as one: a ladder sends at least MIN_ORDERS (2) orders. */
const NEVER_ONE = new Set(['trade.execution.Confirm ladder body']);

type CountMessage = { at: string; render(n: number): string[] };
/** Each English message of those catalogs that says a count, rendered with that count set to n and every other value fixed. */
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

/** Words that may follow a count and end in s without being a plural noun. */
const NOT_A_PLURAL = new Set(['bps', 'news', 'series', 'its', 'this', 'has', 'was', 'is', 'as', 'plus', 'less', 'across']);
/** Words that end the phrase a count governs: after them the words belong to something else ("1 of 3 steps"). */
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

/**
 * Where the many-rendering says a plural noun right after its count ("2 open spot orders"), the one-rendering must not say
 * that same word at the same place ("1 open spot orders"): the noun the count governs changes with the count.
 */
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

describe('a count and its noun agree in every trading-room message', () => {
  // Catches: a trading-room message added or reworded with one noun form after its count and no #one variant, so the
  // screen says "1 open spot orders"; types and lint never read copy, and the example tests check named messages only.
  it('says one thing in the singular: for every other count n, the noun after "1" is not the noun after n', () => {
    expect(countMessages.length).toBeGreaterThan(20);
    fc.assert(
      fc.property(
        fc.nat({ max: 1_000_000 }).filter((n) => n !== 1),
        (n) => {
          const wrong = countMessages.flatMap(({ at, render }) => {
            const said = sameNounForOne(render(1), render(n), n);
            return said ? [`${at}: "${said}"`] : [];
          });
          expect(wrong).toEqual([]);
        },
      ),
      // A seed of its own: fast-check's default seed reads the clock.
      { includeErrorInReport: true, seed: Math.floor(Math.random() * 0x7fffffff) },
    );
  });
});
