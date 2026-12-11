import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { aliases, colors, renderLegacyCss, sizes } from './tokens.js';

const here = fileURLToPath(new URL('.', import.meta.url));
const css = readFileSync(join(here, 'tokens.css'), 'utf8');
const themeCss = readFileSync(join(here, 'theme.css'), 'utf8');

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


describe('contrast (WCAG 2.2 AA) on the surfaces the tokens sit on', () => {


  it('keeps faint text (fg-3) at WCAG AA on the surfaces text sits on', () => {
    for (const surface of ['bg', 'panel', 'hover', 'field'] as const) {
      expect(contrast(colors['fg-3'], colors[surface]), surface).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('defines the focus ring the screens use', () => {
    expect(css).toContain('--if-focus: var(--if-lime);');
    expect(themeCss).toContain('--color-focus: var(--if-focus);');
  });


});

describe('kit additions (feat/ui-kit-core)', () => {
  it('holds the table and control sizes the redesign set, its 40 px table row and 30 px table head included', () => {
    expect(sizes['ctl-h']).toBe('44px');
    expect(sizes['ctl-h-dense']).toBe('32px');
    expect(sizes['table-row-h']).toBe('40px');
    expect(sizes['table-row-h-dense']).toBe('32px');
    expect(sizes['table-head-h']).toBe('30px');
    expect(sizes['table-head-h-dense']).toBe('28px');
    expect(sizes['row-h']).toBe('60px');
    expect(sizes['book-row-h']).toBe('22px');
  });

  it('keeps --if-base as an alias of --if-bg, never a second value', () => {
    expect(aliases.base).toBe('var(--if-bg)');
    expect(css).toContain('--if-base: var(--if-bg);');
  });

  it('names the error pair so it cannot collide with the legacy --if-danger', () => {
    expect(colors.error).toBe('#FF5D73');
    expect(colors['error-text']).toBe('#F57A8A');
    expect(css).not.toContain('--if-danger');
  });

  it('only --if-font-mono and --if-warn (plus the base/bg alias pair) differ from the legacy admin stylesheet', () => {
    const legacy = readFileSync(join(here, '../tokens.css'), 'utf8');
    const decls = (text: string) =>
      new Map([...text.matchAll(/^\s*(--if-[a-z0-9-]+)\s*:\s*([^;]+);/gm)].map((m) => [m[1]!, m[2]!.trim().toLowerCase()]));
    const mine = decls(css);
    const theirs = decls(legacy);
    const different = [...mine.keys()].filter((k) => theirs.has(k) && theirs.get(k) !== mine.get(k)).sort();
    expect(different).toEqual(['--if-base', '--if-bg', '--if-font-mono', '--if-warn']);
  });

  it('maps the error colours into Tailwind', () => {
    expect(themeCss).toContain('--color-error: var(--if-error);');
    expect(themeCss).toContain('--color-error-text: var(--if-error-text);');
  });
});

describe('theme.css (Tailwind @theme mapping)', () => {




  it('customer-legacy.css is exactly what tokens.ts generates', () => {
    expect(readFileSync(join(here, 'customer-legacy.css'), 'utf8')).toBe(renderLegacyCss());
  });

});


describe('no hex colour outside tokens.ts', () => {
  const hexPattern = /#[0-9a-fA-F]{3,8}\b/;
  const roots = [
    join(here, '../components'),
    join(here, '../../../../apps/customer/src/screens'),
    join(here, '../../../../apps/customer/src/app'),
    ...readdirSync(join(here, '../../../../apps/customer/src/features')).map((f) =>
      join(here, '../../../../apps/customer/src/features', f, 'screen'),
    ),
  ].filter(existsSync);

  it('finds no hex in component, screen or shell source (.ts, .tsx, .css)', () => {
    const offenders: string[] = [];
    for (const root of roots) {
      for (const file of walk(root)) {
        if (!/\.(tsx?|css)$/.test(file) || /\.test\.tsx?$/.test(file)) continue;
        if (file.includes('/components/coins/')) continue;
        const text = readFileSync(file, 'utf8');
        if (hexPattern.test(text)) offenders.push(file);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('theme.css and base.css contain no hex either', () => {
    expect(hexPattern.test(themeCss)).toBe(false);
    expect(hexPattern.test(readFileSync(join(here, 'base.css'), 'utf8'))).toBe(false);
  });
});
