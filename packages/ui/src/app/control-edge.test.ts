import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { laptop, parts, roles, still, tokens } from './tokens.js';

const all = new Map([...roles, ...tokens, ...parts, ...laptop, ...still].map(([n, v]) => [n, v]));
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
const lit = read('../lit/lit.css');
const darkLit = lit.slice(lit.indexOf(":root:where([data-look='lit']) {"));
const litHex = (role: string): string => {
  const m = new RegExp(`--lit-${role}:\\s*(#[0-9a-f]{6})\\b`, 'i').exec(darkLit);
  if (!m?.[1]) throw new Error(`no dark hex for --lit-${role}`);
  return m[1];
};
const darkRgb = (name: string): number[] => {
  const v = all.get(name);
  if (v === undefined) throw new Error(`no --app-${name}`);
  const role = /^var\(--lit-([\w-]+)\)$/.exec(v);
  if (role?.[1]) {
    const h = litHex(role[1]);
    return [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  }
  const mix = /^color-mix\(in srgb, var\(--app-([\w-]+)\) ([\d.]+)%, var\(--app-([\w-]+)\)\)$/.exec(v);
  if (mix?.[1] && mix[2] && mix[3]) {
    const p = Number(mix[2]) / 100;
    const a = darkRgb(mix[1]);
    const b = darkRgb(mix[3]);
    return a.map((c, i) => c * p + (b[i] ?? 0) * (1 - p));
  }
  throw new Error(`--app-${name} is not opaque: ${v}`);
};
const lum = (c: number[]) =>
  c
    .map((x) => x / 255)
    .map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4))
    .reduce((s, x, i) => s + x * ([0.2126, 0.7152, 0.0722][i] ?? 0), 0);
const contrast = (a: number[], b: number[]) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
};
const appReadsDeep = (v: string, seen = new Set<string>()): Set<string> => {
  for (const m of v.matchAll(/var\(--app-([\w-]+)\)/g)) {
    const n = m[1] ?? '';
    if (seen.has(n)) continue;
    seen.add(n);
    appReadsDeep(all.get(n) ?? '', seen);
  }
  return seen;
};

describe('the 3:1 control edge (issue 15637)', () => {
  // Catches: the edge token dimmed below 3:1, or made see-through so the field's fill changes it.
  it('--app-control-edge is opaque and 3:1 or more on the page, a panel and raised', () => {
    const edge = darkRgb('control-edge');
    for (const ground of ['page', 'panel', 'raised']) {
      expect(contrast(edge, darkRgb(ground)), ground).toBeGreaterThanOrEqual(3);
    }
  });

  // Catches: a field, switch, tick box, outline key, picker or search field drawing its resting edge in --line or
  // --line-2 again (1.0 to 1.6:1, the sign-in email box nearly invisible).
  const css = ['parts.css', 'parts-shared.css', 'parts-money.css', 'parts-wayin.css'].map((f) => read(`./components/${f}`)).join('\n');
  const resting = [
    '.app-field__in',
    '.app-switch',
    '.app-tick',
    '.app-key--line',
    '.app-search',
    '.app-pick',
    '.app-searchrow .app-search,\n.app-filters .app-search',
    '.app-filters > .app-actsearch',
    '.app-helphead__search',
    '.app-code6__cell',
    ".app-wi [data-testid='public-auth-mfa-reset'] input",
  ];
  it.each(resting)('%s rests on --app-control-edge', (selector) => {
    const at = css.indexOf(`\n${selector} {`);
    expect(at, `${selector} is drawn`).toBeGreaterThan(-1);
    const body = css.slice(at, css.indexOf('}', at));
    const shadow = /box-shadow:\s*([^;]+);/.exec(body)?.[1] ?? '';
    expect([...appReadsDeep(shadow)]).toContain('control-edge');
  });
});
