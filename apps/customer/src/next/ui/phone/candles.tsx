/** The chart on the phone: the price between everything of yours that waits on it. A finger along it says what the price was; a line with a grip is dragged with the thumb. */
import { dateWords } from '../columns/locale.ts';
import { memo, useCallback, useContext, useEffect, useRef, type JSX } from 'react';
import { fromPixel, toPixel } from '../../base/dec.ts';
import { onBlank } from '../../base/blank.ts';
import { highestFirst, namesOf } from '../../base/distance.ts';
import type { FillLine } from '../../base/last-trade.ts';
import type { Candle, Dec, Market, MarketId } from '../../plug.ts';
import { WAY, hearCandles, steps, together, words, type Mark, type Span } from '../columns/chart.tsx';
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
  fills,
  height,
}: {
  market: MarketId;
  m: Market | null;
  span: Span;
  marks: readonly Mark[];
  drag?: ((p: Dec) => void) | undefined;
  /** The new line can be taken, also on a chart whose times can be read. */ grip?: boolean;
  /** A finished trade, each fill where it was: the first one first. */ fills?: readonly FillLine[] | undefined;
  height: number;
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
    latest = useRef<() => void>(() => {}),
    /** Where each word stood last, so that it stays there as long as it can. */ stood = useRef(new Map<string, Spot>());
  const again = useCallback(() => {
      if (!frame.current)
        frame.current = requestAnimationFrame(() => {
          frame.current = 0;
          latest.current();
        });
    }, []),
    [step, want, ms] = WAY[span];
  useLook();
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
    let lo = Math.min(now, ...bars.map((b) => b.l)),
      hi = Math.max(now, ...bars.map((b) => b.h));
    /** Those of the trade that this picture reaches. */
    const theirs = (fills ?? []).filter((f) => bars.length && f.at >= bars[0]!.t && f.at < bars.at(-1)!.t + ms * by);
    for (const f of theirs) {
      lo = Math.min(lo, toPixel(f.price));
      hi = Math.max(hi, toPixel(f.price));
    }
    const r0 = hi - lo || 1;
    for (const q of marks) {
      const v = toPixel(q.price);
      if (v < lo && v > lo - r0 * 0.6) lo = v;
      if (v > hi && v < hi + r0 * 0.6) hi = v;
    }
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
    // the days
    g.textAlign = 'left';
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
      g.fillStyle = LINE;
      g.fillRect(snap(x(i) + body / 2), 0, px, bottom);
      g.fillStyle = DIM;
      g.fillText(span === '1D' ? hour(t) : span === '1Y' ? dateWords(d, { month: 'short' }) : day(t), x(i) + body / 2, bottom + 12);
    }
    /** The one line a finger can move, the same that it looks for. */
    const hand = lineOf(marks);
    // what is written at the right, each line with room for itself
    const tags = highestFirst([
      ...marks.map((q) => ({
        v: toPixel(q.price),
        word: q.word,
        color: q.says ? (q.says.startsWith('−') ? DOWN : /[1-9]/.test(q.says) ? UP : tint('t1')) : color(q.kind),
        kind: q.kind as string,
        hand: q === hand,
        says: q.says,
      })),
      { v: now, word: '', color: '#fff', kind: 'last', hand: false, says: undefined },
    ]).map((q) => ({ ...q, at: q.v > hi ? head : q.v < lo ? bottom - 10 : y(q.v), out: q.v > hi ? '↑ ' : q.v < lo ? '↓ ' : '' }));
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
    for (const v of steps(lo, hi, Math.max(3, Math.round(H / 58)))) {
      const Y = y(v);
      if (Y < head - 2 || Y > bottom - 6) continue;
      g.fillStyle = LINE;
      g.fillRect(0, Y, plot, px);
      if (place.some((p) => Math.abs(p - Y) < 17)) continue;
      g.fillStyle = DIM;
      g.fillText(words(v, m), W - 16, Y);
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
    // Their trade: one line from its first fill to its last, and a ring for each, with the ground in it so that no candle shows through.
    if (theirs.length) {
      const spots = theirs.map((f) => ({
        X: Math.max(5, plot - bars.length * pitch + ((f.at - bars[0]!.t) / (ms * by)) * pitch),
        Y: y(toPixel(f.price)),
        ink: f.side === 'buy' ? UP : DOWN,
      }));
      g.strokeStyle = tint('t1', 0.62);
      g.lineWidth = 1;
      g.setLineDash([3.5, 3.5]);
      g.beginPath();
      spots.forEach((s, i) => (i ? g.lineTo(s.X, s.Y) : g.moveTo(s.X, s.Y)));
      g.stroke();
      g.setLineDash([]);
      for (const s of spots) {
        g.beginPath();
        g.arc(s.X, s.Y, 4, 0, Math.PI * 2);
        g.fillStyle = tint('g1');
        g.fill();
        g.lineWidth = 1.8;
        g.strokeStyle = s.ink;
        g.stroke();
      }
    }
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
        text = q.says ?? words(q.v, m);
      g.fillStyle = q.color;
      g.font = last || fresh ? '620 11px Glass, sans-serif' : '540 11px Glass, sans-serif';
      const grip = q.hand && (!!drag || !!grips),
        w = g.measureText(text).width + (grip ? 27 : 14),
        X = W - 9 - w;
      if (last || (fresh && !q.says)) leadPlate(g, '#fff', X, Y - (grip ? 11 : 9), w, grip ? 22 : 18);
      else if (q.says) {
        // An amount has a plate of its own, so that it is never read as a price.
        g.beginPath();
        g.roundRect(X, Y - 11, w, 22, round(4));
        g.fillStyle = tint('g2', 0.94);
        g.fill();
        g.globalAlpha = 0.5;
        g.lineWidth = 1;
        g.strokeStyle = q.color;
        g.stroke();
        g.globalAlpha = 1;
        g.fillStyle = q.color;
      } else {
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
        g.strokeStyle = fresh && !q.says ? '#fff' : q.color;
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
