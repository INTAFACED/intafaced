import { totals } from './measure.ts';
/**
 * How glass moves when a hand lets go of it. It keeps the speed the finger had, never swings past where it goes, and is there in about a third
 * of a second. The way is worked out once and handed to the browser as a whole, so it stays even while the page is busy with prices; and at
 * every moment of it we know where the glass is, so a finger can take it out of the air.
 */
/** How stiff the spring is, per ms. */
const W = 0.021;
const calm = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
const soft = (x: number): number => {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
};

/** One thing that moves, and how it looks at a place. */
export interface Part {
  el: HTMLElement;
  /** `::before`: the page keeps it in the variable `--body`, a flight moves it by itself. */ pseudo?: boolean;
  css: Readonly<Record<string, string>>;
}
/** `p`: how far it is from where it rests, in px. `k`: how much of it is still the line it came out of, 0 to 1. */
export type Draw = (p: number, k: number) => readonly Part[];

export class Slide {
  p = 0;
  k = 0;
  private run: {
    all: Animation[];
    p(t: number): number;
    k(t: number): number;
    ms: number;
    end(): void;
    timer: ReturnType<typeof setTimeout>;
  } | null = null;
  constructor(
    private readonly draw: Draw,
    /** Who asked for less movement sees its first part fade in its place. */ private readonly fades = false,
  ) {}
  get flying(): boolean {
    return this.run !== null;
  }
  /** Takes it out of the air, exactly where the eye sees it. Says how fast it was, in px a ms. */
  hold(): number {
    const r = this.run;
    if (!r) return 0;
    const t = Math.min(r.ms, Number(r.all[0]?.currentTime ?? 0));
    this.p = r.p(t);
    this.k = r.k(t);
    this.drop();
    this.lay(this.p, this.k);
    return t >= r.ms ? 0 : (r.p(t + 4) - r.p(t)) / 4;
  }
  private drop(): void {
    const r = this.run;
    if (!r) return;
    this.run = null;
    clearTimeout(r.timer);
    for (const a of r.all) {
      a.onfinish = null;
      a.cancel();
    }
  }
  private lay(p: number, k: number): void {
    for (const { el, pseudo, css } of this.draw(p, k)) {
      if (pseudo) el.style.setProperty('--body', css['opacity'] ?? '1');
      else for (const [n, v] of Object.entries(css)) el.style.setProperty(n, v);
    }
  }
  /** Stands there now: under a finger. */
  set(p: number, k = this.k): void {
    this.drop();
    this.p = p;
    this.k = k;
    this.lay(p, k);
  }
  /** Flies there from where it is, beginning with speed `v`. */
  go(to: number, v: number, kTo: number, done?: () => void, /** It is out of sight here, and needn't fly further. */ until?: number): void {
    this.hold();
    const from = this.p,
      k0 = this.k,
      a = from - to;
    // Thrown towards its place it would swing past it; it may come as fast as it can stop.
    const v_ = until === undefined ? (a > 0 ? Math.max(v, -W * a) : Math.min(v, -W * a)) : v,
      b = v_ + W * a,
      p = (t: number): number => to + (a + b * t) * Math.exp(-W * t);
    let ms = 96;
    while (ms < 700 && (until !== undefined ? p(ms) < until : Math.abs(p(ms) - to) > 0.35)) ms += 8;
    // Out of a line it is glass at once; back into one it stays glass until it is nearly there.
    const k = (t: number): number =>
      k0 === kTo ? kTo : kTo < k0 ? kTo + (k0 - kTo) * (1 - soft(t / 170)) : k0 + (kTo - k0) * soft((t - 30) / Math.max(120, ms - 60));
    this.p = to;
    this.k = kTo;
    const start = performance.now();
    const still = !!calm?.matches,
      end = (): void => {
        if (this.run?.end !== end) return;
        if (this.fades) {
          totals.sheetMoves++;
          totals.sheetIntendedMs += this.run.ms;
          totals.sheetElapsedMs += performance.now() - start;
        }
        this.drop();
        done?.();
      };
    if ((still && (!this.fades || Math.abs(a) < 1)) || document.hidden || typeof Element.prototype.animate !== 'function') {
      this.lay(to, kTo);
      this.run = null;
      done?.();
      return;
    }
    const n = still ? 1 : Math.ceil(ms / 16),
      last = still ? 130 : ms,
      shown = Array.from({ length: n + 1 }, (_, i) =>
        still
          ? this.draw(to > 1 ? from : to, kTo).map((x, j) => ({
              ...x,
              css: j ? x.css : { ...x.css, opacity: to > 1 === (i === 0) ? '1' : '0' },
            }))
          : this.draw(i === n ? to : p((i / n) * ms), k((i / n) * ms)),
      );
    this.lay(to, kTo);
    const all = shown[0]!.map((x, j) =>
      x.el.animate(
        shown.map((s) => s[j]!.css as Keyframe),
        { duration: last, easing: 'linear', fill: 'both', ...(x.pseudo ? { pseudoElement: '::before' } : {}) },
      ),
    );
    this.run = { all, p, k, ms: last, end, timer: setTimeout(end, last + 600) };
    if (all[0]) all[0].onfinish = end;
    else end();
  }
}

/** Pulled where it can't go it gives a little, less and less. */
export const give = (x: number, room = 60): number => (x * room * 0.5) / (Math.abs(x) * 0.5 + room);

// ---- what lies behind a sheet: it steps back while the sheet comes, and forward again with the finger
const depths = new WeakMap<HTMLElement, Slide>();
/** `p` runs from 0, stepped back, to 1000, in its place. The page itself and a sheet under a sheet step back alike; that one also goes up a little, so that its edge shows. */
export function depthOf(el: HTMLElement): Slide {
  let s = depths.get(el);
  if (!s) {
    const sheet = el.classList.contains('sh');
    s = new Slide((p) => {
      const f = Math.max(0, Math.min(1, p / 1000));
      return [{ el, css: { scale: String(0.955 + 0.045 * f), ...(sheet ? { translate: `0 ${(-9 * (1 - f)).toFixed(2)}px` } : {}) } }];
    });
    s.p = 1000;
    depths.set(el, s);
  }
  return s;
}
/** Back in its place: nothing of the movement stays on it. */
export const rest = (el: HTMLElement): void => {
  el.style.removeProperty('scale');
  el.style.removeProperty('translate');
};
