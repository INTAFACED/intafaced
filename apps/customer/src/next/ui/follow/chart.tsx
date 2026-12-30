/**
 * Their money day by day, against the same money in Bitcoin: where it began, where it fell furthest, what each day did, and between which two ends it
 * would have finished. Numbers are plain here because they are only drawn; every figure in letters is the service's own amount.
 */
import { useMemo, useRef, useState, type JSX, type KeyboardEvent, type PointerEvent } from 'react';
import { toPixel } from '../../base/dec.ts';
import type { Time } from '../../plug.ts';
import type { FollowAnswer } from '../../plug/follow.ts';
import { useOnLayout } from '../columns/kept.ts';
import { useSize } from '../columns/kit.tsx';
import { tint, useLook } from '../glass/tone.ts';
import { count, day, dollars, isGreen, rangeWords, shortDay } from './words.ts';

const DAY = 86_400_000;
/** Round steps for the lines behind it: 100, 200, 250, 500. */
function stepOf(span: number, most: number): number {
  const raw = span / Math.max(1, most),
    ten = 10 ** Math.floor(Math.log10(raw || 1));
  return ([1, 2, 2.5, 5, 10].find((x) => x * ten >= raw) ?? 10) * ten;
}

export function Worth({ answer: a, phone = false }: { answer: FollowAnswer; phone?: boolean }): JSX.Element {
  const [box, { w, h }] = useSize<HTMLDivElement>('before paint'),
    paper = useRef<HTMLCanvasElement>(null),
    [on, setOn] = useState<number | null>(null),
    look = useLook();
  const line = useMemo(() => {
    const all = a.worth.map((p) => ({ t: p.at, v: toPixel(p.dollars), b: p.bitcoin === null ? null : toPixel(p.bitcoin) })),
      start = toPixel(a.money);
    // Nobody had a higher point before the first day than what they began with.
    let top = -1,
      fell: readonly [number, number] | null = null,
      worst = 0;
    all.forEach((p, i) => {
      const peak = all[top]?.v ?? start;
      if (p.v > peak) top = i;
      const fall = 1 - p.v / Math.max(peak, p.v);
      if (fall > worst) [worst, fell] = [fall, [top, i]];
    });
    const ends = a.between ? [toPixel(a.between.least), toPixel(a.between.most)] : [],
      seen = [start, ...ends, ...all.flatMap((p) => (p.b === null ? [p.v] : [p.v, p.b]))],
      lo = Math.min(...seen),
      hi = Math.max(...seen),
      pad = (hi - lo || start * 0.02) * 0.08;
    return {
      all,
      start,
      ends,
      fell: fell as readonly [number, number] | null,
      hasBitcoin: all.some((p) => p.b !== null),
      moves: all.map((p, i) => p.v - (all[i - 1]?.v ?? start)),
      lo: lo - pad,
      hi: hi + pad,
    };
  }, [a]);
  const over = a.forcedAt ?? a.stoppedAt,
    /** What went up is green only under a sure gain. */ rise = isGreen(a) ? 'u' : 't3';
  const left = phone ? 42 : 48,
    right = Math.max(left + 1, w - (phone ? 6 : 10)),
    foot = 18,
    strip = phone ? 34 : Math.max(26, Math.min(64, h * 0.16)),
    top = 8,
    high = Math.max(1, h - foot - strip - top - 8),
    x = (t: Time): number => left + ((t - a.from) / Math.max(1, a.until - a.from)) * (right - left),
    y = (v: number): number => top + (1 - (v - line.lo) / (line.hi - line.lo)) * high;

  useOnLayout([w, h, line, look, on, phone], () => {
    const el = paper.current;
    if (!el || !w || !h) return;
    const k = devicePixelRatio || 1;
    el.width = Math.round(w * k);
    el.height = Math.round(h * k);
    const g = el.getContext('2d')!;
    g.setTransform(k, 0, 0, k, 0, 0);
    g.clearRect(0, 0, w, h);
    g.font = `500 ${phone ? 10 : 10.5}px Glass, system-ui`;
    g.lineJoin = g.lineCap = 'round';
    const hair = 1 / k,
      step = stepOf(line.hi - line.lo, high / (phone ? 44 : 48)),
      base = y(line.start);
    for (let v = Math.ceil(line.lo / step) * step; v < line.hi; v += step) {
      g.fillStyle = tint('t3', 0.07);
      g.fillRect(left, Math.round(y(v) * k) / k, right - left, hair);
      if (Math.abs(y(v) - base) < 12 || y(v) < 10) continue;
      g.fillStyle = tint('t3', 0.5);
      g.fillText(`$${count(Math.round(v))}`, 0, y(v) + 3.5);
    }
    const days = (a.until - a.from) / DAY,
      each = [1, 2, 7, 14, 30].find((n) => days / n <= (right - left) / (phone ? 62 : 78)) ?? 30;
    for (let t = Math.ceil(a.from / DAY) * DAY; t < a.until; t += each * DAY) {
      g.fillStyle = tint('t3', 0.05);
      g.fillRect(x(t), top, hair, h - foot - top);
      if (x(t) > right - 34) continue;
      g.fillStyle = tint('t3', 0.5);
      g.fillText(shortDay(t), x(t) + 3, h - 5);
    }
    const trace = (of: 'v' | 'b'): Path2D => {
      const p = new Path2D();
      p.moveTo(x(a.from), base);
      for (const one of line.all) if (one[of] !== null) p.lineTo(x(one.t), y(one[of]));
      return p;
    };
    // How far it stood above or below where it began.
    const area = trace('v');
    area.lineTo(x(line.all.at(-1)?.t ?? a.until), base);
    area.closePath();
    for (const [name, from, to] of [
      [rise, top, base],
      ['d', base, top + high],
    ] as const) {
      g.save();
      g.beginPath();
      g.rect(left, from, right - left, to - from);
      g.clip();
      const fade = g.createLinearGradient(0, name === 'd' ? top + high : top, 0, base);
      fade.addColorStop(0, tint(name, 0.22));
      fade.addColorStop(1, tint(name, 0.02));
      g.fillStyle = fade;
      g.fill(area);
      g.restore();
    }
    g.save();
    g.setLineDash([3, 4]);
    g.strokeStyle = tint('t2', 0.42);
    g.beginPath();
    g.moveTo(left, Math.round(base) + 0.5);
    g.lineTo(right, Math.round(base) + 0.5);
    g.stroke();
    g.restore();
    g.fillStyle = tint('t2', 0.85);
    g.fillText(dollars(a.money), 0, base + 3.5);
    if (line.hasBitcoin) {
      g.strokeStyle = tint('t3', 0.5);
      g.lineWidth = 1.1;
      g.stroke(trace('b'));
    }
    g.strokeStyle = tint('t1', 0.96);
    g.lineWidth = phone ? 1.6 : 1.75;
    g.stroke(trace('v'));
    if (line.fell) {
      g.fillStyle = tint('d', 0.95);
      for (const i of line.fell) {
        g.beginPath();
        const p = line.all[i] ?? { t: a.from, v: line.start };
        g.arc(x(p.t), y(p.v), 2.4, 0, 7);
        g.fill();
      }
    }
    // Between these two it would have ended.
    const [least, most] = line.ends;
    if (least !== undefined && most !== undefined) {
      g.fillStyle = tint('t1', 0.9);
      g.fillRect(right - 1, y(most), 2.5, Math.max(2, y(least) - y(most)));
      for (const end of [least, most]) g.fillRect(right - 6, y(end) - 0.75, 7.5, 1.5);
    }
    if (over !== null) {
      g.fillStyle = tint('d', 0.7);
      g.fillRect(Math.round(x(over)), top, 1, h - foot - top);
    }
    // What each day did.
    const mid = h - foot - strip / 2,
      biggest = Math.max(1e-9, ...line.moves.map(Math.abs)),
      slim = Math.max(1, ((right - left) / Math.max(1, line.all.length)) * 0.62);
    line.moves.forEach((v, i) => {
      const tall = Math.max(0.75, (Math.abs(v) / biggest) * (strip / 2 - 2));
      g.fillStyle = tint(v < 0 ? 'd' : v > 0 ? rise : 't3', on === null || on === i ? 0.85 : 0.35);
      g.fillRect(x(line.all[i]!.t) - slim, v < 0 ? mid : mid - tall, slim, tall);
    });
    const p = on === null ? null : line.all[on];
    if (p) {
      g.fillStyle = tint('t2', 0.34);
      g.fillRect(Math.round(x(p.t)), top, hair, h - foot - top);
      g.fillStyle = tint('g1');
      g.strokeStyle = tint('t1');
      g.lineWidth = 1.6;
      g.beginPath();
      g.arc(x(p.t), y(p.v), 3.4, 0, 7);
      g.fill();
      g.stroke();
    }
  });

  const move = (e: PointerEvent<HTMLElement>): void => {
      const px = e.clientX - e.currentTarget.getBoundingClientRect().left,
        t = a.from + ((px - left) / (right - left)) * (a.until - a.from);
      let best = 0;
      line.all.forEach((p, i) => {
        if (Math.abs(p.t - t) < Math.abs(line.all[best]!.t - t)) best = i;
      });
      setOn(px < left - 8 || !line.all.length ? null : best);
    },
    keys = (e: KeyboardEvent): void => {
      const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
      if (!by || !line.all.length) return;
      e.preventDefault();
      setOn(Math.max(0, Math.min(line.all.length - 1, (on ?? (by > 0 ? -1 : line.all.length)) + by)));
    },
    p = on === null ? null : a.worth[on];
  return (
    <div className="fo-chart">
      <p className="fo-key" aria-live="polite">
        {p ? (
          <>
            <b>{day(p.at)}</b>
            <span>You {dollars(p.dollars)}</span>
            {p.bitcoin === null ? null : <span>Bitcoin {dollars(p.bitcoin)}</span>}
          </>
        ) : (
          <>
            <span className="k-you">You, most likely</span>
            {a.between && a.between.least !== a.between.most ? <span className="k-ends">Where it can have ended</span> : null}
            {line.hasBitcoin ? <span className="k-bitcoin">Bitcoin</span> : null}
            {line.fell ? <span className="k-fell">Deepest fall</span> : null}
            <span className="k-days">
              {over === null
                ? 'Each day below'
                : phone
                  ? `Ended ${shortDay(over)}`
                  : `${a.forcedAt === null ? 'Your loss limit ended it' : 'Closed by force'} on ${shortDay(over)}`}
            </span>
          </>
        )}
      </p>
      <div
        ref={box}
        className="fo-paper"
        role="img"
        tabIndex={0}
        aria-label={`Your money from ${day(a.from)} to ${day(a.until)}: ${dollars(a.money)} would have become ${a.between ? rangeWords(a.between) : 'something nobody knows'}. The arrow keys go from day to day.`}
        onPointerMove={move}
        onPointerDown={move}
        onPointerLeave={() => setOn(null)}
        onKeyDown={keys}
        onBlur={() => setOn(null)}
      >
        <canvas ref={paper} />
      </div>
    </div>
  );
}
