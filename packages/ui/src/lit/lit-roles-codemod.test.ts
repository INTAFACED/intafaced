import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  GUARDS,
  OLD_NAMES,
  blockVars,
  overriddenRoles,
  renames,
  repoRenames,
  transform,
} from '../../../../tooling/scripts/lit-roles-codemod.mjs';
import { renderLitCss } from './tokens.js';

const here = fileURLToPath(new URL('.', import.meta.url));
const app = join(here, '../../../../apps/customer');
const OLD = new RegExp(OLD_NAMES, 'g');
const css = renderLitCss();
const map = renames(css, new Set(['--lit-type-body-size']));
const look = blockVars(css, ":root:where([data-look='lit'])");
const today = blockVars(css, ":root[data-look='lit']");

/** A size in px: a px or rem value (the app's rem is 14px), or a role's value on the look's root. */
const px = (v: string): number => {
  const role = /^var\((--lit-[a-z0-9-]+)\)$/.exec(v);
  if (role) return px(look[role[1]!]!);
  return v.endsWith('rem') ? parseFloat(v) * 14 : parseFloat(v);
};

describe('lit-roles codemod (tooling/scripts/lit-roles-codemod.mjs): old names to the roles they draw with', () => {
  it('renames to values that read no old name', () => {
    for (const [name, to] of Object.entries(map)) expect(to.match(OLD), `${name} -> ${to}`).toBeNull();
  });

  it("renames a colour, font or radius to exactly what lit.css's today's-names block gave it", () => {
    for (const [name, value] of Object.entries(today))
      if (!/--if-|\dpx/.test(value) && name.match(OLD)) expect(map[name], name).toBe(value);
  });

  it('renames a type size or line height to the same size, never through a role a room re-values', () => {
    for (const [name, value] of Object.entries(today))
      if (/^--if-(text|leading)-/.test(name)) expect(px(map[name]!), name).toBeCloseTo(parseFloat(value), 2);
    expect(map['--if-text-base']).toBe('0.9286rem');
    expect(map['--if-text-xs']).toBe('var(--lit-type-micro-size)');
    expect(px(map['--if-r-sm']!)).toBeCloseTo(8, 2);
    expect(px(map['--if-r-xs']!)).toBeCloseTo(4, 2);
  });

  it('keeps gain and loss on the market pair the red-for-up preference swaps, and the studies on their own roles', () => {
    expect(map['--if-up']).toBe('var(--market-up)');
    expect(map['--if-down-text']).toBe('var(--market-down-text)');
    expect(map['--if-ma-2']).toBe('var(--lit-study-2)');
    expect(css).toMatch(/--lit-study-2: #ec407a;/);
  });

  it('rewrites reads, drops a fallback, renames a bare name to one name, and leaves a declaration', () => {
    const r = transform(
      [
        '.a { color: var(--if-fg-2); border: 1px solid var(--if-line, #333); font-size: var(--if-text-base); }',
        '.b { background: var(--if-pill-active); --if-up: red; }',
        "const c = v('--if-up'), d = v('--if-pill-active');",
      ].join('\n'),
      map,
    );
    expect(r.text.split('\n')).toEqual([
      '.a { color: var(--lit-text-2); border: 1px solid var(--lit-line-strong); font-size: 0.9286rem; }',
      '.b { background: color-mix(in srgb, var(--lit-text-1) 14%, var(--lit-solid-bg)); --if-up: red; }',
      "const c = v('--market-up'), d = v('--if-pill-active');",
    ]);
    expect(r.left).toEqual(['2: --if-up', '3: --if-pill-active']);
  });

  it('sees a role re-valued in a stylesheet, a style object or setProperty', () => {
    const seen = overriddenRoles([
      '.x { --lit-type-body-size: 1rem; }',
      "style={{ '--lit-radius-tile': 0 }}",
      "el.style.setProperty('--lit-gap-item', '1px')",
    ]);
    expect([...seen].sort()).toEqual(['--lit-gap-item', '--lit-radius-tile', '--lit-type-body-size']);
  });

  it('has run: the customer app reads no old name, but in the tests that guard against them', () => {
    const repo = repoRenames();
    const guards = new Set(GUARDS.map((g) => g.replace('apps/customer/', '')));
    const skip = new Set(['node_modules', 'dist', 'test-results', 'playwright-report']);
    const walk = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory()
          ? skip.has(e.name)
            ? []
            : walk(join(dir, e.name))
          : /\.(css|tsx?|m?js|html)$/.test(e.name)
            ? [join(dir, e.name)]
            : [],
      );
    const left = walk(app)
      .filter((f) => !guards.has(relative(app, f)))
      .flatMap((f) => transform(readFileSync(f, 'utf8'), repo).left.map((l) => `${relative(app, f)}:${l}`));
    expect(left).toEqual([]);
  });
});
