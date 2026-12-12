import { readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const modules = import.meta.glob(['../**/{copy,*-copy}.ts', '!../**/*.test.*'], { eager: true });
const OWED_FILE = new URL('./copy-owed.json', import.meta.url);

type Coverage = { missing: string[]; translated: number };
type Catalog = { namespace: string; coverage(locale: string): Coverage };
type Owed = { plural: string[]; untranslated: Record<string, Record<string, string[]>> };
const isCatalog = (value: unknown): value is Catalog =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as Catalog).namespace === 'string' &&
  typeof (value as Catalog).coverage === 'function';

const catalogs = new Map<string, Catalog>();
const twice = new Set<string>();
for (const exported of Object.values(modules))
  for (const value of Object.values(exported as object)) {
    if (!isCatalog(value)) continue;
    if (catalogs.has(value.namespace) && catalogs.get(value.namespace) !== value) twice.add(value.namespace);
    catalogs.set(value.namespace, value);
  }

const LOCALES = ['es', 'fr'] as const;
const owed: Owed = JSON.parse(readFileSync(OWED_FILE, 'utf8'));
const owedFor = (namespace: string, locale: string) =>
  Object.entries(owed.untranslated[namespace] ?? {}).flatMap(([locales, keys]) => (locales.split(',').includes(locale) ? keys : []));

describe('a translated catalog stays translated', () => {
  // Catches: a second catalog under a name another catalog already holds. The register keeps only one of them per
  // name, so the other is read by no check here, and late Spanish and French, matched by name, may reach the wrong one.
  it('one catalog per name', () => {
    expect([...twice], 'give each of these catalogs a name of its own').toEqual([]);
  });

  // Catches: an English key added to a catalog that is written in Spanish and French, with no Spanish or French beside
  // it, so that one line reads English in every language (a blocked room's "Waits for: {reason}" in customer.shell did);
  // types allow it, because a catalog's dictionaries may be partial.
  it('every key of a catalog written in a language is written in it, except the ones copy-owed.json still owes', () => {
    expect(catalogs.size).toBeGreaterThan(400);
    const gaps: string[] = [];
    const paid: string[] = [];
    const left: Owed['untranslated'] = {};
    for (const [namespace, catalog] of [...catalogs].sort(([a], [b]) => a.localeCompare(b))) {
      const byLocale: Record<string, string[]> = {};
      for (const locale of LOCALES) {
        const { missing, translated } = catalog.coverage(locale);
        const owes = new Set(owedFor(namespace, locale));
        if (translated === 0) {
          for (const key of owes) paid.push(`${namespace}.${key} (${locale}: the catalog is no longer written in it)`);
          continue;
        }
        for (const key of missing) if (!owes.has(key)) gaps.push(`${namespace}.${key} (${locale})`);
        const still = new Set(missing);
        for (const key of owes) if (!still.has(key)) paid.push(`${namespace}.${key} (${locale})`);
        const kept = [...owes].filter((key) => still.has(key)).sort();
        if (kept.length) byLocale[locale] = kept;
      }
      const [es, fr] = [byLocale.es ?? [], byLocale.fr ?? []];
      if (es.length && JSON.stringify(es) === JSON.stringify(fr)) left[namespace] = { 'es,fr': es };
      else if (es.length || fr.length) left[namespace] = Object.fromEntries(Object.entries(byLocale));
    }
    for (const namespace of Object.keys(owed.untranslated))
      if (!catalogs.has(namespace)) paid.push(`${namespace} (no such catalog in a copy file)`);
    if (process.env.COPY_OWED_SHRINK === '1' && paid.length) {
      writeFileSync(OWED_FILE, JSON.stringify({ ...owed, untranslated: left }, null, 1) + '\n');
      paid.length = 0;
    }
    expect(gaps, "write these lines in Spanish and French beside the catalog's other translations").toEqual([]);
    expect(paid, 'these are written now: take them out of copy-owed.json (COPY_OWED_SHRINK=1 does it)').toEqual([]);
  });
});
