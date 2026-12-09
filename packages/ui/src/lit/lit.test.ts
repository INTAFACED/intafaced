import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { roleNames, roleVar, type Role } from './contracts.js';
import { flat, limeA, lit, litLight } from './tokens.js';

const here = fileURLToPath(new URL('.', import.meta.url));
const css = readFileSync(join(here, 'lit.css'), 'utf8');

const hex = (h: string) => {
  const m = /^#([0-9a-f]{6})$/i.exec(h);
  if (!m) throw new Error(`not an opaque hex: ${h}`);
  return h;
};
const lum = (h: string) => {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex(h).slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '.next' || name === 'dist') continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

describe('lit tokens: lit.ts and lit.css cannot drift', () => {
  it.each(roleNames)('role %s has a flat and a lit value and is emitted', (r) => {
    expect(flat[r]).toBeTruthy();
    expect(lit[r]).toBeTruthy();
    expect(css).toContain(`${roleVar(r)}:`);
  });
});

describe('lit tokens: contrast at the worst point (text sits on opaque surfaces)', () => {
  const darkSurfaces = ['solid-bg', 'solid-bg-raised', 'solid-bg-sunken', 'page', 'refusal-bg'] as const;
  const lightSurfaces = ['solid-bg', 'solid-bg-raised', 'solid-bg-sunken', 'page', 'refusal-bg'] as const;
  const textRoles = [
    'text-1',
    'text-2',
    'text-3',
    'text-disabled',
    'accent-text',
    'up-text',
    'down-text',
    'warn-text',
    'error-text',
    'status-pending',
    'status-failed',
    'status-done',
    'status-unknown',
    'status-stale',
  ] as const;

  it.each(textRoles)('dark: %s meets 4.5:1 on every solid surface', (t) => {
    for (const s of darkSurfaces) expect(contrast(lit[t], lit[s]), `${t} on ${s}`).toBeGreaterThanOrEqual(4.5);
  });

  it.each(textRoles)('light: %s meets 4.5:1 on every solid surface', (t) => {
    const L = { ...lit, ...litLight };
    for (const s of lightSurfaces) expect(contrast(L[t], L[s]), `${t} on ${s}`).toBeGreaterThanOrEqual(4.5);
  });
});

describe("the desk's Buy and Sell labels hold 4.5:1 on their fills in every scheme (intafaced issues 12164, 12300)", () => {
  const components = readFileSync(join(here, 'components/components.css'), 'utf8');
  /** The one role token a desk button's rule sets for a property. */
  const role = (selector: string, prop: string) => {
    const body = new RegExp(`\\n${selector.replace(/[[\]().:]/g, '\\$&')} \\{([^}]*)\\}`).exec(components)?.[1];
    if (body === undefined) throw new Error(`no rule ${selector}`);
    const r = new RegExp(`(?:^|;|\\n)\\s*${prop}: var\\(--lit-([a-z0-9-]+)\\);`).exec(body);
    if (!r) throw new Error(`${selector} ${prop} is not one role token`);
    return r[1] as Role;
  };
  /** color-mix(in srgb, a p%, b) on two opaque hexes, as the hover draws it. */
  const mix = (a: string, p: number, b: string) =>
    '#' +
    [1, 3, 5]
      .map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * p + parseInt(b.slice(i, i + 2), 16) * (1 - p)))
      .map((c) => c.toString(16).padStart(2, '0'))
      .join('');
  const schemes = [
    ['dark', lit],
    ['light', { ...lit, ...litLight }],
    ['Lime A', { ...lit, ...limeA }],
  ] as const;
  const cases = schemes.flatMap(([scheme, m]) => (['up', 'down'] as const).map((tone) => [scheme, tone, m] as const));

  it.each(cases)('%s: the %s label meets 4.5:1 on its fill and on its hover', (_scheme, tone, m) => {
    const button = `.lit-button[data-tone='${tone}']`;
    const fill = m[role(button, 'background')];
    const label = m[role(button, 'color')];
    expect(contrast(label, fill), `label on ${tone}`).toBeGreaterThanOrEqual(4.5);
    expect(contrast(label, mix(fill, 0.88, m['text-1'])), `label on hovered ${tone}`).toBeGreaterThanOrEqual(4.5);
  });
});
