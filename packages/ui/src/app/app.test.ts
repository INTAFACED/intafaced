import { readdirSync, readFileSync } from 'node:fs';
import { posix, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { appProductNow } from '../product.js';
import { formattedAppCss } from './format.js';
import { productNames, products, still, type Product } from './tokens.js';

const target = fileURLToPath(new URL('./app.css', import.meta.url));
const css = readFileSync(target, 'utf8');
const apps = ['desktop', 'phone'] as const;
const SHEETS = ['parts.css', 'parts-shared.css', 'parts-money.css', 'parts-wayin.css'];
/** External: The desk still borrows some of the app's parts, and draws them from the sheet of the width it stands at. */
const sheetsOf = (product: Product) => SHEETS.map((f) => read(`./${product === 'phone' ? 'phone' : 'desktop'}/${f}`)).join('\n');

const everyPart = productNames.flatMap((p) => [...products[p].parts, ...(products[p].widths ?? []).flatMap((w) => w.parts ?? [])]);

describe('the APP tokens', () => {
  // Catches: app.css edited by hand or left stale after tokens.ts changes; nothing else compares the generated file to its source.
  it('app.css is what tokens.ts generates (run pnpm exec tsx src/app/generate.ts)', async () => {
    expect(css).toBe(await formattedAppCss(target));
  });

  // Catches: a raw colour written into a token; app-values.mjs does not judge tokens.ts or app.css, and types allow any string.
  it('sets no colour of its own: every colour is a lit role or a mix of lit roles', () => {
    const literal = [...everyPart, ...still].filter(([, v]) =>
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
    const tokenRems = [...everyPart, ...still].filter(([, v]) => remIn(v)).map(([n, v]) => `${n}: ${v}`);
    expect(tokenRems).toEqual([]);
  });
});

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
const setOf = (product: Product) => {
  const { parts, frame, root } = products[product];
  const all = new Map(parts.map(([name, value]) => [name, value]));
  const litHex = (role: string): string => {
    const value = new Map(Object.entries({ ...root, ...frame })).get(role) ?? '';
    if (!/^#[0-9a-f]{6}$/i.test(value)) throw new Error(`no dark hex for --lit-${role}`);
    return value;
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
  const appReadsDeep = (v: string, seen = new Set<string>()): Set<string> => {
    for (const m of v.matchAll(/var\(--app-([\w-]+)\)/g)) {
      const n = m[1] ?? '';
      if (seen.has(n)) continue;
      seen.add(n);
      appReadsDeep(all.get(n) ?? '', seen);
    }
    return seen;
  };
  return { all, darkRgb, appReadsDeep };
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

describe.each(productNames)('%s: consumer ink', (product) => {
  const { darkRgb } = setOf(product);
  it('reserves chroma for changes in value and safety, with readable text on every solid layer', () => {
    const neutral =
      product === 'desktop' ? [] : ['key', 'page', 'panel', 'raised', 'text-1', 'text-2', 'text-3', 'line', 'line-2', 'focus'];
    for (const role of neutral) {
      const channels = darkRgb(role);
      expect(Math.max(...channels) - Math.min(...channels), role).toBeLessThanOrEqual(16);
    }
    expect(contrast(darkRgb('key'), darkRgb('on-key'))).toBeGreaterThanOrEqual(4.5);
    for (const role of ['gain', 'down', 'warn', 'text-1', 'text-2', 'text-3']) {
      for (const surface of ['page', 'panel', 'raised'])
        expect(contrast(darkRgb(role), darkRgb(surface)), role + ' on ' + surface).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe.each(productNames)('%s: the 3:1 control edge (issue 15637)', (product) => {
  const { all, darkRgb, appReadsDeep } = setOf(product);
  // Catches: the edge token dimmed below 3:1, or made see-through so the field's fill changes it.
  // Catches: the chosen chip's selection edge dimmed back under 3:1 (28% read 2.3 to 2.4 over its wash).
  it("--app-chosen-rim's selection edge is 3:1 or more over its wash on the page, a panel and raised", () => {
    const pct = Number(/var\(--app-key\) (\d+)%/.exec(all.get('chosen-rim') ?? '')?.[1]);
    const key = darkRgb('key'),
      over = (a: number[], b: number[], t: number) => a.map((v, i) => v * t + (b[i] ?? 0) * (1 - t));
    for (const ground of ['page', 'panel', 'raised']) {
      const g = darkRgb(ground);
      expect(contrast(over(key, over(key, g, 0.1), pct / 100), g), ground).toBeGreaterThanOrEqual(3);
    }
  });
  // Catches: the way-in doors back at an 8px row gap, where the waiting door's 44 tap band reached the next door's.
  it("the way-in sheet's doors stand a 24 step apart", () => {
    const at = partsCss.indexOf('\n.app-wi__doors {');
    expect(at).toBeGreaterThan(-1);
    expect(partsCss.slice(at, partsCss.indexOf('}', at))).toMatch(/gap: var\(--app-sp-5\);/);
  });
  it('--app-control-edge is opaque and 3:1 or more on the page, a panel and raised', () => {
    const edge = darkRgb('control-edge');
    for (const ground of ['page', 'panel', 'raised']) {
      expect(contrast(edge, darkRgb(ground)), ground).toBeGreaterThanOrEqual(3);
    }
  });

  const partsCss = sheetsOf(product);
  const resting = [
    '.app-field__in',
    '.app-switch',
    '.app-tick',
    '.app-key--line',
    '.app-key--grey',
    'button.app-avatar',
    ".app-seg button[aria-selected='true']",
    '.app-search',
    '.app-pick',
    '.app-searchrow .app-search,\n.app-filters .app-search',
    '.app-filters > .app-actsearch',
    '.app-helphead__search',
    '.app-code6__cell',
    ".app-wi [data-testid='public-auth-mfa-reset'] input",
    '.app-key',
    '.app-avatar',
    '.app-chips--quick .app-chip',
    ".app-seg a[aria-selected='true'],\n.app-seg a[aria-current='page'],\n.app-seg button[aria-pressed='true']",
  ];
  // Catches: a field, switch, tick box, outline key, picker or search field drawing its resting edge in --line or
  // --line-2 again (1.0 to 1.6:1, the sign-in email box nearly invisible).
  it.each(resting)('%s rests on --app-control-edge', (selector) => {
    const at = partsCss.indexOf(`\n${selector} {`);
    expect(at, `${selector} is drawn`).toBeGreaterThan(-1);
    const body = partsCss.slice(at, partsCss.indexOf('}', at));
    const shadow = /box-shadow:\s*([^;]+);/.exec(body)?.[1] ?? '';
    expect([...appReadsDeep(shadow)]).toContain('control-edge');
  });
});

const geist = {
  type: 'Geist Variable',
  mono: 'Geist Mono Variable',
  radius: '6px',
  weights: { hero: '400', title: '400', figure: '400', body: '500' },
  rim: 'color-mix(in srgb, var(--app-key) 22%, transparent)',
};
const appearance = {
  desktop: {
    type: 'Inter Variable',
    mono: 'Geist Mono Variable',
    radius: '6px',
    root: 'Inter Variable',
    weights: { hero: '560', title: '560', figure: '440', body: '530' },
    rim: 'transparent',
  },
  desk: { ...geist, root: 'Manrope Variable' },
  phone: { ...geist, root: 'Manrope Variable' },
} satisfies Record<Product, typeof geist & { root: string }>;

describe.each(productNames)('%s: shipped appearance (project-state decision PR #5070)', (product) => {
  const { all } = setOf(product);
  const partsCss = sheetsOf(product);
  // Catches: an unintended change to a product's type, action corners, price legibility or sheet backing.
  it('keeps the selected typography, corners and materials (project-state decision PR #4930)', () => {
    const { type, mono, radius, root, weights, rim } = appearance[product];
    expect(all.get('font-ui')?.startsWith(`'${type}'`)).toBe(true);
    expect(all.get('font-mono')?.startsWith(`'${mono}'`)).toBe(true);
    expect(all.get('r-action')).toBe(radius);
    expect(css).toContain(`--app-r-action: ${radius};`);
    expect(products[product].root['font-ui'].startsWith(`'${root}'`)).toBe(true);
    expect(products[product].root['glass-blur']).toBe('blur(20px) saturate(120%)');
    expect(all.get('testbar-h')).toBe('0px');
    expect(all.get('w-hero')).toBe(weights.hero);
    expect(all.get('w-title')).toBe(weights.title);
    expect(all.get('w-figure')).toBe(weights.figure);
    expect(all.get('w-body')).toBe(weights.body);
    expect(all.get('cents-tone')).toBe('currentColor');
    expect(all.get('rim-e3')).toBe(rim);
    expect(all.get('e3-depth')).toContain('inset 0 1px 0 var(--app-rim-e3)');
    const scopeStart = partsCss.indexOf("\n[data-system='app'] {");
    expect(scopeStart).toBeGreaterThan(-1);
    const scopeRule = partsCss.slice(scopeStart, partsCss.indexOf('}', scopeStart));
    expect(scopeRule).toContain('--lit-font-ui: var(--app-font-ui);');
    expect(scopeRule).toContain('--lit-glass-bg: var(--app-panel);');
    expect(scopeRule).toContain('--lit-glass-blur: none;');
    expect(scopeRule).toContain('--lit-cents-size: 1em;');
    expect(scopeRule).toContain('--lit-cents-tone: currentColor;');
    const veilRule = partsCss.slice(partsCss.indexOf('\n.app-veil {'), partsCss.indexOf('}', partsCss.indexOf('\n.app-veil {')));
    expect(veilRule).toContain('backdrop-filter: none;');
    const curRule = partsCss.slice(partsCss.indexOf('\n.app-hero__cur {'), partsCss.indexOf('}', partsCss.indexOf('\n.app-hero__cur {')));
    expect(curRule).toContain('font-size: var(--app-t-head);');
    expect(curRule).not.toContain('var(--app-cents)');
    const centsRule = partsCss.slice(
      partsCss.indexOf('\n.app-hero__cents {'),
      partsCss.indexOf('}', partsCss.indexOf('\n.app-hero__cents {')),
    );
    expect(centsRule).toContain('color: var(--app-cents-tone);');
  });

  // Catches: sheet entrance fading from opacity: 0 (revealing sharp background text), solid focus sheets losing opaque backing,
  // dialog[open] leaving background primary keys bright, APP new-wallet link dropping below 44px, or hero scroll-chips clipping pseudo hits.
  it.each(apps)(
    '%s: holds sheet entrance opacity, solid focus-sheet backing, dialog[open] primary quietening, 44px APP wallet link, and unclipped hero scroll chips',
    (app) => {
      const rawParts = read(`./${app}/parts.css`);
      const rawCollection = read(`./${app}/collection.css`);
      const rawShared = read(`./${app}/parts-shared.css`);

      const rise = rawParts.slice(
        rawParts.indexOf('@keyframes app-rise {'),
        rawParts.indexOf('}\n}', rawParts.indexOf('@keyframes app-rise {')) + 3,
      );
      const riseCentre = rawParts.slice(
        rawParts.indexOf('@keyframes app-rise-centre {'),
        rawParts.indexOf('}\n}', rawParts.indexOf('@keyframes app-rise-centre {')) + 3,
      );
      expect(rise).toContain('translateY(8px)');
      expect(rise).not.toContain('opacity');
      if (app === 'desktop') expect(riseCentre).toContain('translate(-50%, calc(-50% + 8px))');
      expect(riseCentre).not.toContain('opacity');

      expect(rawCollection).toContain(".app-canvas [data-focus-sheet='v2-solid'] .app-sheet[role='dialog']");
      expect(rawCollection).toContain('background: var(--app-glass-film), var(--app-e3);');
      expect(rawCollection).toContain('backdrop-filter: var(--app-frost);');

      expect(rawParts).toContain(':root:has(dialog[open]) .app-key--lime:not(dialog[open] .app-key--lime)');
      expect(rawShared).toContain("[data-system='app'] a[data-testid='venue-wallet-make']");
      expect(rawShared).toContain('.app-heropanel .app-chips.app-chips--scroll');
      expect(rawShared).toContain('.app-skel--still :is(.app-skel__lead, .app-skel__bar, .app-skel__end)');
    },
  );
});

describe("each app's own sheets (project-state decision PR #5070)", () => {
  const within = (folder: string) =>
    readdirSync(fileURLToPath(new URL(`./${folder}`, import.meta.url)), { recursive: true, encoding: 'utf8' })
      .filter((name) => name.endsWith('.css'))
      .map((name) => name.split(sep).join('/'));
  const line = () => {
    let asked = '';
    vi.stubGlobal('window', { matchMedia: (query: string) => ((asked = query), { matches: true }) });
    appProductNow();
    vi.unstubAllGlobals();
    return /^\(min-width: (\d+px)\)$/.exec(asked)?.[1];
  };
  const roomScope = () =>
    new RegExp(`^(?:/\\*(?:(?!\\*/)[\\s\\S])*\\*/\\s*)?@media \\(min-width: ${line()}\\) \\{\\n([\\s\\S]*)\\n\\}\\s*$`);
  const doors = ['parts', 'parts-account', 'parts-home', 'parts-money', 'parts-shared', 'parts-tools', 'parts-wayin'].map(
    (n) => `${n}.css`,
  );
  const moved = ['collection.css', 'scale.css'];
  // Catches: a shared sheet leaking into both products, or a private sheet that is never loaded.
  // The public entry points stay paired. Follow each product's own imports from there.
  it('keeps all product styles reachable from their own entry points', () => {
    expect(within('components').sort()).toEqual([...doors].sort());
    for (const app of apps) {
      const files = within(app);
      const reached = new Set(doors);
      for (const name of reached) {
        const source = read(`./${app}/${name}`).replace(/\/\*[\s\S]*?\*\//g, '');
        for (const [, specifier = ''] of source.matchAll(/@import\s*(?:url\(\s*)?['"]?([^'")\s;]+)/gi)) {
          expect(posix.isAbsolute(specifier)).toBe(false);
          const path = posix.join(posix.dirname(name), specifier);
          expect(files, `${app}/${name} imports ${specifier}`).toContain(path);
          reached.add(path);
        }
      }
      expect([...reached]).toEqual(expect.arrayContaining(moved));
      const rooms = files.filter((name) => app === 'desktop' && name.startsWith('rooms/'));
      for (const name of rooms) expect(read(`./${app}/${name}`), `${name} draws only from the desktop line up`).toMatch(roomScope());
      expect(files.filter((name) => !rooms.includes(name)).sort()).toEqual([...reached].sort());
    }
  });
  // Catches: a sheet drawn by both apps again, so a desktop change moves the phone, or loaded at another width than the app
  // that draws with it; nothing else reads the pair, and types don't reach CSS.
  it.each(doors)('%s loads the desktop app its own copy and the phone app its own, at the line where the app changes', (name) => {
    expect(read(`./components/${name}`)).toBe(
      `@import '../desktop/${name}' (width >= ${line()});\n@import '../phone/${name}' (width < ${line()});\n`,
    );
  });
  // Catches: one app's copy choosing between the two apps again by width, which is how they were tied together.
  it.each(apps.flatMap((app) => within(app).map((name) => `${app}/${name}`)))('%s never asks which app it is in', (name) => {
    const source = read(`./${name}`);
    const drawn = name.startsWith('desktop/rooms/') ? (roomScope().exec(source)?.[1] ?? source) : source;
    const asks = [...drawn.matchAll(/@media[^{]*/g)].map(([query]) => query).filter((query) => /\b(?:1024|1023(?:\.\d+)?)px/.test(query));
    expect(asks).toEqual([]);
  });
});
