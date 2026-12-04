import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';

/** The perp desk's menu styles (`lo-` and `cc-` classes) and the code that draws them (issue 12797). */
const HERE = join(process.cwd(), 'src/screens/trade/perps');
const files = readdirSync(HERE, { recursive: true, encoding: 'utf8' });
const read = (file: string) => readFileSync(join(HERE, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const sheets = files.filter((file) => file.endsWith('.css')).map((file) => ({ file, css: read(file) }));
const drawn = files
  .filter((file) => file.endsWith('.tsx') && !file.includes('.test.'))
  .map(read)
  .join('\n');

test("each of the desk's menu rules is written once", () => {
  const at = new Map<string, string[]>();
  for (const { file, css } of sheets)
    // A base rule starts its line with the scope; what a media query changes is indented.
    for (const [, selectors] of css.matchAll(/^((?::where\(\.(?:pd|rd)\) [^{}]+?)) \{/gm))
      for (const one of selectors!.split(/,\s*/)) {
        const rule = one.replace(/^:where\(\.(pd|rd)\) /, '');
        if (/\.(lo|cc)-/.test(rule)) at.set(rule, [...(at.get(rule) ?? []), file]);
      }
  expect(at.size).toBeGreaterThan(100);
  expect([...at].filter(([, where]) => where.length > 1)).toEqual([]);
});

test('every menu class with a style is drawn', () => {
  const styled = new Set(sheets.flatMap(({ css }) => css.match(/(?<=\.)(?:lo|cc)-[a-z][\w-]*/g) ?? []));
  expect([...styled].filter((name) => !new RegExp(`(?<![\\w-])${name}(?![\\w-])`).test(drawn))).toEqual([]);
});

test('no picture inside a style holds a literal colour', () => {
  expect(sheets.filter(({ css }) => /%23[\da-f]{3,8}\b/i.test(css)).map(({ file }) => file)).toEqual([]);
});
