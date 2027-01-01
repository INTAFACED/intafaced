/**
 * The size the whole page is drawn at. It works as the browser's own zoom does: everything is laid out again, so letters and lines stay
 * sharp at every size. The page opens at the size it was picked at, - and = change it, 0 goes back, and each kind of monitor keeps its own.
 *
 * At any size but 1 the browser speaks two languages. Styles, `offsetWidth` and `clientWidth` count in the page's pixels. The pointer, the wheel,
 * `getBoundingClientRect`, `innerWidth`, the size of `documentElement`, `devicePixelRatio` and `vw` go on counting as if there were none.
 * What stands below answers in the page's pixels, so nothing drawn at the pointer is off by the size. Where no size is set, as in a page
 * that somebody else zooms, it is exactly what the browser says.
 */
import { pageZoom, zoomPage } from './page-zoom.ts';
import { beside } from './windows.ts';

const sizeOf = pageZoom;

/** Where the pointer is. */
export function pointOf(e: { clientX: number; clientY: number; view?: unknown }): { x: number; y: number } {
  const size = sizeOf((e.view as Window | null | undefined)?.document ?? document);
  return { x: e.clientX / size, y: e.clientY / size };
}
/** How far the wheel or two fingers moved, so that what lies under them moves along exactly. Whole lines are not pixels and stay lines. */
export function rollOf(e: { deltaX: number; deltaY: number; deltaMode: number; view?: unknown }): { dx: number; dy: number } {
  const size = e.deltaMode === 0 ? sizeOf((e.view as Window | null | undefined)?.document ?? document) : 1;
  return { dx: e.deltaX / size, dy: e.deltaY / size };
}
/** Where something stands and how big it is. */
export function boxOf(el: Element): DOMRectReadOnly {
  const r = el.getBoundingClientRect(),
    size = sizeOf(el.ownerDocument);
  return size === 1 ? r : new DOMRectReadOnly(r.x / size, r.y / size, r.width / size, r.height / size);
}
/** How much room the window has, for a page drawn at `size`. */
export function roomOf(win: Window = window, size = sizeOf(win.document)): { w: number; h: number } {
  return { w: win.innerWidth / size, h: win.innerHeight / size };
}
/** How many of the screen's pixels one of ours has: 1.52 at 76 % on a screen that has 2. */
export const sharpOf = (win: Window = window): number => (win.devicePixelRatio || 1) * sizeOf(win.document);

// ---------------------------------------------------------------- the size itself

/** The first size on a sharp screen (a laptop) and on a plain one (a big monitor). */
export interface First {
  sharp: number;
  plain: number;
  /** Only on screens so wide, from and to. On every other one the page opens at 1. Left out: on all. */
  on?: { sharp: readonly [number, number]; plain: readonly [number, number] };
}
/**
 * The sizes the owner picked: of the desk on his laptop (1710 wide) and on his wide monitor (5120), and of everything else. On any other screen the desk's
 * smallest letters would be under 11 pixels at them, which nobody can read on a Windows laptop.
 */
export const FIRST = {
  desk: { sharp: 0.76, plain: 0.84, on: { sharp: [1690, 1740], plain: [5000, Infinity] } },
  home: { sharp: 1, plain: 1 },
} satisfies Record<string, First>;
const LEAST = 0.5,
  MOST = 1.6,
  STEP = 0.02;
const monitor = (): 'sharp' | 'plain' => (devicePixelRatio < 1.5 ? 'plain' : 'sharp');
let kept: { name: string; first: First } | null = null,
  now: number | null = null,
  asked = 0;
const all = new Set<() => void>();
const keyOf = (name: string): string => `intafaced.next.size.${name}.${monitor()}`;

/** The person's own sizes: of this page, and of every visit where the browser keeps anything. */
const chosen = new Map<string, number>();
function own(name: string): number | null {
  const key = keyOf(name);
  let size = chosen.get(key) ?? 0;
  try {
    size ||= Number(localStorage.getItem(key));
  } catch {
    // storage can be switched off: the size then lasts as long as the page
  }
  return size >= LEAST && size <= MOST ? size : null;
}
function choose(name: string, size: number | null): void {
  const key = keyOf(name);
  if (size === null) chosen.delete(key);
  else chosen.set(key, size);
  try {
    if (size === null) localStorage.removeItem(key);
    else localStorage.setItem(key, String(size));
  } catch {
    // as above
  }
}
/**
 * The size a page opens at for whoever chose none. Some browsers give the window's width as the screen's, so a screen that was once seen that wide is
 * remembered: a smaller window on it changes nothing.
 */
function opensAt(name: string, first: First): number {
  const kind = monitor(),
    on = first.on?.[kind];
  if (!on) return first[kind];
  const key = `${keyOf(name)}.wide`,
    wide = Math.max(screen.width, outerWidth);
  let here = wide >= on[0] && wide <= on[1];
  try {
    if (here) localStorage.setItem(key, '1');
    else here = wide < on[0] && localStorage.getItem(key) === '1';
  } catch {
    // as above
  }
  return here ? first[kind] : 1;
}
/** `vw` and `vh` don't follow the size, so the styles take the window's width and height from here. */
function dress(doc: Document, size = now): void {
  const { style } = doc.documentElement;
  zoomPage(doc, size);
  if (size === null) for (const name of ['--vw', '--vh']) style.removeProperty(name);
  else {
    style.setProperty('--vw', `calc(1vw / ${size})`);
    style.setProperty('--vh', `calc(1vh / ${size})`);
  }
}
/** A window of our own beside this one is drawn at the same size. */
export const dressed = (win: Window): Window => {
  dress(win.document);
  return win;
};
function draw(): void {
  now = kept && (own(kept.name) ?? opensAt(kept.name, kept.first));
  dress(document);
  for (const win of beside) if (!win.closed) dress(win.document);
  // As when the browser itself zooms: whoever measured the page measures it again.
  for (const win of [window, ...beside]) if (!win.closed) win.dispatchEvent(new Event('resize'));
  for (const f of all) f();
}
/** Null: nobody set a size here, so there is nothing to change either. */
export const pageSize = {
  read: (): number | null => now,
  watch: (f: () => void): (() => void) => {
    all.add(f);
    return () => {
      all.delete(f);
    };
  },
  /** How often somebody asked for another size here. A page that takes its own size as it opens isn't one of them. */
  asked: (): number => asked,
  step(by: 1 | -1 | 0): void {
    if (!kept || now === null) return;
    choose(kept.name, by === 0 ? null : Math.min(MOST, Math.max(LEAST, Math.round((now + by * STEP) * 100) / 100)));
    if (sizeThen(kept.name, kept.first) !== now) asked++;
    draw();
  },
};
/** The size a product opens at that doesn't stand now. */
export const sizeThen = (name: string, first: First): number => own(name) ?? opensAt(name, first);
/** Before the app is here (`frame/`): the page gets the very size that `openSize` gives it later, so nothing moves then. */
export function sizeAhead(name: keyof typeof FIRST): void {
  dress(document, sizeThen(name, FIRST[name]));
}
const KEYS: Readonly<Record<string, 1 | -1 | 0>> = { '-': -1, _: -1, '=': 1, '+': 1, '0': 0 };
/** Opens the page at the person's own size, or else at `first`. While `busy` says so, the keys belong to something else. Returns what puts it back. */
export function openSize(name: string, first: First, busy?: () => boolean): () => void {
  kept = { name, first };
  draw();
  const key = (e: KeyboardEvent): void => {
    const by = KEYS[e.key],
      at = e.target instanceof Element ? e.target : null;
    if (
      by === undefined ||
      e.metaKey ||
      e.ctrlKey ||
      e.altKey ||
      e.isComposing ||
      at?.closest('input:not([type=checkbox]),textarea,select,[contenteditable=true]') ||
      ((e.key === '=' || e.key === '+' || e.key === '-') && at?.matches('canvas[aria-roledescription="chart"]')) ||
      busy?.()
    )
      return;
    e.preventDefault();
    e.stopImmediatePropagation();
    pageSize.step(by);
  };
  window.addEventListener('keydown', key, true);
  // Another monitor, or the browser's own zoom.
  const gone = new AbortController();
  const listen = (): void =>
    matchMedia(`(resolution: ${devicePixelRatio}dppx)`).addEventListener(
      'change',
      () => {
        draw();
        listen();
      },
      { once: true, signal: gone.signal },
    );
  listen();
  return () => {
    gone.abort();
    window.removeEventListener('keydown', key, true);
    kept = null;
    draw();
  };
}
