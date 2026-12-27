/**
 * A finger on a picture of prices. On a chart that is only looked at it shows a line, the time and the exact price at once, above the thumb.
 * Where a price can be pointed at, a touch puts a line there, and so does a finger that rests and then goes up or down; sideways it still reads the time.
 * On one with a line of yours it takes that line by its own place, never by jumping to the finger, and a loupe over the thumb says the price
 * and what it costs in the same moment. Everything else on the picture still scrolls the page. Crossing the entry, a stop or a target ticks.
 */
import { useEffect, useLayoutEffect, useRef, useState, type JSX, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { fromPixel, toPixel } from '../../base/dec.ts';
import type { Candle, Dec, Market } from '../../plug.ts';
import { words, type Mark, type Span } from '../columns/chart.tsx';
import { day, hour, pct, priced, tone } from '../columns/kit.tsx';
import { tick } from './touch.ts';

/** Where the price of the line that can be dragged is drawn, to the right edge. It moves aside when another one needs the room; its line doesn't. */
export interface Grip {
  left: number;
  top: number;
  bottom: number;
}
/** What a chart says about itself each time it was drawn. While a line is dragged `still` keeps its prices in their place. */
export interface Seen {
  lo: number;
  hi: number;
  top: number;
  bottom: number;
  plot: number;
  pitch: number;
  bars: readonly Candle[];
  /** Null: no line in this picture can be taken. */ grip: Grip | null;
  still: { current: { lo: number; hi: number } | null };
  again(): void;
}
/** The line in hand: the first one marked `new`, or else the one that can be taken where it stands. */
export const lineOf = (marks: readonly Mark[]): Mark | undefined => marks.find((q) => q.kind === 'new') ?? marks.find((q) => q.grab);
/** How near the line a finger takes it, in px, and how far beside its price. */
const NEAR = 30,
  BESIDE = 11;
/**
 * The height at which a finger takes the line, or null when it touches neither the line nor its price. It is always the line's own height, also
 * when its price is drawn aside or at the edge of the picture: so the price stays what it is until the finger moves, and then goes as far as the finger.
 */
export function takes(at: { x: number; y: number }, line: number | null, grip: Grip | null): number | null {
  if (line === null) return null;
  const held = grip !== null && at.x >= grip.left - BESIDE && at.y >= grip.top - BESIDE && at.y <= grip.bottom + BESIDE;
  return held || Math.abs(at.y - line) <= NEAR ? line : null;
}
interface Props {
  m: Market | null;
  marks: readonly Mark[];
  span?: Span;
  /** The line that can be dragged is the one marked `new`. */ drag?: ((p: Dec) => void) | undefined;
  /** Besides reading the time, a touch or a slow finger up or down puts that line at its price. */ point?: ((p: Dec) => void) | undefined;
  /** What it would cost or bring there. */ says?: ReactNode;
  children: ReactNode;
}

export function Finger({ m, marks, span = '1D', drag, point, says, children }: Props): JSX.Element {
  const box = useRef<HTMLDivElement>(null),
    rule = useRef<HTMLElement>(null),
    dot = useRef<HTMLElement>(null),
    tag = useRef<HTMLElement>(null),
    loupe = useRef<HTMLDivElement>(null),
    glass = useRef<HTMLCanvasElement>(null),
    spot = useRef({ x: 0, y: 0 }),
    [held, hold] = useState(false),
    latest = useRef({ m, marks, span, drag, point });
  latest.current = { m, marks, span, drag, point };
  const seen = (): Seen | null => (box.current?.querySelector('canvas') as (HTMLCanvasElement & { seen?: Seen }) | null)?.seen ?? null;
  useEffect(() => {
    const el = box.current!;
    let x0 = 0,
      y0 = 0,
      t0 = 0,
      on = false,
      grabbed = false,
      moved = false,
      mine_ = false,
      from = 0,
      /** The page was still moving under the finger: that touch only stops it. */ flows = false,
      rolled = -1e9,
      was: number | null = null;
    const at = (t: { clientX: number; clientY: number }): [number, number] => {
      const r = el.getBoundingClientRect(),
        z = r.width / (el.offsetWidth || 1) || 1;
      return [(t.clientX - r.left) / z, (t.clientY - r.top) / z];
    };
    const zoom = (): number => el.getBoundingClientRect().height / (el.offsetHeight || 1) || 1;
    /** Ticks when a price passes one of the lines that end or began a trade. */
    const cross = (now: number, skip?: string): void => {
      if (was !== null)
        for (const q of latest.current.marks)
          if (['entry', 'stop', 'target', 'end', 'alert'].includes(q.kind) && q.kind !== skip) {
            const v = toPixel(q.price);
            if (was < v !== now < v) {
              tick(q.kind === 'entry' ? 9 : 6);
              break;
            }
          }
      was = now;
    };
    const look = (x: number, y: number): void => {
      const s = seen();
      if (!s?.bars.length || !rule.current || !tag.current || !dot.current) return;
      const { m: market, span: how } = latest.current,
        n = s.bars.length,
        i = Math.max(0, Math.min(n - 1, Math.floor((x - (s.plot - n * s.pitch)) / s.pitch))),
        b = s.bars[i]!,
        last = s.bars[n - 1]!,
        X = s.plot - (n - i) * s.pitch + s.pitch / 2,
        Y = s.bottom - ((b.c - s.lo) / (s.hi - s.lo || 1)) * (s.bottom - s.top);
      if (!on) {
        on = true;
        el.dataset['on'] = '';
      }
      cross(b.c);
      const by = last.c && b.c ? String(last.c / b.c - 1) : null,
        [w, p, c] = [...tag.current.children] as HTMLElement[];
      w!.textContent = how === '1D' || how === '1W' ? `${day(b.t)}, ${hour(b.t)}` : day(b.t);
      p!.textContent = `${market?.quote === 'USDC' ? '$' : ''}${words(b.c, market)}`;
      c!.textContent = i === n - 1 ? 'now' : `${pct(by, 1)} since`;
      c!.className = i === n - 1 ? '' : tone(by, 3);
      const wide = tag.current.offsetWidth,
        room = el.offsetWidth - 10;
      rule.current.style.transform = `translateX(${X}px)`;
      dot.current.style.transform = `translate(${X}px,${Y}px)`;
      tag.current.style.transform = `translate(${Math.max(0, Math.min(room - wide, X - wide / 2))}px,${y < 44 ? -30 : 0}px)`;
    };
    const rest = (): void => {
      if (on) {
        on = false;
        delete el.dataset['on'];
      }
      if (grabbed) {
        grabbed = false;
        const s = seen();
        if (s) {
          s.still.current = null;
          s.again();
        }
        hold(false);
      }
      was = null;
    };
    const mine = (): number | null => {
      const s = seen(),
        q = lineOf(latest.current.marks);
      return s && q ? s.bottom - ((toPixel(q.price) - s.lo) / (s.hi - s.lo || 1)) * (s.bottom - s.top) : null;
    };
    const pull = (y: number): void => {
      const s = seen(),
        { m: market } = latest.current,
        put = latest.current.drag ?? latest.current.point;
      if (!s || !market || !put) return;
      const g = s.still.current ?? s,
        v = g.lo + ((s.bottom - y) / (s.bottom - s.top)) * (g.hi - g.lo);
      if (v > 0) {
        cross(v);
        put(fromPixel(v, market.priceStep(v.toFixed(8))));
      }
    };
    const start = (t: { clientX: number; clientY: number }, e: Event): void => {
      const [x, y] = at(t),
        s = seen();
      x0 = t.clientX;
      y0 = t.clientY;
      t0 = e.timeStamp;
      moved = mine_ = false;
      flows = e.timeStamp - rolled < 90;
      was = null;
      if (!s) return;
      const here = takes({ x, y }, mine(), s.grip);
      if (here === null) {
        if (!latest.current.drag) look(x, y);
        return;
      }
      if (e.cancelable) e.preventDefault();
      grab(here, t);
    };
    const grab = (at: number, t: { clientX: number; clientY: number }): void => {
      const s = seen();
      if (!s) return;
      grabbed = true;
      from = at;
      s.still.current = { lo: s.lo, hi: s.hi };
      spot.current = { x: t.clientX, y: t.clientY };
      tick(4);
      hold(true);
    };
    const go = (t: { clientX: number; clientY: number }, e: Event): void => {
      const [x, y] = at(t),
        dx = Math.abs(t.clientX - x0),
        dy = Math.abs(t.clientY - y0);
      if (dx + dy > 8) moved = true;
      // Only what the finger itself went counts: a sheet that grows under it moves the picture, not the price.
      if (grabbed) {
        if (e.cancelable) e.preventDefault();
        spot.current = { x: t.clientX, y: t.clientY };
        put();
        pull(from + (t.clientY - y0) / zoom());
        return;
      }
      if (!on) return;
      // Sideways, or after a moment of rest, the finger reads prices; quickly up or down it scrolls the page or throws the sheet.
      if (!mine_) {
        if (dx + dy < 3) {
          // An iPhone begins to scroll when the first move is let through, and a finger that rested here isn't going to.
          if (e.timeStamp - t0 > 220 && x < (seen()?.plot ?? 0) && e.cancelable) e.preventDefault();
          return;
        }
        if (dx > dy || (e.timeStamp - t0 > 220 && !latest.current.point)) mine_ = true;
        else if (e.timeStamp - t0 > 220 && x < (seen()?.plot ?? 0)) {
          if (e.cancelable) e.preventDefault();
          rest();
          grab(y - (t.clientY - y0) / zoom(), t);
          pull(y);
          return;
        } else {
          rest();
          return;
        }
      }
      if (e.cancelable) e.preventDefault();
      look(x, y);
    };
    const stop = (t: { clientX: number; clientY: number } | null): void => {
      // How long it rested says nothing: a busy page is told late that the finger has left.
      const tapped = !!t && !moved && !grabbed && !flows && !!(latest.current.drag ?? latest.current.point);
      rest();
      if (tapped) {
        const [x, y] = at(t);
        if (x < (seen()?.plot ?? 0)) {
          tick(4);
          pull(y);
        }
      }
    };
    // A second finger gives the whole gesture to the browser. Neither release is a price tap.
    let touching = false;
    const finishTouch = (): void => {
      touching = false;
      document.removeEventListener('touchstart', tc, true);
    };
    const tc = (): void => {
        finishTouch();
        rest();
      },
      ts = (e: TouchEvent): void => {
        if (e.touches.length !== 1) return tc();
        touching = true;
        // The next finger can land and leave outside this chart, without ever sending a move here.
        document.addEventListener('touchstart', tc, { capture: true, passive: true });
        start(e.touches[0]!, e);
      },
      tm = (e: TouchEvent): void => {
        if (!touching) return;
        if (e.touches.length !== 1) return tc();
        go(e.touches[0]!, e);
      },
      te = (e: TouchEvent): void => {
        if (!touching) return;
        if (e.touches.length) return tc();
        finishTouch();
        stop(e.changedTouches[0] ?? null);
      };
    let mouse = false;
    const md = (e: PointerEvent): void => {
        if (e.pointerType !== 'mouse') return;
        mouse = true;
        el.setPointerCapture(e.pointerId);
        start(e, e);
      },
      mm = (e: PointerEvent): void => {
        if (mouse) go(e, e);
      },
      mu = (e: PointerEvent): void => {
        if (mouse) {
          mouse = false;
          stop(e);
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
    };
  }, []);
  /** Over the thumb; where there is no room above, beside it. */
  const put = (): void => {
    const l = loupe.current;
    if (!l) return;
    const { x, y } = spot.current,
      w = l.offsetWidth,
      h = l.offsetHeight,
      high = y - 58 - h,
      over = high > 14;
    l.style.transform = `translate3d(${over ? Math.max(10, Math.min(innerWidth - w - 10, x - w / 2)) : x > innerWidth / 2 ? 12 : innerWidth - w - 12}px,${over ? high : Math.max(14, y - h / 2)}px,0)`;
  };
  const mark = lineOf(marks),
    price = held && mark ? mark.price : null;
  useLayoutEffect(() => {
    if (!held) return;
    put();
    const run = requestAnimationFrame(() => {
      const from = box.current?.querySelector('canvas'),
        to = glass.current,
        s = seen(),
        g = to?.getContext('2d');
      if (!from || !to || !s || !g || !price) return;
      const k = devicePixelRatio || 1,
        W = to.clientWidth,
        H = to.clientHeight,
        r = s.still.current ?? s;
      if (to.width !== Math.round(W * k)) {
        to.width = Math.round(W * k);
        to.height = Math.round(H * k);
      }
      const zoom = 1.7,
        sw = W / zoom,
        sh = H / zoom,
        y = s.bottom - ((toPixel(price) - r.lo) / (r.hi - r.lo || 1)) * (s.bottom - s.top),
        kx = from.width / (from.clientWidth || 1);
      g.clearRect(0, 0, to.width, to.height);
      g.imageSmoothingQuality = 'high';
      g.drawImage(from, Math.max(0, s.plot - sw) * kx, (y - sh / 2) * kx, sw * kx, sh * kx, 0, 0, to.width, to.height);
    });
    return () => cancelAnimationFrame(run);
  }, [held, price, says]);
  return (
    <div className="finger" ref={box}>
      {children}
      <div className="fg-top">
        {drag ? null : (
          <>
            <i ref={rule} className="fg-rule" />
            <i ref={dot} className="fg-dot" />
            <em ref={tag} className="fg-tag" data-open>
              <small />
              <b />
              <span />
            </em>
          </>
        )}
      </div>
      {held && price && m
        ? createPortal(
            <div className="loupe" ref={loupe} aria-hidden>
              <canvas ref={glass} />
              <b data-open>
                {m.quote === 'USDC' ? '$' : ''}
                {priced(m, price)}
              </b>
              {says ? <span>{says}</span> : null}
            </div>,
            box.current?.closest('.ph') ?? document.body,
          )
        : null}
    </div>
  );
}
