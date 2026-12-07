import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** A sheet as the browser reads it: comments, and the look-drift-allow notes in them, set aside. */
const sheet = (path: string) => readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

describe("person-to-person trading draws from the desk's kit (#13330)", () => {
  it("Pay's sheet takes every colour, type, font and radius from the kit's roles: no old name, raw colour, pixel size or own font", () => {
    const css = sheet('src/features/pay/pay.css');
    const outsideQueries = css.replace(/@media[^{]*\{/g, '{');
    expect(css.match(/--(?:color-[\w-]+|font-sans\b|text-1[458]\b|spacing-[\w-]+)/g) ?? []).toEqual([]);
    expect(css.match(/--if-(?!space-|dur-|ease)[\w-]+/g) ?? []).toEqual([]);
    expect(css.match(/#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(|:\s*(?:white|black)\b/gi) ?? []).toEqual([]);
    expect(css.match(/@font-face|\bInter\b|font-family:(?!\s*var\()/g) ?? []).toEqual([]);
    expect(outsideQueries.match(/(?<![\w.])\d*\.?\d+px\b/g)?.filter((px) => !['1px', '2px'].includes(px)) ?? []).toEqual([]);
    expect(
      css.match(
        /\b(?:margin|padding|border)-(?:left|right|top|bottom)\b|text-align:\s*(?:left|right)\b|(?<![\w-])(?:top|left|right|bottom):/g,
      ) ?? [],
    ).toEqual([]);
  });

  it('the old offer sheet, whose rules no element matched any more, is gone', () => {
    expect(existsSync('src/features/pay/p2p-offer.css')).toBe(false);
  });

  // The forms' and list's classes are held by the render record (render-record/p2p.html, uc__order.html).
  it("the board's filters and the order export are one toolbar row; offers are dense rows on a hairline", () => {
    const rooms = sheet('src/features/pay/pay-rooms.css');
    expect(rooms).toMatch(/\.pay-p2p \.p2p-toolbar\s*\{\s*align-items: flex-end;/);
    expect(rooms).toMatch(/\.pay-p2p \.p2p-toolbar input\s*\{\s*text-align: start;/);
    expect(rooms).toMatch(
      /\.pay-p2p \.p2p-offers > li\s*\{[^}]*min-block-size: var\(--lit-row-h\);[^}]*border-block-end: 1px solid var\(--lit-line\);/,
    );
  });
});
