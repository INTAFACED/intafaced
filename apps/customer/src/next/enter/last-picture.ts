/**
 * Whoever scrolls on at the end of the film sits at the real desk without seeing a page change. The film's last picture lies over the desk in the very
 * first moment, so the screen shows what it showed before, and then the desk comes through from the last price outwards: candle by candle in the charts,
 * line by line in the lists. Each spot changes once and at once. Nothing fades, so two order books never shine through each other.
 *
 * The two pages speak through this browser's own storage, which only this address reads. While Chrome has this page open out of sight, the page says where
 * its boxes stand (`STANDS`). The film lays its last picture down for exactly this page (`LAST`), and is told once it is held here (`has`). Without that
 * answer the film stays on its own desk. If anything is missing or goes wrong, there is no picture and the desk simply stands there.
 */
import { opensAhead } from '../../data/page-away.ts';
import { stoodAt } from '../base/first-picture';
import { onceSeen } from '../base/windows';
import { measure, type Part, type Stage } from './load';

export const STANDS = 'intafaced.next.film.stands',
  LAST = 'intafaced.next.film.last';
/** How long the desk takes to come through, and how long the picture waits at most for the desk to be drawn below it. */
const OPENS_MS = 420,
  WAITS_MS = 1_500;
/** So often the page looks whether its desk is whole while nobody sees it, and for so long. */
const LOOKS_MS = 200,
  LOOKS = 300;
/** A picture of a very wide window has about a million letters. More is none of the film's. */
const MOST_LETTERS = 4_000_000;
const PICTURE = /^data:image\/(?:webp|jpeg|png);base64,[A-Za-z0-9+/]+=*$/;

/** What the film left: its picture in the screen's own dots, and where the last price stands in it. */
export interface Last {
  picture: string;
  w: number;
  h: number;
  price: readonly [number, number];
}
/** Only the picture that was made for this page and this window. */
export function readLast(said: string | null, id: string, w: number, h: number): Last | null {
  if (!said || said.length > MOST_LETTERS) return null;
  try {
    const it = JSON.parse(said) as Partial<Last> & { id?: unknown };
    const [x, y] = Array.isArray(it.price) ? (it.price as unknown[]) : [];
    if (it.id !== id || it.w !== w || it.h !== h || typeof it.picture !== 'string' || !PICTURE.test(it.picture)) return null;
    if (typeof x !== 'number' || typeof y !== 'number' || !(x >= 0 && x <= w && y >= 0 && y <= h)) return null;
    return { picture: it.picture, w, h, price: [x, y] };
  } catch {
    return null;
  }
}
/** The film stands on this address, in its own folder. */
export function fromFilm(referrer: string, origin: string): boolean {
  try {
    const at = new URL(referrer);
    return at.origin === origin && at.pathname.startsWith('/film/');
  } catch {
    return false;
  }
}

/** One piece of the desk that comes through in one go. `far`: how far it lies from the last price, 0 to 1. */
export interface Piece {
  x: number;
  y: number;
  w: number;
  h: number;
  far: number;
}
/** `lines`: the middle of every line written on the desk, `[x, y]`. */
export function piecesOf(s: Stage, lines: readonly (readonly [number, number])[], [px, py]: readonly [number, number]): Piece[] {
  const all: Piece[] = [];
  const add = (x: number, y: number, right: number, low: number): void => {
    // The nearest spot of the piece counts, so what lies round the price goes first, and up and down count less than along the time.
    const dx = Math.max(x - px, 0, px - right),
      dy = Math.max(y - py, 0, py - low);
    if (right > x && low > y) all.push({ x, y, w: right - x, h: low - y, far: Math.hypot(dx, dy * 0.6) });
  };
  for (const b of s.parts) for (const [x, y, right, low] of cells(b, s, lines)) add(x, y, right, low);
  // The bare ground between the boxes, in upright strips. Every dot of the window belongs to exactly one piece.
  const strip = Math.max(8, Math.round(24 * s.k)),
    cuts = new Set([0, s.w, ...s.parts.flatMap((b) => [b.x, b.x + b.w])]);
  for (let x = strip; x < s.w; x += strip) cuts.add(x);
  const xs = [...cuts].sort((p, q) => p - q);
  xs.slice(1).forEach((right, i) => {
    const x = xs[i]!;
    let y = 0;
    for (const b of s.parts.filter((one) => one.x <= x && one.x + one.w >= right).sort((p, q) => p.y - q.y)) {
      add(x, y, right, b.y);
      y = Math.max(y, b.y + b.h);
    }
    add(x, y, right, s.h);
  });
  const most = Math.max(1, ...all.map((one) => one.far));
  return all.map((one) => ({ ...one, far: one.far / most }));
}
type Cell = readonly [x: number, y: number, right: number, low: number];
function cells(b: Part, s: Stage, lines: readonly (readonly [number, number])[]): Cell[] {
  const right = b.x + b.w,
    low = b.y + b.h;
  if (b.swept) {
    // Whole candles and never half of one, counted from the newest.
    const step = Math.max(3, Math.round(b.candles?.step ?? 6 * s.k)),
      end = b.x + Math.min(b.w, Math.round(b.candles?.end ?? b.w)),
      cuts = [b.x, right];
    for (let x = end; x > b.x; x -= step) cuts.push(x);
    for (let x = end + step; x < right; x += step) cuts.push(x);
    cuts.sort((p, q) => p - q);
    return cuts.slice(1).map((x, i) => [cuts[i]!, b.y, x, low] as const);
  }
  const at = lines
    .filter(([x, y]) => x > b.x && x < right && y > b.y && y < low)
    .map(([, y]) => y)
    .sort((p, q) => p - q)
    .filter((y, i, ys) => !i || y - ys[i - 1]! > 5 * s.k);
  const cut = (i: number): number => (i <= 0 ? b.y : i >= at.length ? low : Math.round((at[i - 1]! + at[i]!) / 2));
  return at.length ? at.map((_, i) => [b.x, cut(i), right, cut(i + 1)] as const) : [[b.x, b.y, right, low]];
}

const dots = (side: number): number => Math.ceil(side * devicePixelRatio - 0.01);
const boxes = (): HTMLElement[] =>
  [...document.querySelectorAll<HTMLElement>('.summit .box:not([hidden])')].filter((one) => one.offsetWidth > 0);
/** Everything a visitor sees at first is there: no box waits for its first answer. */
const whole = (): boolean => stoodAt() !== null && boxes().length > 2 && !document.querySelector('.summit .box .pending[role=status]');
/** Where every line of the desk stands, in the screen's dots. */
function written(): [number, number][] {
  const found: [number, number][] = [],
    range = document.createRange(),
    k = devicePixelRatio;
  for (const box of boxes()) {
    if (box.dataset.box?.startsWith('chart')) continue;
    const walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      if (!walk.currentNode.nodeValue?.trim()) continue;
      range.selectNodeContents(walk.currentNode);
      const r = range.getBoundingClientRect();
      if (r.width && r.height) found.push([(r.left + r.width / 2) * k, (r.top + r.height / 2) * k]);
    }
  }
  return found;
}
/** The large chart has drawn its candles: from then on the desk is worth looking at. */
const drawn = (): boolean =>
  [...document.querySelectorAll<HTMLCanvasElement & { candles?: unknown }>('.summit .box[data-box^=chart] canvas')].some(
    (one) => one.candles,
  );
const calm = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Only for whoever comes from the film, and only while Chrome holds this page open out of sight. For everybody else it does nothing at all. */
export function lastPicture(): void {
  if (!opensAhead() || !fromFilm(document.referrer, location.origin)) return;
  const id = crypto.randomUUID(),
    size = { w: dots(innerWidth), h: dots(innerHeight) };
  let over: HTMLCanvasElement | null = null,
    price: Last['price'] = [0, 0],
    looks = 0,
    taken = false;
  const say = (has: boolean): void => {
    const k = devicePixelRatio,
      where = boxes().map((one) => {
        const r = (one.querySelector('.panel') ?? one).getBoundingClientRect();
        return [one.dataset.box ?? '', ...[r.left, r.top, r.width, r.height].map((v) => Math.round(v * k))];
      });
    try {
      localStorage.setItem(STANDS, JSON.stringify({ id, ...size, boxes: where, has }));
    } catch {
      // the film hears nothing, and stays on its own desk
    }
  };
  const look = (): void => {
    if (!opensAhead() || taken) return;
    if (whole()) return say(false);
    if (++looks < LOOKS) setTimeout(look, LOOKS_MS);
  };
  const take = async (e: StorageEvent): Promise<void> => {
    if (e.key !== LAST || !e.newValue || taken || !opensAhead()) return;
    const last = readLast(e.newValue, id, size.w, size.h);
    if (!last) return;
    taken = true;
    try {
      localStorage.removeItem(LAST);
      const image = new Image();
      image.src = last.picture;
      await image.decode();
      if (!opensAhead() || image.naturalWidth !== size.w || image.naturalHeight !== size.h) return;
      over = Object.assign(document.createElement('canvas'), { width: size.w, height: size.h });
      over.getContext('2d')?.drawImage(image, 0, 0);
      price = last.price;
      say(true);
    } catch {
      over = null;
    }
  };
  const heard = (e: StorageEvent): void => void take(e);
  window.addEventListener('storage', heard);
  setTimeout(look, LOOKS_MS);
  onceSeen(() => {
    window.removeEventListener('storage', heard);
    try {
      localStorage.removeItem(STANDS);
      localStorage.removeItem(LAST);
    } catch {
      // nothing was kept
    }
    if (over && dots(innerWidth) === size.w && dots(innerHeight) === size.h) comeThrough(over, price);
  });
}

const PRESS = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'] as const,
  ENDS = ['wheel', 'touchmove', 'keydown'] as const;
/** The picture lies over the desk until the desk is drawn below it, and opens. The first key, press, scroll or change of the window ends it. */
function comeThrough(over: HTMLCanvasElement, price: Last['price']): void {
  const sheet = document.createElement('div'),
    dot = document.createElement('i'),
    pen = over.getContext('2d'),
    k = devicePixelRatio,
    began = performance.now();
  let raf = 0,
    late: ReturnType<typeof setTimeout> | undefined,
    pieces: Piece[] | null = null,
    open = 0,
    opened = 0,
    ended = false,
    eats = false;
  const end = (): void => {
    if (ended) return;
    ended = true;
    cancelAnimationFrame(raf);
    clearTimeout(late);
    sheet.remove();
    for (const one of ENDS) window.removeEventListener(one, end, true);
    window.removeEventListener('resize', end);
    // What belongs to a press that began on the picture is over with it.
    setTimeout(() => PRESS.forEach((one) => window.removeEventListener(one, press, true)), eats ? 700 : 0);
  };
  const covered = (x: number, y: number): boolean => {
    const at = pieces?.find((one) => x >= one.x && x < one.x + one.w && y >= one.y && y < one.y + one.h);
    return !at || at.far > open;
  };
  // Nobody presses what they can't see: a press on the picture only takes it away.
  const press = (e: Event): void => {
    if (!e.isTrusted) return;
    if (e.type === 'pointerdown') eats = !ended && covered((e as PointerEvent).clientX * k, (e as PointerEvent).clientY * k);
    if (eats) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
    end();
  };
  const step = (now: number): void => {
    try {
      if (!pieces) {
        // One picture of the desk has to be on the screen below before the first piece opens.
        if (drawn() || now - began > WAITS_MS) {
          if (calm()) return end();
          const s = measure(document, 1, k, over.width, over.height, { x: 0, y: 0, w: 0, h: 0 });
          if (!s) return end();
          pieces = piecesOf(s, written(), price).sort((a, b) => a.far - b.far);
          opened = now;
        }
      } else {
        open = Math.min(1, (now - opened) / OPENS_MS);
        dot.hidden = open > 0;
        for (const one of pieces) if (one.far <= open) pen?.clearRect(one.x, one.y, one.w, one.h);
        if (open >= 1) return end();
      }
      raf = requestAnimationFrame(step);
    } catch {
      end();
    }
  };
  // The page itself may be drawn larger or smaller than one to one, and the picture never is.
  sheet.style.cssText = 'position:fixed;inset:0;z-index:100;contain:strict;pointer-events:none';
  sheet.style.zoom = String(1 / (Number(document.documentElement.style.zoom) || 1));
  sheet.setAttribute('aria-hidden', 'true');
  over.style.cssText = `display:block;width:${over.width / k}px;height:${over.height / k}px`;
  // The last price goes on breathing as it did in the film, by the same clock, so nobody looks at a picture that stands still.
  dot.style.cssText = `position:absolute;left:${price[0] / k}px;top:${price[1] / k}px;width:14px;height:14px;margin:-7px;border-radius:50%;background:radial-gradient(#fff 0 22%,rgb(255 255 255/.34) 24%,transparent 70%)`;
  sheet.append(over, dot);
  document.body.append(sheet);
  if (!calm())
    dot.animate?.(BREATH, { duration: BREATH_MS, iterations: Infinity, delay: -(Date.now() % BREATH_MS), easing: 'ease-in-out' });
  for (const one of ENDS) window.addEventListener(one, end, { capture: true, passive: true });
  for (const one of PRESS) window.addEventListener(one, press, true);
  window.addEventListener('resize', end);
  late = setTimeout(end, WAITS_MS + OPENS_MS + 500);
  raf = requestAnimationFrame(step);
}
/** The film breathes the same way (its own page says so in the same numbers). */
const BREATH_MS = 2_400,
  BREATH: Keyframe[] = [
    { transform: 'scale(1)', opacity: 0.9 },
    { transform: 'scale(1.7)', opacity: 0.35 },
    { transform: 'scale(1)', opacity: 0.9 },
  ];
