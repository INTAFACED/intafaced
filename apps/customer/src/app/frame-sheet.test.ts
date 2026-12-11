// Issue 13341: the app's frame (top bar, menus, phone dock) is drawn by one sheet on the kit's roles. app/shell.css held
// today's names and pixel sizes while app/volt.css restyled the same parts on the roles, so each part was styled twice.
// Here both sheets read only --lit-* roles (and the --if-* names that are no colour, text size, line height, font or
// radius: spacing steps, motion, a shadow and layout offsets), no raw colour, no pixel size but a 1px or 2px line, no
// font but the kit's, and only shell.css styles the frame's parts.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (name: string) =>
  readFileSync(new URL(name, import.meta.url), 'utf8')
    // Comments say what a rule is for; they are not styles.
    .replace(/\/\*[\s\S]*?\*\//g, '');
const SHEETS = { 'shell.css': read('./shell.css'), 'volt.css': read('./volt.css') };

/** Each custom property a sheet reads or declares. */
const namesIn = (css: string) => [...css.matchAll(/--[a-z0-9-]+/g)].map(([name]) => name);
/** The --if-* names that are no colour, text size, line height, font or radius: the kit and the desk read them too. */
const KEPT = /^--if-(?:space-[\d-]+|dur-[a-z-]+|ease[a-z-]*|banner-offset|gutter|container-max|shadow-[a-z-]+)$/;
/** The declarations outside an @media or @container query (a query cannot read a custom property). */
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

  it('volt.css styles none of the frame: its parts are drawn in shell.css alone', () => {
    const selectors = SHEETS['volt.css']
      .split('{')
      .slice(0, -1)
      .map((chunk) => chunk.split(/[;}]/).pop()!.trim())
      .filter((selector) => /\.(?:tb\b|tb-|mobile-doors|public-header|public-sign)/.test(selector));
    expect(selectors).toEqual([]);
  });
});
