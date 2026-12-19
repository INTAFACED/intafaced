import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { popupSurface } from '../components/cn.js';
import * as legacyFacade from '../tokens.js';
import * as themeFacade from '../theme/tokens.js';
import * as litFacade from '../lit/tokens.js';
import * as appFacade from '../app/tokens.js';
import * as canonical from './index.js';

const here = fileURLToPath(new URL('.', import.meta.url));
const appCss = readFileSync(join(here, '../app/app.css'), 'utf8');
const partsCss = readFileSync(join(here, '../app/components/parts.css'), 'utf8');
const partsSharedCss = readFileSync(join(here, '../app/components/parts-shared.css'), 'utf8');
const partsMoneyCss = readFileSync(join(here, '../app/components/parts-money.css'), 'utf8');
const partsHomeCss = readFileSync(join(here, '../app/components/parts-home.css'), 'utf8');
const partsWayinCss = readFileSync(join(here, '../app/components/parts-wayin.css'), 'utf8');
const partsAccountCss = readFileSync(join(here, '../app/components/parts-account.css'), 'utf8');
const partsToolsCss = readFileSync(join(here, '../app/components/parts-tools.css'), 'utf8');

const parseHex = (h: string): readonly [number, number, number] => {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(h.trim());
  if (!m) throw new Error(`expected 6-digit hex, got ${h}`);
  return [parseInt(m[1]!, 16), parseInt(m[2]!, 16), parseInt(m[3]!, 16)];
};

const srgbLum = ([r, g, b]: readonly [number, number, number]) => {
  const lin = (c: number) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
};

const contrastRatio = (a: readonly [number, number, number], b: readonly [number, number, number]) => {
  const la = srgbLum(a);
  const lb = srgbLum(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
};

const mixRgb = (
  a: readonly [number, number, number],
  pct: number,
  b: readonly [number, number, number],
): readonly [number, number, number] => {
  const t = pct / 100;
  return [a[0] * t + b[0] * (1 - t), a[1] * t + b[1] * (1 - t), a[2] * t + b[2] * (1 - t)];
};

describe('canonical 4->1 token compiler and design-system audit invariants (project-state decision PR #4930, project-state decision PR #4936)', () => {
  // Catches: legacy token entry points drifting from the single canonical compiler in packages/ui/src/tokens/.
  it('compiles all four token sources from packages/ui/src/tokens/ with shared canonical object references (project-state decision PR #4930, project-state decision PR #4936)', () => {
    expect(existsSync(join(here, 'palette.ts'))).toBe(true);
    expect(existsSync(join(here, 'compile.ts'))).toBe(true);
    expect(existsSync(join(here, 'generate.ts'))).toBe(true);

    expect(canonical.V2_PALETTE).toMatchObject({
      page: '#050708',
      panel: '#0B0F10',
      raised: '#111819',
      line: '#16211E',
      line2: '#22322D',
      grid: '#0E1614',
      text1: '#EFF5F2',
      text2: '#A0B5AC',
      text3: '#859D93',
      key: '#3CE0A0',
      onKey: '#04110B',
      down: '#FF4D6A',
      warn: '#F2C14E',
      link2: '#D99BFF',
      link4: '#FF94B0',
      topGlow: '#0F2A1F',
      headerTint: '#0A1612',
    });
    const inApp = (product: canonical.Product) => new Map(canonical.products[product].parts.map(([name, value]) => [name, value]));
    for (const product of canonical.productNames) {
      expect(inApp(product).get('font-ui')?.startsWith("'Geist Variable'"), product).toBe(true);
      expect(inApp(product).get('font-mono')?.startsWith("'Geist Mono Variable'"), product).toBe(true);
      expect(inApp(product).get('r-action'), product).toBe('6px');
      expect(inApp(product).get('cents-tone'), product).toBe('currentColor');
    }
    for (const product of ['phone', 'desktop'] as const) {
      expect(canonical.products[product].root['font-ui'].startsWith("'Manrope Variable'"), product).toBe(true);
      expect(canonical.products[product].root['glass-blur'], product).toBe('blur(20px) saturate(120%)');
    }

    expect(legacyFacade.color).toBe(canonical.color);
    expect(legacyFacade.CSS_VARS).toBe(canonical.CSS_VARS);
    expect(themeFacade.colors).toBe(canonical.colors);
    expect(themeFacade.renderTokensCss).toBe(canonical.renderTokensCss);
    expect(litFacade.products).toBe(canonical.products);
    expect(litFacade.renderLitCss).toBe(canonical.renderLitCss);
    expect(appFacade.products).toBe(canonical.products);
    expect(appFacade.renderAppCss).toBe(canonical.renderAppCss);
  });

  // Catches: WCAG 1.4.11 resting control border token missing or falling below 3.0:1 against #0B0F10 panel or #111819 raised.
  it('defines --app-ctl-edge meeting >= 3.0:1 WCAG 1.4.11 contrast on #0B0F10 panel and #111819 raised (project-state decision PR #4930, project-state decision PR #4936)', () => {
    const roleMap = new Map(canonical.products.desktop.parts.map(([name, value]) => [name, value]));
    expect(roleMap.has('ctl-edge')).toBe(true);
    expect(appCss).toContain('--app-ctl-edge:');
    expect(appCss).toContain('--app-r-action: 6px;');
    expect(roleMap.get('r-action')).toBe('6px');

    const raw = roleMap.get('ctl-edge') === 'var(--app-control-edge)' ? roleMap.get('control-edge') : roleMap.get('ctl-edge');
    const mixMatch = /^color-mix\(in srgb, var\(--app-text-1\) ([\d.]+)%, var\(--app-page\)\)$/.exec(raw ?? '');
    expect(mixMatch).not.toBeNull();
    const edgeRgb = mixRgb(parseHex(canonical.V2_PALETTE.text1), Number(mixMatch![1]), parseHex(canonical.V2_PALETTE.page));
    expect(contrastRatio(edgeRgb, parseHex(canonical.V2_PALETTE.panel))).toBeGreaterThanOrEqual(3);
    expect(contrastRatio(edgeRgb, parseHex(canonical.V2_PALETTE.raised))).toBeGreaterThanOrEqual(3);
  });

  // Catches: popupSurface forcing Tailwind font-ui (--if-font-ui / Manrope) onto popups mounted in consumer APP rooms.
  it('lets popupSurface inherit the active APP Geist font instead of leaking Manrope via font-ui (project-state decision PR #4936)', () => {
    expect(popupSurface.split(/\s+/)).not.toContain('font-ui');
    expect(popupSurface).toContain('font-[inherit]');
  });

  // Catches: real coin SVGs sitting on a grey plate behind them, or fallback circle missing on .app-coin--none.
  it('scopes the .app-coin fallback circle plate and text-2 letter tone onto .app-coin--none only (project-state decision PR #4936)', () => {
    const baseStart = partsSharedCss.indexOf('\n.app-coin {');
    expect(baseStart).toBeGreaterThan(-1);
    const baseBody = partsSharedCss.slice(baseStart, partsSharedCss.indexOf('}', baseStart));
    expect(baseBody).not.toContain('background: var(--app-e2)');
    expect(partsSharedCss).toMatch(/\.app-coin--none[\s\S]*?background:\s*var\(--app-e2\)/);
    expect(partsSharedCss).toMatch(/\.app-coin--none[\s\S]*?color:\s*var\(--app-text-2\)/);
  });

  // Catches: duplicate laptop emerald-key grey-out rules across parts.css and parts-shared.css.
  it('enforces the laptop emerald-key grey-out rule in one global place in parts.css (project-state decision PR #4936)', () => {
    expect(partsCss).toContain(':is(.app-main, .app-scope) .app-key--lime:not(.app-sheet .app-key--lime)');
    expect(partsSharedCss).not.toContain('.app-scope .app-key--lime:not(.app-sheet .app-key--lime)');
  });

  // Catches: cross-file duplicate bare selectors (.app-keys, .app-inline, .app-subhead) colliding across parts-*.css.
  it('declares each of .app-keys, .app-inline, and .app-subhead as a bare selector in at most one parts stylesheet (project-state decision PR #4936)', () => {
    const sheets: readonly [string, string][] = [
      ['parts.css', partsCss],
      ['parts-shared.css', partsSharedCss],
      ['parts-money.css', partsMoneyCss],
      ['parts-home.css', partsHomeCss],
      ['parts-wayin.css', partsWayinCss],
      ['parts-account.css', partsAccountCss],
      ['parts-tools.css', partsToolsCss],
    ];
    for (const sel of ['.app-keys', '.app-inline', '.app-subhead']) {
      const owners = sheets
        .filter(([, css]) => new RegExp(`(?:^|\\n)\\s*${sel.replace('.', '\\.')}\\s*\\{`).test(css.replace(/\/\*[\s\S]*?\*\//g, '')))
        .map(([name]) => name);
      expect(owners.length, `${sel} bare owners: ${owners.join(', ')}`).toBeLessThanOrEqual(1);
    }
  });
});
