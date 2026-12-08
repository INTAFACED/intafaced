import { describe, expect, it } from 'vitest';
import { parseSync } from 'vite';
import { fileURLToPath } from 'node:url';
import { copySplits, languageFiles, languageLine, splitCopy, withoutLanguages } from './copy-languages.mjs';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));

describe('copy-languages: each language leaves the copy files for a file of its own', () => {
  const file = `import { defineCopy } from '../i18n';
const en = {
  title: 'Title',
  count: { one: '{count} order', other: '{count} orders' },
  left: 'Left in English',
} as const;
const es = {
  title: 'Título',
  count: { one: '{count} orden', other: \`{count} órdenes\` },
} satisfies Record<string, unknown>;
const fr = { title: 'Titre' };
export const copy = defineCopy('test.copy', en, { es, fr });
export const after = 'still line 13';
`;

  it('takes out the languages, names the keys each left in English, and keeps every line where it was', () => {
    const [found] = splitCopy('copy.ts', file);
    expect(found.namespace).toBe('test.copy');
    expect(found.languages).toEqual({
      es: { title: 'Título', count: { one: '{count} orden', other: '{count} órdenes' } },
      fr: { title: 'Titre' },
    });
    expect(found.late).toEqual({ es: ['left'], fr: ['count', 'left'] });
    const out = withoutLanguages(file, [found]);
    expect(out).not.toMatch(/Título|Titre/);
    expect(out).toContain(`defineCopy('test.copy', en, {}, {"es":["left"],"fr":["count","left"]})`);
    expect(out.split('\n').indexOf("export const after = 'still line 13';")).toBe(12);
    expect(parseSync('copy.ts', out).errors).toEqual([]);
  });

  it('leaves a language where it is unless it is plain text named nowhere else', () => {
    const cases = [
      file.replace("const fr = { title: 'Titre' };", "const fr = { title: 'Titre' };\nexport const frTitle = fr.title;"),
      file.replace("title: 'Titre'", 'title: shared.title'),
      file.replace("title: 'Título'", 'title: `Hola ${name}`'),
      file.replace('{ es, fr }', 'written'),
      file.replace('{ es, fr }', '{ ...base, es }'),
      file.replace('const en = {', 'const en = {\n  ...base,'),
    ];
    for (const code of cases) expect(splitCopy('copy.ts', code)).toEqual([]);
  });

  it('puts the languages of one script file in files beside it, named by a hash of their text, and the line that finds them', () => {
    const splits = new Map([['/src/copy.ts', splitCopy('copy.ts', file)]]);
    expect(languageFiles(['/src/other.ts'], splits)).toBeNull();
    const made = languageFiles(['/src/other.ts', '/src/copy.ts'], splits);
    expect(made.namespaces).toEqual(['test.copy']);
    const [name, source] = made.files.es;
    expect(name).toMatch(/^copy-es-[\w-]{10}\.js$/);
    expect(source).toBe(`export default {"test.copy":{"title":"Título","count":{"one":"{count} orden","other":"{count} órdenes"}}};`);
    expect(languageFiles(['/src/copy.ts'], splits).files.es[0]).toBe(name);
    expect(languageLine(made)).toBe(
      `\nglobalThis[Symbol.for("intafaced.copy-files")]?.({ "es": ["${name}", () => import("./${name}")], "fr": ["${made.files.fr[0]}", () => import("./${made.files.fr[0]}")] }, ["test.copy"]);\n`,
    );
  });

  it("moves every translated copy file in the app but a few, each language's keys the English ones", () => {
    const splits = copySplits(SRC);
    const all = [...splits.values()].flat();
    expect(all.length).toBeGreaterThan(150);
    for (const one of all) {
      for (const [language, text] of Object.entries(one.languages)) {
        expect(
          Object.keys(text).every((key) => !one.late[language].includes(key)),
          `${one.namespace} ${language}`,
        ).toBe(true);
      }
    }
  });
});
