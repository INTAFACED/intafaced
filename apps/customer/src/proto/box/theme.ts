import { useSyncExternalStore } from 'react';
import { isRecord } from '@intafaced/contracts/guards';
import { TRIAL } from './trial';
import source from '@intafaced/ui/theme/box.json';

const SCHEMA = 'intafaced.theme/1';
const SLOTS = [
  'background',
  'backgroundSecondary',
  'text',
  'selection',
  'loader',
  'red',
  'orange',
  'yellow',
  'green',
  'blue',
  'purple',
  'magenta',
] as const;
export const HUES = ['red', 'orange', 'yellow', 'green', 'blue', 'purple', 'magenta'] as const;
export type Slot = (typeof SLOTS)[number];
export type Appearance = 'dark' | 'light';
export type Scheme = 'green-up' | 'red-up' | 'colorblind';
type Pair = { up: string; down: string };
export type Theme = {
  schema: typeof SCHEMA;
  name: string;
  appearance: Appearance;
  color: Record<Slot, string>;
  derived: (typeof source.builtIn)[0]['derived'];
  semantic: Pair & { colorblind: Pair };
  font: { family: string; features: string[]; numbers: string };
  scale: string;
  box: { glass: string };
  desk?: Record<string, unknown>;
};
export type Installed = Theme & { id: string; builtIn?: true };
type Draft = { now: Installed; first: Installed };
export type Look = {
  themes: Installed[];
  drafts: Draft[];
  dark: string;
  light: string;
  appearance: 'system' | Appearance;
  scheme: Scheme;
};

type Rgb = readonly [number, number, number];
type Glass = { from: string; toward: string; by: number; strength: number };
const GLASS: Record<Appearance, Record<'window' | 'menu' | 'bar', Glass>> = source.glass;
export const BUILT_IN: readonly Installed[] = source.builtIn.map((t) => {
  const appearance = t.appearance === 'dark' ? 'dark' : 'light';
  return { ...t, schema: SCHEMA, appearance, id: appearance, builtIn: true };
});

const each = (f: (i: 0 | 1 | 2) => number): Rgb => [f(0), f(1), f(2)];
const rgbOf = (hex: string): Rgb => each((i) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16));
const hexOf = (c: Rgb) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
const mix = (a: Rgb, b: Rgb, share: number): Rgb => each((i) => a[i] + (b[i] - a[i]) * share);

function luminance(c: Rgb) {
  const [r, g, b] = each((i) => (c[i] / 255 <= 0.04045 ? c[i] / 255 / 12.92 : ((c[i] / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrastOf(a: Rgb, b: Rgb) {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
export const contrast = (a: string, b: string) => contrastOf(rgbOf(a), rgbOf(b));

function hslOf(c: Rgb): [number, number, number] {
  const [r, g, b] = each((i) => c[i] / 255);
  const hi = Math.max(r, g, b);
  const lo = Math.min(r, g, b);
  const l = (hi + lo) / 2;
  const d = hi - lo;
  if (d === 0) return [0, 0, l];
  const h = hi === r ? ((g - b) / d + 6) % 6 : hi === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h, d / (1 - Math.abs(2 * l - 1)), l];
}
function ofHsl(h: number, s: number, l: number): Rgb {
  const a = s * Math.min(l, 1 - l);
  return each((i) => {
    const k = ([0, 8, 4][i]! + h * 2) % 12;
    return 255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
  });
}

const BLACK: Rgb = [0, 0, 0];
const WHITE: Rgb = [255, 255, 255];
function lifted(color: Rgb, grounds: readonly Rgb[], least: number): string {
  const weakest = (c: Rgb) => Math.min(...grounds.map((ground) => contrastOf(c, ground)));
  if (weakest(color) >= least) return hexOf(color);
  const [h, s, l] = hslOf(color);
  let weak = l;
  let strong = weakest(WHITE) > weakest(BLACK) ? 1 : 0;
  for (let i = 0; i < 20; i += 1) {
    const half = (weak + strong) / 2;
    if (weakest(ofHsl(h, s, half)) >= least) strong = half;
    else weak = half;
  }
  return hexOf(ofHsl(h, s, strong));
}

export type Hsl = { h: number; s: number; l: number };
export function hslFrom(hex: string): Hsl {
  const [h, s, l] = hslOf(rgbOf(hex));
  return { h: h * 60, s: s * 100, l: l * 100 };
}
export const hexFrom = ({ h, s, l }: Hsl) => hexOf(ofHsl((((h % 360) + 360) % 360) / 60, s / 100, l / 100));
export type Span = readonly [number, number];
const spanOf = (pair: readonly number[]): Span => [pair[0] ?? 0, pair[1] ?? 360];
export const HUE_SPANS: Partial<Record<Slot, Span>> = Object.fromEntries(HUES.map((h) => [h, spanOf(source.hues[h])]));
export const hueWithin = (h: number, [from, to]: Span) => {
  const near = h > to && h - 360 >= from ? h - 360 : h;
  return Math.min(to, Math.max(from, near));
};

const TAG = { dark: { tint: 0.26, least: 3.56 }, light: { tint: 0.2, least: 3.32 } } as const;
export function readableOnTag(hex: string, { color: { background, backgroundSecondary }, appearance }: Theme): string {
  const { tint, least } = TAG[appearance];
  const grounds = [background, backgroundSecondary].map((c) => mix(rgbOf(c), rgbOf(hex), tint));
  return lifted(rgbOf(hex), grounds, least);
}

const HINT = 0.4;
const DROP = { dark: [0.7, 0.38], light: [0.3, 0.3] } as const;
const GLASS_LEAST = 4.5;
const WARN_LEAST = 3.1;
const GREY: Rgb = [128, 128, 128];
const layersOf = (t: Theme) => {
  const start = rgbOf(t.color.background);
  const end = rgbOf(t.color.backgroundSecondary);
  const layer = (g: Glass, background: Rgb) => ({
    color: mix(g.from === 'background' ? background : rgbOf(t.color[g.from as Slot]), rgbOf(g.toward), g.by),
    strength: g.strength,
  });
  const { window, menu, bar } = GLASS[t.appearance];
  return { window: layer(window, start), windowEnd: layer(window, end), menu: layer(menu, mix(start, end, 0.5)), bar: layer(bar, end) };
};
export function glassOver(t: Theme, behind: string) {
  const { window, menu, bar } = layersOf(t);
  const plain = mix(rgbOf(behind), window.color, window.strength);
  return {
    plain: hexOf(plain),
    selected: hexOf(mix(plain, rgbOf(t.color.selection), 0.1)),
    menu: hexOf(mix(plain, menu.color, menu.strength)),
    bar: hexOf(mix(plain, bar.color, bar.strength)),
  };
}

const READS_LEAST = 4.5;
// The dark greys keep their measured strength unless they read too faintly on the glass over a middle grey page.
function greysOf(t: Theme) {
  const { window, windowEnd, menu, bar } = layersOf(t);
  const plates = [window, windowEnd].map((l) => mix(GREY, l.color, l.strength));
  const over = (l: { color: Rgb; strength: number }) => plates.map((p) => mix(p, l.color, l.strength));
  const lit = (grounds: readonly Rgb[], share: number, by = rgbOf(t.color.selection)) => grounds.map((g) => mix(g, by, share));
  const text = rgbOf(lifted(rgbOf(t.color.text), plates, GLASS_LEAST));
  const reads = (from: number, grounds: readonly Rgb[]) => {
    if (t.appearance === 'light') return from;
    let percent = Math.round(from * 100);
    while (percent < 100 && grounds.some((g) => contrastOf(mix(g, text, percent / 100), g) < READS_LEAST)) percent += 1;
    return percent / 100;
  };
  const { textSecondary: quiet, rowSelected, rowHover } = t.derived;
  return {
    hint: reads(HINT, plates),
    'hint-menu': reads(HINT, over(menu)),
    'hint-field': reads(HINT, lit(plates, rowHover, rgbOf(source.fill))),
    quiet: reads(quiet, plates),
    'quiet-on': reads(quiet, lit(plates, rowSelected)),
    'quiet-menu': reads(quiet, over(menu)),
    'quiet-menu-on': reads(quiet, lit(over(menu), rowSelected)),
    'quiet-bar': reads(quiet, over(bar)),
    'quiet-bar-on': reads(quiet, lit(over(bar), rowHover)),
  };
}

export function upDownOf(t: Theme, scheme: Scheme): Pair {
  if (scheme === 'colorblind') return t.semantic.colorblind;
  return scheme === 'red-up' ? { up: t.semantic.down, down: t.semantic.up } : { up: t.semantic.up, down: t.semantic.down };
}

export function styleOf(t: Theme, scheme: Scheme): Record<`--${string}`, string> {
  const { window, windowEnd, menu, bar } = layersOf(t);
  const plates = [window, windowEnd].map((l) => mix(GREY, l.color, l.strength));
  const share = (n: number) => `${n * 100}%`;
  const paint = (l: { color: Rgb; strength: number }) => `color-mix(in srgb, ${hexOf(l.color)} ${l.strength * 100}%, transparent)`;
  const { up, down } = upDownOf(t, scheme);
  const onGlass = (hex: string) => lifted(rgbOf(hex), plates, GLASS_LEAST);
  const [top, foot] = [paint(window), paint(windowEnd)];
  return {
    '--bx-scheme': t.appearance,
    '--bx-background': t.color.background,
    '--bx-background-2': t.color.backgroundSecondary,
    '--bx-text': onGlass(t.color.text),
    '--bx-selection': t.color.selection,
    '--bx-loader': t.color.loader,
    ...Object.fromEntries(
      HUES.flatMap((h) => [
        [`--bx-${h}`, t.color[h]],
        [`--bx-${h}-text`, readableOnTag(t.color[h], t)],
      ]),
    ),
    '--bx-up': onGlass(up),
    '--bx-down': onGlass(down),
    '--bx-warn': lifted(rgbOf(readableOnTag(t.color.yellow, t)), plates, WARN_LEAST),
    '--bx-shade': source.shade,
    '--bx-shine': source.fill,
    '--bx-fill': `color-mix(in srgb, ${source.fill} ${share(t.derived.rowHover)}, transparent)`,
    '--bx-plate': hexOf(mix(plates[0]!, plates[1]!, 0.5)),
    '--bx-glass': top === foot ? top : `linear-gradient(${top}, ${foot})`,
    ...Object.fromEntries(Object.entries(greysOf(t)).map(([name, n]) => [`--bx-share-${name}`, share(n)])),
    '--bx-share-drop': share(DROP[t.appearance][0]),
    '--bx-share-drop-near': share(DROP[t.appearance][1]),
    '--bx-share-wash': share(t.derived.rowSelected),
    '--bx-share-hover': share(t.derived.rowHover),
    '--bx-share-hair': share(t.derived.separator),
    '--bx-share-edge': share(t.derived.border),
    '--bx-share-edge-on': share(t.derived.borderFocused),
    '--bx-glass-menu': paint(menu),
    '--bx-glass-bar': paint(bar),
  };
}

const HEX = /^#[0-9a-f]{6}$/i;
export const isHex = (v: unknown): v is string => typeof v === 'string' && HEX.test(v);
export const NAME_MAX = 40;
const fieldsOf = (v: unknown): Record<string, unknown> => (isRecord(v) ? v : {});
const LINK = 'box-theme=';
const TEXT_MAX = 20_000;

function readTheme(raw: unknown): Theme | null {
  const v = fieldsOf(raw);
  const name = typeof v.name === 'string' ? v.name.trim().slice(0, NAME_MAX) : '';
  const base = BUILT_IN.find((t) => t.appearance === v.appearance);
  if (v.schema !== SCHEMA || !name || !base) return null;
  const color = fieldsOf(v.color);
  const background = color.background;
  const filled = { backgroundSecondary: background, ...color };
  if (!SLOTS.every((s) => isHex(filled[s as keyof typeof filled]))) return null;
  const semantic = fieldsOf(v.semantic);
  const blind = fieldsOf(semantic.colorblind);
  const own = (x: unknown, other: string) => (isHex(x) ? x.toLowerCase() : other);
  const desk = fieldsOf(v.desk);
  return {
    schema: SCHEMA,
    name,
    appearance: base.appearance,
    color: Object.fromEntries(SLOTS.map((s) => [s, String(filled[s as keyof typeof filled]).toLowerCase()])) as Theme['color'],
    semantic: {
      up: own(semantic.up, String(color.green).toLowerCase()),
      down: own(semantic.down, String(color.red).toLowerCase()),
      colorblind: { up: own(blind.up, base.semantic.colorblind.up), down: own(blind.down, base.semantic.colorblind.down) },
    },
    derived: base.derived,
    font: base.font,
    scale: base.scale,
    box: base.box,
    ...(Object.keys(desk).length ? { desk } : {}),
  };
}

const bytesToText = (bytes: Uint8Array) => btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(''));
const encode = (text: string) => bytesToText(new TextEncoder().encode(text)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const decode = (code: string) =>
  new TextDecoder().decode(Uint8Array.from(atob(code.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)));

export function jsonOf(t: Theme): string {
  const { schema, name, appearance, color, derived, semantic, font, scale, box, desk } = t;
  return JSON.stringify({ schema, name, appearance, color, derived, semantic, font, scale, box, ...(desk ? { desk } : {}) }, null, 2);
}
export const linkOf = (t: Theme, origin: string) => `${origin}/home#${LINK}${encode(JSON.stringify(JSON.parse(jsonOf(t))))}`;
export function parseTheme(text: string): Theme | null {
  const typed = text.trim();
  if (!typed || typed.length > TEXT_MAX) return null;
  try {
    const at = typed.indexOf(LINK);
    return readTheme(JSON.parse(at < 0 ? typed : decode(typed.slice(at + LINK.length).split('&')[0]!)));
  } catch {
    return null;
  }
}

const KEY = 'intafaced.trial.theme.v1';
const FIRST: Look = { themes: [], drafts: [], dark: 'dark', light: 'light', appearance: 'system', scheme: 'green-up' };
const allOf = (l: Look): readonly Installed[] => [...BUILT_IN, ...l.themes];
const draftOf = (l: Look, id: string) => l.drafts.find((d) => d.now.id === id);
const isKept = (l: Look, id: string) => allOf(l).some((t) => t.id === id);
export const isChanged = (l: Look, id: string) => {
  const draft = draftOf(l, id);
  return draft !== undefined && jsonOf(draft.now) !== jsonOf(draft.first);
};
export const isUnsaved = (l: Look, id: string) => !isKept(l, id) || isChanged(l, id);

export function readLook(text: string | null): Look {
  try {
    const raw = fieldsOf(JSON.parse(text ?? '{}'));
    const own = (t: unknown): Installed[] => {
      const theme = readTheme(t);
      const { id } = fieldsOf(t);
      return theme && typeof id === 'string' && /^own-\d+$/.test(id) ? [{ ...theme, id }] : [];
    };
    const listed = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
    const themes = listed(raw.themes).flatMap(own);
    const drafts = listed(raw.drafts).flatMap((d) => {
      const [now, first] = [...own(fieldsOf(d).now), ...own(fieldsOf(d).first)];
      return now && first && now.id === first.id ? [{ now, first }] : [];
    });
    const known = (id: unknown, appearance: Appearance) =>
      allOf({ ...FIRST, themes }).some((t) => t.id === id && t.appearance === appearance) ? String(id) : appearance;
    return {
      themes,
      drafts,
      dark: known(raw.dark, 'dark'),
      light: known(raw.light, 'light'),
      appearance: raw.appearance === 'dark' || raw.appearance === 'light' ? raw.appearance : 'system',
      scheme: raw.scheme === 'red-up' || raw.scheme === 'colorblind' ? raw.scheme : 'green-up',
    };
  } catch {
    return FIRST;
  }
}
function load(): Look {
  try {
    return readLook(localStorage.getItem(KEY));
  } catch {
    return FIRST;
  }
}

let look = load();
const listeners = new Set<() => void>();
export const getLook = () => look;
export const useLook = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    getLook,
    getLook,
  );
export const shownThemes = (l: Look): readonly Installed[] => [
  ...allOf(l).map((t) => draftOf(l, t.id)?.now ?? t),
  ...l.drafts.filter((d) => !isKept(l, d.now.id)).map((d) => d.now),
];
export const installed = (l: Look) => allOf(l);
export const DARK_QUERY = '(prefers-color-scheme: dark)';
const systemIsDark = () => typeof window === 'undefined' || !window.matchMedia || window.matchMedia(DARK_QUERY).matches;

export function themeInUse(l: Look, systemDark: boolean): Installed {
  const appearance = l.appearance === 'system' ? (systemDark ? 'dark' : 'light') : l.appearance;
  return allOf(l).find((t) => t.id === l[appearance]) ?? BUILT_IN.find((t) => t.appearance === appearance)!;
}

function paint() {
  if (typeof document === 'undefined') return;
  const { style } = document.documentElement;
  for (const [name, value] of Object.entries(styleOf(themeInUse(look, systemIsDark()), look.scheme))) style.setProperty(name, value);
}
export function setLook(next: Partial<Look>) {
  look = { ...look, ...next };
  try {
    localStorage.setItem(KEY, JSON.stringify(look));
  } catch {}
  paint();
  for (const listener of listeners) listener();
}

function nameFree(wanted: string): string {
  const taken = new Set(shownThemes(look).map((t) => t.name));
  const base = wanted.slice(0, NAME_MAX - 4);
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base} ${n}`)) n += 1;
  return `${base} ${n}`;
}
function named(t: Theme): Installed {
  const last = Math.max(0, ...[...look.themes, ...look.drafts.map((d) => d.now)].map((x) => Number(x.id.slice(4))));
  const { schema, appearance, color, derived, semantic, font, scale, box, desk } = t;
  return {
    schema,
    name: nameFree(t.name),
    appearance,
    color,
    derived,
    semantic,
    font,
    scale,
    box,
    ...(desk ? { desk } : {}),
    id: `own-${last + 1}`,
  };
}
export function addTheme(t: Theme): Installed {
  const own = named(t);
  setLook({ themes: [...look.themes, own] });
  return own;
}
export function duplicate(t: Installed): Installed {
  const now = named({ ...t, name: `${t.name} copy` });
  setLook({ drafts: [...look.drafts, { now, first: now }] });
  return now;
}
const others = (id: string) => look.drafts.filter((d) => d.now.id !== id);
export function editTheme(id: string, next: Partial<Pick<Theme, 'name' | 'appearance' | 'color' | 'semantic'>>) {
  const first = draftOf(look, id)?.first ?? look.themes.find((t) => t.id === id);
  if (!first) return;
  setLook({ drafts: [...others(id), { first, now: { ...(draftOf(look, id)?.now ?? first), ...next } }] });
}
export function revertTheme(id: string) {
  const draft = draftOf(look, id);
  if (draft) setLook({ drafts: isKept(look, id) ? others(id) : [...others(id), { ...draft, now: draft.first }] });
}
const released = (id: string, from: readonly Appearance[]): Partial<Look> =>
  Object.fromEntries(from.filter((a) => look[a] === id).map((a) => [a, a]));
export function saveTheme(id: string) {
  const now = draftOf(look, id)?.now;
  if (!now) return;
  setLook({
    themes: isKept(look, id) ? look.themes.map((t) => (t.id === id ? now : t)) : [...look.themes, now],
    drafts: others(id),
    ...released(id, [now.appearance === 'dark' ? 'light' : 'dark']),
  });
}
export const removeTheme = (id: string) =>
  setLook({ themes: look.themes.filter((t) => t.id !== id), drafts: others(id), ...released(id, ['dark', 'light']) });

if (TRIAL && typeof window !== 'undefined') {
  paint();
  window.matchMedia?.(DARK_QUERY).addEventListener('change', paint);
}
