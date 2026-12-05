import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Spaces, Add money and Supported assets (and the rest of the money rooms these sheets draw) take their look from the
// kit's roles only: no old token name, raw colour, pixel size or font of their own in these sheets. The old names are the
// pre-kit colour, type, font and radius names; the spacing steps (--if-space-*) and the motion names (--if-t-*,
// --if-dur-*, --if-ease*) stay. The look-drift rule for old names is its own issue (#13342); this holds these sheets.
const here = new URL('.', import.meta.url).pathname;
const SHEETS = ['money.css', 'bank-depth.css', 'deposit-methods.css'];
const OLD =
  /var\(--(?:color-[\w-]+|font-sans|font-weight-[\w-]+|text-[\w-]+|leading-[\w-]+|spacing-[\w-]+|if-(?!space-|t-|dur-|ease|container-max)[\w-]+)\)/g;
const RAW_COLOUR = /#[0-9a-f]{3,8}\b|\b(?:rgb|rgba|hsl|hsla|oklch)\(/gi;
// A hairline, focus ring or line weight (2px or less) has no token; any other pixel size does.
const PIXEL = /(?<![\w.-])(?!0px\b|1px\b|2px\b)\d*\.?\d+px\b/g;
const FONT = /font-family:\s*([^;]+);/g;
const ownFonts = (css: string) => [...css.matchAll(FONT)].map((m) => m[1]!.trim()).filter((value) => !value.startsWith('var(--lit-font-'));
const withoutQueries = (css: string) => css.replace(/@(?:media|container)[^{]*\{/g, '{');

describe("the money rooms' sheets", () => {
  it.each(SHEETS)('%s holds no old name, raw colour, pixel size or font of its own', (name) => {
    const css = withoutQueries(readFileSync(join(here, name), 'utf8'));
    expect(css.match(OLD) ?? []).toEqual([]);
    expect(css.match(RAW_COLOUR) ?? []).toEqual([]);
    expect(css.match(PIXEL) ?? []).toEqual([]);
    expect(ownFonts(css)).toEqual([]);
  });
});
