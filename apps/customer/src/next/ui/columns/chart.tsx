/** Charts that answer one question: where is the price between the things that will happen by themselves? Drawn in whole pixels of the screen. */
import { numberWords } from './locale.ts';
import { memo, useEffect, useRef, useState, type JSX } from 'react';
import { askNow } from '../../base/ask-ahead.ts';
import type { Candle, Dec, Market, MarketId, Plug, Point, Step } from '../../plug.ts';
import { day, hour } from './kit.tsx';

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
  /** What the trade comes to there. It stands at the axis in the place of the price. */
  says?: string;
  /** It can be taken by its word: what a finger moves is a new line, and this one stays until that is confirmed. */
  grab?: true;
}
const INK = { rise: '#28ed39', fall: '#e7491a', text: '#c9cecf', dim: '#727a7c', line: '#1a1d1f', ground: '#0b0c0d', last: '#deeee5' };

// ---- the exchange answers a house so many questions a minute, so a wall of columns asks three at a time
let asking = 0;
const queue: (() => void)[] = [];
const next = (): void => {
  while (asking < 3 && queue.length) {
    asking++;
    queue.shift()!();
  }
};
export function hearCandles(plug: Plug, market: MarketId, step: Step, tell: (list: readonly Candle[]) => void, delayMs = 0): () => void {
  const feed = plug.candles(market, step);
  let off: (() => void) | null = null,
    last: readonly Candle[] | null = null,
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
    if ('value' in k && k.value.length && k.value !== last) {
      last = k.value;
      tell(k.value);
    }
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
  const enqueue = (): void => {
    queue.push(ask);
    next();
  };
  const wait = delayMs > 0 ? window.setTimeout(enqueue, delayMs) : 0;
  if (delayMs <= 0) enqueue();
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
/** At the press that opens a coin, before its page is drawn. `span`: the one the page opens with. */
export function askChart(plug: Plug, market: MarketId | null | undefined, span: Span): void {
  if (market) askNow(plug.candles(market, WAY[span][0]));
}
