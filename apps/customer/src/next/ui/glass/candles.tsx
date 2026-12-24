/** The large chart: the price between everything of yours that waits on it. Light on glass, so it has no ground and no frame of its own. */
import { dateWords } from '../columns/locale.ts';
import { memo, useEffect, useRef, type JSX } from 'react';
import { fromPixel, toPixel } from '../../base/dec.ts';
import type { Candle, Dec, Market, MarketId, Step } from '../../plug.ts';
import { WAY, hearCandles, steps, together, words, type Span } from '../columns/chart.tsx';
import { day, hour, usePlug } from '../columns/kit.tsx';
import { known } from '../columns/trail.ts';
import type { Band, Line } from './stage-lines.ts';
import { DOWN, UP, round, tint, useLook } from './tone.ts';

const color = (k: Line['kind']): string =>
  k === 'target' || k === 'buy'
    ? UP
    : k === 'stop' || k === 'sell' || k === 'end'
      ? DOWN
      : k === 'entry'
        ? tint('t1')
        : k === 'alert'
          ? tint('t4')
          : k === 'was'
            ? tint('t3', 0.5)
            : '#ffffff';
const calm = (): boolean => matchMedia('(prefers-reduced-motion:reduce)').matches;

/** How long one candle may be, in words, and the stretches in which candles of that length can still be read, the best first. */
export const LENGTHS = [
  ['5m', '5 min'],
  ['15m', '15 min'],
  ['1h', '1 h'],
  ['4h', '4 h'],
  ['1d', '1 day'],
] as const;
export type Length = (typeof LENGTHS)[number][0];
export const FITS: Readonly<Record<Length, readonly Span[]>> = {
  '5m': ['1D'],
  '15m': ['1D'],
  '1h': ['1W', '1D'],
  '4h': ['1M', '1W'],
  '1d': ['1Y', '1M'],
};
const MS: Readonly<Record<Length, number>> = { '5m': 300_000, '15m': 900_000, '1h': 3_600_000, '4h': 14_400_000, '1d': 86_400_000 };
const big = (v: number): string =>
  v >= 1e9
    ? `$${(v / 1e9).toFixed(2)}B`
    : v >= 1e6
      ? `$${(v / 1e6).toFixed(1)}M`
      : v >= 1e3
        ? `$${(v / 1e3).toFixed(0)}K`
        : `$${v.toFixed(0)}`;

interface Props {
  market: MarketId;
  /** Where the price of now comes from, when that is another market of the same thing: a coin that is bought has its own price, and hardly a past of its own. */ now?:
    MarketId | undefined;
  m: Market | null;
  span: Span;
  /** The length somebody chose. Without one it goes with the span. */ length?: Length | null;
  lines: readonly Line[];
  bands?: readonly Band[] | undefined;
  /** A press where no line lies. */ press?: ((p: Dec) => void) | undefined;
}
export const Candles = memo(function Candles({
  market,
  now: priced = market,
  m,
  span,
  length = null,
  lines,
  bands,
  press,
}: Props): JSX.Element {
  const plug = usePlug(),
    ref = useRef<HTMLCanvasElement>(null),
    list = useRef<readonly Candle[]>([]),
    price = useRef(0),
    spot = useRef<{ x: number; y: number } | null>(null),
    geo = useRef({ lo: 0, hi: 1, top: 0, bottom: 1, plot: 1 }),
    frame = useRef(0),
    latest = useRef<() => void>(() => {});
  /** The line in the hand, and where it was let go. */
  const held = useRef<{ id: string; from: number; moved: boolean; last: Dec | null } | null>(null),
    view = useRef<{ key: string; lo: number; hi: number; t: number } | null>(null),
    asked = useRef(0);
  const again = useRef(() => {
      if (!frame.current)
        frame.current = requestAnimationFrame(() => {
          frame.current = 0;
          latest.current();
        });
    }).current,
    [step0, want0, ms0] = WAY[span],
    step: Step = length ?? step0,
    ms = length ? MS[length] : ms0,
    want = Math.round((want0 * ms0) / ms),
    tap = useRef<{ x: number; y: number } | null>(null);
  useLook();
  latest.current = () => {
    const DIM = tint('t3', 0.46),
      LINE = tint('t3', 0.085);
    const el = ref.current,
      g = el?.getContext('2d');
    if (!el || !g || !el.width) return;
    const k = el.width / (el.clientWidth || 1),
      W = el.clientWidth,
      H = el.clientHeight;
    g.setTransform(k, 0, 0, k, 0, 0);
    g.clearRect(0, 0, W, H);
    const px = Math.max(1, Math.round(k * 0.6)) / k,
      snap = (v: number): number => Math.round(v * k) / k,
      gut = 92,
      foot = 24,
      plot = W - gut,
      bottom = H - foot,
      all = list.current,
      now = price.current || all.at(-1)?.c || 0;
    g.font = '500 11px Glass, sans-serif';
    g.textBaseline = 'middle';
    (g as { fontVariantNumeric?: string }).fontVariantNumeric = 'tabular-nums';
    if (!all.length) {
      if (performance.now() - asked.current > 420) {
        g.fillStyle = DIM;
        g.fillText('Reading prices…', 2, H / 2);
      }
      return;
    }
    const by = Math.max(1, Math.ceil((want * (length || span === '1Y' ? 2.6 : 4)) / plot)),
      count = Math.ceil(Math.min(want, all.length) / by),
      bars = together(all, ms * by, by).slice(-count),
      pitch = plot / Math.max(count, Math.ceil(want / by)),
      body = Math.max(2, Math.min(11, snap(pitch * 0.62)));
    // the scale never jumps: it flows to where everything of yours fits in, and it stands still while a line lies in the hand
    let toLo = Math.min(now, ...bars.map((b) => b.l)),
      toHi = Math.max(now, ...bars.map((b) => b.h));
    const r0 = toHi - toLo || 1;
    for (const q of lines) {
      const v = toPixel(q.price);
      if (v < toLo && v > toLo - r0 * 0.6) toLo = v;
      if (v > toHi && v < toHi + r0 * 0.6) toHi = v;
    }
    const key = `${market}|${span}|${step}`,
      t = performance.now(),
      was = view.current,
      edge = held.current && spot.current && (spot.current.y < 26 || spot.current.y > bottom - 40);
    if (!was || was.key !== key || calm()) view.current = { key, lo: toLo, hi: toHi, t };
    else if (!held.current || edge) {
      const f = 1 - Math.exp(-Math.min(50, t - was.t) / (edge ? 420 : 85)),
        near = Math.abs(toLo - was.lo) + Math.abs(toHi - was.hi) < (toHi - toLo) * 0.0012;
      view.current = near ? { key, lo: toLo, hi: toHi, t } : { key, lo: was.lo + (toLo - was.lo) * f, hi: was.hi + (toHi - was.hi) * f, t };
      if (!near) again();
    } else was.t = t;
    const { lo, hi } = view.current!,
      top = 34,
      low = bottom - 30,
      raw = (v: number): number => low - ((v - lo) / (hi - lo || 1)) * (low - top),
      y = (v: number): number => snap(raw(v)),
      x = (i: number): number => snap(plot - (bars.length - i) * pitch + (pitch - body) / 2);
    geo.current = { lo, hi, top, bottom: low, plot };
    // the way from now to where it would end
    for (const b of bands ?? []) {
      const a = Math.max(0, Math.min(bottom, raw(b.from ? Number(b.from) : now))),
        z = Math.max(0, Math.min(bottom, raw(Number(b.to))));
      const s = g.createLinearGradient(0, a, 0, z),
        c = b.good ? 'u' : 'd';
      s.addColorStop(0, tint(c, 0.015));
      s.addColorStop(1, tint(c, 0.115));
      g.fillStyle = s;
      g.fillRect(0, Math.min(a, z), plot, Math.abs(z - a));
    }
    // the days
    g.textAlign = 'left';
    let lastX = -1e9;
    for (let i = 2; i < bars.length; i++) {
      const at = bars[i]!.t,
        d = new Date(at),
        wasAt = new Date(bars[i - 1]!.t),
        turn =
          span === '1D'
            ? Math.floor(d.getHours() / 3) !== Math.floor(wasAt.getHours() / 3)
            : span === '1Y'
              ? d.getMonth() !== wasAt.getMonth()
              : d.getDate() !== wasAt.getDate();
      if (!turn || x(i) - lastX < 66 || x(i) > plot - 46) continue;
      lastX = x(i);
      g.fillStyle = LINE;
      g.fillRect(snap(x(i) + body / 2), 24, px, bottom - 24);
      g.fillStyle = DIM;
      g.fillText(span === '1D' ? hour(at) : span === '1Y' ? dateWords(d, { month: 'short' }) : day(at), x(i) + body / 2, bottom + 14);
    }
    // what is written at the right, each line with room for itself
    const tags = [
        ...lines.map((q) => ({
          id: q.id,
          v: toPixel(q.price),
          word: q.word,
          color: color(q.kind),
          kind: q.kind as string,
          bright: !!q.bright,
          drag: !!q.drag,
        })),
        { id: 'last', v: now, word: '', color: '#fff', kind: 'last', bright: true, drag: false },
      ]
        .map((q) => {
          const Y = raw(q.v);
          return { ...q, at: Y < 4 ? 10 : Y > bottom - 2 ? bottom - 10 : snap(Y), out: Y < 4 ? '↑ ' : Y > bottom - 2 ? '↓ ' : '' };
        })
        .sort((a, b) => a.at - b.at),
      tall = 21,
      place = tags.map((q) => q.at),
      firm = (q: { bright: boolean }): boolean => q.bright;
    for (let n = 0; n < 14; n++)
      for (let i = 1; i < place.length; i++) {
        const gap = place[i - 1]! + tall - place[i]!;
        if (gap > 0) {
          const f =
            firm(tags[i]!) && !firm(tags[i - 1]!) ? [gap, 0] : firm(tags[i - 1]!) && !firm(tags[i]!) ? [0, gap] : [gap / 2, gap / 2];
          place[i - 1]! -= f[0]!;
          place[i]! += f[1]!;
        }
      }
    for (let i = 0; i < place.length; i++) place[i] = Math.max(i ? place[i - 1]! + tall : 10, place[i]!);
    for (let i = place.length - 1; i >= 0; i--) place[i] = Math.min(i === place.length - 1 ? bottom - 10 : place[i + 1]! - tall, place[i]!);
    g.textAlign = 'right';
    for (const v of steps(lo, hi, Math.max(3, Math.round(H / 74)))) {
      const Y = y(v);
      if (Y < 8 || Y > bottom - 6) continue;
      g.fillStyle = LINE;
      g.fillRect(0, Y, plot, px);
      if (place.some((p) => Math.abs(p - Y) < 17)) continue;
      g.fillStyle = DIM;
      g.fillText(words(v, m), W - 10, Y);
    }
    // what was traded, then the prices
    const most = Math.max(...bars.map((b) => b.v), 1e-9);
    for (let i = 0; i < bars.length; i++) {
      const b = bars[i]!,
        X = x(i),
        up = b.c >= b.o,
        col = up ? UP : DOWN;
      if (X < -body) continue;
      g.fillStyle = col;
      g.globalAlpha = 0.13;
      const v = (b.v / most) * Math.min(64, H * 0.16);
      g.fillRect(X, bottom - v, body, v);
      g.globalAlpha = 0.6;
      g.fillRect(snap(X + body / 2 - px / 2), y(b.h), px, Math.max(px, y(b.l) - y(b.h)));
      g.globalAlpha = up ? 0.95 : 0.9;
      const a = y(Math.max(b.o, b.c)),
        z = Math.max(px * 1.5, y(Math.min(b.o, b.c)) - a);
      g.beginPath();
      g.roundRect(X, a, body, z, Math.min(1.5, z / 2, body / 2));
      g.fill();
    }
    g.globalAlpha = 1;
    tags.forEach((q, i) => {
      const Y = place[i]!,
        last = q.kind === 'last',
        fresh = q.bright && !last,
        text = words(q.v, m);
      g.strokeStyle = q.color;
      g.fillStyle = q.color;
      if (!q.out) {
        g.globalAlpha = last ? 0.45 : fresh ? 1 : q.kind === 'was' ? 0.4 : 0.55;
        g.lineWidth = fresh ? 1.4 : px;
        g.setLineDash(last ? [1.5, 3.5] : fresh || q.kind === 'entry' ? [] : [5, 4]);
        g.beginPath();
        g.moveTo(0, q.at + px / 2);
        g.lineTo(plot + 2, q.at + px / 2);
        g.lineTo(plot + 8, Y);
        g.stroke();
        g.setLineDash([]);
        g.globalAlpha = 1;
      }
      g.font = last || fresh ? '620 11px Glass, sans-serif' : '540 11px Glass, sans-serif';
      const w = g.measureText(text).width + 14,
        X = W - 3 - w;
      g.beginPath();
      g.roundRect(X, Y - 9, w, 18, round(4));
      if (last || fresh) {
        g.fillStyle = q.color;
        g.fill();
        g.fillStyle = tint('g1');
      } else {
        g.globalAlpha = 0.17;
        g.fill();
        g.globalAlpha = 1;
        g.fillStyle = q.color;
      }
      g.textAlign = 'right';
      g.fillText(text, W - 10, Y + 0.5);
      if (q.word) {
        g.fillStyle = q.color;
        g.font = `${fresh ? 600 : 540} 11px Glass, sans-serif`;
        const s = `${q.out}${q.word}`,
          ww = g.measureText(s).width;
        g.globalAlpha = fresh ? 1 : 0.82;
        g.fillStyle = tint('g1');
        g.beginPath();
        g.roundRect(plot - ww - 18, Y - 9, ww + 12, 18, round(4));
        if (!q.out) g.fill();
        g.globalAlpha = 1;
        g.fillStyle = q.color;
        if (q.out) {
          g.globalAlpha = 0.7;
          g.fillStyle = tint('g1');
          g.beginPath();
          g.roundRect(X - ww - 12, Y - 9, ww + 10, 18, round(4));
          g.fill();
          g.globalAlpha = 1;
          g.fillStyle = q.color;
          g.fillText(s, X - 6, Y + 0.5);
        } else g.fillText(s, plot - 12, Y + 0.5);
      }
      // a line that can be moved has a place for the hand
      if (q.drag && fresh && !q.out) {
        g.beginPath();
        g.roundRect(14, q.at - 8, 16, 16, round(4));
        g.fillStyle = q.color;
        g.fill();
        g.strokeStyle = tint('g1');
        g.lineWidth = 1.3;
        g.beginPath();
        g.moveTo(19.5, q.at - 1.5);
        g.lineTo(22, q.at - 4);
        g.lineTo(24.5, q.at - 1.5);
        g.moveTo(19.5, q.at + 1.5);
        g.lineTo(22, q.at + 4);
        g.lineTo(24.5, q.at + 1.5);
        g.stroke();
      }
    });
    // under the hand: the price at its height, and the candle it is on
    const p = spot.current,
      on = p && p.x < plot && p.y < bottom && !held.current ? p : null,
      at = on ? Math.max(0, Math.min(bars.length - 1, Math.floor((on.x - (plot - bars.length * pitch)) / pitch))) : bars.length - 1,
      b = bars[at]!;
    if (on) {
      g.fillStyle = 'rgba(255,255,255,.2)';
      g.fillRect(snap(x(at) + body / 2), 26, px, bottom - 26);
      const v = lo + ((low - on.y) / (low - top)) * (hi - lo);
      if (v > 0 && on.y > 24) {
        const Y = snap(on.y);
        g.strokeStyle = tint('t2', 0.5);
        g.lineWidth = px;
        g.setLineDash([2, 3]);
        g.beginPath();
        g.moveTo(0, Y + px / 2);
        g.lineTo(plot + 8, Y + px / 2);
        g.stroke();
        g.setLineDash([]);
        const s = words(v, m);
        g.font = '600 11px Glass, sans-serif';
        const w = g.measureText(s).width + 14;
        g.beginPath();
        g.roundRect(W - 3 - w, Y - 9, w, 18, round(4));
        g.fillStyle = tint('g2');
        g.fill();
        g.strokeStyle = tint('t2', 0.6);
        g.stroke();
        g.fillStyle = tint('t1');
        g.textAlign = 'right';
        g.fillText(s, W - 10, Y + 0.5);
      }
    }
    // one candle in words, above the highest price, so that it never lies on a line: the one under the hand, and otherwise the last
    const c = at === bars.length - 1 && priced === market ? now : b.c,
      short = plot < 620,
      move = (c / b.o - 1) * 100;
    let X = 2;
    g.textAlign = 'left';
    const say = (w: string, color: string, bold: boolean, gap: number): void => {
      g.font = `${bold ? 560 : 480} 11px Glass, sans-serif`;
      const wide = g.measureText(w).width;
      if (X + wide > plot) {
        X = plot;
        return;
      }
      g.fillStyle = color;
      g.fillText(w, X, 11);
      X += wide + gap;
    };
    /** A word and its figure stand together or not at all. */
    const both = (w: string, v: string, gap: number): void => {
      g.font = '480 11px Glass, sans-serif';
      const a = g.measureText(w).width;
      g.font = '560 11px Glass, sans-serif';
      if (X + a + 5 + g.measureText(v).width > plot) {
        X = plot;
        return;
      }
      say(w, DIM, false, 5);
      say(v, tint('t1'), true, gap);
    };
    g.globalAlpha = on ? 1 : 0.72;
    say(
      ms * by < 86_400_000
        ? `${day(b.t)}, ${hour(b.t)}${by > 1 ? ` to ${hour(b.t + ms * by)}` : ''}`
        : by > 1
          ? `${day(b.t)} to ${day(b.t + ms * (by - 1))}`
          : day(b.t),
      DIM,
      false,
      16,
    );
    for (const [w, k, v] of [
      ['Open', 'O', b.o],
      ['High', 'H', Math.max(b.h, c)],
      ['Low', 'L', Math.min(b.l, c)],
      ['Close', 'C', c],
    ] as const)
      both(short ? k : w, words(v, m), 12);
    say(`${move < 0 ? '−' : '+'}${Math.abs(move).toFixed(2)}%`, move < 0 ? DOWN : UP, true, 16);
    if (b.v) both(short ? 'V' : 'Volume', big(b.v * c), 12);
    g.globalAlpha = 1;
  };
  useEffect(() => {
    const el = ref.current!,
      o = new ResizeObserver(() => {
        el.width = Math.round(el.clientWidth * devicePixelRatio);
        el.height = Math.round(el.clientHeight * devicePixelRatio);
        latest.current();
      });
    o.observe(el);
    void document.fonts?.load('500 11px Glass').then(again);
    return () => {
      o.disconnect();
      cancelAnimationFrame(frame.current);
      frame.current = 0;
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `again` is new at every draw and only asks for one more frame
  }, []);
  useEffect(() => {
    again();
  });
  useEffect(() => {
    list.current = [];
    asked.current = performance.now();
    again();
    const slow = setTimeout(again, 450),
      off = hearCandles(plug, market, step, (l) => {
        list.current = l;
        again();
      });
    return () => {
      clearTimeout(slow);
      off();
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `again` is new at every draw and only asks for one more frame
  }, [plug, market, step]);
  useEffect(() => {
    const q = plug.quote(priced),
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
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `again` is new at every draw and only asks for one more frame
  }, [plug, priced]);
  const at = (e: React.PointerEvent): { x: number; y: number } => {
    const el = ref.current!,
      r = el.getBoundingClientRect(),
      z = r.width / (el.clientWidth || 1);
    return { x: (e.clientX - r.left) / z, y: (e.clientY - r.top) / z };
  };
  const level = (v: number): number => {
    const g = geo.current;
    return g.bottom - ((v - g.lo) / (g.hi - g.lo || 1)) * (g.bottom - g.top);
  };
  /** The line under the hand. A form with one line of its own takes a press anywhere on the chart. */
  const under = (Y: number): Line | null => {
    const can = lines.filter((l) => l.drag),
      near = can.map((l) => ({ l, d: Math.abs(level(toPixel(l.price)) - Y) })).sort((a, b) => a.d - b.d)[0];
    return near && near.d < 13 ? near.l : can.length === 1 && can[0]!.bright && !press ? can[0]! : null;
  };
  const move = (Y: number): void => {
    const h = held.current,
      l = h && lines.find((x) => x.id === h.id);
    if (!h || !l) return;
    const g = geo.current,
      v = g.lo + ((g.bottom - Y) / (g.bottom - g.top)) * (g.hi - g.lo);
    if (v > 0 && m) {
      h.last = fromPixel(v, m.priceStep(v.toFixed(8)));
      l.drag?.(h.last);
      again();
    }
  };
  /** A press on an empty place, let go where it began. */
  const touch = (p: { x: number; y: number }): void => {
    const t = tap.current,
      g = geo.current,
      v = g.lo + ((g.bottom - p.y) / (g.bottom - g.top)) * (g.hi - g.lo);
    tap.current = null;
    if (t && m && v > 0 && Math.abs(t.x - p.x) < 5 && Math.abs(t.y - p.y) < 5) press?.(fromPixel(v, m.priceStep(v.toFixed(8))));
  };
  const free = (): void => {
    const h = held.current;
    held.current = null;
    if (h?.moved && h.last) lines.find((x) => x.id === h.id)?.drop?.(h.last);
    again();
  };
  return (
    <canvas
      ref={ref}
      className="candles"
      onPointerDown={(e) => {
        const p = at(e),
          l = e.button || p.x > geo.current.plot ? null : under(p.y);
        if (!l) {
          tap.current = !e.button && press && p.x < geo.current.plot && p.y > 24 ? p : null;
          if (tap.current) e.preventDefault();
          return;
        }
        e.preventDefault();
        held.current = { id: l.id, from: p.y, moved: false, last: null };
        e.currentTarget.setPointerCapture(e.pointerId);
        if (Math.abs(level(toPixel(l.price)) - p.y) > 13) {
          held.current.moved = true;
          move(p.y);
        }
      }}
      onPointerMove={(e) => {
        const p = (spot.current = at(e)),
          h = held.current;
        if (h) {
          if (h.moved || Math.abs(p.y - h.from) > 2) {
            h.moved = true;
            move(p.y);
          }
          return;
        }
        e.currentTarget.style.cursor = p.x >= geo.current.plot ? '' : under(p.y) ? 'ns-resize' : press ? 'crosshair' : '';
        again();
      }}
      onPointerUp={(e) => {
        if (tap.current) touch(at(e));
        free();
      }}
      onPointerCancel={free}
      onPointerLeave={() => {
        spot.current = null;
        again();
      }}
    />
  );
});
