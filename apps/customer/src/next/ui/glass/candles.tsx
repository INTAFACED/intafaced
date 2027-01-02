/** The large chart: the price between everything of yours that waits on it. Light on glass, so it has no ground and no frame of its own. */
import { dateWords } from '../columns/locale.ts';
import { memo, useCallback, useEffect, useLayoutEffect, useRef, type JSX } from 'react';
import { useAskAhead } from '../../base/ask-ahead.ts';
import { fromPixel, toPixel } from '../../base/dec.ts';
import { drawnOf, highestFirst, namesOf, opened, pricedOf } from '../../base/distance.ts';
import type { Candle, Dec, Market, MarketId, Step } from '../../plug.ts';
import { onBlank } from '../../base/blank.ts';
import { uncovered } from '../../base/veil.ts';
import { WAY, hearCandles, together, words, type Span } from '../columns/chart.tsx';
import { steps } from '../columns/steps.ts';
import { day as dayOf, hour, usePlug } from '../columns/kit.tsx';
import { known } from '../columns/trail.ts';
import type { Band, Line } from './stage-lines.ts';
import { DOWN, UP, leadPlate, round, tint, useLook } from './tone.ts';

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
/** A day in words, said once: the picture is painted with every price, and its days stay the same. */
const days = new Map<number, string>(),
  day = (at: number): string => {
    let w = days.get(at);
    if (w === undefined) {
      if (days.size > 900) days.clear();
      days.set(at, (w = dayOf(at)));
    }
    return w;
  };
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
    /** The market and length `list` belongs to. */ whose = useRef(''),
    price = useRef(0),
    spot = useRef<{ x: number; y: number } | null>(null),
    geo = useRef({ lo: 0, hi: 1, top: 0, bottom: 1, plot: 1 }),
    frame = useRef(0),
    latest = useRef<() => void>(() => {});
  /** The line in the hand, and where it was let go. */
  const held = useRef<{ id: string; from: number; moved: boolean; last: Dec | null } | null>(null),
    view = useRef<{ key: string; lo: number; hi: number; t: number } | null>(null);
  const again = useCallback(() => {
      if (!frame.current)
        frame.current = requestAnimationFrame(() => {
          frame.current = 0;
          latest.current();
        });
    }, []),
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
      g.save();
      g.textAlign = 'center';
      g.fillStyle = tint('t3', 0.68);
      g.fillText('Waiting for prices', snap(W / 2), snap(H / 2));
      g.restore();
      return;
    }
    const by = Math.max(1, Math.ceil((want * (length || span === '1Y' ? 2.6 : 4)) / plot)),
      count = Math.ceil(Math.min(want, all.length) / by),
      has = together(all, ms * by, by),
      wide = plot / Math.max(count, Math.ceil(want / by)),
      whole = Math.floor(wide * k) / k,
      fits = whole * k >= 3 && has.length * whole > plot - whole,
      pitch = fits ? whole : wide,
      bars = has.slice(-(fits ? Math.floor(plot / whole) : count));
    // every candle is as wide as the next and as far from it, and its wick lies in its very middle: all of it counted in the screen's own dots
    const dot = Math.round(px * k),
      full = Math.max(2, Math.min(Math.round(11 * k), Math.round(pitch * k * 0.62))),
      odd = (full - dot) % 2 !== 0,
      body = (odd ? (full + 2 <= pitch * k ? full + 1 : Math.max(dot, full - 1)) : full) / k,
      wick = (body * k - dot) / 2 / k;
    // the scale never jumps: it flows to where everything of yours fits in, also where the price never moves, and it stands still while a line lies in the hand
    const { lo: toLo, hi: toHi } = opened(
      Math.min(now, ...bars.map((b) => b.l)),
      Math.max(now, ...bars.map((b) => b.h)),
      lines.map((q) => toPixel(q.price)),
    );
    const key = `${market}|${span}|${step}`,
      t = performance.now(),
      was = view.current,
      edge = held.current && spot.current && (spot.current.y < 26 || spot.current.y > bottom - 40);
    if (!was || was.key !== key || calm()) view.current = { key, lo: toLo, hi: toHi, t };
    else if (!held.current || edge) {
      const f = 1 - Math.exp(-Math.min(50, t - was.t) / (edge ? 420 : 85)),
        near = Math.abs(toLo - was.lo) + Math.abs(toHi - was.hi) < Math.max(toHi - toLo, Math.abs(toHi) * 1e-4) * 0.0012;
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
    // the hand, and the candle it is on
    const p = spot.current,
      on = p && p.x < plot && p.y < bottom && !held.current ? p : null,
      at = on ? Math.max(0, Math.min(bars.length - 1, Math.floor((on.x - (plot - bars.length * pitch)) / pitch))) : bars.length - 1,
      b = bars[at]!,
      mid = (i: number): number => x(i) + wick,
      spotOn = at;
    // the hours, the days or the months, and the finer ones between them without a word
    g.textAlign = 'center';
    let lastX = -1e9;
    for (let i = 1; i < bars.length; i++) {
      const at = bars[i]!.t,
        d = new Date(at),
        was = new Date(bars[i - 1]!.t),
        night = d.getDate() !== was.getDate(),
        month = d.getMonth() !== was.getMonth(),
        hours = Math.floor(d.getHours() / 3) !== Math.floor(was.getHours() / 3),
        turn = span === '1D' ? hours || night : span === '1Y' ? month : night,
        fine =
          span === '1D'
            ? d.getHours() !== was.getHours()
            : span === '1W'
              ? Math.floor(d.getHours() / 6) !== Math.floor(was.getHours() / 6) || night
              : span === '1Y'
                ? d.getDate() < was.getDate() || (d.getDate() > 15 && was.getDate() <= 15)
                : night,
        X = mid(i);
      if (fine || turn) {
        g.fillStyle = tint('t3', 0.24);
        g.fillRect(X, bottom + 1, px, 3);
      }
      if (!turn || X - lastX < 66) continue;
      const word =
          span === '1D' && !night
            ? hour(at)
            : span === '1Y'
              ? d.getMonth()
                ? dateWords(d, { month: 'short' })
                : String(d.getFullYear())
              : day(at),
        half = g.measureText(word).width / 2;
      if (X < half || X + half > W - 4) continue;
      lastX = X;
      const under = on && Math.abs(X - mid(spotOn)) < half + 50;
      g.fillStyle = LINE;
      g.fillRect(X, 24, px, bottom - 24);
      g.fillStyle = tint('t3', 0.4);
      g.fillRect(X, bottom + 1, px, 5);
      g.fillStyle = span === '1D' && night ? tint('t2', 0.7) : DIM;
      if (!under) g.fillText(word, X, bottom + 15);
    }
    const tall = 21,
      stand = highestFirst([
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
      ]).map((q) => {
        // Above and below what the scale opened for, a line has no place: over the prices it would run through the words of the hand. One in the hand goes there too.
        const Y = raw(q.v),
          free = held.current?.id === q.id,
          out = Y < (free ? 4 : top - 2) ? '↑ ' : Y > (free ? bottom - 2 : low + 2) ? '↓ ' : '';
        return { ...q, at: out ? (Y < low ? 10 : bottom - 9) : snap(Y), out };
      }),
      written = pricedOf(
        stand.map((q) => ({ ...q, firm: q.bright || q.drag || ['entry', 'stop', 'target', 'end', 'was'].includes(q.kind) })),
        tall,
        now,
      ),
      faint = drawnOf(stand, written, tall / 3),
      // Three orders or more in one place share a name, so that a stack of them doesn't cover the newest candles. A line in hand keeps its own.
      called = namesOf(
        stand.map((q) => ({ at: q.at, kind: q.bright ? 'new' : q.kind, word: q.out ? '' : q.word })),
        19,
        3,
      );
    // what is written at the right, each line with room for itself
    const quiet = stand.flatMap((q, i) => (written.has(i) ? [] : [{ ...q, name: q.out ? undefined : called.get(i), faint: faint.has(i) }])),
      tags = stand.flatMap((q, i) => {
        if (!written.has(i)) return [];
        // Outside the picture one price stands for all that wait there.
        const more = q.out ? quiet.filter((o) => o.out === q.out && o.kind === q.kind).length : 0;
        return [{ ...q, name: more ? `${more + 1} ${q.kind === 'target' ? 'take profit' : q.kind}s` : q.out ? q.word : called.get(i) }];
      }),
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
    const marks = steps(lo, hi, Math.max(3, Math.round(H / 62))),
      each = (marks[1] ?? 0) - (marks[0] ?? 0),
      parts = each > 0 ? ([10, 5, 2].find((n) => ((low - top) * each) / (hi - lo) / n >= 6) ?? 1) : 1;
    if (parts > 1) {
      g.fillStyle = tint('t3', 0.24);
      g.beginPath();
      for (let v = Math.ceil(lo / (each / parts)) * (each / parts), n = 0; v <= hi && n < 200; v += each / parts, n++)
        g.rect(snap(plot) + 2, y(v), 3, px);
      g.fill();
    }
    g.textAlign = 'right';
    for (const v of marks) {
      const Y = y(v);
      if (Y < 8 || Y > bottom - 6) continue;
      g.fillStyle = LINE;
      g.fillRect(0, Y, plot, px);
      if (place.some((p) => Math.abs(p - Y) < 17)) continue;
      g.fillStyle = DIM;
      g.fillText(words(v, m), W - 10, Y);
    }
    // what was traded, then the prices
    const most = Math.max(...bars.map((b) => b.v), 1e-9),
      high = Math.min(64, H * 0.16);
    for (const up of [true, false]) {
      const mine = bars.flatMap((b, i) => (b.c >= b.o === up && x(i) >= -body ? [{ b, X: x(i), i }] : [])),
        all = (alpha: number, put: (q: (typeof mine)[number]) => void): void => {
          g.globalAlpha = alpha;
          g.beginPath();
          mine.forEach(put);
          g.fill();
        };
      g.fillStyle = up ? UP : DOWN;
      all(0.13, ({ b, X }) => {
        const v = snap((b.v / most) * high);
        g.rect(X, bottom - v, body, v);
      });
      all(0.6, ({ b, X }) => {
        const a = y(b.h);
        g.rect(X + wick, a, px, Math.max(px, y(b.l) - a));
      });
      all(up ? 0.95 : 0.9, ({ b, X }) => {
        const a = y(Math.max(b.o, b.c)),
          z = Math.max(px, y(Math.min(b.o, b.c)) - a);
        g.roundRect(X, a, body, z, Math.min(1.5, z / 2, body / 2));
      });
      if (on && b.c >= b.o === up) {
        const v = snap((b.v / most) * high);
        g.globalAlpha = 0.34;
        g.fillRect(x(at), bottom - v, body, v);
      }
    }
    g.globalAlpha = 1;
    // the highest and the lowest price of the picture, at the wick that reached them
    let top1 = 0,
      low1 = 0;
    bars.forEach((q, i) => {
      if (q.h > bars[top1]!.h) top1 = i;
      if (q.l < bars[low1]!.l) low1 = i;
    });
    g.font = '500 10.5px Glass, sans-serif';
    if (bars.length > 8)
      for (const [i, up] of [
        [top1, true],
        [low1, false],
      ] as const) {
        const word = words(up ? bars[i]!.h : bars[i]!.l, m),
          half = g.measureText(word).width / 2,
          X = Math.max(half + 1, Math.min(plot - half - 1, mid(i))),
          Y = raw(up ? bars[i]!.h : bars[i]!.l) + (up ? -9 : 10),
          near =
            tags.some((q, n) => Math.abs(place[n]! - Y) < 16 && !!q.word && X + half > plot - 92) ||
            tags.some((q) => !q.out && Math.abs(q.at - Y) < 7);
        if (near || Y < 22) continue;
        g.textAlign = 'center';
        if (!up) {
          g.fillStyle = tint('g1', 0.62);
          g.beginPath();
          g.roundRect(X - half - 3, Y - 7, half * 2 + 6, 14, round(3));
          g.fill();
        }
        g.fillStyle = tint('t2', 0.62);
        g.fillText(word, X, Y);
      }
    // In a stack the lines without a price of their own are fainter, and end where the candles do.
    g.lineWidth = px;
    g.setLineDash([5, 4]);
    g.globalAlpha = 0.24;
    for (const q of quiet) {
      if (q.out || !q.faint) continue;
      g.strokeStyle = q.color;
      g.beginPath();
      g.moveTo(0, q.at + px / 2);
      g.lineTo(plot + 2, q.at + px / 2);
      g.stroke();
    }
    g.setLineDash([]);
    g.globalAlpha = 1;
    /** Where the words over the chart end: before what waits above it. */
    let ends = plot;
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
      if (last || fresh) leadPlate(g, q.color, X, Y - 9, w, 18);
      else {
        g.beginPath();
        g.roundRect(X, Y - 9, w, 18, round(4));
        g.globalAlpha = 0.17;
        g.fill();
        g.globalAlpha = 1;
        g.fillStyle = q.color;
      }
      g.textAlign = 'right';
      g.fillText(text, W - 10, Y + 0.5);
      const { name } = q;
      if (name) {
        g.fillStyle = q.color;
        g.font = `${fresh ? 600 : 540} 11px Glass, sans-serif`;
        const s = `${q.out}${name}`,
          ww = g.measureText(s).width;
        g.globalAlpha = fresh ? 1 : 0.82;
        g.fillStyle = tint('g1');
        g.beginPath();
        g.roundRect(plot - ww - 18, Y - 9, ww + 12, 18, round(4));
        if (!q.out) g.fill();
        g.globalAlpha = 1;
        g.fillStyle = q.color;
        if (q.out) {
          if (Y < 29) ends = Math.min(ends, X - ww - 18);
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
        leadPlate(g, q.color, 14, q.at - 8, 16, 16);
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
    // how many stand in the stack, on the line in its middle
    g.font = '540 11px Glass, sans-serif';
    for (const q of quiet) {
      if (!q.name || q.name === q.word || tags.some((o, n) => !!o.name && Math.abs(place[n]! - q.at) < 18)) continue;
      const ww = g.measureText(q.name).width;
      g.globalAlpha = 0.82;
      g.fillStyle = tint('g1');
      g.beginPath();
      g.roundRect(plot - ww - 18, q.at - 9, ww + 12, 18, round(4));
      g.fill();
      g.globalAlpha = 1;
      g.fillStyle = q.color;
      g.textAlign = 'right';
      g.fillText(q.name, plot - 12, q.at + 0.5);
    }
    // under the hand: the price at its height and how far that is from now, and the moment of its candle
    if (on) {
      const X = mid(at),
        pill = (word: string, cx: number, Y: number, right: boolean): void => {
          g.font = '600 11px Glass, sans-serif';
          const w = snap(g.measureText(word).width + 14),
            L = snap(right ? W - 3 - w : Math.max(0, Math.min(W - w, cx - w / 2)));
          g.beginPath();
          g.roundRect(L + px / 2, Y - 9 + px / 2, w - px, 18 - px, round(4));
          g.fillStyle = tint('g2');
          g.fill();
          g.lineWidth = px;
          g.strokeStyle = tint('t2', 0.6);
          g.stroke();
          g.fillStyle = tint('t1');
          g.textAlign = right ? 'right' : 'center';
          g.fillText(word, right ? W - 10 : L + w / 2, Y + 0.5);
        };
      g.fillStyle = 'rgba(255,255,255,.2)';
      g.fillRect(X, 26, px, bottom - 26);
      const v = lo + ((low - on.y) / (low - top)) * (hi - lo);
      if (v > 0 && on.y > 24) {
        const Y = snap(on.y);
        g.fillStyle = tint('t2', 0.5);
        g.beginPath();
        for (let x = 0; x < plot + 8; x += 5) g.rect(snap(x), Y, 2, px);
        g.fill();
        const far = (v / now - 1) * 100,
          said = `${far < 0 ? '−' : '+'}${Math.abs(far).toFixed(2)}%`;
        g.font = '540 11px Glass, sans-serif';
        const w = g.measureText(said).width;
        if (now && !tags.some((q, n) => Math.abs(place[n]! - Y) < 18 && !!q.word)) {
          g.fillStyle = tint('g1');
          g.globalAlpha = 0.82;
          g.beginPath();
          g.roundRect(plot - w - 18, Y - 9, w + 12, 18, round(4));
          g.fill();
          g.globalAlpha = 1;
          g.fillStyle = tint('t2', 0.9);
          g.textAlign = 'right';
          g.fillText(said, plot - 12, Y + 0.5);
        }
        pill(words(v, m), 0, Y, true);
      }
      pill(ms * by < 86_400_000 ? `${day(b.t)}, ${hour(b.t)}` : day(b.t), X + px / 2, bottom + 14, false);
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
      if (X + wide > ends) {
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
      if (X + a + 5 + g.measureText(v).width > ends) {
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
    if (b.v) both(short ? 'V' : 'Volume', uncovered(big(b.v * c)), 12);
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
    const end = onBlank(el, again);
    return () => {
      end();
      o.disconnect();
      cancelAnimationFrame(frame.current);
      frame.current = 0;
    };
  }, [again]);
  // The candles of the market before never set the scale of this one: it would have to flow there from Bitcoin's price to Solana's.
  useLayoutEffect(() => {
    const is = `${market}|${step}`;
    if (whose.current === is) return;
    whose.current = is;
    list.current = [];
    latest.current();
  }, [market, step]);
  // What a line says is painted together with the form that says the same, and never one picture later. The price goes with it.
  useLayoutEffect(() => {
    price.current = toPixel(known(plug.quote(priced).read())?.mark ?? '0') || price.current;
    latest.current();
  }, [lines, bands, plug, priced]);
  useEffect(() => {
    again();
  });
  useAskAhead(plug.candles(market, step));
  useEffect(() => {
    list.current = [];
    again();
    return hearCandles(plug, market, step, (l) => {
      list.current = l;
      again();
    });
  }, [plug, market, step, again]);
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
  }, [plug, priced, again]);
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
  /** A line that leads somewhere, under the hand. */
  const leads = (Y: number): Line | null => lines.find((l) => l.open && Math.abs(level(toPixel(l.price)) - Y) < 7) ?? null;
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
        if (!l && !e.button) (e.currentTarget as { at?: number }).at = p.y;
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
        e.currentTarget.style.cursor =
          p.x >= geo.current.plot ? '' : under(p.y) ? 'ns-resize' : press ? 'crosshair' : leads(p.y) ? 'pointer' : '';
        again();
      }}
      onPointerUp={(e) => {
        const el = e.currentTarget as { at?: number },
          p = at(e),
          way = !press && !held.current && el.at !== undefined && Math.abs(el.at - p.y) < 5 && p.x < geo.current.plot ? leads(p.y) : null;
        delete el.at;
        if (tap.current) touch(p);
        free();
        way?.open?.();
      }}
      onPointerCancel={free}
      onPointerLeave={() => {
        spot.current = null;
        again();
      }}
    />
  );
});
