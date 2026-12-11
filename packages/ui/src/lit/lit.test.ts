import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { roleNames, roleVar, type Role } from './contracts.js';
import { limeA, lit, litLight, litType, pro } from './tokens.js';
import { hue } from './colour.js';

const here = fileURLToPath(new URL('.', import.meta.url));
const require = createRequire(import.meta.url);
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

  it('the phone dock height grows with text size, as the dock does', () => {
    expect(lit['dock-h']).toMatch(/^\d+(\.\d+)?rem$/);
    expect(css).toContain(`--lit-dock-h: ${lit['dock-h']};`);
  });







  it('the light set only re-values known roles', () => {
    const known = new Set<string>(roleNames);
    for (const k of Object.keys(litLight)) expect(known.has(k), k).toBe(true);
  });

  it('draws Lime A on the root with no switch: no direction or accent selector is left in lit.css', () => {
    expect(css).not.toMatch(/data-direction|data-accent/);
    expect(css.toLowerCase()).toContain(`--lit-accent: ${lit.accent.toLowerCase()};`);
    expect(lit['primary-bg']).toBe('#A6D94E');
    expect(lit['accent-fill']).toBe('#A6D94E');
    expect(lit.accent).toBe('#EDF0F7');
  });

  it("today's medium and large radii are box radii, never the control's pill (a tall box drawn with a pill clips into an ellipse)", () => {
    for (const name of ['--if-r-md', '--if-r-lg']) {
      const role = css.match(new RegExp(`${name}: var\\(--lit-([a-z-]+)\\);`))?.[1];
      expect(role, name).toBeDefined();
      expect(parseFloat(String(lit[role as keyof typeof lit])), `${name} → --lit-${role}`).toBeLessThan(40);
    }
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




  it('text on the lit fill meets 4.5:1', () => {
    const m = lit;
    expect(contrast(m['on-accent'], m['accent-fill'])).toBeGreaterThanOrEqual(4.5);
    expect(contrast(m['on-accent'], m['accent-fill-2'])).toBeGreaterThanOrEqual(4.5);
  });



  it('the focus ring is not a lit or selected colour, and is visible, in either scheme', () => {
    for (const m of [lit, { ...lit, ...litLight }]) {
      for (const r of ['accent', 'accent-text', 'control-rim-active'] as const) expect(m.focus, r).not.toBe(m[r]);
      expect(contrast(m.focus, m['solid-bg'])).toBeGreaterThanOrEqual(3);
      expect(contrast(m.focus, m.page)).toBeGreaterThanOrEqual(3);
    }
  });
});

describe('the one lime key (intafaced issues 9302, 12740)', () => {
  const dark = lit;
  const light = { ...lit, ...litLight };
  const stops = (gradient: string) => [...gradient.matchAll(/#[0-9A-F]{6}/gi)].map((m) => m[0]);


  it('is lime, not lemon: its hue sits on the green side of yellow, as the owner picked it', () => {
    expect(hue(dark['primary-bg'])).toBeGreaterThanOrEqual(64);
    expect(hue(dark['primary-bg'])).toBeLessThanOrEqual(90);
    expect(hue('#FAF33E')).toBeLessThan(64);
  });

  it('keeps lime on the one main action: in dark, a link, a current step, a checked box and a chart line are ink', () => {
    for (const role of ['accent', 'accent-text', 'accent-pair'] as const) expect(dark[role], role).toBe(dark['text-1']);
    expect(dark['primary-bg']).toBe('#A6D94E');
  });





});



describe('lit fonts are self-hosted and named as the roles name them', () => {
  const fonts = readFileSync(join(here, 'fonts.css'), 'utf8');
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
      for (const ch of '→↗←↔↙↘↕↻▲▼▾▸○●✓✕') {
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

describe("the look's material: the owner's faces and cents, on the desk redesign's panels", () => {
  it('sets type and figures in Manrope, cents dimmed on the line, a flat lime primary and painted panels inside one line', () => {
    expect(lit['font-figure'].startsWith("'Manrope Variable'")).toBe(true);
    expect(lit['cents-size']).toBe('0.6em');
    expect(lit['cents-shift']).toBe('0');
    expect(lit['cents-tone']).toBe('var(--lit-text-3)');
    expect(lit.page).toBe('#07080C');
    expect(lit['primary-bg']).toBe('#A6D94E');
    expect(lit['solid-bg']).toBe('#0F1117');
    expect(lit['solid-rim']).toBe(lit.line);
    expect(lit['solid-rim']).toBe(lit['solid-rim-dim']);
  });
  it("takes the redesign's measures: 32px keys (44px on a phone), 12px panels, 13px words, 17px titles, a 28px total", () => {
    expect(lit['control-h']).toBe('44px');
    expect(css).toMatch(/@media \(min-width: 48rem\) \{\n {2}:root:where\(\[data-look='lit'\]\) \{\n {4}--lit-control-h: 32px;/);
    expect([lit['radius-panel'], lit['radius-control'], lit['pad-panel'], lit['row-h']]).toEqual(['12px', '6px', '14px', '41px']);
    expect([litType.body.size, litType.heading.size, litType.hero.size]).toEqual(['13px', '17px', '28px']);
    expect(css).toContain('--if-text-base: 13px;');
  });
  it("names the desk's own corners and type steps, in rem as the desk draws them: 2px and 4px corners, 21, 10.5, 11.5 and 15px type", () => {
    const shape = Object.fromEntries(Object.entries(lit));
    expect([shape['radius-mark'], shape['radius-chip']]).toEqual(['0.142857143rem', '4px']);
    const type = Object.fromEntries(Object.entries(litType).map(([k, t]) => [k, t.size]));
    expect(['pane', 'caption', 'readout', 'notice'].map((r) => type[r])).toEqual(['1.5rem', '0.75rem', '0.821428571rem', '1.071428571rem']);
  });
  it('draws flat tiles in Pro and on a board that asks for them', () => {
    const css = readFileSync(join(here, 'lit.css'), 'utf8');
    expect(css).toMatch(/\[data-panels='tiles'\] \{\n {2}--lit-radius-panel: 6px;/i);
    expect(pro['radius-panel']).toBe('6px');
    expect(pro['solid-rim']).toMatch(/,\s*0\)$/);
  });
});

describe("Lime A: the app's palette, kept by the perp desk in its own scope (intafaced issues 11365, 12740)", () => {
  const m = { ...lit, ...limeA };
  const scope = (() => {
    const start = css.indexOf("[data-palette='lime-a'] {");
    expect(start, 'the Lime A scope is in lit.css').toBeGreaterThan(-1);
    return css.slice(start, css.indexOf('}', start));
  })();

  it("holds the owner's palette table exactly", () => {
    expect([m.page, m['solid-bg'], m['solid-bg-raised']]).toEqual(['#07080C', '#0F1117', '#1A1D26']);
    expect([m.line, m['line-strong'], m['grid-line']]).toEqual(['#232734', '#323848', '#171A22']);
    expect([m['text-1'], m['text-2'], m['text-3']]).toEqual(['#EDF0F7', '#AAB1C2', '#8D95A8']);
    expect([m['primary-bg'], m['accent-fill'], m.up, m['up-text']]).toEqual(['#A6D94E', '#A6D94E', '#A6D94E', '#A6D94E']);
    expect([m['primary-fg'], m['on-accent']]).toEqual(['#0E1206', '#0E1206']);
    expect([m.down, m['down-text'], m['warn-text']]).toEqual(['#FF4D6A', '#FF4D6A', '#F2C14E']);
    expect([m['link-1'], m['link-2'], m['link-3'], m['link-4']]).toEqual(['#A6D94E', '#D99BFF', '#F2C14E', '#FF94B0']);
    expect([m['top-glow'], m['header-tint']]).toEqual(['#1C2410', '#171B10']);
  });

  it('meets its contrast floors on panel and raised, and text on the key', () => {
    const floors: [keyof typeof m, number, number][] = [
      ['text-1', 16.5, 14.8],
      ['text-2', 8.8, 7.8],
      ['text-3', 6.3, 5.6],
      ['up-text', 11.4, 10.1],
      ['down-text', 5.9, 5.2],
    ];
    for (const [t, panel, raised] of floors) {
      expect(contrast(m[t], m['solid-bg']), `${t} on panel`).toBeGreaterThanOrEqual(panel - 0.05);
      expect(contrast(m[t], m['solid-bg-raised']), `${t} on raised`).toBeGreaterThanOrEqual(raised - 0.05);
    }
    expect(contrast(m['primary-fg'], m['primary-bg'])).toBeGreaterThanOrEqual(11.4 - 0.05);
    expect(contrast(m['on-accent'], m['accent-fill'])).toBeGreaterThanOrEqual(11.4 - 0.05);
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
    expect(css).toMatch(/:root:where\(\[data-look='lit'\]\) \{\n {2}--lit-page: #07080c;/);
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
