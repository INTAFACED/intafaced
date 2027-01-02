/** The chart on the phone: the price between everything of yours that waits on it. A finger along it says what the price was; a line with a grip is dragged with the thumb. */
import { dateWords } from '../columns/locale.ts';
import { memo, useCallback, useContext, useEffect, useRef, type JSX } from 'react';
import { fromPixel, toPixel } from '../../base/dec.ts';
import { onBlank } from '../../base/blank.ts';
import { highestFirst, namesOf, opened } from '../../base/distance.ts';
import type { Candle, Dec, Market, MarketId } from '../../plug.ts';
import { WAY, hearCandles, together, words, type Mark, type Span } from '../columns/chart.tsx';
import { steps } from '../columns/steps.ts';
import { day, hour, usePlug } from '../columns/kit.tsx';
import { known } from '../columns/trail.ts';
import { DOWN, UP, leadPlate, round, tint, useLook } from '../glass/tone.ts';
import { lineOf, type Seen } from './finger.tsx';
import { BehindSheet } from './pool.tsx';

const color = (k: Mark['kind']): string =>
  k === 'target' || k === 'buy'
    ? UP
    : k === 'stop' || k === 'sell' || k === 'end'
      ? DOWN
      : k === 'entry'
        ? tint('t1')
        : k === 'alert'
          ? tint('t4')
          : '#ffffff';

/** Where a word stands: from the left, and how far over or under its line. */
interface Spot {
  left: number;
  by: number;
}
export const PhoneCandles = memo(function PhoneCandles({
  market,
  m,
  span,
  marks,
  drag,
  grip: grips,
  height,
}: {
  market: MarketId;
  m: Market | null;
  span: Span;
  marks: readonly Mark[];
  drag?: ((p: Dec) => void) | undefined;
  /** The new line can be taken, also on a chart whose times can be read. */ grip?: boolean;
  height: number | string;
}): JSX.Element {
  const plug = usePlug(),
    covered = useContext(BehindSheet),
    ref = useRef<HTMLCanvasElement>(null),
    list = useRef<readonly Candle[]>([]),
    price = useRef(0),
    spot = useRef<{ x: number; y: number } | null>(null),
    held = useRef(false),
    /** While a line is dragged the prices stand still under the thumb. */ still = useRef<{ lo: number; hi: number } | null>(null),
    geo = useRef({ lo: 0, hi: 1, top: 0, bottom: 1 }),
    frame = useRef(0),
    coveredRef = useRef(covered),
    bg = useRef<{ canvas: OffscreenCanvas; key: string } | null>(null),
    latest = useRef<() => void>(() => {}),
    /** Where each word stood last, so that it stays there as long as it can. */ stood = useRef(new Map<string, Spot>());
  coveredRef.current = covered;
  const again = useCallback(() => {
      if (coveredRef.current || document.hidden) return;
      if (!frame.current)
        frame.current = requestAnimationFrame(() => {
          frame.current = 0;
          latest.current();
        });
    }, []),
    [step, want, ms] = WAY[span];
  const look = useLook();
  latest.current = () => {
    // Keep receiving candles and prices. Uncovering the chart schedules
    // a draw with their latest values, even if no new quote comes in.
    if (covered) return;
    const DIM = tint('t3', 0.46),
      LINE = tint('t3', 0.075);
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
      gut = 70,
      foot = 20,
      plot = W - gut,
      bottom = H - foot,
      all = list.current,
      now = price.current || all.at(-1)?.c || 0;
    g.font = '500 11px Glass, sans-serif';
    g.textBaseline = 'middle';
    g.fontKerning = 'none';
    (g as { fontVariantNumeric?: string }).fontVariantNumeric = 'tabular-nums';
    if (!all.length) {
      g.fillStyle = DIM;
      g.textAlign = 'center';
      g.fillText(
        plug.candles(market, step).read().is === 'unknown' ? 'Its past can’t be read right now' : 'Reading prices…',
        (W - 16) / 2,
        H / 2,
      );
      return;
    }
    const by = Math.max(1, Math.ceil((want * 4.6) / plot)),
      count = Math.ceil(Math.min(want, all.length) / by),
      bars = together(all, ms * by, by).slice(-count),
      pitch = plot / Math.max(count, Math.ceil(want / by)),
      body = Math.max(2, Math.min(11, snap(pitch * 0.62)));
    let { lo, hi } = opened(
      Math.min(now, ...bars.map((b) => b.l)),
      Math.max(now, ...bars.map((b) => b.h)),
      marks.map((q) => toPixel(q.price)),
    );
    if (still.current) ({ lo, hi } = still.current);
    // Over a chart that is only looked at, the words of the finger have a strip of their own, in which nothing else is written.
    const head = drag ? 10 : 31,
      top = head + 4,
      low = bottom - Math.min(26, H * 0.1),
      y = (v: number): number => snap(low - ((v - lo) / (hi - lo || 1)) * (low - top)),
      x = (i: number): number => snap(plot - (bars.length - i) * pitch + (pitch - body) / 2);
    geo.current = { lo, hi, top, bottom: low };
    const seen: Seen = { lo, hi, top, bottom: low, plot, pitch, bars, grip: null, still, again };
    (el as { seen?: Seen }).seen = seen;
    // the days, horizontal grid lines, and historical candles (0..bars.length-2) cached onto an OffscreenCanvas
    const most = Math.max(...bars.map((b) => b.v), 1e-9),
      prevBar = bars.length > 1 ? bars[bars.length - 2] : undefined,
      priceSteps = steps(lo, hi, Math.max(3, Math.round(H / 58))),
      drawBar = (ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, b: Candle, i: number) => {
        const X = x(i),
          up = b.c >= b.o,
          col = up ? UP : DOWN;
        if (X < -body) return;
        ctx.fillStyle = col;
        ctx.globalAlpha = 0.13;
        const v = (b.v / most) * Math.min(64, H * 0.16);
        ctx.fillRect(X, bottom - v, body, v);
        ctx.globalAlpha = 0.6;
        ctx.fillRect(snap(X + body / 2 - px / 2), y(b.h), px, Math.max(px, y(b.l) - y(b.h)));
        ctx.globalAlpha = up ? 0.95 : 0.9;
        const a = y(Math.max(b.o, b.c)),
          z = Math.max(px * 1.5, y(Math.min(b.o, b.c)) - a);
        ctx.beginPath();
        ctx.roundRect(X, a, body, z, Math.min(1.5, z / 2, body / 2));
        ctx.fill();
      },
      drawDays = (ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D) => {
        ctx.textAlign = 'left';
        let lastX = -1e9;
        for (let i = 2; i < bars.length; i++) {
          const t = bars[i]!.t,
            d = new Date(t),
            was = new Date(bars[i - 1]!.t),
            turn =
              span === '1D'
                ? Math.floor(d.getHours() / 3) !== Math.floor(was.getHours() / 3)
                : span === '1Y'
                  ? d.getMonth() !== was.getMonth()
                  : d.getDate() !== was.getDate();
          if (!turn || x(i) - lastX < 62 || x(i) > plot - 34) continue;
          lastX = x(i);
          ctx.fillStyle = LINE;
          ctx.fillRect(snap(x(i) + body / 2), 0, px, bottom);
          ctx.fillStyle = DIM;
          ctx.fillText(span === '1D' ? hour(t) : span === '1Y' ? dateWords(d, { month: 'short' }) : day(t), x(i) + body / 2, bottom + 12);
        }
      },
      bgKey = `${el.width}|${el.height}|${k}|${lo}|${hi}|${head}|${low}|${most}|${span}|${bars.length}|${bars[0]?.t}|${prevBar?.t}|${prevBar?.c}|${DIM}|${LINE}|${UP}|${DOWN}`;
    let cached = bg.current;
    if (typeof OffscreenCanvas === 'function' && (!cached || cached.key !== bgKey)) {
      const off = cached?.canvas ?? new OffscreenCanvas(el.width, el.height);
      if (off.width !== el.width || off.height !== el.height) {
        off.width = el.width;
        off.height = el.height;
      }
      const bctx = off.getContext('2d');
      if (bctx) {
        bctx.setTransform(k, 0, 0, k, 0, 0);
        bctx.clearRect(0, 0, W, H);
        bctx.font = '500 11px Glass, sans-serif';
        bctx.textBaseline = 'middle';
        bctx.fontKerning = 'none';
        (bctx as { fontVariantNumeric?: string }).fontVariantNumeric = 'tabular-nums';
        drawDays(bctx);
        bctx.fillStyle = LINE;
        for (const v of priceSteps) {
          const Y = y(v);
          if (Y < head - 2 || Y > bottom - 6) continue;
          bctx.fillRect(0, Y, plot, px);
        }
        for (let i = 0; i < bars.length - 1; i++) drawBar(bctx, bars[i]!, i);
        bctx.globalAlpha = 1;
        cached = { canvas: off, key: bgKey };
        bg.current = cached;
      }
    }
    if (cached) g.drawImage(cached.canvas, 0, 0, W, H);
    else drawDays(g);
    /** The one line a finger can move, the same that it looks for. */
    const hand = lineOf(marks);
    // what is written at the right, each line with room for itself
    const tags = highestFirst([
      ...marks.map((q) => ({ v: toPixel(q.price), word: q.word, color: color(q.kind), kind: q.kind as string, hand: q === hand })),
      { v: now, word: '', color: '#fff', kind: 'last', hand: false },
    ]).map((q) => ({ ...q, at: q.v > hi ? head : q.v < lo ? bottom - 10 : y(q.v), out: q.v > hi ? '↑ ' : q.v < lo ? '↓ ' : '' }));
    const waits = (kind: string): number => tags.filter((q) => q.kind === kind).length,
      every = { buy: waits('buy'), sell: waits('sell') };
    // A low chart has no room for every tag. Alerts go first, then waiting orders, then the entry; the price, the stop, the target and the line in hand always stay.
    const goes = (kind: string): number =>
      kind === 'alert' ? 3 : kind === 'entry' ? 1 : ['last', 'new', 'stop', 'target'].includes(kind) ? 0 : 2;
    while ((tags.length - 1) * 18.5 > bottom - 10 - head) {
      let out = -1,
        d = -1;
      tags.forEach((q, i) => {
        const rank = goes(q.kind),
          off = rank + Math.min(0.99, Math.abs(q.v - now) / (now || 1));
        if (rank && off > d) {
          d = off;
          out = i;
        }
      });
      if (out < 0) break;
      tags.splice(out, 1);
    }
    const tall = Math.min(21, (bottom - 10 - head) / Math.max(1, tags.length - 1)),
      place = tags.map((q) => q.at);
    for (let n = 0; n < 14; n++)
      for (let i = 1; i < place.length; i++) {
        const gap = place[i - 1]! + tall - place[i]!;
        if (gap > 0) {
          const f = tags[i]!.kind === 'last' ? [gap, 0] : tags[i - 1]!.kind === 'last' ? [0, gap] : [gap / 2, gap / 2];
          place[i - 1]! -= f[0]!;
          place[i]! += f[1]!;
        }
      }
    for (let i = 0; i < place.length; i++) place[i] = Math.max(i ? place[i - 1]! + tall : head, place[i]!);
    for (let i = place.length - 1; i >= 0; i--) place[i] = Math.min(i === place.length - 1 ? bottom - 10 : place[i + 1]! - tall, place[i]!);
    g.textAlign = 'right';
    for (const v of priceSteps) {
      const Y = y(v);
      if (Y < head - 2 || Y > bottom - 6) continue;
      if (!cached) {
        g.fillStyle = LINE;
        g.fillRect(0, Y, plot, px);
      }
      if (place.some((p) => Math.abs(p - Y) < 17)) continue;
      g.fillStyle = DIM;
      g.fillText(words(v, m), W - 16, Y);
    }
    // draw the live newest candle (or all candles if offscreen cache was unavailable)
    const startBar = cached ? Math.max(0, bars.length - 1) : 0;
    for (let i = startBar; i < bars.length; i++) drawBar(g, bars[i]!, i);
    g.globalAlpha = 1;
    // The words stand at the left, where the price is old; two that are close stand beside each other. The newest prices stay free.
    // A word takes the first place on its line that no candle needs, and keeps it until one does.
    const said: { at: number; from: number; end: number }[] = [],
      busy = (from: number, end: number, Y: number, near: number): number =>
        bars.reduce((n, b, i) => {
          const X = x(i);
          return X + body > from - 3 && X < end + 3 && y(b.h) < Y + near && y(b.l) > Y - near ? n + 1 : n;
        }, 0) + (said.some((o) => Math.abs(o.at - Y) < 19 && o.from < end + 5 && o.end > from - 5) ? 99 : 0);
    // Where candles fill its whole line it stands just over or under it: a word never lies on a candle while there is room beside it.
    const placeFor = (key: string, wide: number, Y: number): Spot => {
      const was = stood.current.get(key),
        end = plot - wide - 26,
        lines = tags.filter((t) => !t.out && Math.abs(t.at - Y) > 1),
        high = (by: number): boolean =>
          Y + by >= head && Y + by <= bottom - 10 && (!by || !lines.some((t) => Math.abs(t.at - Y - by) < 10));
      const keep = (q: Spot): Spot => {
        stood.current.set(key, q);
        return q;
      };
      if (!busy(0, wide, Y, 13)) return keep({ left: 0, by: 0 });
      if (was && was.left <= end && high(was.by) && !busy(was.left, was.left + wide, Y + was.by, 8)) return was;
      let best: Spot = { left: 0, by: 0 },
        least = Infinity;
      for (const by of [0, -13, 13, -22, 22]) {
        if (!high(by)) continue;
        for (let L = 0; L <= end; L += 7) {
          const n = busy(L, L + wide, Y + by, 10);
          if (n < least) {
            least = n;
            best = { left: L, by };
          }
          if (!n) return keep(best);
        }
      }
      return keep(best);
    };
    // Orders that lie closer than a name is high share one name; one outside the picture has its own beside its price.
    const inside = namesOf(
      tags.map((q) => (q.out ? { ...q, word: '' } : q)),
      19,
    );
    // A name that stands for several says of how many, where the others had no room.
    for (const [i, word] of inside) {
      const { kind } = tags[i]!;
      if ((kind === 'buy' || kind === 'sell') && word !== tags[i]!.word && waits(kind) < every[kind])
        inside.set(i, word.replace(' ', ` of ${every[kind]} `));
    }
    // First every line, then every word, so that no line runs through a word.
    tags.forEach((q, i) => {
      if (q.out) return;
      const last = q.kind === 'last',
        fresh = q.kind === 'new';
      g.strokeStyle = q.color;
      g.globalAlpha = last ? 0.45 : fresh ? 1 : 0.55;
      g.lineWidth = fresh ? 1.4 : px;
      g.setLineDash(last ? [1.5, 3.5] : fresh || q.kind === 'entry' ? [] : [5, 4]);
      g.beginPath();
      g.moveTo(0, q.at + px / 2);
      g.lineTo(plot + 2, q.at + px / 2);
      g.stroke();
      g.setLineDash([]);
      g.beginPath();
      g.moveTo(plot + 2, q.at + px / 2);
      g.lineTo(plot + 8, place[i]!);
      g.stroke();
      g.globalAlpha = 1;
    });
    tags.forEach((q, i) => {
      const Y = place[i]!,
        last = q.kind === 'last',
        fresh = q.kind === 'new',
        text = words(q.v, m);
      g.fillStyle = q.color;
      g.font = last || fresh ? '620 11px Glass, sans-serif' : '540 11px Glass, sans-serif';
      const grip = q.hand && (!!drag || !!grips),
        w = g.measureText(text).width + (grip ? 27 : 14),
        X = W - 9 - w;
      if (last || fresh) leadPlate(g, '#fff', X, Y - (grip ? 11 : 9), w, grip ? 22 : 18);
      else {
        g.beginPath();
        g.roundRect(X, Y - (grip ? 11 : 9), w, grip ? 22 : 18, round(4));
        g.globalAlpha = 0.17;
        g.fill();
        g.globalAlpha = 1;
        g.fillStyle = q.color;
      }
      g.textAlign = 'right';
      g.fillText(text, W - 16, Y + 0.5);
      // What says that it can be dragged stands in the price itself, beside every candle.
      if (grip) {
        seen.grip = { left: X, top: Y - 11, bottom: Y + 11 };
        const c = X + 10.5;
        g.strokeStyle = fresh ? '#fff' : q.color;
        g.lineWidth = 1.4;
        g.lineCap = 'round';
        g.lineJoin = 'round';
        g.beginPath();
        g.moveTo(c - 3, Y - 2.5);
        g.lineTo(c, Y - 5.5);
        g.lineTo(c + 3, Y - 2.5);
        g.moveTo(c - 3, Y + 2.5);
        g.lineTo(c, Y + 5.5);
        g.lineTo(c + 3, Y + 2.5);
        g.stroke();
      }
      const name = q.out ? q.word : inside.get(i);
      if (name) {
        g.fillStyle = q.color;
        g.font = '540 11px Glass, sans-serif';
        const s = `${q.out}${name}`,
          ww = g.measureText(s).width;
        if (q.out) {
          if (grip && seen.grip) seen.grip.left = X - 12 - ww;
          g.globalAlpha = 0.86;
          g.fillStyle = tint('g1');
          g.beginPath();
          g.roundRect(X - 12 - ww, Y - 9, ww + 10, 18, round(4));
          g.fill();
          g.globalAlpha = 1;
          g.fillStyle = q.color;
          g.fillText(s, X - 7, Y + 0.5);
          return;
        }
        const { left, by } = placeFor(fresh ? 'new' : `${span}${q.kind}${q.v}`, ww + 14, q.at),
          at = q.at + by;
        said.push({ at, from: left, end: left + ww + 14 });
        g.globalAlpha = 0.86;
        g.fillStyle = tint('g1');
        g.beginPath();
        g.roundRect(left, at - 9, ww + 14, 18, round(4));
        g.fill();
        g.globalAlpha = 1;
        g.fillStyle = q.color;
        g.textAlign = 'left';
        g.fillText(s, left + 7, at + 0.5);
      }
    });
    const p = spot.current;
    if (p && p.x < plot && p.y < bottom && !held.current) {
      const i = Math.max(0, Math.min(bars.length - 1, Math.floor((p.x - (plot - bars.length * pitch)) / pitch))),
        b = bars[i]!,
        X = snap(x(i) + body / 2);
      g.fillStyle = 'rgba(255,255,255,.22)';
      g.fillRect(X, 0, px, bottom);
      g.textAlign = 'left';
      g.font = '540 11px Glass, sans-serif';
      const s = `${span === '1D' || span === '1W' ? `${day(b.t)}, ${hour(b.t)}` : day(b.t)}    ${words(b.c, m)}`,
        w = g.measureText(s).width + 18,
        L = X + w + 14 > plot ? X - w - 8 : X + 8;
      g.beginPath();
      g.roundRect(L, 4, w, 22, round(5));
      g.fillStyle = tint('g2', 0.88);
      g.fill();
      g.fillStyle = tint('t1');
      g.fillText(s, L + 9, 15.5);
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
    const onVis = (): void => {
      if (!document.hidden) again();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      end();
      o.disconnect();
      cancelAnimationFrame(frame.current);
      frame.current = 0;
    };
  }, [again]);
  useEffect(() => {
    again();
  }, [covered, market, m, span, marks, drag, grips, height, look, again]);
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
  const at = (e: React.PointerEvent): { x: number; y: number } => {
    const el = ref.current!,
      r = el.getBoundingClientRect(),
      z = r.width / (el.clientWidth || 1);
    return { x: (e.clientX - r.left) / z, y: (e.clientY - r.top) / z };
  };
  const move = (Y: number): void => {
    const g = geo.current,
      v = g.lo + ((g.bottom - Y) / (g.bottom - g.top)) * (g.hi - g.lo);
    if (v > 0 && m) drag?.(fromPixel(v, m.priceStep(v.toFixed(8))));
  };
  return (
    <canvas
      ref={ref}
      className="candles"
      style={{ height, touchAction: drag ? 'none' : 'pan-y' }}
      onPointerDown={(e) => {
        if (!drag) return;
        held.current = true;
        still.current = { lo: geo.current.lo, hi: geo.current.hi };
        e.currentTarget.setPointerCapture(e.pointerId);
        move(at(e).y);
      }}
      onPointerMove={(e) => {
        spot.current = at(e);
        if (held.current) move(spot.current.y);
        else again();
      }}
      onPointerUp={() => {
        held.current = false;
        still.current = null;
        spot.current = null;
        again();
      }}
      onPointerCancel={() => {
        held.current = false;
        still.current = null;
        spot.current = null;
        again();
      }}
      onPointerLeave={() => {
        spot.current = null;
        again();
      }}
    />
  );
});
