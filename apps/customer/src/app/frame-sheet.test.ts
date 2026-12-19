import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const SHEETS = {
  'products/core.css': read('./products/core.css'),
  'shell.css': read('./shell.css'),
  'volt.css': read('./volt.css'),
  'products/desk/desk.css': read('./products/desk/desk.css'),
};

const namesIn = (css: string) => [...css.matchAll(/--[a-z0-9-]+/g)].map(([name]) => name);
const KEPT = /^--if-(?:space-[\d-]+|dur-[a-z-]+|ease[a-z-]*|banner-offset|gutter|container-max|shadow-[a-z-]+)$/;
const declarations = (css: string) =>
  css
    .split('\n')
    .filter((line) => !/^\s*@(?:media|container)\b/.test(line))
    .filter((line) => /:\s*[^;{]*;?\s*$/.test(line) && !/[{,]\s*$/.test(line));

describe('the frame is drawn by one sheet on the kit roles', () => {
  for (const [name, css] of Object.entries(SHEETS)) {
    it(`${name} reads no old name: no --color-*, --font-sans, --text-14/15/18, --spacing-*, --tb-*, or --if-* colour, type or radius`, () => {
      const old = namesIn(css).filter(
        (n) => /^--(?:color-|font-sans$|text-1[458]$|spacing-|tb-)/.test(n) || (n.startsWith('--if-') && !KEPT.test(n)),
      );
      expect([...new Set(old)]).toEqual([]);
    });

    it(`${name} holds no raw colour`, () => {
      const raw = declarations(css).filter((line) => /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab)\(/i.test(line));
      expect(raw).toEqual([]);
    });

    it(`${name} holds no pixel size but a 1px or 2px line`, () => {
      const sizes = declarations(css).flatMap((line) =>
        [...line.matchAll(/(-?\d*\.?\d+)px\b/g)].filter(([, n]) => Math.abs(Number(n)) > 2).map(() => line.trim()),
      );
      expect(sizes).toEqual([]);
    });

    it(`${name} sets no font but the kit's`, () => {
      const fonts = declarations(css).filter(
        (line) => /^\s*font-family\s*:/.test(line) && !/^\s*font-family\s*:\s*var\(--lit-font-[a-z]+\)\s*;/.test(line),
      );
      expect(fonts).toEqual([]);
    });
  }

  // Catches: a rule of the app's look written without a stop at the desk's root, so it redraws the desk again.
  it("no rule of the app's sheets reaches the desk, and no rule of the desk's reaches the app", () => {
    const selectors = (name: keyof typeof SHEETS) =>
      SHEETS[name]
        .split('{')
        .slice(0, -1)
        .map((chunk) => chunk.split(/[;}]/).pop()!.trim())
        .filter((selector) => selector && !/^(?:@|from|to|\d)/.test(selector));
    const appOnly =
      /:not\((?::where\()?(?:\.ds|\[data-product='desk'\])\)|\.(?:tb|web3|public|mobile|app)-|\.tb\b|\.if-app(?:, \.public-shell\))? > main/;
    expect(
      [...selectors('shell.css'), ...selectors('volt.css')].filter((selector) => !appOnly.test(selector.replace(/\s+/g, ' '))),
    ).toEqual([]);
    const deskOnly = /\.ds\b|\[data-product='desk'\]/;
    expect(selectors('products/desk/desk.css').filter((selector) => !deskOnly.test(selector))).toEqual([]);
  });

  it('volt.css styles none of the frame: its parts are drawn in shell.css alone', () => {
    const selectors = SHEETS['volt.css']
      .split('{')
      .slice(0, -1)
      .map((chunk) => chunk.split(/[;}]/).pop()!.trim())
      .filter((selector) => /\.(?:tb\b|tb-|mobile-doors|public-header|public-sign)/.test(selector));
    expect(selectors).toEqual([]);
  });
});
