import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';

const src = fileURLToPath(new URL('../../..', import.meta.url));
const SHEETS = [
  'features/notifications/screen/notifications.css',
  'features/account/notifications.css',
  'features/account/notification-targets.css',
];
const OLD = /var\(--(?:color-[\w-]+|font-[\w-]+|text-1[458]|spacing-[\w-]+|if-(?!space-|t-|dur-|ease|container-max)[\w-]+)\)/g;
const RAW_COLOUR = /#[0-9a-f]{3,8}\b|\b(?:rgb|rgba|hsl|hsla|oklch)\(/gi;
const PIXEL = /(?<![\w.-])(?!0px\b|1px\b|2px\b)\d*\.?\d+px\b/g;
const FONT = /font-family:\s*([^;]+);/g;
const ownFonts = (css: string) => [...css.matchAll(FONT)].map((m) => m[1]!.trim()).filter((value) => !value.startsWith('var(--lit-font-'));
const withoutQueries = (css: string) => css.replace(/@(?:media|container)[^{]*\{/g, '{');

describe("the Notifications rooms' sheets", () => {
  it.each(SHEETS)('%s holds no old name, raw colour, pixel size or font of its own', (name) => {
    const css = withoutQueries(readFileSync(join(src, name), 'utf8'));
    expect(css.match(OLD) ?? []).toEqual([]);
    expect(css.match(RAW_COLOUR) ?? []).toEqual([]);
    expect(css.match(PIXEL) ?? []).toEqual([]);
    expect(ownFonts(css)).toEqual([]);
  });
});
