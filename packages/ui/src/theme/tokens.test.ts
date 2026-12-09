import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { colors, cssValue, cssVars, looks } from './tokens.js';

const here = fileURLToPath(new URL('.', import.meta.url));
const css = readFileSync(join(here, 'tokens.css'), 'utf8');

const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

describe('UI-SPEC 2 tokens: tokens.ts and tokens.css cannot drift', () => {
  it.each(Object.entries(cssVars()))('declares %s', (name, value) => {
    expect(css).toContain(`${name}: ${cssValue(value)};`);
  });
});

describe('contrast (WCAG 2.2 AA) on the surfaces the tokens sit on', () => {
  it.each([
    ['fg', 'bg'],
    ['fg-2', 'bg'],
    ['fg-2', 'panel'],
    ['down-text', 'bg'],
    ['up-text', 'bg'],
    ['on-lime', 'lime'],
    ['on-up', 'up'],
    ['fg', 'down'],
    ['lime', 'bg'],
    ['error-text', 'bg'],
    ['error-text', 'panel'],
    ['error-text', 'field'],
    ['fg-2', 'field'],
    ['warn-text', 'bg'],
  ] as const)('%s on %s is at least 4.5:1', (fg, bg) => {
    expect(contrast(colors[fg], colors[bg])).toBeGreaterThanOrEqual(4.5);
  });
});

describe('looks: stable names, values per look', () => {
  // Only --if-* names: customer-legacy.css loads after tokens.css, so a look could not override an older name.
  const names = new Set(Object.keys(cssVars()));

  it.each(Object.entries(looks))('look %s sets only names that exist', (_id, vars) => {
    expect(Object.keys(vars).filter((n) => !names.has(n))).toEqual([]);
  });
});

describe('no hex colour outside tokens.ts', () => {
  const hexPattern = /#[0-9a-fA-F]{3,8}\b/;
  const roots = [
    join(here, '../components'),
    join(here, '../../../../apps/customer/src/screens'),
    join(here, '../../../../apps/customer/src/app'),
    // A screen moved into its feature (tooling/shape/feature-folders.mjs): features/<id>/screen/.
    ...readdirSync(join(here, '../../../../apps/customer/src/features')).map((f) =>
      join(here, '../../../../apps/customer/src/features', f, 'screen'),
    ),
  ].filter(existsSync);

  it('finds no hex in component, screen or shell source (.ts, .tsx, .css)', () => {
    const offenders: string[] = [];
    for (const root of roots) {
      for (const file of walk(root)) {
        if (!/\.(tsx?|css)$/.test(file) || /\.test\.tsx?$/.test(file)) continue;
        // Coin art is third-party trademark artwork stored as data, not our palette.
        if (file.includes('/components/coins/')) continue;
        const text = readFileSync(file, 'utf8');
        if (hexPattern.test(text)) offenders.push(file);
      }
    }
    expect(offenders).toEqual([]);
  });
});
