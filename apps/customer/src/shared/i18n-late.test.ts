import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { copyLanguageHere, customerCopyCoverage, defineCopy, loadCopyLanguage } from './i18n';
import { savePreferences } from './preferences';

/** What a built script file says at its end (scripts/copy-languages.mjs): its language files, beside it, and its catalogs. */
const shelve = (globalThis as Record<symbol, unknown>)[Symbol.for('intafaced.copy-files')] as (
  base: string,
  files: Record<string, string>,
  namespaces: string[],
) => void;

/** A folder standing for the build's assets: `files` are the language files beside a script file named `index.js` in it. */
function assets(files: Record<string, unknown>) {
  const dir = mkdtempSync(join(tmpdir(), 'copy-languages-'));
  for (const [name, table] of Object.entries(files)) writeFileSync(join(dir, name), `export default ${JSON.stringify(table)};`);
  return pathToFileURL(join(dir, 'index.js')).href;
}

afterEach(() => {
  savePreferences({ language: 'en' });
});

describe('a language that comes in a file of its own (shared/i18n.tsx, scripts/copy-languages.mjs)', () => {
  it('shows English and counts the written keys until the file arrives, then the language itself', async () => {
    const copy = defineCopy('test.late.arrives', { title: 'Title', body: 'Body {n}' }, {}, { es: ['body'] });
    const base = assets({ 'copy-es-a.js': { 'test.late.arrives': { title: 'Título' } } });
    shelve(base, { es: 'copy-es-a.js' }, ['test.late.arrives']);

    expect(copyLanguageHere('es')).toBe(false);
    expect(copy.forLocale('es').t('title')).toBe('Title');
    expect(copy.coverage('es')).toMatchObject({ translated: 1, total: 2, missing: ['body'] });
    expect(customerCopyCoverage('es').find((row) => row.namespace === copy.namespace)).toMatchObject({ translated: 1, total: 2 });

    await loadCopyLanguage('es');
    expect(copyLanguageHere('es')).toBe(true);
    expect(copy.forLocale('es').t('title')).toBe('Título');
    expect(copy.forLocale('es').languageFor('title')).toBe('es');
    expect(copy.forLocale('es').t('body', { n: 2 })).toBe('Body 2');
    expect(copy.coverage('es')).toMatchObject({ translated: 1, total: 2, missing: ['body'] });
  });

  it("fetches nothing for a person who reads English, and fetches the reader's own language as the file runs", async () => {
    const english = defineCopy('test.late.english', { title: 'Title' }, {}, { fr: [] });
    shelve(assets({ 'copy-fr-b.js': { 'test.late.english': { title: 'Titre' } } }), { fr: 'copy-fr-b.js' }, ['test.late.english']);
    expect(copyLanguageHere('en')).toBe(true);
    await loadCopyLanguage('en');
    expect(english.forLocale('fr').t('title')).toBe('Title');

    savePreferences({ language: 'fr' });
    const french = defineCopy('test.late.reader', { title: 'Title' }, {}, { fr: [] });
    shelve(assets({ 'copy-fr-c.js': { 'test.late.reader': { title: 'Titre lu' } } }), { fr: 'copy-fr-c.js' }, ['test.late.reader']);
    await loadCopyLanguage('fr');
    expect(french.forLocale('fr').t('title')).toBe('Titre lu');
    expect(english.forLocale('fr').t('title')).toBe('Titre');
  });

  it('keeps English when the file fails to arrive or its text breaks a placeholder, and stops waiting for it', async () => {
    const missing = defineCopy('test.late.missing', { title: 'Title' }, {}, { es: [] });
    shelve(assets({}), { es: 'copy-es-gone.js' }, ['test.late.missing']);
    const broken = defineCopy('test.late.broken', { title: 'Hello {name}' }, {}, { es: [] });
    shelve(assets({ 'copy-es-d.js': { 'test.late.broken': { title: 'Hola' } } }), { es: 'copy-es-d.js' }, ['test.late.broken']);
    await loadCopyLanguage('es');
    expect(copyLanguageHere('es')).toBe(true);
    expect(missing.forLocale('es').t('title')).toBe('Title');
    expect(broken.forLocale('es').t('title', { name: 'Ana' })).toBe('Hello Ana');
  });
});
