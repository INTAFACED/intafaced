/**
 * The small chart of a price's last day, wherever one stands: in a tile, in a row, on a card. All of them share one frame, one eye on their size and one
 * on whether they can be seen. One is drawn again only when a dot of it would lie elsewhere. Under the mouse it answers at once: the moment, the price and
 * how far that was from a day ago. It is a picture and nothing else: pressing it presses what it stands on.
 */
import { memo, useLayoutEffect, useRef, type JSX } from 'react';
import type { Market, MarketId } from '../../plug.ts';
import { onBlank } from '../../base/blank.ts';
import type { PathPoint } from '../../plug/markets.ts';
import { hour, pct, priced, useDay, useMarket } from '../columns/kit.tsx';
import { forget, ink, lay, LEAST, under, type Kind, type Slot } from './small-ink.ts';
import { look } from './tone.ts';

/** What the hand is on, in words. */
export interface Hand {
  at: string;
  price: string;
  change: string;
  tone: 'up' | 'down' | '';
}
interface Shows {
  path: readonly PathPoint[] | undefined;
  kind: Kind;
  tone: 'up' | 'down' | '';
  m: Market | null;
  waits: number | undefined;
  hand: ((h: Hand | null) => void) | undefined;
}

const by = new WeakMap<Element, Chart>(),
  all = new Set<Chart>(),
  due = new Set<Chart>();
let frame = 0;
/**
 * The one under the hand comes first, then the empty places somebody looks at, then the rest. Of each the big ones, which say "Waiting for history" until
 * then, before the lines in the lists.
 */
const turnOf = (c: Chart): number => (c.held ? 0 : (c.awaited ? 1 : 3) + (c.shows?.kind === 'tile' ? 0 : 1));
/**
 * Never more of a frame than this, in ms, so that the page stays free to answer: the rest follow in the next, a sixtieth of a second later. Where somebody
 * looks at an empty place that has its line by now, half a frame goes to such places. That happens once for each.
 */
const [USUAL_MS, FIRST_MS] = [1.1, 8];
function draw(): void {
  frame = 0;
  const now = [...due].sort((a, b) => turnOf(a) - turnOf(b)),
    t = performance.now();
  for (const [i, c] of now.entries()) {
    due.delete(c);
    c.draw();
    if (due.size && performance.now() - t > (now[i + 1]?.awaited ? FIRST_MS : USUAL_MS)) {
      frame = requestAnimationFrame(draw);
      return;
    }
  }
}
const book = (c: Chart): void => {
  due.add(c);
  frame ||= requestAnimationFrame(draw);
};
/** The browser's own count of the dots, unless it plainly forgot how sharp the screen is. */
const dots = (said: number | undefined, px: number): number => {
  const n = px * devicePixelRatio;
  return said !== undefined && Math.abs(said - n) < 2 ? said : Math.round(n);
};
/** How far outside the page one is drawn already, in px: a thumb throws a page further in one frame than a wheel does. */
const AHEAD = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches ? 400 : 99;
let size: ResizeObserver | null = null,
  sight: IntersectionObserver | null = null;
function watch(el: HTMLCanvasElement): void {
  if (!size) {
    // Batch layout reads before scheduling canvas resizes/draws via the 1.1 ms rAF budget (avoids N forced reflows on Markets mount).
    size = new ResizeObserver((l) => {
      const high = innerHeight;
      const ready: Chart[] = [];
      for (const e of l) {
        const c = by.get(e.target);
        if (!c) continue;
        const b = e.devicePixelContentBoxSize?.[0],
          r = e.target.getBoundingClientRect();
        c.W = dots(b?.inlineSize, r.width);
        c.H = dots(b?.blockSize, r.height);
        c.w = e.contentRect.width;
        c.near = r.bottom > -AHEAD && r.top < high + AHEAD;
        c.seen = r.bottom > 0 && r.top < high;
        c.drawn = '';
        if (c.near) ready.push(c);
      }
      for (const c of ready) book(c);
    });
    sight = new IntersectionObserver(
      (l) => {
        for (const e of l) {
          const c = by.get(e.target);
          if (c && c.near !== e.isIntersecting) {
            c.near = e.isIntersecting;
            if (c.near) book(c);
          }
        }
      },
      { rootMargin: `${AHEAD}px` },
    );
    look.watch(() => {
      for (const c of all) {
        c.drawn = '';
        book(c);
      }
    });
    void document.fonts?.load('480 9.5px Glass').then(() => {
      forget();
      for (const c of all)
        if (c.shows?.kind === 'tile') {
          c.drawn = '';
          book(c);
        }
    });
  }
  try {
    size.observe(el, { box: 'device-pixel-content-box' });
  } catch {
    size.observe(el);
  }
  sight!.observe(el);
}

/** The words beside the hand, for a chart that has no figures of its own near it. There is one, and it moves. */
interface Tag {
  box: HTMLElement;
  at: HTMLElement;
  price: HTMLElement;
  change: HTMLElement;
}
function tagIn(root: HTMLElement): Tag {
  const box = document.createElement('div'),
    at = document.createElement('span'),
    price = document.createElement('b'),
    change = document.createElement('i');
  box.className = 'small-tag';
  box.append(at, price, change);
  root.append(box);
  return { box, at, price, change };
}
let tag: Tag | null = null,
  tagged: Chart | null = null;
function hush(c: Chart): void {
  if (tagged !== c) return;
  tagged = null;
  if (tag) tag.box.hidden = true;
}
function tell(c: Chart, h: Hand, x: number): void {
  const root = c.el.closest<HTMLElement>('.glass') ?? document.body;
  if (tag?.box.parentElement !== root) {
    tag?.box.remove();
    tag = tagIn(root);
  }
  tagged = c;
  tag.box.hidden = false;
  tag.at.textContent = h.at;
  tag.price.textContent = h.price;
  tag.change.textContent = h.change;
  tag.change.className = h.tone;
  const R = root.getBoundingClientRect(),
    z = R.width / (root.clientWidth || 1) || 1,
    r = c.el.getBoundingClientRect(),
    w = tag.box.offsetWidth,
    mid = (r.left - R.left) / z + x,
    top = (r.top - R.top) / z;
  tag.box.style.transform = `translate(${Math.round(Math.max(6, Math.min(root.clientWidth - w - 6, mid - w / 2)))}px,${Math.round(top > 40 ? top - 25 : (r.bottom - R.top) / z + 5)}px)`;
}

class Chart {
  /** Its size in dots, and its width in px. Asking the page for it while a price changes would make the page lay itself out at once. */
  W = 0;
  H = 0;
  w = 0;
  near = true;
  /** It lay in the window when its size was last read. */
  seen = false;
  /** Its line has been drawn once. */
  private lined = false;
  drawn = '';
  shows: Shows | null = null;
  private on: Slot | null = null;
  private x: number | null = null;
  private g: CanvasRenderingContext2D | null = null;
  private readonly off: () => void;
  readonly el: HTMLCanvasElement;
  get held(): boolean {
    return this.x !== null;
  }
  /** Somebody looks at its empty place, and its line is here. */
  get awaited(): boolean {
    return this.seen && !this.lined && (this.shows?.path?.length ?? 0) >= LEAST;
  }
  constructor(el: HTMLCanvasElement) {
    this.el = el;
    by.set(el, this);
    all.add(this);
    watch(el);
    const offBlank = onBlank(el, () => {
      this.drawn = '';
      book(this);
    });
    const move = (e: PointerEvent): void => {
      if (e.pointerType === 'touch') return;
      const r = el.getBoundingClientRect();
      this.x = (e.clientX - r.left) / (r.width / (el.clientWidth || 1) || 1);
      book(this);
    };
    const leave = (): void => {
      this.x = null;
      book(this);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerleave', leave);
    this.off = () => {
      offBlank();
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerleave', leave);
    };
  }
  set(s: Shows): void {
    const was = this.shows;
    if (was && was.path === s.path && was.kind === s.kind && was.tone === s.tone && was.m === s.m && was.waits === s.waits) {
      this.shows = s;
      return;
    }
    this.shows = s;
    if (this.W) book(this);
  }
  draw(): void {
    const { shows: s, el, W, H } = this;
    if (!s || !W || !H || !this.near) return;
    const k = W / (this.w || 1),
      a = {
        path: s.path,
        W,
        H,
        k,
        kind: s.kind,
        tone: s.tone,
        waits: s.waits,
        write: s.m ? (p: number) => priced(s.m, String(p)) : undefined,
      },
      l = lay(a);
    const on = l && this.x !== null ? under(l, this.x * k) : null,
      key = `${l?.key ?? ''}|${on ? on.x : ''}`,
      moved = (on?.i ?? -1) !== (this.on?.i ?? -1) || (on && key !== this.drawn);
    this.on = on;
    if (key !== this.drawn || !l) {
      if (el.width !== W) el.width = W;
      if (el.height !== H) el.height = H;
      ink((this.g ??= el.getContext('2d')!), a, l, on);
      // The path can arrive several frames before this canvas gets its turn to draw.
      if (s.kind === 'tile') el.toggleAttribute('data-drawn', !!l);
      this.drawn = key;
      this.lined ||= !!l;
    }
    if (!on) {
      if (moved || tagged === this) {
        s.hand?.(null);
        hush(this);
      }
      return;
    }
    if (!moved) return;
    const p = s.path![on.i]!,
      h: Hand = {
        at: p.at === undefined ? '' : on.i === s.path!.length - 1 ? 'now' : hour(p.at),
        price: p.p === undefined ? '' : priced(s.m, String(p.p)),
        change: pct(p.v.toFixed(8)),
        tone: p.v > 0.00005 ? 'up' : p.v < -0.00005 ? 'down' : '',
      };
    if (s.hand) s.hand(h);
    else tell(this, h, on.x / k);
  }
  gone(): void {
    this.off();
    by.delete(this.el);
    all.delete(this);
    due.delete(this);
    size?.unobserve(this.el);
    sight?.unobserve(this.el);
    hush(this);
  }
}

interface Props {
  path: readonly PathPoint[] | undefined;
  /** Its market: then prices can be said. */ m?: Market | null;
  kind?: Kind;
  /** Its colour. Without one it goes by where it stands against a day ago. */ tone?: 'up' | 'down' | '' | undefined;
  /** A price that something of theirs waits for. */ waits?: number | undefined;
  w?: number;
  h?: number;
  /** Hears what the mouse is on, in place of the small words beside it. */ hand?: (h: Hand | null) => void;
}
export const Small = memo(function Small({ path, m = null, kind = 'row', tone, waits, w, h, hand }: Props): JSX.Element {
  const el = useRef<HTMLCanvasElement>(null),
    chart = useRef<Chart | null>(null),
    end = path?.at(-1)?.v ?? 0;
  useLayoutEffect(() => {
    const c = (chart.current = new Chart(el.current!));
    return () => c.gone();
  }, []);
  useLayoutEffect(() => {
    chart.current!.set({ path, kind, tone: tone ?? (end >= 0 ? 'up' : 'down'), m, waits, hand });
  });
  return <canvas ref={el} className={`way small ${kind}`} style={w ? { width: w, height: h } : undefined} aria-hidden />;
});
/** A share's line wears the colour of the figure beside it, which counts from New York's close. Undefined: it counts 24 hours, as the line does. */
export function useSinceTone(id: MarketId): 'up' | 'down' | undefined {
  const { move, closed } = useDay(id);
  return closed === null ? undefined : Number(move) < 0 ? 'down' : 'up';
}
/** The same, for a list that knows only which market it is. */
export function SmallOf({ id, tone, ...p }: Omit<Props, 'm'> & { id: MarketId }): JSX.Element {
  return <Small {...p} tone={useSinceTone(id) ?? tone} m={useMarket(id)} />;
}
