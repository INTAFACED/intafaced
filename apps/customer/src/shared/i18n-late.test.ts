import { afterEach, describe, expect, it } from 'vitest';
import { copyLanguageHere, customerCopyCoverage, defineCopy, loadCopyLanguage } from './i18n';
import { savePreferences } from './preferences';

type Load = () => Promise<{ default: Record<string, Record<string, string>> }>;
/** What a built script file says at its end (scripts/copy-languages.mjs): each language's file and loader, and its catalogs. */
const shelve = (globalThis as Record<symbol, unknown>)[Symbol.for('intafaced.copy-files')] as (
  files: Record<string, [name: string, load: Load]>,
  namespaces: string[],
) => void;

/** A language file that arrives with `table`, counting how often it was asked for. */
function file(table: Record<string, Record<string, string>>) {
  const load = Object.assign(
    async () => {
      load.asked++;
      return { default: table };
    },
    { asked: 0 },
  );
  return load;
}

afterEach(() => {
  savePreferences({ language: 'en' });
});

describe('a language that comes in a file of its own (shared/i18n.tsx, scripts/copy-languages.mjs)', () => {
  it('shows English and counts the written keys until the file arrives, then the language itself', async () => {
    const copy = defineCopy('test.late.arrives', { title: 'Title', body: 'Body {n}' }, {}, { es: ['body'] });
    shelve({ es: ['copy-es-a.js', file({ 'test.late.arrives': { title: 'Título' } })] }, ['test.late.arrives']);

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
    const frenchFile = file({ 'test.late.english': { title: 'Titre' } });
    shelve({ fr: ['copy-fr-b.js', frenchFile] }, ['test.late.english']);
    expect(copyLanguageHere('en')).toBe(true);
    await loadCopyLanguage('en');
    expect(frenchFile.asked).toBe(0);
    expect(english.forLocale('fr').t('title')).toBe('Title');

    savePreferences({ language: 'fr' });
    const french = defineCopy('test.late.reader', { title: 'Title' }, {}, { fr: [] });
    const readerFile = file({ 'test.late.reader': { title: 'Titre lu' } });
    shelve({ fr: ['copy-fr-c.js', readerFile] }, ['test.late.reader']);
    expect(readerFile.asked).toBe(1);
    await loadCopyLanguage('fr');
    expect(readerFile.asked).toBe(1);
    expect(french.forLocale('fr').t('title')).toBe('Titre lu');
    expect(english.forLocale('fr').t('title')).toBe('Titre');
  });

  it('keeps English when the file fails to arrive or its text breaks a placeholder, and stops waiting for it', async () => {
    const missing = defineCopy('test.late.missing', { title: 'Title' }, {}, { es: [] });
    shelve({ es: ['copy-es-gone.js', () => Promise.reject(new Error('404'))] }, ['test.late.missing']);
    const broken = defineCopy('test.late.broken', { title: 'Hello {name}' }, {}, { es: [] });
    shelve({ es: ['copy-es-d.js', file({ 'test.late.broken': { title: 'Hola' } })] }, ['test.late.broken']);
    await loadCopyLanguage('es');
    expect(copyLanguageHere('es')).toBe(true);
    expect(missing.forLocale('es').t('title')).toBe('Title');
    expect(broken.forLocale('es').t('title', { name: 'Ana' })).toBe('Hello Ana');
  });
});
