/**
 * What fingers do to the big chart of the phone. Quickly sideways the candles come along, and go on when they are thrown; two fingers zoom around the place
 * between them; a finger that rests reads the candle under it, and from there up or down it takes a price in hand. A clean tap points at a price, and
 * nothing else does: not a finger that moved, not one that stopped the page or the candles, and none of two.
 */
interface Point {
  clientX: number;
  clientY: number;
}
export interface Board {
  /** How wide the candles have it. Beside them stand the prices. */
  readonly plot: number;
  halt(): boolean;
  pan(dx: number, dy: number): void;
  fling(speed: number): void;
  pinched(x: number): { bar: number; place: number };
  spread(from: { bar: number; place: number }, by: number, x: number): void;
  squeeze(dy: number): void;
  readAt(x: number | null): void;
}
/** Something on the chart that goes along with one finger: a line of theirs, a shape that is being drawn, an end of one that is picked. */
export interface Hand {
  /** The finger rests where it came down. */
  rests?(): void;
  /** `rested`: it did so before it moved. By its own clock: a busy page hears of a move late. */
  go(x: number, y: number, rested: boolean): void;
  /** The finger has left. True: it only tapped, and that means what a tap there always means. */
  end(x: number, y: number, moved: boolean): boolean;
  /** Something else began: nothing comes of it. */
  drop(): void;
}
export interface Told {
  board(): Board | null;
  /** What the finger takes in hand where it comes down. */
  hand?(x: number, y: number): Hand | null;
  /** The height of the line that can be pulled, when the finger is on it or on its price. */
  takes(at: { x: number; y: number }): number | null;
  /** The line is in the hand, or was let go. */
  holds(on: boolean, at: Point | null): void;
  pull(y: number): void;
  tap(x: number, y: number): void;
  /** A clean tap on the line itself. */
  off(): void;
  /** The chart has the page to itself: up and down moves the prices instead of the page. */
  whole(): boolean;
}
/** So far a finger may go and still be a tap, and so long it rests before it reads. */
export const SLOP = 8,
  RESTS = 230,
  /** Sooner than that it aims, as on the order book: nothing else can be meant there. */ AIMS = 170;

export function thumb(el: HTMLElement, on: Told): () => void {
  type Mode = 'rest' | 'pan' | 'scale' | 'read' | 'line' | 'hand' | 'pinch' | 'gone' | null;
  let mode: Mode = null,
    hand: Hand | null = null,
    x0 = 0,
    y0 = 0,
    t0 = 0,
    /** Where the last move left it. */ x = 0,
    y = 0,
    free = false,
    /** It only stopped what was moving. */ stops = false,
    moved = false,
    /** It reads and hasn't said yet whether it goes along the candles or takes a price. */ waits = false,
    from = 0,
    apart = 1,
    held = { bar: 1, place: 0 },
    timer: ReturnType<typeof setTimeout> | undefined,
    trace: { t: number; x: number }[] = [],
    rolled = -1e9;
  const place = (t: Point): { x: number; y: number; z: number } => {
    const r = el.getBoundingClientRect(),
      z = r.width / (el.offsetWidth || 1) || 1;
    return { x: (t.clientX - r.left) / z, y: (t.clientY - r.top) / z, z };
  };
  const keep = (e: Event): void => {
    if (e.cancelable) e.preventDefault();
  };
  /** Whatever it was doing ends here, and nothing comes of it. */
  const drop = (next: Mode = null): void => {
    clearTimeout(timer);
    if (mode === 'read') on.board()?.readAt(null);
    if (mode === 'line') on.holds(false, null);
    if (mode === 'hand') hand?.drop();
    hand = null;
    if (mode === 'pan' || mode === 'scale' || mode === 'pinch') on.board()?.fling(0);
    mode = next;
    trace = [];
  };
  const start = (t: Point, e: Event): void => {
    drop();
    const b = on.board(),
      p = place(t);
    if (!b) return;
    const flows = e.timeStamp - rolled < 90;
    x0 = x = t.clientX;
    y0 = y = t.clientY;
    t0 = e.timeStamp;
    moved = waits = free = false;
    stops = b.halt() || flows;
    hand = flows ? null : (on.hand?.(p.x, p.y) ?? null);
    if (hand) {
      keep(e);
      mode = 'hand';
      timer = setTimeout(() => {
        if (mode === 'hand' && !moved) hand?.rests?.();
      }, AIMS);
      return;
    }
    const line = flows ? null : on.takes(p);
    if (line !== null) {
      keep(e);
      mode = 'line';
      from = line;
      on.holds(true, t);
      return;
    }
    mode = 'rest';
    if (!flows && p.x < b.plot)
      timer = setTimeout(() => {
        if (mode !== 'rest') return;
        mode = 'read';
        waits = true;
        on.board()?.readAt(p.x);
      }, RESTS);
  };
  const go = (t: Point, e: Event): void => {
    const b = on.board();
    if (!mode || mode === 'gone' || mode === 'pinch' || !b) return;
    const p = place(t),
      dx = t.clientX - x0,
      dy = t.clientY - y0,
      far = Math.hypot(dx, dy);
    // A busy page heard of this move late, and took a quick finger for one that rests. Its own clock knows better.
    if (mode === 'read' && waits && e.timeStamp - t0 < RESTS) {
      b.readAt(null);
      waits = false;
      mode = 'rest';
    }
    if (mode === 'rest') {
      if (far <= SLOP) {
        // An iPhone begins to scroll when the first move is let through, and a finger that rested here isn't going to.
        if (e.timeStamp - t0 > RESTS - 20 || on.whole()) keep(e);
        return;
      }
      moved = true;
      clearTimeout(timer);
      if (!e.cancelable || (!on.whole() && Math.abs(dy) >= Math.abs(dx))) {
        mode = 'gone';
        return;
      }
      mode = on.whole() && p.x > b.plot ? 'scale' : 'pan';
      free = on.whole() && Math.abs(dy) > Math.abs(dx) * 2;
      // It begins where the finger is now, so that nothing jumps by what it took to know what is meant.
      x = t.clientX;
      y = t.clientY;
      trace = [{ t: e.timeStamp, x }];
      keep(e);
      return;
    }
    keep(e);
    if (mode === 'hand') {
      if (!moved) {
        if (far <= SLOP) return;
        free = e.timeStamp - t0 >= AIMS;
      }
      moved = true;
      clearTimeout(timer);
      hand?.go(p.x, p.y, free);
      return;
    }
    if (mode === 'line') {
      moved = true;
      on.holds(true, t);
      on.pull(from + (t.clientY - y0) / p.z);
      return;
    }
    if (mode === 'read') {
      if (waits) {
        if (far <= 5) return;
        waits = false;
        moved = true;
        if (Math.abs(dy) > Math.abs(dx)) {
          b.readAt(null);
          mode = 'line';
          from = p.y;
          y0 = t.clientY;
          on.holds(true, t);
          on.pull(p.y);
          return;
        }
      }
      b.readAt(p.x);
      return;
    }
    const by = (t.clientX - x) / p.z,
      down = (t.clientY - y) / p.z;
    x = t.clientX;
    y = t.clientY;
    if (mode === 'scale') {
      b.squeeze(down);
      return;
    }
    b.pan(by, free ? down : 0);
    trace.push({ t: e.timeStamp, x });
    while (trace.length > 2 && e.timeStamp - trace[1]!.t > 70) trace.shift();
  };
  const stop = (t: Point, e: Event): void => {
    const b = on.board(),
      was = mode,
      a = trace[0],
      z = trace.at(-1);
    if (was === 'pan' && b && a && z) {
      const speed = z.t > a.t && e.timeStamp - z.t < 50 ? (z.x - a.x) / (z.t - a.t) : 0;
      mode = null;
      clearTimeout(timer);
      b.fling(speed);
      return;
    }
    if (was === 'hand' && hand) {
      const it = hand,
        p = place(t),
        quick = e.timeStamp - t0 < RESTS + 120;
      hand = null;
      drop();
      if (it.end(p.x, p.y, moved) && quick) on.tap(p.x, p.y);
      return;
    }
    // A busy page is told late that the finger has left: the finger's own time says how long it was there.
    const off = was === 'line' && !moved && on.whole() && e.timeStamp - t0 < RESTS + 120,
      tapped = !moved && !stops && (was === 'rest' || was === 'read') && e.timeStamp - t0 < RESTS + 120;
    drop();
    if (off) on.off();
    if (!tapped) return;
    const p = place(t);
    on.tap(p.x, p.y);
  };
  const two = (e: TouchEvent): [Point, Point] => [e.touches[0]!, e.touches[1]!];
  const wide = ([a, b]: [Point, Point]): number => Math.max(24, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY));
  const ts = (e: TouchEvent): void => {
      if (e.touches.length === 1) {
        document.addEventListener('touchstart', beside, { capture: true, passive: true });
        start(e.touches[0]!, e);
        return;
      }
      const b = on.board();
      if (e.touches.length > 2 || e.targetTouches.length < 2 || !b) return drop('gone');
      keep(e);
      drop('pinch');
      moved = true;
      const both = two(e),
        mid = place({ clientX: (both[0].clientX + both[1].clientX) / 2, clientY: 0 });
      apart = wide(both);
      held = b.pinched(Math.min(mid.x, b.plot));
    },
    tm = (e: TouchEvent): void => {
      if (mode !== 'pinch') {
        if (e.touches.length === 1) go(e.touches[0]!, e);
        return;
      }
      keep(e);
      const b = on.board();
      if (e.touches.length !== 2 || !b) return;
      const both = two(e);
      b.spread(held, wide(both) / apart, Math.min(b.plot, place({ clientX: (both[0].clientX + both[1].clientX) / 2, clientY: 0 }).x));
    },
    te = (e: TouchEvent): void => {
      if (!e.touches.length) {
        document.removeEventListener('touchstart', beside, true);
        if (e.changedTouches[0] && mode !== 'pinch') stop(e.changedTouches[0], e);
        else drop();
        return;
      }
      if (mode !== 'pinch' || e.touches.length > 1) return;
      // One of the two stays: it goes on moving the candles, and it was never a tap.
      const t = e.touches[0]!;
      mode = 'pan';
      free = false;
      x = t.clientX;
      y = t.clientY;
      trace = [{ t: e.timeStamp, x }];
    },
    tc = (): void => {
      document.removeEventListener('touchstart', beside, true);
      drop();
    };
  /** A second finger that comes down anywhere else: the whole gesture means something else. */
  const beside = (e: TouchEvent): void => {
    if (!(e.target instanceof Node && el.contains(e.target))) drop('gone');
  };
  let mouse = false;
  const md = (e: PointerEvent): void => {
      if (e.pointerType !== 'mouse' || e.button) return;
      mouse = true;
      el.setPointerCapture(e.pointerId);
      start(e, e);
    },
    mm = (e: PointerEvent): void => {
      if (mouse) go(e, e);
    },
    mu = (e: PointerEvent): void => {
      if (!mouse) return;
      mouse = false;
      stop(e, e);
    };
  const wheel = (e: WheelEvent): void => {
    const b = on.board();
    if (!b || (!e.ctrlKey && Math.abs(e.deltaY) >= Math.abs(e.deltaX) && !on.whole())) return;
    keep(e);
    if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) b.pan(-e.deltaX, 0);
    else {
      const at = Math.min(place(e).x, b.plot);
      b.spread(b.pinched(at), Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) * 0.006), at);
    }
  };
  const page = el.closest('.sh-body'),
    roll = (e: Event): void => {
      rolled = e.timeStamp;
    };
  page?.addEventListener('scroll', roll, { passive: true });
  el.addEventListener('touchstart', ts, { passive: false });
  el.addEventListener('touchmove', tm, { passive: false });
  el.addEventListener('touchend', te);
  el.addEventListener('touchcancel', tc);
  el.addEventListener('pointerdown', md);
  el.addEventListener('pointermove', mm);
  el.addEventListener('pointerup', mu);
  el.addEventListener('wheel', wheel, { passive: false });
  // Safari zooms the whole page with two fingers unless this is refused too.
  el.addEventListener('gesturestart', keep);
  return () => {
    tc();
    page?.removeEventListener('scroll', roll);
    el.removeEventListener('touchstart', ts);
    el.removeEventListener('touchmove', tm);
    el.removeEventListener('touchend', te);
    el.removeEventListener('touchcancel', tc);
    el.removeEventListener('pointerdown', md);
    el.removeEventListener('pointermove', mm);
    el.removeEventListener('pointerup', mu);
    el.removeEventListener('wheel', wheel);
    el.removeEventListener('gesturestart', keep);
  };
}
