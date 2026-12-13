import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { formattedAppCss } from './format.js';
import { laptop, parts, roles, still, tokens } from './tokens.js';

const target = fileURLToPath(new URL('./app.css', import.meta.url));
const css = readFileSync(target, 'utf8');

describe('the APP tokens', () => {
  // Catches: app.css edited by hand or left stale after tokens.ts changes; nothing else compares the generated file to its source.
  it('app.css is what tokens.ts generates (run pnpm exec tsx src/app/generate.ts)', async () => {
    expect(css).toBe(await formattedAppCss(target));
  });

  // Catches: a raw colour written into a token; app-values.mjs does not judge tokens.ts or app.css, and types allow any string.
  it('sets no colour of its own: every colour is a lit role or a mix of lit roles', () => {
    const literal = [...roles, ...tokens, ...parts, ...laptop, ...still].filter(([, v]) =>
      /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklch|color)\(|(?<![\w-])(?:black|white)(?![\w-])/i.test(
        v.replace(/color-mix\(in (?:srgb|oklab)/g, ''),
      ),
    );
    expect(literal).toEqual([]);
    const reads = [...css.matchAll(/var\((--[\w-]+)/g)]
      .map((m) => m[1] ?? '')
      .filter((n) => !n.startsWith('--app-') && !n.startsWith('--lit-'));
    expect(reads).toEqual([]);
  });
  // Catches: an APP size written in rem (issue 15594). The customer app's root was 14px while the drawings, the browser's
  // @media rules and the APP system assume 16px, so a rem came out an eighth small (--app-r-action 0.428571429rem drew 6px,
  // not 6.86px). Every APP token is written in px, as the drawings are, so no root size can move it.
  it('writes no size in rem: the drawings are in px', () => {
    const remIn = (v: string) => /(?<![\w-])\d*\.?\d+rem\b/.test(v);
    const tokenRems = [...roles, ...tokens, ...parts, ...laptop, ...still].filter(([, v]) => remIn(v)).map(([n, v]) => `${n}: ${v}`);
    expect(tokenRems).toEqual([]);
  });
});
