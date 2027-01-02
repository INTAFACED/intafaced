/** The picture of one trade: the prices from a little before it until a little after, every order that filled in it where it filled, and its stop and its target for as long as they stood. */
import { memo, useCallback, useEffect, useMemo, useRef, type JSX } from 'react';
import { toPixel } from '../../base/dec.ts';
import { onBlank } from '../../base/blank.ts';
import type { Candle, Dec, Market, Step } from '../../plug.ts';
import type { Deal } from '../../plug/deal.ts';
import { hearCandles, words } from '../columns/chart.tsx';
import { steps } from '../columns/steps.ts';
import { day, hour, usePlug } from '../columns/kit.tsx';
import { known } from '../columns/trail.ts';
import { DOWN, UP, leadPlate, round, tint, useLook } from './tone.ts';

const MINUTE = 60_000;
const EACH: readonly (readonly [Step, number])[] = [
  ['1m', MINUTE],
  ['5m', 5 * MINUTE],
  ['15m', 15 * MINUTE],
  ['1h', 60 * MINUTE],
  ['4h', 240 * MINUTE],
  ['1d', 1440 * MINUTE],
];
const TICKS = [5, 10, 15, 30, 60, 120, 180, 360, 720, 1440, 2880, 7200, 14400, 43200].map((n) => n * MINUTE);

interface Part {
  kind: 'stop' | 'target';
  price: number;
  from: number;
  to: number;
}
/** Where each stop and target stood, and for how long. One that was turned down never did. */
export function partsOf(d: Deal): Part[] {
  const end = d.closedAt ?? Infinity,
    out: Part[] = [];
  for (const s of d.steps) {
    if ((s.what !== 'stop' && s.what !== 'target') || s.state === 'refused' || s.state === 'unanswered') continue;
    if (s.from !== null) {
      const was = out.findLast((x) => x.kind === s.what && x.price === toPixel(s.from!) && x.to === end);
      if (was) was.to = Math.min(s.at, end);
    }
    if (s.to !== null && s.state !== 'cancelled') out.push({ kind: s.what, price: toPixel(s.to), from: s.at, to: end });
  }
  return out;
}
/** The time the picture shows, with room after it for the words at the right, even where nothing happened yet, and how long one candle is in it. */
export function frameOf(d: Deal, now: number): { from: number; to: number; step: Step; ms: number } {
  const first = d.openedAt ?? d.asked?.at ?? d.steps[0]?.at ?? now,
    end = d.closedAt ?? now,
    held = Math.max(end - first, 0),
    [step, ms] = EACH.find(([, ms]) => (held * 1.6) / ms <= 130) ?? EACH.at(-1)!,
    // A short trade still stands among the prices around it.
    room = Math.max(held * 0.35, ms * 32),
    to = d.closedAt === null ? now + room * 0.3 : end + Math.max(held * 0.25, ms * 18);
  return { from: first - room, to, step, ms };
}

export const DealChart = memo(function DealChart({
  d,
  m,
  liquidation,
  narrow,
}: {
  d: Deal;
  m: Market | null;
  liquidation?: Dec | null;
  /** A phone: less room at the right. */ narrow?: boolean;
}): JSX.Element {
  const plug = usePlug(),
    ref = useRef<HTMLCanvasElement>(null),
    list = useRef<readonly Candle[]>([]),
    price = useRef(0),
    spot = useRef<{ x: number; y: number } | null>(null),
    frame = useRef(0),
    latest = useRef<() => void>(() => {}),
    parts = useMemo(() => partsOf(d), [d]),
    { from: begins, step, ms } = useMemo(() => frameOf(d, Date.now()), [d]);
  const again = useCallback(() => {
    if (!frame.current)
      frame.current = requestAnimationFrame(() => {
        frame.current = 0;
        latest.current();
      });
  }, []);
  useLook();
  latest.current = () => {
    const el = ref.current,
      g = el?.getContext('2d');
    if (!el || !g || !el.width) return;
    const DIM = tint('t3', 0.46),
      k = el.width / (el.clientWidth || 1),
      W = el.clientWidth,
      H = el.clientHeight,
      px = Math.max(1, Math.round(k * 0.6)) / k,
      snap = (v: number): number => Math.round(v * k) / k,
      edge = narrow ? 16 : 10,
      gut = narrow ? 70 : 82,
      plot = W - gut,
      bottom = H - 24,
      open = d.closedAt === null,
      { from, to } = frameOf(d, Date.now()),
      bars = list.current.filter((b) => b.t + ms > from && b.t <= to),
      now = price.current || list.current.at(-1)?.c || 0;
    g.setTransform(k, 0, 0, k, 0, 0);
    g.clearRect(0, 0, W, H);
    g.font = '500 11px Glass, sans-serif';
    g.textBaseline = 'middle';
    (g as { fontVariantNumeric?: string }).fontVariantNumeric = 'tabular-nums';
    if (!bars.length) {
      g.fillStyle = DIM;
      g.textAlign = 'left';
      const none = plug.candles(d.market, step).read().is === 'unknown' || list.current.length > 0;
      g.fillText(none ? 'The prices of that time can’t be read' : 'Reading prices…', narrow ? 16 : 2, H / 2);
      return;
    }
    const orders = d.steps.flatMap((s) => (s.what === 'order' && s.did && s.price ? [{ ...s, v: toPixel(s.price) }] : [])),
      wide = to - from,
      x = (t: number): number => ((t - from) / wide) * plot,
      seen = [
        ...bars.flatMap((b) => [b.l, b.h]),
        ...orders.map((o) => o.v),
        ...(open && now ? [now] : []),
        ...(d.entry ? [toPixel(d.entry)] : []),
      ];
    let lo = Math.min(...seen),
      hi = Math.max(...seen);
    const r0 = hi - lo || hi * 0.001 || 1;
    // What lies far off doesn't press the prices flat: its word at the edge says where it is.
    for (const v of parts.map((p) => p.price)) {
      if (v < lo && v > lo - r0 * 1.1) lo = v;
      if (v > hi && v < hi + r0 * 1.1) hi = v;
    }
    const top = 26,
      low = bottom - 26,
      raw = (v: number): number => low - ((v - lo) / (hi - lo || 1)) * (low - top),
      y = (v: number): number => snap(raw(v));

    // the time it was open lies in a lighter band
    const a0 = d.openedAt === null ? null : x(d.openedAt),
      z0 = Math.min(plot, x(d.closedAt ?? Date.now()));
    if (a0 !== null) {
      g.fillStyle = tint('t3', 0.045);
      g.fillRect(snap(a0), 0, Math.max(px, snap(z0 - a0)), bottom);
      g.fillStyle = tint('t3', 0.2);
      g.fillRect(snap(a0), 0, px, bottom);
      if (!open) g.fillRect(snap(z0), 0, px, bottom);
    }
    // the hours or the days
    const tick = TICKS.find((n) => (n / wide) * plot >= 74) ?? TICKS.at(-1)!,
      zone = new Date(from).getTimezoneOffset() * MINUTE;
    g.textAlign = 'center';
    for (let t = Math.ceil((from - zone) / tick) * tick + zone; t < to; t += tick) {
      const X = x(t),
        d_ = new Date(t),
        word = tick >= 1440 * MINUTE || (d_.getHours() === 0 && d_.getMinutes() === 0) ? day(t) : hour(t),
        half = g.measureText(word).width / 2;
      g.fillStyle = tint('t3', 0.07);
      g.fillRect(snap(X), 0, px, bottom);
      if (X < half + 2 || X + half > W - 4) continue;
      g.fillStyle = DIM;
      g.fillText(word, X, bottom + 14);
    }
    // the prices
    const pitch = (ms / wide) * plot,
      body = Math.max(1.5, Math.min(12, pitch * 0.64));
    for (const b of bars) {
      const X = x(b.t) + pitch / 2,
        up = b.c >= b.o,
        in_ = a0 !== null && b.t + ms > d.openedAt! && (d.closedAt === null || b.t <= d.closedAt);
      if (X + body / 2 > plot + 1) continue;
      g.fillStyle = up ? UP : DOWN;
      g.globalAlpha = in_ || a0 === null ? 0.55 : 0.26;
      g.fillRect(snap(X - px / 2), y(b.h), px, Math.max(px, y(b.l) - y(b.h)));
      g.globalAlpha = in_ || a0 === null ? 0.92 : 0.42;
      const t = y(Math.max(b.o, b.c)),
        h = Math.max(px * 1.5, y(Math.min(b.o, b.c)) - t);
      g.beginPath();
      g.roundRect(X - body / 2, t, body, h, Math.min(1.5, h / 2, body / 2));
      g.fill();
    }
    g.globalAlpha = 1;
    // the stop and the target, each only while it stood
    for (const p of parts) {
      const Y = raw(p.price);
      if (Y < 0 || Y > bottom) continue;
      const A = Math.max(0, x(p.from)),
        Z = Math.min(plot, p.to === Infinity ? plot : x(p.to));
      g.strokeStyle = p.kind === 'stop' ? DOWN : UP;
      g.lineWidth = 1.2;
      g.setLineDash([5, 4]);
      g.beginPath();
      g.moveTo(A, snap(Y));
      g.lineTo(Math.max(A + 3, Z), snap(Y));
      g.stroke();
      g.setLineDash([]);
    }
    // what is written at the right
    const last = (kind: 'stop' | 'target'): number | null => parts.findLast((p) => p.kind === kind && p.to === Infinity)?.price ?? null,
      tags = [
        ...(d.entry ? [{ v: toPixel(d.entry), word: 'In', color: tint('t1'), full: false }] : []),
        ...(d.exit ? [{ v: toPixel(d.exit), word: 'Out', color: tint('t1'), full: false }] : []),
        ...(open && last('stop') !== null ? [{ v: last('stop')!, word: 'Stop', color: DOWN, full: false }] : []),
        ...(open && last('target') !== null ? [{ v: last('target')!, word: 'Take profit', color: UP, full: false }] : []),
        ...(open && liquidation ? [{ v: toPixel(liquidation), word: 'Liquidation', color: tint('s'), full: false }] : []),
        ...(open && now ? [{ v: now, word: '', color: '#fff', full: true }] : []),
      ]
        .map((q) => {
          const Y = raw(q.v);
          return { ...q, at: Y < 8 ? 12 : Y > bottom - 8 ? bottom - 10 : Y, out: Y < 8 ? '↑ ' : Y > bottom - 8 ? '↓ ' : '' };
        })
        .sort((a, b) => a.at - b.at),
      place = tags.map((q) => q.at);
    for (let i = 1; i < place.length; i++) place[i] = Math.max(place[i]!, place[i - 1]! + 20);
    for (let i = place.length - 1; i >= 0; i--) place[i] = Math.min(place[i]!, i === place.length - 1 ? bottom - 10 : place[i + 1]! - 20);
    g.textAlign = 'right';
    for (const v of steps(lo, hi, Math.max(3, Math.round(H / 62)))) {
      const Y = y(v);
      if (Y < 10 || Y > bottom - 8) continue;
      g.fillStyle = tint('t3', 0.07);
      g.fillRect(0, Y, plot, px);
      if (place.some((p) => Math.abs(p - Y) < 17)) continue;
      g.fillStyle = DIM;
      g.fillText(words(v, m), W - edge, Y);
    }
    tags.forEach((q, i) => {
      const Y = place[i]!,
        said = words(q.v, m);
      if (!q.out && (q.word === 'In' || q.word === 'Out' || q.full)) {
        g.strokeStyle = q.color;
        g.globalAlpha = q.full ? 0.45 : 0.4;
        g.lineWidth = px;
        g.setLineDash(q.full ? [1.5, 3.5] : []);
        g.beginPath();
        g.moveTo(Math.max(0, q.word === 'Out' ? z0 : (a0 ?? 0)), snap(q.at));
        g.lineTo(plot + 2, snap(q.at));
        g.lineTo(plot + 7, Y);
        g.stroke();
        g.setLineDash([]);
        g.globalAlpha = 1;
      }
      g.font = `${q.full ? 620 : 540} 11px Glass, sans-serif`;
      const w = g.measureText(said).width + 13,
        X = W - edge + 7 - w;
      if (q.full) leadPlate(g, q.color, X, Y - 9, w, 18);
      else {
        g.beginPath();
        g.roundRect(X, Y - 9, w, 18, round(4));
        g.fillStyle = q.color;
        g.globalAlpha = 0.17;
        g.fill();
        g.globalAlpha = 1;
      }
      g.fillText(said, W - edge, Y + 0.5);
      if (!q.word) return;
      const s = `${q.out}${q.word}`,
        ww = g.measureText(s).width,
        R = Math.min(plot, X) - 6;
      g.fillStyle = tint('g1', 0.78);
      g.beginPath();
      g.roundRect(R - ww - 10, Y - 9, ww + 10, 18, round(4));
      g.fill();
      g.fillStyle = q.color;
      g.fillText(s, R - 5, Y + 0.5);
    });
    // every order that filled: a point at its price, and an arrow that says which way, so that nothing is said by its colour alone
    for (const o of orders) {
      const X = Math.max(4, Math.min(plot - 4, x((o.at + o.last) / 2))),
        Y = raw(o.v),
        buy = o.side === 'buy',
        s = buy ? 1 : -1,
        col = buy ? UP : DOWN;
      g.beginPath();
      g.moveTo(X, Y + s * 6);
      g.lineTo(X + 6, Y + s * 16);
      g.lineTo(X - 6, Y + s * 16);
      g.closePath();
      g.fillStyle = col;
      g.strokeStyle = tint('g1', 0.9);
      g.lineWidth = 3;
      g.lineJoin = 'round';
      g.stroke();
      g.fill();
      g.beginPath();
      g.arc(X, Y, 3.2, 0, 7);
      g.fillStyle = '#fff';
      g.lineWidth = 2;
      g.stroke();
      g.fill();
    }
    // under the hand: the candle, and the moment
    const p = spot.current,
      under = p && p.x < plot && p.y < bottom ? bars.find((b) => x(b.t) <= p.x && x(b.t + ms) > p.x) : null;
    g.textAlign = 'left';
    if (under) {
      const X = snap(x(under.t) + pitch / 2),
        said = `${day(under.t)}, ${hour(under.t)}   ${words(under.o, m)} to ${words(under.c, m)}`,
        w = g.measureText(said).width + 14,
        L = Math.max(0, Math.min(plot - w, X - w / 2));
      g.fillStyle = 'rgba(255,255,255,.22)';
      g.fillRect(X, 20, px, bottom - 20);
      g.beginPath();
      g.roundRect(L, 0, w, 18, round(4));
      g.fillStyle = tint('g2', 0.95);
      g.fill();
      g.fillStyle = tint('t1');
      g.fillText(said, L + 7, 9.5);
    }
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
    const end = onBlank(el, again);
    return () => {
      end();
      o.disconnect();
      cancelAnimationFrame(frame.current);
      frame.current = 0;
    };
  }, [again]);
  useEffect(() => {
    again();
  });
  useEffect(() => {
    list.current = [];
    let [on, pages, asking] = [true, 0, false];
    const off = hearCandles(plug, d.market, step, (l) => {
      list.current = l;
      again();
      // A trade of long ago began before the newest page of prices.
      if (asking || pages > 12 || !l[0] || l[0].t <= begins) return;
      [asking, pages] = [true, pages + 1];
      void plug
        .candles(d.market, step)
        .older()
        .then((more) => {
          asking = false;
          if (!more) pages = 99;
          else if (on) {
            const k = plug.candles(d.market, step).read();
            if ('value' in k) list.current = k.value;
            again();
          }
        });
    });
    return () => {
      on = false;
      off();
    };
  }, [plug, d.market, step, begins, again]);
  useEffect(() => {
    if (d.closedAt !== null) return;
    const q = plug.quote(d.market),
      f = (): void => {
        const v = toPixel(known(q.read())?.mark ?? '0');
        if (v && v !== price.current) {
          price.current = v;
          again();
        }
      };
    f();
    return q.watch(f);
  }, [plug, d.market, d.closedAt, again]);
  return (
    <canvas
      ref={ref}
      className="candles deal"
      role="img"
      aria-label="The prices while this trade was open, with every order that filled"
      onPointerMove={(e) => {
        const r = e.currentTarget.getBoundingClientRect(),
          z = r.width / (e.currentTarget.clientWidth || 1);
        spot.current = { x: (e.clientX - r.left) / z, y: (e.clientY - r.top) / z };
        again();
      }}
      onPointerLeave={() => {
        spot.current = null;
        again();
      }}
    />
  );
});
