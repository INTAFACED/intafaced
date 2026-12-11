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
});
