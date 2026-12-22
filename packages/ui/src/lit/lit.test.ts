import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { roleNames, roleVar, templateSlots, templates, typeRoles, type Role } from './contracts.js';
import { formattedLitCss } from './format.js';
import { looks } from '../theme/tokens.js';
import { flat, flatTypeMap, litLight, productNames, products, solid } from './tokens.js';
import { contrastRatio, deltaE2000, hue, parseColour, toHex } from './colour.js';

const { root: lit, type: litType, dense: pro } = products.phone;
const { root: trace, type: traceType } = products.desktop;
const limeA = products.desk.workspace ?? {};
const here = fileURLToPath(new URL('.', import.meta.url));
const require = createRequire(import.meta.url);
const css = readFileSync(join(here, 'lit.css'), 'utf8');
const themeTokens = readFileSync(join(here, '../theme/tokens.css'), 'utf8');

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

const over = (rgba: string, base: string) => {
  const m = /^rgba\((\d+), (\d+), (\d+), ([\d.]+)\)$/.exec(rgba);
  if (!m) throw new Error(`not an rgba: ${rgba}`);
  const a = Number(m[4]);
  return (
    '#' +
    [1, 3, 5]
      .map((i, k) => Math.round(Number(m[k + 1]) * a + parseInt(hex(base).slice(i, i + 2), 16) * (1 - a)))
      .map((c) => c.toString(16).padStart(2, '0'))
      .join('')
  );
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
  it('lit.css is exactly what tokens.ts generates', async () => {
    expect(css).toBe(await formattedLitCss(join(here, 'lit.css')));
  });

  it('the phone dock height grows with text size, as the dock does', () => {
    expect(lit['dock-h']).toMatch(/^\d+(\.\d+)?rem$/);
    expect(css).toContain(`--lit-dock-h: ${lit['dock-h']};`);
  });

  it.each(roleNames)('role %s has a flat and a lit value and is emitted', (r) => {
    expect(flat[r]).toBeTruthy();
    for (const p of productNames) expect(products[p].root[r], p).toBeTruthy();
    expect(css).toContain(`${roleVar(r)}:`);
  });

  it('declares every type role in both skins', () => {
    for (const t of Object.keys(typeRoles))
      for (const p of ['size', 'line', 'weight', 'tracking']) expect(css).toContain(`--lit-type-${t}-${p}:`);
  });

  it('the flat skin only points at tokens that exist today, and holds no colour of its own', () => {
    for (const [role, value] of Object.entries(flat)) {
      expect(value, role).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
      for (const m of value.matchAll(/var\((--if-[a-z0-9-]+)\)/g)) expect(themeTokens, `${role} -> ${m[1]}`).toContain(`${m[1]}:`);
    }
  });

  it('the flat type roles point at text styles that exist today', () => {
    for (const f of Object.values(flatTypeMap))
      for (const p of ['text', 'leading', 'weight']) expect(themeTokens, `--if-${p}-${f}`).toContain(`--if-${p}-${f}:`);
  });

  it('lit is not also a theme look (one switch, one generator)', () => {
    expect(Object.keys(looks)).not.toContain('lit');
  });

  it('colour roles hold one value type in every skin (image roles are named in contracts)', () => {
    const imageRoles = new Set(['field', 'sheen', 'glass-bg', 'primary-bg', 'secondary-bg', 'object-bg', 'object-spark-bg']);
    const isImage = (x: string) => /gradient\(/.test(x);
    for (const r of roleNames) {
      if (imageRoles.has(r)) continue;
      for (const [skin, m] of [['flat', flat], ...productNames.map((p) => [p, products[p].root] as const), ['light', litLight]] as const) {
        const val = (m as Record<string, string | undefined>)[r];
        if (val) expect(isImage(val), `${skin}.${r}`).toBe(false);
      }
    }
  });

  it('the light set only re-values known roles', () => {
    const known = new Set<string>(roleNames);
    for (const k of Object.keys(litLight)) expect(known.has(k), k).toBe(true);
  });

  // Catches: re-introducing a data-direction or data-accent switch or drifting root V2 Bioluminescent Solid tokens in lit.css; types and lint do not inspect generated CSS selectors.
  it('draws V2 Bioluminescent Solid on the root with no switch: no direction or accent selector is left in lit.css', () => {
    expect(css).not.toMatch(/data-direction|data-accent/);
    expect(css.toLowerCase()).toContain(`--lit-accent: ${lit.accent.toLowerCase()};`);
    expect(lit['primary-bg']).toBe('#3CE0A0');
    expect(lit['accent-fill']).toBe('#3CE0A0');
    expect(lit.accent).toBe('#EFF5F2');
  });

  it("today's medium and large radii are box radii, never the control's pill (a tall box drawn with a pill clips into an ellipse)", () => {
    for (const name of ['--if-r-md', '--if-r-lg']) {
      const role = css.match(new RegExp(`${name}: var\\(--lit-([a-z-]+)\\);`))?.[1];
      expect(role, name).toBeDefined();
      expect(parseFloat(String(lit[role as keyof typeof lit])), `${name} → --lit-${role}`).toBeLessThan(40);
    }
  });
});

describe.each(productNames)('%s: contrast at the worst point (text sits on opaque surfaces)', (product) => {
  const lit = products[product].root;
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

  it('the risk band text is high contrast and its border is visible (COBS 4.12A: prominent, never faded)', () => {
    expect(contrast(lit['legal-fg'], lit['legal-bg'])).toBeGreaterThanOrEqual(7);
    expect(contrast(lit['legal-border'], lit['legal-bg'])).toBeGreaterThanOrEqual(3);
    const L = { ...lit, ...litLight };
    expect(contrast(L['legal-fg'], L['legal-bg'])).toBeGreaterThanOrEqual(7);
    expect(contrast(L['legal-border'], L['legal-bg'])).toBeGreaterThanOrEqual(3);
  });

  it('text on the lit fill meets 4.5:1', () => {
    const m = lit;
    expect(contrast(m['on-accent'], m['accent-fill'])).toBeGreaterThanOrEqual(4.5);
    expect(contrast(m['on-accent'], m['accent-fill-2'])).toBeGreaterThanOrEqual(4.5);
  });

  it("a control's edge meets 3:1 against every solid surface it sits on (SC 1.4.11)", () => {
    const L = { ...lit, ...litLight };
    for (const s of ['solid-bg', 'solid-bg-raised', 'solid-bg-sunken', 'control-bg'] as const) {
      expect(contrast(over(lit['control-rim'], lit[s]), lit[s]), `dark rim on ${s}`).toBeGreaterThanOrEqual(3);
      expect(contrast(over(L['control-rim'], L[s]), L[s]), `light rim on ${s}`).toBeGreaterThanOrEqual(3);
    }
  });

  it('the risk band and refusals never use a brand colour, in either scheme', () => {
    const brand = new Set<string>([
      lit.accent,
      lit['accent-text'],
      lit['accent-fill'],
      lit['accent-fill-2'],
      litLight['accent-text'] ?? lit['accent-text'],
    ]);
    for (const m of [lit, { ...lit, ...litLight }]) {
      for (const r of ['legal-bg', 'legal-fg', 'legal-border', 'refusal-bg', 'refusal-fg', 'refusal-border'] as const) {
        expect(m[r], r).not.toContain('accent');
        expect(brand.has(m[r]), r).toBe(false);
      }
    }
  });

  it('the focus ring is not a lit or selected colour, and is visible, in either scheme', () => {
    for (const m of [lit, { ...lit, ...litLight }]) {
      for (const r of ['accent', 'accent-text', 'control-rim-active'] as const) expect(m.focus, r).not.toBe(m[r]);
      expect(contrast(m.focus, m['solid-bg'])).toBeGreaterThanOrEqual(3);
      expect(contrast(m.focus, m.page)).toBeGreaterThanOrEqual(3);
    }
  });
});

const lin = (c: number) => {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
const enc = (c: number) => {
  const cl = Math.max(0, Math.min(1, c));
  return Math.round((cl <= 0.0031308 ? cl * 12.92 : 1.055 * cl ** (1 / 2.4) - 0.055) * 255);
};
const simCvd = (value: string, m: readonly number[]) => {
  const [r, g, b] = parseColour(value).map(lin) as [number, number, number];
  const out = [m[0]! * r + m[1]! * g + m[2]! * b, m[3]! * r + m[4]! * g + m[5]! * b, m[6]! * r + m[7]! * g + m[8]! * b].map(enc);
  return `#${out.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
};
const machadoDeut = [0.367322, 0.860646, -0.227968, 0.280085, 0.672501, 0.047413, -0.01182, 0.04294, 0.968881];
const machadoProt = [0.152286, 1.052583, -0.204868, 0.114503, 0.786281, 0.099216, -0.003882, -0.048116, 1.051998];

describe.each(productNames)('%s: the one main action (intafaced issues 9302, 12740)', (product) => {
  const dark = products[product].root;
  const light = { ...dark, ...litLight };
  const stops = (gradient: string) => [...gradient.matchAll(/#[0-9A-F]{6}/gi)].map((m) => m[0]);

  it('the colour measures agree with known values', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 5);
    expect(contrastRatio('rgb(10, 10, 9)', '#0A0A09')).toBeCloseTo(1, 5);
    expect(toHex('rgba(255, 255, 255, 0.5)', '#000000')).toBe('#808080');
    expect(toHex('rgb(255 255 255 / 50%)')).toBe('#808080');
    expect(toHex('rgb(224, 248, 58)')).toBe('#E0F83A');
    expect(deltaE2000('#E0F83A', '#E0F83A')).toBe(0);
    expect(deltaE2000('#FAF33E', '#FFC452')).toBeCloseTo(17.5, 1);
  });

  // Catches: a new look whose gain and loss a red-green colour-blind person can't tell apart (the first desktop pair measured 9.3); types and lint can't measure colour.
  it('stands out on the dark surfaces, apart from bright retail greens, and gain reads apart from loss to a colour-blind reader', () => {
    const [onPage, onPanel] = product === 'desktop' ? [11, 10.8] : [11.8, 11.3];
    expect(contrastRatio(dark['primary-bg'], dark.page)).toBeGreaterThanOrEqual(onPage);
    expect(contrastRatio(dark['primary-bg'], dark['solid-bg'])).toBeGreaterThanOrEqual(onPanel);
    for (const competitor of ['#00C805', '#CDF44F', '#CEFF01']) {
      expect(deltaE2000(dark['primary-bg'], competitor), competitor).toBeGreaterThanOrEqual(15);
    }
    expect(deltaE2000(simCvd(dark.up, machadoDeut), simCvd(dark.down, machadoDeut)), 'Deuteranopia up vs down').toBeGreaterThanOrEqual(12);
    expect(deltaE2000(simCvd(dark.up, machadoProt), simCvd(dark.down, machadoProt)), 'Protanopia up vs down').toBeGreaterThanOrEqual(12);
  });

  it("is each product's own colour (project-state decision PR #5070), and never the colour of a gain on desktop", () => {
    if (product === 'desktop') {
      expect(dark['primary-bg']).toBe('#A8CAFF');
      expect(deltaE2000(dark['primary-bg'], dark.up)).toBeGreaterThanOrEqual(20);
      expect(deltaE2000(dark['primary-bg'], dark.down)).toBeGreaterThanOrEqual(20);
    } else {
      expect(dark['primary-bg']).toBe('#3CE0A0');
      expect(hue(dark['primary-bg'])).toBeGreaterThanOrEqual(145);
      expect(hue(dark['primary-bg'])).toBeLessThanOrEqual(170);
      for (const role of ['accent', 'accent-text', 'accent-pair'] as const) expect(dark[role], role).toBe(dark['text-1']);
    }
  });

  it('reads as another colour than the warning and the gain, in both schemes (CIEDE2000 at least 20)', () => {
    for (const m of [dark, light]) {
      expect(deltaE2000(m.accent, m['warn-text']), 'warning').toBeGreaterThanOrEqual(20);
      expect(deltaE2000(m['accent-text'], m['warn-text']), 'warning as text').toBeGreaterThanOrEqual(20);
      expect(deltaE2000(m.accent, m.up), 'gain').toBeGreaterThanOrEqual(20);
    }
  });

  it('passes AA as text on the page and every solid surface, dark and light', () => {
    for (const m of [dark, light])
      for (const s of ['page', 'solid-bg', 'solid-bg-raised', 'solid-bg-sunken'] as const)
        expect(contrastRatio(m['accent-text'], m[s]), s).toBeGreaterThanOrEqual(4.5);
    expect(dark['accent-text']).toBe(dark.accent);
  });

  it('carries its text as a fill at every stop of its gradients, and on the light primary', () => {
    for (const m of [dark, light]) {
      for (const stop of [m['accent-fill'], m['accent-fill-2'], ...stops(m['object-spark-bg'])])
        expect(contrastRatio(m['on-accent'], stop), stop).toBeGreaterThanOrEqual(4.5);
    }
    for (const stop of stops(dark['primary-bg'])) expect(contrastRatio(dark['primary-fg'], stop), stop).toBeGreaterThanOrEqual(4.5);
    for (const stop of stops(light['primary-bg'])) expect(contrastRatio(light['primary-fg'], stop), stop).toBeGreaterThanOrEqual(4.5);
  });

  it('a warning or a refusal stays readable on its badge (its own colour at 15%, as Badge draws it) over every light surface', () => {
    const tint = (fg: string, bg: string) =>
      '#' +
      [1, 3, 5]
        .map((i) => Math.round(parseInt(fg.slice(i, i + 2), 16) * 0.15 + parseInt(bg.slice(i, i + 2), 16) * 0.85))
        .map((c) => c.toString(16).padStart(2, '0'))
        .join('');
    for (const t of ['warn-text', 'error-text'] as const)
      for (const s of ['page', 'solid-bg', 'solid-bg-raised', 'solid-bg-sunken'] as const)
        expect(contrastRatio(light[t], tint(light[t], light[s])), `${t} on its tint over ${s}`).toBeGreaterThanOrEqual(4.5);
  });

  it('as a ring it stands 3:1 off the page in both schemes; the focus ring itself stays white or ink, never the spark', () => {
    expect(contrastRatio(dark.accent, dark.page)).toBeGreaterThanOrEqual(3);
    expect(contrastRatio(light['accent-text'], light.page)).toBeGreaterThanOrEqual(3);
    for (const m of [dark, light]) expect([m.accent, m['accent-text'], m['accent-fill']]).not.toContain(m.focus);
  });
});

describe('lit contracts', () => {
  it('every template has the legal slot first', () => {
    for (const t of Object.keys(templates) as (keyof typeof templates)[]) expect(templateSlots[t][0]).toBe('legal');
  });
});

describe('the founder console never reaches the lit kit', () => {
  it('no file in apps/admin imports @intafaced/ui/lit', () => {
    const admin = join(here, '../../../../apps/admin');
    const hits = walk(admin).filter(
      (f) => /\.(tsx?|css|mjs|js)$/.test(f) && /@intafaced\/ui\/lit|ui\/src\/lit/.test(readFileSync(f, 'utf8')),
    );
    expect(hits).toEqual([]);
  });
});

describe('lit fonts are self-hosted and named as the roles name them', () => {
  const fonts = readFileSync(join(here, 'fonts.css'), 'utf8');
  it('imports only pinned local packages, never a URL', () => {
    expect(fonts).not.toMatch(/https?:\/\//);
    expect([...fonts.matchAll(/@import '([^']+)'/g)].map((m) => m[1])).toEqual([
      '@fontsource-variable/geist/index.css',
      '@fontsource-variable/geist-mono/index.css',
      '@fontsource-variable/manrope/index.css',
      '@fontsource-variable/inter/index.css',
    ]);
  });
  it('the font roles lead with the families those packages declare', () => {
    expect(lit['font-ui'].startsWith("'Manrope Variable'")).toBe(true);
    expect(lit['font-figure'].startsWith("'Manrope Variable'")).toBe(true);
    expect(readFileSync(require.resolve('@fontsource-variable/manrope/index.css'), 'utf8')).toContain("font-family: 'Manrope Variable'");
    expect(lit['font-mono'].startsWith("'Geist Mono Variable'")).toBe(true);
    for (const pkg of ['geist', 'geist-mono']) {
      const css = readFileSync(require.resolve(`@fontsource-variable/${pkg}/index.css`), 'utf8');
      expect(css).toContain(pkg === 'geist' ? "font-family: 'Geist Variable'" : "font-family: 'Geist Mono Variable'");
    }
  });
  it('every Volt family draws arrows, shapes and check marks from its own symbol faces, not a system fallback', () => {
    const faces = [...fonts.matchAll(/@font-face\s*{([^}]*)}/g)].map((m) => m[1] ?? '');
    for (const family of ['Manrope Variable', 'Inter Variable', 'Geist Variable', 'Geist Mono Variable']) {
      const own = faces.filter((f) => f.includes(`font-family: '${family}'`));
      const ranges = own.map((f) => /unicode-range:\s*([^;]+);/.exec(f)?.[1] ?? '').join(',');
      for (const ch of '→↗←↔↙↘↕↻≈≤≥▲▼▾▸○●✓✕') {
        const cp = ch.codePointAt(0)!;
        const covered = ranges.split(',').some((r) => {
          const [a = '', b = a] = r.trim().replace(/^U\+/, '').split('-');
          return cp >= parseInt(a, 16) && cp <= parseInt(b, 16);
        });
        expect(covered, `${family} draws ${ch}`).toBe(true);
      }
      for (const f of own) {
        const file = /url\(\.\/(fonts\/[^)]+)\)/.exec(f)?.[1];
        expect(file && statSync(join(here, file)).size).toBeGreaterThan(0);
      }
    }
  });
});

describe('one part per role', () => {
  const mainOwned = ['RefusalBox'];

  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) return name === '__gallery__' ? [] : files(path);
      return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
    });
  const definedTwice = () => {
    const where = new Map<string, string[]>();
    for (const file of files(here)) {
      for (const m of readFileSync(file, 'utf8').matchAll(/^export (?:function|const|class) ([A-Z][A-Za-z0-9]*)\b/gm)) {
        const name = m[1]!;
        where.set(name, [...(where.get(name) ?? []), file.slice(here.length)]);
      }
    }
    return [...where].filter(([, at]) => at.length > 1);
  };

  it('no other part is defined twice in the kit: each exported name lives in one file under src/lit', () => {
    expect(definedTwice().filter(([name]) => !mainOwned.includes(name))).toEqual([]);
  });

  it("every name on the kit owner's list is still defined twice (a folded name comes off the list)", () => {
    expect(mainOwned.filter((name) => !definedTwice().some(([n]) => n === name))).toEqual([]);
  });
});

describe('the kit draws the arrows its faces lack', () => {
  it('no kit component types one outside a comment', () => {
    const typed = walk(here)
      .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
      .flatMap((f) =>
        readFileSync(f, 'utf8')
          .replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ''))
          .split('\n')
          .map((line, i) => ({ at: `${f.slice(here.length)}:${i + 1}`, code: line.replace(/\/\/.*$/, '') }))
          .filter(({ code }) => /[▲▼→←↗]/.test(code))
          .map(({ at }) => at),
      );
    expect(typed).toEqual([]);
  });
});

describe("the desktop app's material (project-state decision PR #5070)", () => {
  it('is Trace: Inter, square panes parted by lines, 32px keys, 34px rows and small type', () => {
    expect(trace['font-ui'].startsWith("'Inter Variable'")).toBe(true);
    expect(trace['font-figure']).toBe(trace['font-ui']);
    expect([trace.page, trace['solid-bg'], trace['solid-bg-raised']]).toEqual(['#0D1016', '#10141C', '#1A212C']);
    expect([trace['control-h'], trace['radius-panel'], trace['radius-control'], trace['row-h']]).toEqual(['32px', '0px', '6px', '34px']);
    expect([traceType.body.size, traceType.caption.size]).toEqual(['13px', '11px']);
  });
});

describe("the phone's material: the owner's faces and cents, on the redesign's panels", () => {
  it('sets type and figures in Manrope, cents dimmed on the line, a flat Bioluminescent Jade primary and painted panels inside one line', () => {
    expect(lit['font-figure'].startsWith("'Manrope Variable'")).toBe(true);
    expect(lit['cents-size']).toBe('0.6em');
    expect(lit['cents-shift']).toBe('0');
    expect(lit['cents-tone']).toBe('var(--lit-text-3)');
    expect(lit['glass-blur']).toBe('blur(20px) saturate(120%)');
    expect(lit.page).toBe('#050708');
    expect(lit['primary-bg']).toBe('#3CE0A0');
    expect(lit['solid-bg']).toBe('#0B0F10');
    expect(lit['solid-rim']).toBe(lit.line);
    expect(lit['solid-rim']).toBe(lit['solid-rim-dim']);
  });
  it("takes the redesign's measures: 32px keys (44px on a phone), 12px panels, 13px words, 17px titles, a 28px total", () => {
    expect([products.desk.root['control-h'], products.phone.root['control-h']]).toEqual(['32px', '44px']);
    const block = (media: string, product: string) =>
      `@media ${media} {\n  :root:where([data-look='lit'][data-product='${product}']) {\n    --lit-control-h: `;
    expect(css).toContain(`${block('(min-width: 48rem)', 'phone')}32px;`);
    expect(css).toContain(`${block('(width < 48rem)', 'desk')}44px;`);
    expect([lit['radius-panel'], lit['radius-control'], lit['pad-panel'], lit['row-h']]).toEqual(['12px', '6px', '14px', '41px']);
    expect([litType.body.size, litType.heading.size, litType.hero.size]).toEqual(['13px', '17px', '28px']);
    expect(css).toContain('--if-text-base: 13px;');
  });
  it("names the desk's own corners and type steps, in rem of the 16px root as the desk draws them: 2px and 4px corners, 21, 10.5, 11.5 and 15px type", () => {
    const shape = Object.fromEntries(Object.entries(lit));
    expect([shape['radius-mark'], shape['radius-chip']]).toEqual(['0.125rem', '4px']);
    const type = Object.fromEntries(Object.entries(litType).map(([k, t]) => [k, t.size]));
    expect(['pane', 'caption', 'readout', 'notice'].map((r) => type[r])).toEqual(['1.3125rem', '0.65625rem', '0.71875rem', '0.9375rem']);
  });
  it("draws every big figure at the figure weight (the owner's pick: Manrope 300), never a fixed bold", () => {
    const css = readFileSync(join(here, 'components/components.css'), 'utf8');
    for (const sel of ['.lt-featured-price', ".lit-stack__card[data-card='front'] [data-part='figure']"]) {
      const rule = css.slice(css.indexOf(`${sel} {`), css.indexOf('}', css.indexOf(`${sel} {`)));
      expect(rule, sel).toContain('font-weight: var(--lit-type-figure-weight);');
    }
    for (const app of ['desktop', 'phone'])
      expect(readFileSync(join(here, `../app/${app}/parts.css`), 'utf8'), app).toMatch(
        /\.app-num \{[^}]*font-weight: var\(--app-w-figure\);/,
      );
  });
  it('draws flat tiles in Pro and on a board that asks for them', () => {
    const css = readFileSync(join(here, 'lit.css'), 'utf8');
    expect(css).toMatch(/\[data-panels='tiles'\] \{[^}]*--lit-radius-panel: 6px;/i);
    expect(pro['radius-panel']).toBe('6px');
    expect(pro['solid-rim']).toMatch(/,\s*0\)$/);
  });
  // Catches: solid-surfaces or prefers-reduced-transparency falling back to translucent blurred glass; TypeScript types allow any CSS string for solid.glass-bg and solid.glass-blur.
  it('honours solid surfaces and reduced transparency by turning glass opaque with no blur', () => {
    expect(solid['glass-bg']).toBe('var(--lit-solid-bg)');
    expect(solid['glass-blur']).toBe('none');
    const solidStart = css.indexOf("[data-surfaces='solid']) {");
    expect(solidStart).toBeGreaterThan(-1);
    const solidRule = css.slice(solidStart, css.indexOf('}', solidStart));
    expect(solidRule).toContain('--lit-glass-bg: var(--lit-solid-bg);');
    expect(solidRule).toContain('--lit-glass-blur: none;');
    const mediaStart = css.indexOf('@media (prefers-contrast: more), (forced-colors: active), (prefers-reduced-transparency: reduce) {');
    expect(mediaStart).toBeGreaterThan(-1);
    const mediaRule = css.slice(mediaStart, css.indexOf('\n}', mediaStart));
    expect(mediaRule).toContain('--lit-glass-bg: var(--lit-solid-bg);');
    expect(mediaRule).toContain('--lit-glass-blur: none;');
  });
});

describe("Lime A: the app's palette, kept by the perp desk in its own scope (intafaced issues 11365, 12740)", () => {
  const m = { ...products.desk.root, ...limeA };
  const scope = (() => {
    const start = css.indexOf("[data-palette='lime-a'] {");
    expect(start, 'the Lime A scope is in lit.css').toBeGreaterThan(-1);
    return css.slice(start, css.indexOf('}', start));
  })();

  it('holds the V2 Bioluminescent Solid palette table exactly (project-state decision PR #4930)', () => {
    expect([m.page, m['solid-bg'], m['solid-bg-raised']]).toEqual(['#050708', '#0B0F10', '#111819']);
    expect([m.line, m['line-strong'], m['grid-line']]).toEqual(['#16211E', '#22322D', '#0E1614']);
    expect([m['text-1'], m['text-2'], m['text-3']]).toEqual(['#EFF5F2', '#A0B5AC', '#859D93']);
    expect([m['primary-bg'], m['accent-fill'], m.up, m['up-text']]).toEqual(['#3CE0A0', '#3CE0A0', '#3CE0A0', '#3CE0A0']);
    expect([m['primary-fg'], m['on-accent']]).toEqual(['#04110B', '#04110B']);
    expect([m.down, m['down-text'], m['warn-text']]).toEqual(['#FF4D6A', '#FF4D6A', '#F2C14E']);
    expect([m['link-1'], m['link-2'], m['link-3'], m['link-4']]).toEqual(['#3CE0A0', '#D99BFF', '#F2C14E', '#FF94B0']);
    expect([m['top-glow'], m['header-tint']]).toEqual(['#0F2A1F', '#0A1612']);
  });

  it('meets its contrast floors on panel and raised, and text on the key', () => {
    const floors: [keyof typeof m, number, number][] = [
      ['text-1', 16.5, 14.8],
      ['text-2', 8.8, 7.8],
      ['text-3', 6.3, 5.6],
      ['up-text', 11.3, 10.5],
      ['down-text', 5.9, 5.2],
    ];
    for (const [t, panel, raised] of floors) {
      expect(contrast(m[t], m['solid-bg']), `${t} on panel`).toBeGreaterThanOrEqual(panel - 0.05);
      expect(contrast(m[t], m['solid-bg-raised']), `${t} on raised`).toBeGreaterThanOrEqual(raised - 0.05);
    }
    expect(contrast(m['primary-fg'], m['primary-bg'])).toBeGreaterThanOrEqual(11.3 - 0.05);
    expect(contrast(m['on-accent'], m['accent-fill'])).toBeGreaterThanOrEqual(11.3 - 0.05);
  });

  it('keeps every text role at 4.5:1 on every solid surface it re-values', () => {
    const texts = [
      'text-1',
      'text-2',
      'text-3',
      'text-disabled',
      'accent-text',
      'up-text',
      'down-text',
      'warn-text',
      'error-text',
    ] as const;
    for (const t of texts)
      for (const s of ['solid-bg', 'solid-bg-raised', 'solid-bg-sunken', 'page'] as const)
        expect(contrast(m[t], m[s]), `${t} on ${s}`).toBeGreaterThanOrEqual(4.5);
  });

  it("re-values only known roles, on the root and inside the perp desk's scope", () => {
    const known = new Set<string>(roleNames);
    for (const k of Object.keys(limeA)) expect(known.has(k), k).toBe(true);
    expect(css).toContain(":where([data-look='lit']) [data-palette='lime-a'] {");
    for (const role of roleNames) {
      const value = limeA[role];
      if (value) expect(scope, role).toContain(`${roleVar(role)}: ${value.toLowerCase()};`);
    }
    expect(css).toMatch(/:root:where\(\[data-look='lit'\]\[data-product='desk'\]\) \{\n {2}--lit-page: #050708;/);
    for (const role of roleNames)
      if (limeA[role] && role !== 'top-glow' && role !== 'header-tint') expect(lit[role], role).toBe(limeA[role]);
  });

  it("re-declares today's names inside the scope, so a widget written on --if-* draws Lime A there", () => {
    for (const name of ['--if-bg', '--if-panel', '--if-raised', '--if-fg', '--if-fg-2', '--if-line', '--if-lime', '--color-surface'])
      expect(scope, name).toMatch(new RegExp(`\\n {2}${name}: `));
  });
});

describe("the desk's Buy and Sell labels hold 4.5:1 on their fills in every scheme (intafaced issues 12164, 12300)", () => {
  const components = readFileSync(join(here, 'components/components.css'), 'utf8');
  const role = (selector: string, prop: string) => {
    const body = new RegExp(`\\n${selector.replace(/[[\]().:]/g, '\\$&')} \\{([^}]*)\\}`).exec(components)?.[1];
    if (body === undefined) throw new Error(`no rule ${selector}`);
    const r = new RegExp(`(?:^|;|\\n)\\s*${prop}: var\\(--lit-([a-z0-9-]+)\\);`).exec(body);
    if (!r) throw new Error(`${selector} ${prop} is not one role token`);
    return r[1] as Role;
  };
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
