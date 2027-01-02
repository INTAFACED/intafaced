/**
 * The answer as a picture: the money of the idea against the same money left in the coin, every trade on it, and the days that nobody has looked at as
 * a closed stretch at its end. Numbers are plain here because they are only drawn; every figure in letters is the service's own text.
 */
import { useMemo, useRef, useState, type JSX, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { asNamed } from '../../base/as-named.ts';
import { price as priceWords } from '../../base/format.ts';
import { toPixel } from '../../base/dec.ts';
import type { Time } from '../../plug.ts';
import type { LabPoint, LabResult, LabTrade } from '../../plug/lab.ts';
import { useOnLayout } from '../columns/kept.ts';
import { useSize } from '../columns/kit.tsx';
import { tint, useLook } from '../glass/tone.ts';
import { ENDED, exact, figure, heldFor, shortDay, day, dayAmong, toneIn, toneOf } from './words.ts';

export interface Side {
  readonly name: string;
  readonly result: LabResult;
}
interface Props {
  readonly result: LabResult;
  readonly coin: string;
  readonly from: Time;
  readonly until: Time;
  /** A second try beside it. */
  readonly beside?: Side | null;
  /** The days kept back, which begin where the test ends. */
  readonly kept?: { readonly until: Time; readonly children: ReactNode } | null;
  readonly phone?: boolean;
}

const at = (line: readonly LabPoint[], t: Time): number | null => {
  if (!line.length || t < line[0]!.t) return null;
  let lo = 0,
    hi = line.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (line[mid]!.t <= t) lo = mid;
    else hi = mid - 1;
  }
  const a = line[lo]!,
    b = line[lo + 1];
  return b ? a.v + ((b.v - a.v) * (t - a.t)) / (b.t - a.t) : a.v;
};
/** Round steps for the lines behind it: 100, 200, 250, 500. */
function stepOf(span: number, most: number): number {
  const raw = span / Math.max(1, most),
    ten = 10 ** Math.floor(Math.log10(raw || 1));
  return ([1, 2, 2.5, 5, 10].find((x) => x * ten >= raw) ?? 10) * ten;
}
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function months(from: Time, until: Time, most: number): { t: Time; says: string }[] {
  const a = new Date(from),
    all: { t: Time; says: string }[] = [];
  for (let y = a.getUTCFullYear(), m = a.getUTCMonth() + 1; ; m++) {
    const t = Date.UTC(y, m, 1);
    if (t >= until) break;
    const d = new Date(t);
    all.push({ t, says: d.getUTCMonth() === 0 ? String(d.getUTCFullYear()) : MONTH[d.getUTCMonth()]! });
  }
  // Under three months the days themselves are the landmarks.
  if (all.length < 3) {
    const DAY = 86_400_000,
      days = (until - from) / DAY,
      step = [1, 2, 7, 14, 28].find((x) => days / x <= Math.max(1, most)) ?? 28,
      some: { t: Time; says: string }[] = [];
    for (let t = Math.ceil(from / DAY) * DAY; t < until; t += step * DAY) some.push({ t, says: shortDay(t) });
    return some;
  }
  // January is always one of them, because it carries the year.
  const each = [1, 2, 3, 6, 12].find((x) => all.length / x <= Math.max(1, most)) ?? 12;
  return all.filter((one) => new Date(one.t).getUTCMonth() % each === 0);
}
/** Where it fell furthest from its highest point: from there to its lowest. */
function deepest(line: readonly LabPoint[]): { from: number; to: number } | null {
  let top = 0,
    worst = 0,
    found: { from: number; to: number } | null = null;
  line.forEach((p, i) => {
    if (p.v > line[top]!.v) top = i;
    const fall = 1 - p.v / line[top]!.v;
    if (fall > worst) {
      worst = fall;
      found = { from: top, to: i };
    }
  });
  return found;
}

/** What the coloured stretches are. Somebody who sold short held nothing. */
const whileWords = (list: LabResult['list'], coin: string): string =>
  list.every((one) => one.side === 'long')
    ? `While it held ${coin}`
    : list.every((one) => one.side === 'short')
      ? `While it was short of ${coin}`
      : 'While it was in a trade';

export function LabChart({ result: r, coin, from, until, beside = null, kept = null, phone = false }: Props): JSX.Element {
  const [box, { w, h }] = useSize<HTMLDivElement>('before paint'),
    paper = useRef<HTMLCanvasElement>(null),
    [point, setPoint] = useState<{ readonly t: Time; readonly trade: number | null } | null>(null),
    look = useLook();
  const start = toPixel(r.start),
    wide = Math.max(0, w),
    /** The amounts stand beside the picture, so that no line runs through them. */ left = phone ? 40 : 46,
    right = Math.max(1, wide - 1),
    /** However few days are kept back, what is said about them has to fit in their place. */ room = kept?.children ? 184 : 26,
    share = kept ? Math.max((kept.until - until) / Math.max(1, kept.until - from), Math.min(0.5, room / Math.max(1, right - left))) : 0,
    end = from + (until - from) / (1 - share),
    strip = phone ? 46 : Math.min(96, Math.max(54, h * 0.17)),
    foot = 20,
    top = 10,
    high = Math.max(1, h - strip - foot - top - 12);
  const x = (t: Time): number => left + ((t - from) / Math.max(1, end - from)) * (right - left),
    timeAt = (px: number): Time => from + ((px - left) / (right - left)) * (end - from);
  const seen = useMemo(() => {
    const all = [r.line, r.hold ?? [], beside?.result.line ?? []].flat().map((p) => p.v);
    let lo = Math.min(start, ...all),
      hi = Math.max(start, ...all);
    const pad = (hi - lo || start * 0.02) * 0.07;
    lo -= pad;
    hi += pad;
    return { lo, hi };
  }, [r, beside, start]);
  const y = (v: number): number => top + (1 - (v - seen.lo) / (seen.hi - seen.lo)) * high;
  const most = useMemo(() => Math.max(1e-9, ...r.list.map((t) => Math.abs(toPixel(t.net)))), [r]);
  const picked = point?.trade === null || point?.trade === undefined ? null : (r.list[point.trade] ?? null);

  useOnLayout([w, h, r, beside, kept?.until, look, point, phone], () => {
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
      cut = x(until);
    // The lines behind it, and what they stand for.
    const step = stepOf(seen.hi - seen.lo, high / (phone ? 52 : 64));
    g.textBaseline = 'alphabetic';
    for (let v = Math.ceil(seen.lo / step) * step; v < seen.hi; v += step) {
      const py = Math.round(y(v) * k) / k;
      g.fillStyle = tint('t3', 0.07);
      g.fillRect(left, py, cut - left, hair);
      if (Math.abs(y(v) - y(start)) < 13) continue;
      g.fillStyle = tint('t3', 0.5);
      g.fillText(`$${figure(Math.round(v))}`, 0, py + 3.5);
    }
    for (const m of months(from, Math.min(end, kept?.until ?? end), (right - left) / (phone ? 56 : 84))) {
      const px = x(m.t);
      g.fillStyle = tint('t3', 0.055);
      g.fillRect(px, top, hair, h - foot - top);
      if (px > left + 14 && px + 4 + g.measureText(m.says).width <= right) {
        g.fillStyle = tint('t3', 0.5);
        g.fillText(m.says, px + 4, h - 6);
      }
    }
    const trace = (line: readonly LabPoint[], a = -Infinity, b = Infinity): Path2D => {
      const p = new Path2D();
      let begun = false;
      const put = (t: number, v: number): void => (begun ? p.lineTo(x(t), y(v)) : ((begun = true), p.moveTo(x(t), y(v))));
      const v0 = Number.isFinite(a) ? at(line, a) : null,
        v1 = Number.isFinite(b) ? at(line, b) : null;
      if (v0 !== null) put(a, v0);
      for (const q of line) if (q.t > a && q.t < b) put(q.t, q.v);
      if (v1 !== null) put(b, v1);
      return p;
    };
    const base = y(start);
    // How far the money stood above or below where it began.
    if (r.line.length > 1) {
      const area = trace(r.line);
      area.lineTo(x(r.line.at(-1)!.t), base);
      area.lineTo(x(r.line[0]!.t), base);
      area.closePath();
      for (const [name, a, b] of [
        [toneIn(r, '1') ? 'u' : 't3', top, base],
        [toneIn(r, '-1') ? 'd' : 't3', base, top + high],
      ] as const) {
        g.save();
        g.beginPath();
        g.rect(left, a, cut - left, b - a);
        g.clip();
        const fade = g.createLinearGradient(0, a === top ? top : top + high, 0, base);
        fade.addColorStop(0, tint(name, 0.2));
        fade.addColorStop(1, tint(name, 0.02));
        g.fillStyle = fade;
        g.fill(area);
        g.restore();
      }
    }
    // Where the money began.
    g.save();
    g.setLineDash([3, 4]);
    g.strokeStyle = tint('t2', 0.42);
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(left, Math.round(base) + 0.5);
    g.lineTo(cut, Math.round(base) + 0.5);
    g.stroke();
    g.restore();
    g.fillStyle = tint('t2', 0.8);
    g.fillText(asNamed(r.start), 0, base + 3.5);
    // The coin. Bright where the idea stood in it, so that a trade can be read off its price.
    if (r.hold) {
      g.strokeStyle = tint('t3', 0.42);
      g.lineWidth = 1.1;
      g.stroke(trace(r.hold));
    }
    if (beside) {
      g.save();
      g.setLineDash([5, 3]);
      g.strokeStyle = tint('t2', 0.75);
      g.lineWidth = 1.2;
      g.stroke(trace(beside.result.line));
      g.restore();
    }
    const carries = r.hold ?? r.line;
    r.list.forEach((one, i) => {
      const s = toneOf(one.net);
      if (r.hold) {
        g.strokeStyle = tint(s === 'down' ? 'd' : 'u', picked && i !== point?.trade ? 0.3 : 0.95);
        g.lineWidth = i === point?.trade ? 2.6 : 1.5;
        g.stroke(trace(carries, one.inAt, one.outAt));
      }
    });
    // The money itself.
    g.strokeStyle = tint('t1', 0.96);
    g.lineWidth = phone ? 1.6 : 1.75;
    g.stroke(trace(r.line));
    const fell = deepest(r.line);
    if (fell && !phone) {
      const a = r.line[fell.from]!,
        b = r.line[fell.to]!;
      g.fillStyle = tint('d', 0.95);
      for (const p of [a, b]) {
        g.beginPath();
        g.arc(x(p.t), y(p.v), 2.4, 0, 7);
        g.fill();
      }
    }
    // Every trade: how much it made or lost, up or down from one line.
    const mid = h - foot - strip / 2 - 1,
      half = strip / 2 - 3;
    g.fillStyle = tint('t3', 0.16);
    g.fillRect(left, Math.round(mid * k) / k, cut - left, hair);
    const slim = Math.max(1.4, Math.min(6, ((cut - left) / Math.max(1, r.list.length)) * 0.56));
    r.list.forEach((one, i) => {
      const v = toPixel(one.net),
        tall = Math.max(1, (Math.abs(v) / most) * half),
        px = x(one.outAt) - slim / 2;
      g.fillStyle = tint(v < 0 ? 'd' : 'u', picked ? (i === point?.trade ? 1 : 0.32) : 0.85);
      g.fillRect(px, v < 0 ? mid + 0.5 : mid - tall, slim, tall);
    });
    // What the mouse, the thumb or the keys are on.
    if (point && point.t <= until) {
      const t = picked ? picked.outAt : point.t,
        v = at(r.line, t);
      g.fillStyle = tint('t2', 0.34);
      g.fillRect(Math.round(x(t)), top, hair, h - foot - top);
      if (v !== null) {
        g.fillStyle = tint('g1');
        g.strokeStyle = tint('t1');
        g.lineWidth = 1.6;
        g.beginPath();
        g.arc(x(t), y(v), 3.4, 0, 7);
        g.fill();
        g.stroke();
      }
    }
  });

  const move = (e: PointerEvent<HTMLElement>): void => {
    const b = e.currentTarget.getBoundingClientRect(),
      px = e.clientX - b.left,
      t = timeAt(px);
    if (t > until || t < from) return setPoint(null);
    let near = -1,
      far = phone ? 14 : 9;
    r.list.forEach((one, i) => {
      const d = px >= x(one.inAt) && px <= x(one.outAt) ? 0 : Math.min(Math.abs(px - x(one.inAt)), Math.abs(px - x(one.outAt)));
      if (d < far) [near, far] = [i, d];
    });
    setPoint({ t, trade: near < 0 ? null : near });
  };
  const keys = (e: KeyboardEvent): void => {
    const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (e.key === 'Escape' && point) {
      e.stopPropagation();
      return setPoint(null);
    }
    if (!by || !r.list.length) return;
    e.preventDefault();
    const now = point?.trade ?? (by > 0 ? -1 : r.list.length),
      next = Math.max(0, Math.min(r.list.length - 1, now + by));
    setPoint({ t: r.list[next]!.outAt, trade: next });
  };
  const v = point ? at(r.line, point.t) : null,
    held = point && r.hold ? at(r.hold, point.t) : null;
  return (
    <div className="lab-chart">
      <p className="lab-key" aria-live="polite">
        {point && point.t <= until ? (
          picked ? (
            <TradeSaid one={picked} list={r.list} coin={coin} />
          ) : (
            <>
              <b>{day(point.t)}</b>
              {v === null ? null : <span>Idea ${figure(v)}</span>}
              {held === null ? null : <span>{`Holding $${figure(held)}`}</span>}
            </>
          )
        ) : (
          <>
            <span className="k-idea">This idea</span>
            {r.hold ? <span className="k-hold">Just holding {coin}, no costs counted</span> : null}
            {r.hold ? <span className="k-while">{whileWords(r.list, coin)}</span> : null}
            {beside ? <span className="k-beside">{beside.name}</span> : null}
            <span className="k-days">
              {day(from)} to {day(until - 1)}
            </span>
          </>
        )}
      </p>
      <div
        ref={box}
        className="lab-paper"
        role="img"
        tabIndex={0}
        aria-label={`The money of this idea from ${day(from)} to ${day(until)}: ${asNamed(r.start)} became ${exact(r.end, false)}. The arrow keys go from trade to trade.`}
        onPointerMove={move}
        onPointerDown={move}
        onPointerLeave={() => setPoint(null)}
        onKeyDown={keys}
        onBlur={() => setPoint(null)}
      >
        <canvas ref={paper} />
      </div>
      {kept ? (
        // The key above can take several lines on a phone, and this stands beside the picture only.
        <div className="lab-kept" style={{ left: x(until), top: 'auto', height: h }}>
          {kept.children}
        </div>
      ) : null}
    </div>
  );
}
/** The coin on its own, before there is an answer: the days an idea will have to live through. */
export function Past({ line, phone = false }: { line: readonly LabPoint[]; phone?: boolean }): JSX.Element {
  const [box, { w, h }] = useSize<HTMLDivElement>('before paint'),
    paper = useRef<HTMLCanvasElement>(null),
    [t, setT] = useState<Time | null>(null),
    look = useLook(),
    left = phone ? 44 : 54,
    foot = 20,
    from = line[0]!.t,
    until = line.at(-1)!.t,
    lo0 = Math.min(...line.map((p) => p.v)),
    hi0 = Math.max(...line.map((p) => p.v)),
    pad = (hi0 - lo0 || hi0 * 0.02) * 0.07,
    [lo, hi] = [lo0 - pad, hi0 + pad],
    x = (at: Time): number => left + ((at - from) / Math.max(1, until - from)) * Math.max(1, w - left - 1),
    y = (v: number): number => 8 + (1 - (v - lo) / (hi - lo)) * Math.max(1, h - foot - 8),
    words = (v: number): string => `$${figure(v, v >= 100 ? 0 : v >= 1 ? 2 : 5)}`;
  useOnLayout([w, h, line, look, t], () => {
    const el = paper.current;
    if (!el || !w || !h) return;
    const k = devicePixelRatio || 1;
    el.width = Math.round(w * k);
    el.height = Math.round(h * k);
    const g = el.getContext('2d')!;
    g.setTransform(k, 0, 0, k, 0, 0);
    g.clearRect(0, 0, w, h);
    g.font = `500 ${phone ? 10 : 10.5}px Glass, system-ui`;
    g.lineJoin = 'round';
    const step = stepOf(hi - lo, h / 64);
    for (let v = Math.ceil(lo / step) * step; v < hi; v += step) {
      g.fillStyle = tint('t3', 0.07);
      g.fillRect(left, Math.round(y(v) * k) / k, w - left, 1 / k);
      g.fillStyle = tint('t3', 0.5);
      if (y(v) > 10) g.fillText(words(v), 0, y(v) + 3.5);
    }
    for (const m of months(from, until, (w - left) / (phone ? 56 : 84))) {
      g.fillStyle = tint('t3', 0.055);
      g.fillRect(x(m.t), 8, 1 / k, h - foot - 8);
      if (x(m.t) + 4 + g.measureText(m.says).width > w) continue;
      g.fillStyle = tint('t3', 0.5);
      g.fillText(m.says, x(m.t) + 4, h - 6);
    }
    const path = new Path2D();
    line.forEach((p, i) => (i ? path.lineTo(x(p.t), y(p.v)) : path.moveTo(x(p.t), y(p.v))));
    g.strokeStyle = tint('t2', 0.7);
    g.lineWidth = 1.3;
    g.stroke(path);
    path.lineTo(x(until), h - foot);
    path.lineTo(x(from), h - foot);
    const fade = g.createLinearGradient(0, 0, 0, h - foot);
    fade.addColorStop(0, tint('t3', 0.1));
    fade.addColorStop(1, tint('t3', 0));
    g.fillStyle = fade;
    g.fill(path);
    if (t === null) return;
    g.fillStyle = tint('t2', 0.34);
    g.fillRect(Math.round(x(t)), 8, 1 / k, h - foot - 8);
  });
  const v = t === null ? null : at(line, t);
  return (
    <div className="lab-chart">
      <p className="lab-key">
        {t !== null && v !== null ? (
          <>
            <b>{day(t)}</b>
            <span>{words(v)}</span>
          </>
        ) : (
          <span className="k-days">
            {day(from)} to {day(until)}
          </span>
        )}
      </p>
      <div
        ref={box}
        className="lab-paper"
        role="img"
        aria-label={`The price from ${day(from)} to ${day(until)}, from ${words(line[0]!.v)} to ${words(line.at(-1)!.v)}.`}
        onPointerMove={(e) => {
          const px = e.clientX - e.currentTarget.getBoundingClientRect().left;
          setT(px < left ? null : Math.min(until, from + ((px - left) / Math.max(1, w - left - 1)) * (until - from)));
        }}
        onPointerLeave={() => setT(null)}
      >
        <canvas ref={paper} />
      </div>
    </div>
  );
}
function TradeSaid({ one, list, coin }: { one: LabTrade; list: LabResult['list']; coin: string }): JSX.Element {
  const digits = (p: string): string => priceWords(p, toPixel(p) >= 1000 ? '1' : toPixel(p) >= 1 ? '0.01' : '0.00001');
  return (
    <>
      <b>
        Trade {one.n} of {list.length}
      </b>
      <span className={toneOf(one.net)}>{exact(one.net)}</span>
      <span>
        {one.side === 'long' ? 'Bought' : 'Shorted'} {coin} at ${digits(one.entry)} on{' '}
        {dayAmong(list[0]!.inAt, list.at(-1)!.inAt)(one.inAt)}, out at ${digits(one.exit)} {ENDED[one.ended]} after{' '}
        {heldFor(one.outAt - one.inAt)}
      </span>
    </>
  );
}
