/**
 * Whoever scrolls on at the end of the film sits at the real desk and sees no page change, because the film already ends on that very desk. Chrome opens
 * this page out of sight while the film still runs. As soon as everything on it stands, it takes a picture of itself and shows it to the film, which lands
 * in it. When the pages change places, one desk follows the same one, and its prices go on.
 *
 * The picture shows somebody's own account. It lives only in this browser's memory and under an address (`blob:`) that only pages of this site here can
 * open. It is gone as soon as this page is seen or closed. Only that address and the places of the boxes are written down, never what stands in them.
 *
 * Once anything about the person changes, in any tab (they sign in or out, or hide their amounts), the picture is gone for good, with one that is still being
 * made (`base/film-picture.ts`). This page makes no other, for out of sight it doesn't hear who is here now. The film opens the desk anew.
 *
 * If anything is missing or goes wrong, there is no picture. The film then ends on its own desk, and this one opens as ever.
 */
import { pageZoom } from '../base/page-zoom';
import { seen } from '../base/rest';
import { opensAhead } from '../../data/page-away.ts';
import { pageSession } from '../../features/session/page-session';
import { onceSomebodyElse, pictureGone, SHOWS } from '../base/film-picture';
import { stoodAt } from '../base/first-picture';
import { onceSeen } from '../base/windows';
import type { Drawn } from './load';

/** The film writes this down before it opens the desk: it can land on a picture. Shortly before it lands it asks here for a newer one. */
export const ASKS = 'intafaced.next.film.asks';
/** So often it looks whether the desk is whole, and for so long. */
const LOOKS_MS = 200,
  LOOKS = 300;
/** Two screens as large as they come. A picture with more dots would take too long. */
const MOST_DOTS = 20_000_000;

/** The film stands on this address, in its own folder. */
export function fromFilm(referrer: string, origin: string): boolean {
  try {
    const at = new URL(referrer);
    return at.origin === origin && at.pathname.startsWith('/film/');
  } catch {
    return false;
  }
}

const boxes = (): HTMLElement[] =>
  [...document.querySelectorAll<HTMLElement>('.summit .box:not([hidden])')].filter((one) => one.offsetWidth > 0 && seen(one));
const canvases = (within: ParentNode): Drawn[] => [...within.querySelectorAll<Drawn>('canvas')];
/** Everything somebody sees first is there: no box waits for its first answer, and every chart has drawn its candles. */
export function whole(): boolean {
  const all = boxes();
  return (
    stoodAt() !== null &&
    all.length > 2 &&
    !document.querySelector('.summit .box .pending[role=status]') &&
    all.filter((one) => one.dataset.box?.startsWith('chart')).every((one) => canvases(one).some((c) => c.candles))
  );
}

// ---------------------------------------------------------------- the page's own look, as text

const inBase64 = (blob: Blob): Promise<string> =>
  new Promise((done, fail) => {
    const reader = new FileReader();
    reader.onload = () => done(String(reader.result));
    reader.onerror = () => fail(new Error('not read'));
    reader.readAsDataURL(blob);
  });
const FACE = /@font-face\s*\{[^}]*\}/g,
  ADDRESS = /url\((['"]?)(?!data:|#)([^)'"]+)\1\)/g;
/**
 * Inside a picture there is no mouse, no wish and no window, so what the browser tells this page is written in. The picture is drawn in the screen's own dots,
 * `sharp` of them for each of the page's pixels, so a share of the window (`vw`) is that many times too large there.
 */
const ASKED = /@media\b([^{;]+)\{/g,
  SHARE = /(\d*\.?\d+)(?=[dls]?v(?:w|h|min|max)\b)/g;
const shared = (css: string, sharp: number): string => css.replace(SHARE, (n) => String(Number(n) / sharp));
export const settled = (css: string, is: (query: string) => boolean, sharp = 1): string =>
  shared(css, sharp)
    .replace(ASKED, (_, query: string) => (is(query.trim()) ? '@media all{' : '@media not all{'))
    .replace(/:root\b/g, ':is(:root, html)');

/** All of the page's style sheets in one, with the letters it uses inside. A picture may load nothing. */
async function look(): Promise<string> {
  const get = async (at: string): Promise<Response> => {
    const got = await fetch(at, { cache: 'force-cache' });
    if (!got.ok) throw new Error('not there');
    return got;
  };
  const sheets = [...document.querySelectorAll<HTMLLinkElement | HTMLStyleElement>('link[rel=stylesheet],style')].filter(
    (one) => one.sheet && !one.sheet.disabled,
  );
  const texts = await Promise.all(
    sheets.map(async (one) => {
      if (!(one instanceof HTMLLinkElement)) return one.textContent ?? '';
      const text = await (await get(one.href)).text();
      return text.replace(ADDRESS, (_, _quote, to: string) => `url("${new URL(to, one.href).href}")`);
    }),
  );
  const used = new Set([...document.fonts].filter((one) => one.status === 'loaded').map((one) => one.family.replace(/["']/g, '')));
  let css = texts.join('\n');
  const letters = new Map<string, string>();
  css = css.replace(FACE, (face) => {
    const name = /font-family:\s*["']?([^;"'}]+)/.exec(face)?.[1],
      at = /url\("([^"]+)"\)/.exec(face)?.[1];
    if (!name || !at || !used.has(name)) return '';
    letters.set(at, '');
    return face.replace(/src:[^;}]+/, `src: url("${at}")`);
  });
  await Promise.all([...letters.keys()].map(async (at) => letters.set(at, await inBase64(await (await get(at)).blob()))));
  for (const [at, data] of letters) css = css.replaceAll(at, data);
  return `${settled(css, (query) => matchMedia(query).matches, devicePixelRatio)}\n*, *::before, *::after { animation: none !important; transition: none !important; caret-color: transparent !important }`;
}

// ---------------------------------------------------------------- the picture

/** What decides where a canvas stands. Its picture takes its place under another name, so rules made for `canvas` no longer reach it. */
const PLACE = [
  'position',
  'inset',
  'width',
  'height',
  'max-width',
  'max-height',
  'margin',
  'z-index',
  'display',
  'opacity',
  'transform',
  'flex',
  'grid-area',
  'box-sizing',
  'border-radius',
];
/** The page's tree once more, with everything a plain copy leaves out: what is drawn, typed, ticked and scrolled. */
function copied(): HTMLElement {
  const copy = document.documentElement.cloneNode(true) as HTMLElement,
    from = document.documentElement.querySelectorAll('*'),
    to = [...copy.querySelectorAll('*')];
  from.forEach((a, i) => {
    const b = to[i];
    if (!b) return;
    if (a instanceof HTMLCanvasElement) {
      if (!a.width || !a.height || !a.offsetWidth) return b.remove();
      const drawn = document.createElement('img'),
        is = getComputedStyle(a);
      for (const { name, value } of a.attributes) if (name !== 'width' && name !== 'height') drawn.setAttribute(name, value);
      for (const one of PLACE) drawn.style.setProperty(one, is.getPropertyValue(one));
      drawn.src = a.toDataURL();
      return b.replaceWith(drawn);
    }
    if (a instanceof HTMLInputElement) {
      if (a.type === 'checkbox' || a.type === 'radio') b.toggleAttribute('checked', a.checked);
      else b.setAttribute('value', a.type === 'password' ? '' : a.value);
    }
    if (!(a instanceof HTMLElement) || !(b instanceof HTMLElement)) return;
    if (a.scrollTop || a.scrollLeft)
      for (const one of b.children) (one as HTMLElement).style.translate = `${-a.scrollLeft}px ${-a.scrollTop}px`;
    // Bars that lie over the list only show while it is scrolled.
    if (a.clientHeight && a.scrollHeight > a.clientHeight && a.offsetWidth - a.clientWidth < 4)
      b.style.setProperty('scrollbar-width', 'none', 'important');
  });
  for (const one of copy.querySelectorAll('script,link,style,noscript,template,iframe,audio,video')) one.remove();
  return copy;
}
/** The size of a picture in the simplest of all formats: nothing to pack here, nothing to unpack in the film. */
function plain(dots: Uint8ClampedArray<ArrayBuffer>, w: number, h: number): Blob {
  const head = new DataView(new ArrayBuffer(66));
  head.setUint16(0, 0x424d);
  head.setUint32(2, 66 + dots.length, true);
  head.setUint32(10, 66, true);
  head.setUint32(14, 40, true);
  head.setInt32(18, w, true);
  // Upside down is this format's usual way, and less than nothing means from the top.
  head.setInt32(22, -h, true);
  head.setUint16(26, 1, true);
  head.setUint16(28, 32, true);
  head.setUint32(30, 3, true);
  head.setUint32(34, dots.length, true);
  [0xff, 0xff00, 0xff0000].forEach((mask, i) => head.setUint32(54 + i * 4, mask, true));
  return new Blob([head, dots], { type: 'image/bmp' });
}
const dots = (side: number): number => Math.ceil(side * devicePixelRatio - 0.01);
/** How large the page is drawn. */
async function picture(css: string): Promise<Blob> {
  const copy = copied(),
    style = document.createElement('style');
  style.textContent = css;
  copy.querySelector('head')?.replaceChildren(style);
  // Drawn in the screen's own dots. A page rounds its lines to them, so one drawn small and then enlarged stands a hair beside the real one.
  copy.style.cssText = shared(copy.style.cssText, devicePixelRatio);
  copy.style.setProperty('zoom', String(pageZoom() * devicePixelRatio));
  // The whole picture is drawn at the page's size, so the body doesn't say it once more.
  copy.querySelector<HTMLElement>('body')?.style.removeProperty('zoom');
  const inside = new XMLSerializer().serializeToString(copy),
    canvas = Object.assign(document.createElement('canvas'), { width: dots(innerWidth), height: dots(innerHeight) }),
    size = `width="${canvas.width}" height="${canvas.height}"`,
    image = new Image(),
    pen = canvas.getContext('2d', { willReadFrequently: true });
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" ${size}><foreignObject ${size}>${inside}</foreignObject></svg>`)}`;
  await image.decode();
  if (!pen) throw new Error('nothing to draw on');
  pen.drawImage(image, 0, 0);
  return plain(pen.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
}

// ---------------------------------------------------------------- where everything stands

type Spot = readonly [x: number, y: number];
export interface Shows {
  id: string;
  /** How many pictures there have been: a newer one has a higher number. */ n: number;
  /** The address of the picture. */ at: string;
  /** The window in the page's own pixels. */ w: number;
  h: number;
  /** How large the page is drawn. */ zoom: number;
  /** Where the last price stands in the large chart. */ price: Spot | null;
  /** The kind of each box, and its place. */ boxes: readonly (readonly [string, number, number, number, number])[];
  /** The middle of every line that is written. */ lines: readonly Spot[];
  /** The empty desk: the ground, and a panel with its corners. */ tone: { ground: string; over: string; panel: string; round: number };
}
function places(): Omit<Shows, 'id' | 'n' | 'at'> {
  const lines: Spot[] = [],
    range = document.createRange(),
    room = document.querySelector('.summit'),
    panel = document.querySelector('.summit .box .panel');
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    if (!walk.currentNode.nodeValue?.trim()) continue;
    range.selectNodeContents(walk.currentNode);
    const r = range.getBoundingClientRect();
    if (r.width && r.height && r.top < innerHeight && r.bottom > 0)
      lines.push([Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)]);
  }
  let price: Spot | null = null;
  for (const c of canvases(document.querySelector('.summit .box[data-box=chart1]') ?? document)) {
    if (!c.candles || !Number.isFinite(c.candles.price)) continue;
    const r = c.getBoundingClientRect();
    price = [r.left + c.candles.last, r.top + (c.candles.price ?? 0)];
  }
  return {
    w: innerWidth,
    h: innerHeight,
    zoom: pageZoom(),
    price,
    boxes: boxes().map((one) => {
      const r = (one.querySelector('.panel') ?? one).getBoundingClientRect();
      return [one.dataset.box?.replace(/\d+$/, '') ?? '', r.left, r.top, r.width, r.height] as const;
    }),
    lines,
    tone: {
      ground: getComputedStyle(document.body).backgroundColor,
      over: room ? getComputedStyle(room).backgroundImage : 'none',
      panel: panel ? getComputedStyle(panel).backgroundColor : 'transparent',
      round: panel ? Number.parseFloat(getComputedStyle(panel).borderRadius) || 0 : 0,
    },
  };
}

/** Only for whoever comes from the film, and only while Chrome holds this page open out of sight. For everybody else it does nothing at all. */
export function showAhead(): void {
  if (!opensAhead() || !fromFilm(document.referrer, location.origin) || dots(innerWidth) * dots(innerHeight) > MOST_DOTS) return;
  const id = crypto.randomUUID();
  const alive = new Set<string>();
  let css: string | null = null,
    n = 0,
    looks = 0,
    busy = false,
    over = false,
    timer: ReturnType<typeof setTimeout> | undefined;
  const say = (shows: object = {}): void => localStorage.setItem(SHOWS, JSON.stringify({ id, n, ...shows })),
    goesOn = (): boolean => !over && opensAhead(),
    letGo = (pictures: Iterable<string> = alive): void => {
      for (const at of pictures) if (alive.delete(at)) URL.revokeObjectURL(at);
    };
  try {
    // Only a film that can land on a picture asks for one, before it opens the desk. For any other one the desk is just opened.
    if (localStorage.getItem(ASKS) === null) return;
    // The film hears that a desk is on its way. It doesn't wait for it: its own stands ready in any case.
    say();
  } catch {
    return; // nothing can be said to the film here
  }
  const take = async (): Promise<void> => {
    busy = true;
    try {
      css ??= await look();
      if (!goesOn()) return;
      const where = places(),
        is = await picture(css);
      if (!goesOn()) return;
      const before = [...alive],
        at = URL.createObjectURL(is);
      alive.add(at);
      n += 1;
      say({ at, ...where } satisfies Omit<Shows, 'id' | 'n'>);
      // The film may still be opening the one before.
      setTimeout(() => letGo(before), 2_000);
    } catch {
      failed();
    } finally {
      busy = false;
    }
  };
  /** No picture is better than an old one: the film lets go of it too, and ends on its own desk. */
  const failed = (): void => {
    if (!goesOn()) return;
    letGo();
    try {
      say();
    } catch {
      pictureGone();
    }
  };
  /** Every picture is of a desk on which everything stands, a newer one as well. */
  const soon = (): void => {
    if (!goesOn() || busy) return;
    if (whole()) void take();
    else if (++looks < LOOKS) timer = setTimeout(soon, LOOKS_MS);
    else failed();
  };
  const gone = (): void => {
    if (over) return;
    over = true;
    clearTimeout(timer);
    letGo();
    for (const stop of stops) stop();
    pictureGone();
    try {
      localStorage.removeItem(ASKS);
    } catch {
      // nothing was written down
    }
  };
  const heard = (e: StorageEvent): void => {
    if (e.key === null || (e.key === SHOWS && e.newValue === null)) return gone();
    if (e.key !== ASKS || e.newValue !== id || busy) return;
    clearTimeout(timer);
    looks = 0;
    soon();
  };
  window.addEventListener('storage', heard);
  window.addEventListener('pagehide', gone, { once: true });
  const stops = [() => window.removeEventListener('storage', heard), onceSomebodyElse(pageSession, gone)];
  onceSeen(gone);
  timer = setTimeout(soon, LOOKS_MS);
}
