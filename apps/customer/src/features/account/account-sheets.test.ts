import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

// The account, security and API key rooms take their look from the kit's roles only: no old token name, raw colour,
// pixel size or font of their own in this folder's sheets. The old names are the pre-kit colour, type, font and radius
// names; the spacing steps (--if-space-*) and the motion names (--if-t-*, --if-dur-*, --if-ease*) stay.
const here = new URL('.', import.meta.url).pathname;
const SCOPED = ['screen/account.css', 'account.css'];
const OLD = /var\(--(?:color-[\w-]+|font-sans|text-1[458]|spacing-[\w-]+|if-(?!space-|t-|dur-|ease|container-max)[\w-]+)\)/g;
const RAW_COLOUR = /#[0-9a-f]{3,8}\b|\b(?:rgb|rgba|hsl|hsla|oklch)\(/gi;
// A hairline, focus ring or line weight (2px or less) has no token; any other pixel size does.
const PIXEL = /(?<![\w.-])(?!0px\b|1px\b|2px\b)\d*\.?\d+px\b/g;
const FONT = /font-family:\s*([^;]+);/g;
const ownFonts = (css: string) => [...css.matchAll(FONT)].map((m) => m[1]!.trim()).filter((value) => !value.startsWith('var(--lit-font-'));

function sheets(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? sheets(join(dir, entry.name)) : entry.name.endsWith('.css') ? [join(dir, entry.name)] : [],
  );
}
const withoutQueries = (css: string) => css.replace(/@(?:media|container)[^{]*\{/g, '{');

describe("the account rooms' sheets", () => {
  it.each(SCOPED)('%s holds no old name, raw colour, pixel size or font of its own', (name) => {
    const css = withoutQueries(readFileSync(join(here, name), 'utf8'));
    expect(css.match(OLD) ?? []).toEqual([]);
    expect(css.match(RAW_COLOUR) ?? []).toEqual([]);
    expect(css.match(PIXEL) ?? []).toEqual([]);
    expect(ownFonts(css)).toEqual([]);
  });

  it('keeps no sheet that nothing imports: every sheet left in this folder is one of the scoped ones or imported', () => {
    const imported = (file: string) => {
      const base = file.split('/').pop()!;
      return readdirSync(here, { recursive: true, encoding: 'utf8' }).some(
        (entry) => /\.tsx?$/.test(entry) && readFileSync(join(here, entry), 'utf8').includes(`'./${base}'`),
      );
    };
    const stray = sheets(here)
      .map((file) => relative(here, file))
      .filter((file) => !SCOPED.includes(file) && !imported(file));
    expect(stray).toEqual([]);
  });
});
