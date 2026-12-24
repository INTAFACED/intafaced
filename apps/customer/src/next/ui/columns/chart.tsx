/** Charts that answer one question: where is the price between the things that will happen by themselves? Drawn in whole pixels of the screen. */
import { dateWords, numberWords } from './locale.ts';
import { createContext, memo, useContext, useEffect, useRef, useState, type JSX } from 'react';
import { fromPixel, toPixel } from '../../base/dec.ts';
import type { Candle, Dec, Market, MarketId, Plug, Point, Step } from '../../plug.ts';
import { day, hour, usePlug } from './kit.tsx';
import { known } from './trail.ts';

export type Span = '1D' | '1W' | '1M' | '1Y';
export const WAY: Record<Span, readonly [Step, number, number]> = {
  '1D': ['15m', 96, 900_000],
  '1W': ['1h', 168, 3_600_000],
  '1M': ['4h', 180, 14_400_000],
  '1Y': ['1d', 365, 86_400_000],
};
export interface Mark {
  price: Dec;
  word: string;
  kind: 'entry' | 'stop' | 'target' | 'buy' | 'sell' | 'alert' | 'end' | 'new';
  /** The market it ends something in, when it can be moved: a trade and the coin itself may each have a stop on the same chart. */
  of?: MarketId;
}
const INK = { rise: '#28ed39', fall: '#e7491a', text: '#c9cecf', dim: '#727a7c', line: '#1a1d1f', ground: '#0b0c0d', last: '#deeee5' };
const COLOR: Record<Mark['kind'], string> = {
  entry: '#aeb5b6',
  stop: '#f1bd5e',
  target: '#4fdc6c',
  buy: '#4fdc6c',
  sell: '#ff7a5e',
  alert: '#8fa6b8',
  end: '#ff7a5e',
  new: '#ffffff',
};

// ---- the exchange answers a house so many questions a minute, so a wall of columns asks three at a time
let asking = 0;
const queue: (() => void)[] = [];
const next = (): void => {
  while (asking < 3 && queue.length) {
    asking++;
    queue.shift()!();
  }
};
export function hearCandles(plug: Plug, market: MarketId, step: Step, tell: (list: readonly Candle[]) => void): () => void {
  const feed = plug.candles(market, step);
  let off: (() => void) | null = null,
    open = true,
    held = false,
    late = 0;
  const free = (): void => {
    if (held) {
      held = false;
      asking--;
      clearTimeout(late);
      next();
    }
  };
  const look = (): void => {
    const k = feed.read();
    if ('value' in k && k.value.length) tell(k.value);
    if (k.is === 'known' || k.is === 'unknown') free();
  };
  look();
  const ask = (): void => {
    if (!open) {
      asking--;
      next();
      return;
    }
    held = true;
    late = window.setTimeout(free, 12_000);
    off = feed.watch(look);
    look();
  };
  const wait = window.setTimeout(() => {
    queue.push(ask);
    next();
  }, 140);
  return () => {
    open = false;
    clearTimeout(wait);
    off?.();
    free();
    const i = queue.indexOf(ask);
    if (i >= 0) queue.splice(i, 1);
  };
}

/** A canvas in the pixels of the screen, drawn again at most once a frame. */
function useInk(
  draw: (c: CanvasRenderingContext2D, w: number, h: number, s: number) => void,
): [React.RefObject<HTMLCanvasElement | null>, () => void] {
  const ref = useRef<HTMLCanvasElement>(null),
    latest = useRef(draw),
    frame = useRef(0);
  latest.current = draw;
  const again = useRef(() => {
    if (!frame.current)
      frame.current = requestAnimationFrame(() => {
        frame.current = 0;
        const el = ref.current,
          c = el?.getContext('2d');
        if (el && c && el.width) {
          c.setTransform(1, 0, 0, 1, 0, 0);
          c.clearRect(0, 0, el.width, el.height);
          latest.current(c, el.width, el.height, el.width / (el.clientWidth || 1));
        }
      });
  });
  useEffect(() => {
    const el = ref.current!;
    const o = new ResizeObserver(([e]) => {
      const b = e?.devicePixelContentBoxSize?.[0];
      el.width = b?.inlineSize ?? Math.round(el.clientWidth * devicePixelRatio);
      el.height = b?.blockSize ?? Math.round(el.clientHeight * devicePixelRatio);
      again.current();
    });
    try {
      o.observe(el, { box: 'device-pixel-content-box' });
    } catch {
      o.observe(el);
    }
    void document.fonts?.load('500 12px Columns').then(() => again.current());
    return () => {
      o.disconnect();
      cancelAnimationFrame(frame.current);
      frame.current = 0;
    };
  }, []);
  useEffect(() => {
    again.current();
  });
  return [ref, again.current];
}
export const words = (n: number, m: Market | null): string => {
  const st = m ? m.priceStep(String(Math.max(n, 1e-9).toFixed(10))) : '0.01',
    d = st.split('.')[1]?.length ?? 0;
  const [w = '0', f] = n.toFixed(d).split('.');
  return w.replace(/\B(?=(\d{3})+$)/g, ',') + (f ? `.${f}` : '');
};
export function together(all: readonly Candle[], ms: number, by: number): readonly Candle[] {
  if (by < 2) return all;
  const out: Candle[] = [];
  const zone = new Date().getTimezoneOffset() * 60_000;
  for (const b of all) {
    const at = Math.floor((b.t - zone) / ms) * ms + zone,
      last = out.at(-1);
    if (last && last.t === at) {
      last.h = Math.max(last.h, b.h);
      last.l = Math.min(last.l, b.l);
      last.c = b.c;
      last.v += b.v;
    } else out.push({ ...b, t: at });
  }
  return out;
}
/**
 * The round prices between two others, at most `count` and one. A price that stands still leaves next to nothing between them: one step more is then the
 * same number again, so they are counted, and never added up until the end is reached.
 */
export const steps = (lo: number, hi: number, count: number): number[] => {
  if (!(hi > lo)) return [];
  const raw = (hi - lo) / count,
    p = 10 ** Math.floor(Math.log10(raw)),
    s = [1, 2, 2.5, 5, 10].map((k) => k * p).find((k) => k >= raw) ?? p * 10,
    out: number[] = [];
  const from = Math.ceil(lo / s);
  for (let n = 0; n <= count; n++) {
    const v = (from + n) * s;
    if (v > hi) break;
    if (v !== out.at(-1)) out.push(v);
  }
  return out;
};

/** Where a large chart of the same thing stands beside the form, the form draws none of its own: it hands its lines, and the hand that drags them, to that one. */
export interface Lent {
  marks: readonly Mark[];
  drag?: ((p: Dec) => void) | undefined;
}
export const ChartAt = createContext<((l: Lent | null) => void) | null>(null);
export function Prices(p: {
  market: MarketId;
  m: Market | null;
  span: Span;
  marks: readonly Mark[];
  drag?: (p: Dec) => void;
  height: number;
}): JSX.Element {
  const at = useContext(ChartAt);
  return at ? <Lend at={at} marks={p.marks} drag={p.drag} /> : <Drawn {...p} />;
}
function Lend({ at, marks, drag }: Lent & { at: (l: Lent | null) => void }): JSX.Element {
  const d = useRef(drag);
  d.current = drag;
  useEffect(() => {
    at({ marks, drag: d.current ? (p) => d.current?.(p) : undefined });
  }, [marks, at]);
  useEffect(() => () => at(null), [at]);
  return <i className="lent" hidden />;
}
const Drawn = memo(function Drawn({
  market,
  m,
  span,
  marks,
  drag,
  height,
}: {
  market: MarketId;
  m: Market | null;
  span: Span;
  marks: readonly Mark[];
  drag?: (p: Dec) => void;
  height: number;
}): JSX.Element {
  const plug = usePlug(),
    list = useRef<readonly Candle[]>([]),
    price = useRef(0),
    spot = useRef<{ x: number; y: number } | null>(null),
    geo = useRef({ lo: 0, hi: 1, top: 0, bottom: 1, s: 1, line: null as number | null }),
    held = useRef(false);
  const [step, want, ms] = WAY[span];
  const [ref, again] = useInk((c, W, H, s) => {
    const all = list.current,
      small = Math.round(12 * s),
      gut = Math.round(115 * s),
      foot = Math.round(21 * s),
      top = Math.round(13 * s),
      plot = W - gut,
      bottom = H - foot,
      now = price.current || all.at(-1)?.c || 0;
    c.font = `500 ${small}px Columns, Inter, sans-serif`;
    c.textBaseline = 'middle';
    (c as { fontVariantNumeric?: string }).fontVariantNumeric = 'tabular-nums';
    if (!all.length) {
      c.fillStyle = INK.dim;
      c.fillText('Reading prices…', Math.round(13 * s), H / 2);
      return;
    }
    // a candle has a body: where the column is too narrow for that, two or more hours share one
    const least4 = 5,
      by = Math.max(1, Math.ceil((want * least4) / plot)),
      pitch = Math.max(least4, Math.floor((plot * by) / want)),
      body = pitch > 10 ? (pitch - 4) | 1 : pitch > 6 ? (pitch - 2) | 1 : 3,
      bars = together(all, ms * by, by).slice(-Math.ceil(plot / pitch));
    let lo = Infinity,
      hi = -Infinity;
    for (const b of bars) {
      lo = Math.min(lo, b.l);
      hi = Math.max(hi, b.h);
    }
    lo = Math.min(lo, now);
    hi = Math.max(hi, now);
    const r0 = hi - lo || 1;
    for (const k of marks) {
      const v = toPixel(k.price);
      if (v < lo && v > lo - r0 * 0.55) lo = v;
      if (v > hi && v < hi + r0 * 0.55) hi = v;
    }
    const y = (v: number): number =>
      Math.round(bottom - Math.round(8 * s) - ((v - lo) / (hi - lo || 1)) * (bottom - top - Math.round(16 * s)));
    geo.current = {
      lo,
      hi,
      top: top + Math.round(8 * s),
      bottom: bottom - Math.round(8 * s),
      s,
      line: marks.find((k) => k.kind === 'new') ? y(toPixel(marks.find((k) => k.kind === 'new')!.price)) : null,
    };
    const px = Math.max(1, Math.round(s * 0.7)),
      x = (i: number): number => plot - (bars.length - i) * pitch;
    // the days at the foot
    c.fillStyle = INK.line;
    c.fillRect(0, bottom, W, px);
    const each = Math.max(1, Math.round((110 * s) / pitch));
    c.textAlign = 'left';
    const first = bars[0]!.t;
    let lastX = -1e9;
    for (let i = 0; i < bars.length; i++) {
      const t = bars[i]!.t,
        d = new Date(t),
        was = new Date(bars[i - 1]?.t ?? t - ms * by),
        turn =
          span === '1D'
            ? Math.floor(d.getHours() / 4) !== Math.floor(was.getHours() / 4)
            : span === '1Y'
              ? d.getMonth() !== was.getMonth()
              : d.getDate() !== was.getDate();
      if (!turn || x(i) - lastX < each * pitch || i < 2 || x(i) > plot - 40 * s) continue;
      lastX = x(i);
      c.fillStyle = INK.line;
      c.fillRect(x(i) + (body >> 1), 0, px, bottom);
      c.fillStyle = INK.dim;
      c.fillText(
        span === '1D' ? hour(t) : span === '1Y' ? dateWords(d, { month: 'short' }) : day(t),
        x(i) + Math.round(5 * s),
        bottom + Math.round(foot / 2),
      );
    }
    void first;
    // what is yours, each at its price
    const tag = Math.round(18 * s),
      labels = [
        ...marks.map((k) => ({ v: toPixel(k.price), word: k.word, color: COLOR[k.kind], kind: k.kind as string })),
        { v: now, word: '', color: INK.last, kind: 'last' },
      ]
        .map((k) => ({
          ...k,
          at: k.v > hi ? top - Math.round(3 * s) : k.v < lo ? bottom - Math.round(9 * s) : y(k.v),
          out: k.v > hi ? '↑' : k.v < lo ? '↓' : '',
        }))
        .sort((a, b) => a.at - b.at || b.v - a.v);
    const place = labels.map((k) => k.at);
    for (let n = 0; n < 12; n++)
      for (let i = 1; i < place.length; i++) {
        const gap = place[i - 1]! + tag - place[i]!;
        if (gap > 0) {
          const fix = labels[i]!.kind === 'last' ? [gap, 0] : labels[i - 1]!.kind === 'last' ? [0, gap] : [gap / 2, gap / 2];
          place[i - 1]! -= fix[0]!;
          place[i]! += fix[1]!;
        }
      }
    const least = Math.round(9 * s),
      low = bottom - Math.round(9 * s);
    if (place.length) {
      if (place[0]! < least) {
        place[0] = least;
        for (let i = 1; i < place.length; i++) place[i] = Math.max(place[i]!, place[i - 1]! + tag);
      }
      if (place.at(-1)! > low) {
        place[place.length - 1] = low;
        for (let i = place.length - 2; i >= 0; i--) place[i] = Math.min(place[i]!, place[i + 1]! - tag);
      }
    }
    c.textAlign = 'right';
    const right = W - Math.round(13 * s);
    for (const v of steps(lo, hi, Math.max(2, Math.round((bottom - top) / (64 * s))))) {
      const Y = y(v);
      if (place.some((p) => Math.abs(p - Y) < tag)) continue;
      c.fillStyle = INK.dim;
      c.fillText(words(v, m), right, Y);
      c.fillStyle = INK.line;
      c.fillRect(0, Y, plot, px);
    }
    // the prices
    for (let i = 0; i < bars.length; i++) {
      const b = bars[i]!,
        up = b.c >= b.o,
        X = x(i);
      c.fillStyle = up ? INK.rise : INK.fall;
      const h = y(b.h),
        l = y(b.l),
        a = y(Math.max(b.o, b.c)),
        z = y(Math.min(b.o, b.c));
      if (body > 2) {
        c.globalAlpha = 0.8;
        c.fillRect(X + ((body - px) >> 1), h, px, Math.max(1, l - h));
        c.globalAlpha = 1;
      } else c.fillRect(X, h, px, Math.max(1, l - h));
      c.fillRect(X, a, body, Math.max(1, z - a));
    }
    c.textAlign = 'right';
    labels.forEach((k, i) => {
      const Y = Math.round(place[i]!),
        last = k.kind === 'last',
        text = words(k.v, m);
      if (!k.out) {
        c.fillStyle = k.color;
        c.globalAlpha = last ? 0.55 : k.kind === 'new' ? 0.95 : 0.5;
        const dash = Math.round((last ? 2 : k.kind === 'entry' || k.kind === 'new' ? 1e5 : 5) * s),
          hole = Math.round((last ? 3 : 4) * s),
          end = plot + Math.round(6 * s);
        for (let X = 0; X < end; X += dash + hole) c.fillRect(X, k.at, Math.min(dash, end - X), px);
        if (Math.abs(Y - k.at) > 1) {
          c.strokeStyle = k.color;
          c.lineWidth = px;
          c.beginPath();
          c.moveTo(end, k.at + px / 2);
          c.lineTo(end + 6 * s, Y);
          c.stroke();
        }
        c.globalAlpha = 1;
      }
      if (last) {
        const w = c.measureText(text).width + 12 * s;
        c.fillStyle = INK.last;
        c.fillRect(Math.round(right + 6 * s - w), Y - Math.round(8.5 * s), Math.round(w), Math.round(17 * s));
        c.fillStyle = '#0b0c0d';
        c.fillText(text, right, Y + px);
      } else {
        c.fillStyle = INK.ground;
        const w = c.measureText(`${k.word}  ${text}`).width;
        c.fillRect(right - w - 4 * s, Y - 8 * s, w + 8 * s, 16 * s);
        c.fillStyle = k.color;
        c.fillText(text, right, Y);
        const tw = c.measureText(text).width;
        c.globalAlpha = 0.85;
        c.fillText(`${k.out}${k.word}`, right - tw - Math.round(7 * s), Y);
        c.globalAlpha = 1;
      }
    });
    // the hand
    const p = spot.current;
    if (p && p.x * s < plot && p.y * s < bottom && !held.current) {
      const X = Math.round(p.x * s),
        i = Math.max(0, Math.min(bars.length - 1, Math.floor((X - x(0)) / pitch))),
        b = bars[i]!;
      c.fillStyle = '#ffffff2e';
      c.fillRect(x(i) + (body >> 1), 0, px, bottom);
      c.textAlign = 'left';
      const t = `${span === '1D' || span === '1W' ? `${day(b.t)} ${hour(b.t)}` : day(b.t)}   ${words(b.c, m)}`;
      c.fillStyle = INK.ground;
      c.fillRect(8 * s, 5 * s, c.measureText(t).width + 10 * s, 17 * s);
      c.fillStyle = INK.text;
      c.fillText(t, Math.round(13 * s), Math.round(14 * s));
    }
  });
  useEffect(() => {
    list.current = [];
    again();
    return hearCandles(plug, market, step, (l) => {
      list.current = l;
      again();
    });
  }, [plug, market, step, again]);
  useEffect(() => {
    const q = plug.quote(market),
      f = (): void => {
        const v = toPixel(known(q.read())?.mark ?? '0');
        if (v && v !== price.current) {
          price.current = v;
          again();
        }
      };
    price.current = 0;
    f();
    return q.watch(f);
  }, [plug, market, again]);
  const at = (e: React.PointerEvent): number => {
    const r = ref.current!.getBoundingClientRect();
    return e.clientY - r.top;
  };
  const move = (Y: number): void => {
    const g = geo.current,
      v = g.lo + ((g.bottom - Y * g.s) / (g.bottom - g.top)) * (g.hi - g.lo);
    if (v > 0 && m) drag?.(fromPixel(v, m.priceStep(v.toFixed(8))));
  };
  return (
    <div className="chart" style={{ height }}>
      <canvas
        ref={ref}
        style={drag ? { cursor: 'ns-resize' } : undefined}
        onPointerDown={(e) => {
          if (!drag) return;
          held.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          move(at(e));
        }}
        onPointerMove={(e) => {
          const r = ref.current!.getBoundingClientRect();
          spot.current = { x: e.clientX - r.left, y: e.clientY - r.top };
          if (held.current) move(at(e));
          else again();
        }}
        onPointerUp={() => {
          held.current = false;
        }}
        onPointerLeave={() => {
          spot.current = null;
          again();
        }}
      />
    </div>
  );
});

/** What a sum of money did, against where it began. */
export const Worth = memo(function Worth({
  points,
  height,
  days,
}: {
  points: readonly Point[] | null;
  height: number;
  days: boolean;
}): JSX.Element {
  const spot = useRef<number | null>(null);
  const [ref, again] = useInk((c, W, H, s) => {
    const small = Math.round(12 * s),
      foot = Math.round(21 * s),
      bottom = H - foot,
      gut = Math.round(77 * s),
      plot = W - gut,
      px = Math.max(1, Math.round(s * 0.7)),
      dollars = (v: number): string => `$${numberWords(Math.round(v))}`;
    c.font = `500 ${small}px Columns, Inter, sans-serif`;
    c.textBaseline = 'middle';
    if (!points || points.length < 2) {
      c.fillStyle = INK.dim;
      c.fillText(points ? 'Nothing has moved yet.' : 'Reading…', Math.round(13 * s), H / 2);
      return;
    }
    const from = points[0]!.v,
      t0 = points[0]!.t,
      t1 = points.at(-1)!.t;
    let lo = Infinity,
      hi = -Infinity;
    for (const p of points) {
      lo = Math.min(lo, p.v);
      hi = Math.max(hi, p.v);
    }
    if (hi - lo < 1) {
      hi += 1;
      lo -= 1;
    }
    const y = (v: number): number => Math.round(bottom - 12 * s - ((v - lo) / (hi - lo)) * (bottom - 28 * s)),
      x = (t: number): number => ((t - t0) / (t1 - t0 || 1)) * plot,
      base = y(from);
    c.fillStyle = INK.line;
    c.fillRect(0, bottom, W, px);
    c.textAlign = 'right';
    const ys: number[] = [];
    const now = points.at(-1)!.v,
      ink = now >= from ? '#4fdc6c' : '#ff7a5e';
    for (const [v, col] of [
      [now, INK.last],
      [from, INK.dim],
      [hi, INK.dim],
      [lo, INK.dim],
    ] as const) {
      const Y = Math.max(9 * s, Math.min(bottom - 9 * s, y(v)));
      if (ys.some((k) => Math.abs(k - Y) < 16 * s)) continue;
      ys.push(Y);
      c.fillStyle = col;
      c.fillText(dollars(v), W - Math.round(13 * s), Y);
    }
    c.beginPath();
    points.forEach((p, i) => (i ? c.lineTo(x(p.t), y(p.v)) : c.moveTo(x(p.t), y(p.v))));
    const line = new Path2D();
    points.forEach((p, i) => (i ? line.lineTo(x(p.t), y(p.v)) : line.moveTo(x(p.t), y(p.v))));
    c.lineTo(plot, base);
    c.lineTo(0, base);
    c.closePath();
    c.fillStyle = ink;
    c.globalAlpha = 0.1;
    c.fill();
    c.globalAlpha = 1;
    c.fillStyle = '#5d6466';
    for (let X = 0; X < plot; X += 6 * s) c.fillRect(X, base, 2 * s, px);
    c.strokeStyle = ink;
    c.lineWidth = Math.max(1, 1.4 * s);
    c.lineJoin = 'round';
    c.stroke(line);
    c.textAlign = 'left';
    c.fillStyle = INK.dim;
    for (let i = 0; i < 4; i++) {
      const t = t0 + ((t1 - t0) * i) / 4;
      c.fillText(days ? day(t) : hour(t), Math.round((plot * i) / 4 + 13 * s), bottom + Math.round(foot / 2));
    }
    if (spot.current !== null) {
      const t = t0 + Math.min(1, (spot.current * s) / plot) * (t1 - t0),
        p = points.reduce((a, b) => (Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a));
      c.fillStyle = '#ffffff2e';
      c.fillRect(Math.round(x(p.t)), 0, px, bottom);
      c.fillStyle = INK.text;
      const words1 = `${day(p.t)}${days ? '' : ` ${hour(p.t)}`}   ${dollars(p.v)}`;
      c.fillText(words1, Math.round(13 * s), Math.round(12 * s));
    }
  });
  return (
    <div className="chart" style={{ height }}>
      <canvas
        ref={ref}
        onPointerMove={(e) => {
          spot.current = e.clientX - ref.current!.getBoundingClientRect().left;
          again();
        }}
        onPointerLeave={() => {
          spot.current = null;
          again();
        }}
      />
    </div>
  );
});

/** The way of a day in a line of a list. */
export const Spark = memo(function Spark({
  path,
  up,
}: {
  path: readonly { t: number; v: number }[] | undefined;
  up: boolean;
}): JSX.Element {
  if (!path || path.length < 2) return <svg className="spark" viewBox="0 0 60 18" />;
  let lo = Infinity,
    hi = -Infinity;
  for (const p of path) {
    lo = Math.min(lo, p.v);
    hi = Math.max(hi, p.v);
  }
  const d = path.map((p, i) => `${i ? 'L' : 'M'}${(p.t * 60).toFixed(1)} ${(16 - ((p.v - lo) / (hi - lo || 1)) * 14).toFixed(1)}`).join('');
  return (
    <svg className={`spark ${up ? 'up' : 'down'}`} viewBox="0 0 60 18" aria-hidden>
      <path d={d} />
    </svg>
  );
});
export function useSpan(first: Span): [Span, (s: Span) => void] {
  return useState<Span>(first);
}
