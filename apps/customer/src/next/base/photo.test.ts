import { expect, it } from 'vitest';
import { packed, written } from './photo';

// Catches: letters of another size in the picture (a `font` with a variable, which the browser's own text of a rule leaves out), and letters that are spoiled
// because their packed file holds something that reads like a unit.
it('keeps a sheet as it was written, with the letters it uses', async () => {
  const sheet = `@font-face{font-family:Inter;src:url(/a/inter.woff2)format("woff2");unicode-range:U+0-FF}@font-face{font-family:"Hanken";src:url("/a/hanken.woff2")}@font-face{font-family:Keys;src:local("Segoe UI Symbol")}
.summit{font:450 var(--body)/1.28 var(--font);width:50vw}`;
  const css = await packed(
    sheet,
    new Set(['Inter']),
    (rules) => written(rules, () => true, 2),
    (at) => Promise.resolve(`data:font/woff2;base64,${at}+5vh/`),
  );
  expect(css).toContain('url(data:font/woff2;base64,/a/inter.woff2+5vh/)format("woff2");unicode-range:U+0-FF');
  expect(css).not.toContain('hanken');
  expect(css).toContain('local("Segoe UI Symbol")');
  expect(css).toContain('.summit{font:450 var(--body)/1.28 var(--font);width:25vw}');
});

it('writes in what the browser tells the page', () => {
  const css = '@media (width>=900px){.a{height:100dvh}}@media print{.b{color:red}}:root{--x:1}';
  expect(written(css, (query) => query !== 'print', 1.25)).toBe(
    '@media all{.a{height:80dvh}}@media not all{.b{color:red}}:is(:root, html){--x:1}',
  );
});
