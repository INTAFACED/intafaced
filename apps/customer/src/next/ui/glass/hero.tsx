/**
 * Everything you have, and the line that runs through it. Left of now it is a time, right of now a move of every price at once. The other panes
 * follow it: they say what was then, or what would be.
 */
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type JSX } from 'react';
import { add, toPixel } from '../../base/dec.ts';
import { usePart } from '../../base/use-live.ts';
import type { Account, Dec, Point } from '../../plug.ts';
import { HouseIs, cash, pct, tone, usePlug, useSize } from '../columns/kit.tsx';
import { SOME, Why, useGap, useLeftOut, useWhy } from '../columns/state.tsx';
import { useAt, useHead, type Times } from '../columns/times.tsx';
import { known } from '../columns/trail.ts';
import { dollars } from '../sheet/figures.ts';
import { REACH, dayWord, rangeOf, spanOf, timeWord, type Moment, type Span } from '../sheet/moment.ts';
import { ifAll, readNow, type If } from '../sheet/rows.ts';
import { useLean } from './lean.ts';
import { Lens } from './parts.tsx';
import { fits, useGain, useSpans } from './reach.ts';
import { DOWN, UP, tint, useLook } from './tone.ts';
import { useWould } from './would.ts';

export const SPANS: readonly (readonly [Span, string])[] = [
  ['day', 'Day'],
  ['week', 'Week'],
  ['month', 'Month'],
  ['quarter', '3 months'],
  ['year', 'Year'],
];
const GAP = 46,
  END = 22,
  TOP = 26,
  FOOT = 30;

const all = (a: Account): Dec => a.everything ?? a.equity;
export function Hero({ children }: { children?: React.ReactNode }): JSX.Element {
  const times = useContext(HouseIs).times!,
    span = useSyncExternalStore(times.line.watch, () => times.line.span),
    spans = useSpans(SPANS);
  return (
    <>
      <header className="hero-head">
        <Total span={span} />
        {children}
        <Lens of={spans} on={span} set={(s) => times.line.reach(s)} label="How far back" />
      </header>
      <Line times={times} span={span} />
    </>
  );
}
/** The one figure that changes with every price. It draws alone. */
function Total({ span }: { span: Span }): JSX.Element {
  const plug = usePlug(),
    k = usePart(plug.account, all),
    has = 'value' in k ? k.value : null,
    at = useHead(),
    then = useWould((t) => t.total),
    why = useWhy('Your account', plug.account),
    out = useLeftOut(),
    gap = useGap(plug.account),
    whole_ = known(usePart(plug.account, (a) => a.everything !== undefined)),
    [whole, cents] = (has === null ? gap : cash(then ? add(has, then) : has)).split('.');
  return (
    <div className="hero-sum">
      <h2>{then ? 'You would have' : at ? at.word : out ? SOME : whole_ === false ? 'In your trading account' : 'Everything you have'}</h2>
      <strong>
        {at && !then ? (
          at.figure
        ) : (
          <>
            {whole}
            {cents ? <i>.{cents}</i> : null}
          </>
        )}
      </strong>
      <p>
        {then && has ? (
          <span>now {cash(has)}</span>
        ) : at ? (
          <span className={at.tone}>{at.more}</span>
        ) : (why ?? out) ? (
          <span>{why ?? out}</span>
        ) : (
          <>
            <Gain span="day" />
            {span === 'day' ? null : (
              <span className="later">
                <Gain span={span} />
              </span>
            )}
          </>
        )}
      </p>
    </div>
  );
}
/** Today always stands beside the sum. What the line shows comes after it. */
function Gain({ span }: { span: Span }): JSX.Element {
  const { did, share, word } = useGain(span);
  return did ? (
    <>
      <span className={tone(did)}>{cash(did, true)}</span>
      {share ? <span className={tone(did)}>{pct(share)}</span> : null}
      <span>{word}</span>
    </>
  ) : (
    <> </>
  );
}
/** Where a day begins, or an hour, or a month, as close together as their words have room. */
function marks(ms: number, px: number): { t: number; word: string }[] {
  const now = Date.now(),
    from = now - ms,
    out: { t: number; word: string }[] = [],
    d = new Date(now),
    room = 64,
    at = (x: number): number => ((x - from) / ms) * px;
  if (ms < 129_600_000) {
    const every = [1, 2, 3, 4, 6, 12].find((h) => (h * 3_600_000 * px) / ms >= room) ?? 12;
    d.setMinutes(0, 0, 0);
    while (d.getHours() % every) d.setHours(d.getHours() - 1);
    for (; d.getTime() > from; d.setHours(d.getHours() - every)) out.push({ t: d.getTime(), word: timeWord(d.getTime()) });
  } else {
    const days = Math.ceil((room * ms) / (px * 86_400_000));
    d.setHours(0, 0, 0, 0);
    if (days > 20) {
      const months = Math.ceil(days / 30);
      d.setDate(1);
      for (; d.getTime() > from; d.setMonth(d.getMonth() - months)) out.push({ t: d.getTime(), word: dayWord(d.getTime()) });
    } else for (; d.getTime() > from; d.setDate(d.getDate() - days)) out.push({ t: d.getTime(), word: dayWord(d.getTime()) });
  }
  return out.filter((x) => at(x.t) >= 0);
}

function Line({ times, span }: { times: Times; span: Span }): JSX.Element {
  const plug = usePlug(),
    [box, { w, h }] = useSize<HTMLDivElement>(),
    ink = useRef<HTMLCanvasElement>(null),
    worth = plug.worth(rangeOf(span), 'everything'),
    news = usePart(worth, (p) => `${p.length}|${p[0]?.t}|${p.at(-2)?.t}|${p.at(-2)?.v}`),
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- the last point moves with every price; only another point makes a new line
    points = useMemo(() => known(worth.read()), [worth, 'value' in news && news.value]),
    curve = useRef<If[]>([]),
    [hot, setHot] = useState(false);
  // The picture is drawn again when its last point would stand half a px higher or lower. A smaller change nobody sees, and prices bring four of them a second.
  const step = useRef(4),
    stood = useRef<number | null>(null),
    k = usePart(plug.account, (a) => {
      const v = Number(all(a));
      return stood.current !== null && Math.abs(v - stood.current) < step.current ? stood.current : (stood.current = v);
    }),
    total = 'value' in k ? k.value : null;
  // What a move of every price would make is worked out again when something was traded, or when prices went a twentieth of a percent.
  const own = usePart(plug.positions, (p) =>
      p.map((x) => x.market + x.side + x.size + (x.stop?.trigger ?? '') + (x.target?.trigger ?? '')).join(),
    ),
    lie = usePart(plug.holdings, (h) => h.map((x) => x.asset + (x.asset === 'USDC' ? '' : x.amount)).join()),
    base = useRef(0);
  if (total !== null && Math.abs(total / (base.current || 1) - 1) > 0.0005) base.current = total;
  // Who has been here for five weeks sees five weeks across the whole picture, not a tenth of a year.
  const ms = useMemo(() => fits(points, spanOf(span).ms), [points, span]);
  const m = useSyncExternalStore(times.line.watch, () => times.line.moment),
    then = Math.round(w * (w > 1500 ? 0.68 : 0.64)),
    bottom = h - FOOT,
    y = useRef<(v: number) => number>(() => 0);
  // The last of them is now, and that one comes from the total.
  const past = useMemo<readonly Point[]>(() => {
    const from = Date.now() - ms;
    return (points ?? []).slice(0, -1).filter((p) => p.t >= from && p.v > 0);
  }, [points, ms]);
  const xOf = (x: Moment): number =>
    x.is === 'now'
      ? then + GAP / 2
      : x.is === 'then'
        ? Math.max(0, then - ((Date.now() - x.t) / ms) * then)
        : then + GAP + ((x.move + REACH) / (2 * REACH)) * (w - then - GAP - END);
  const momentAt = (x: number): Moment =>
    x < then - 3
      ? { is: 'then', t: Date.now() - ms * (1 - Math.max(0, x) / then) }
      : x < then + GAP
        ? { is: 'now' }
        : {
            is: 'if',
            move: Math.max(
              -REACH,
              Math.min(REACH, Math.round((((x - then - GAP) / (w - then - GAP - END)) * 2 * REACH - REACH) * 200) / 200),
            ),
          };
  // What is typed at the top bends the right side. It flows there and back, and the line of now stays behind it as a thread.
  const { lean, turn } = useLean(useWould((t) => t.bend));
  const flat = useMemo(() => {
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- worked out again when something was traded or prices went a twentieth of a percent, not at every tick
    if (!w || total === null) return [];
    const n = readNow(plug);
    return Array.from({ length: 41 }, (_, i) => ifAll(plug, n, -REACH + (i / 40) * 2 * REACH));
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- the line above says which change counts
  }, [w > 0, plug, total === null, base.current, 'value' in own && own.value, 'value' in lie && lie.value, points]);
  const l = useLook(),
    [inked, setInked] = useState(false);
  useEffect(() => {
    void document.fonts?.load('500 11px Glass').then(() => setInked(true));
  }, []);
  // Who came yesterday sees yesterday, not an empty week.
  const fresh = useRef(false);
  useEffect(() => {
    const first = points?.find((p) => p.v > 0);
    if (fresh.current || !first) return;
    fresh.current = true;
    if (span === 'week' && first.t > Date.now() - 1.6 * 86_400_000) times.line.reach('day');
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- once, at the first points: later the person chooses the span
  }, [points]);
  useLayoutEffect(() => {
    const cv = ink.current;
    if (!cv || !w || h < 60 || total === null) return;
    const k = devicePixelRatio || 1,
      W = Math.round(w * k),
      H = Math.round(h * k);
    if (cv.width !== W) cv.width = W;
    if (cv.height !== H) cv.height = H;
    const g = cv.getContext('2d')!;
    g.setTransform(k, 0, 0, k, 0, 0);
    g.clearRect(0, 0, w, h);
    const n = readNow(plug),
      moves: If[] = flat.map((x, i) => ({ ...x, change: x.change + lean(i) })),
      leans = moves.some((x, i) => Math.abs(x.change - flat[i]!.change) > 0.5);
    if (moves.length < 41) return;
    curve.current = moves;
    const pts = [...past, { t: Date.now(), v: total }],
      heights = pts.map((p) => p.v);
    let lo = Math.min(...heights),
      hi = Math.max(...heights);
    const least = Math.max(total * 0.012, 1);
    if (hi - lo < least) {
      const mid = (hi + lo) / 2;
      lo = mid - least / 2;
      hi = mid + least / 2;
    }
    const Y = (v: number): number => TOP + (1 - (v - lo) / (hi - lo)) * (bottom - TOP - 8);
    y.current = Y;
    step.current = Math.max(0.01, ((hi - lo) / Math.max(1, bottom - TOP - 8)) * 0.5);
    // Now stands at one height on both sides. The right side has a scale of its own, from the largest loss to the largest win.
    const far = Math.max(...moves.map((x) => Math.abs(x.change)), ...flat.map((x) => Math.abs(x.change)), 1),
      base = Y(total),
      room = Math.max(24, Math.min(base - TOP, bottom - base)),
      mid = (TOP + bottom) / 2,
      YR = (v: number): number => mid - (v / far) * Math.min(room > 60 ? room : 999, (bottom - TOP) / 2 - 4);
    const path = (list: readonly (readonly [number, number])[]): void => {
      list.forEach(([X, V], i) => (i ? g.lineTo(X, V) : g.moveTo(X, V)));
    };
    g.font = '500 11px Glass, sans-serif';
    g.textBaseline = 'alphabetic';
    // the days
    g.fillStyle = tint('t3', 0.42);
    for (const { t, word } of marks(ms, then)) {
      const X = Math.round(((t - Date.now() + ms) / ms) * then);
      g.textAlign = 'left';
      g.fillText(word, Math.min(X + 8, then + GAP - 12 - g.measureText(word).width), h - 8);
      g.save();
      g.globalAlpha = 0.16;
      g.fillRect(X, TOP - 10, 1 / k, bottom - TOP + 14);
      g.restore();
    }
    // what it was
    const L = pts.map((p) => [Math.max(0, then - ((Date.now() - p.t) / ms) * then), Y(p.v)] as const).concat([[then + GAP / 2, base]]);
    if (L.length > 2) {
      const fill = g.createLinearGradient(0, TOP, 0, bottom);
      fill.addColorStop(0, tint('t3', 0.2));
      fill.addColorStop(1, tint('t3', 0));
      g.beginPath();
      path(L);
      g.lineTo(then + GAP / 2, bottom);
      g.lineTo(L[0]![0], bottom);
      g.closePath();
      g.fillStyle = fill;
      g.fill();
      const ink_ = g.createLinearGradient(0, 0, then, 0);
      ink_.addColorStop(0, tint('t3', 0.55));
      ink_.addColorStop(1, '#fff');
      g.beginPath();
      path(L);
      g.strokeStyle = ink_;
      g.lineWidth = 1.6;
      g.lineJoin = 'round';
      g.lineCap = 'round';
      g.stroke();
      const top = pts.reduce((x, p) => (p.v > x.v ? p : x)),
        low = pts.reduce((x, p) => (p.v < x.v ? p : x));
      g.fillStyle = tint('t2', 0.62);
      if (top.v - low.v > 0.5)
        for (const [p, up] of [
          [top, true],
          [low, false],
        ] as const) {
          const X = Math.max(0, then - ((Date.now() - p.t) / ms) * then);
          g.textAlign = X < 40 ? 'left' : X > then - 60 ? 'right' : 'center';
          g.fillText(dollars(p.v, 0), X, Y(p.v) + (up ? -8 : 17));
        }
      // money that came or went is not a win: it is written where it happened
      for (const e of times.engine.added) {
        if (e.t < Date.now() - ms) continue;
        const X = then - ((Date.now() - e.t) / ms) * then;
        g.save();
        g.setLineDash([2, 3]);
        g.strokeStyle = tint('t3', 0.3);
        g.lineWidth = 1;
        g.beginPath();
        g.moveTo(X, TOP + 4);
        g.lineTo(X, bottom);
        g.stroke();
        g.restore();
        const word = `${dollars(e.v, 0, true)} added`,
          fit = X + 12 + g.measureText(word).width < then;
        g.textAlign = fit ? 'left' : 'right';
        g.fillStyle = tint('t3', 0.55);
        g.fillText(word, X + (fit ? 6 : -6), bottom - 4);
      }
    }
    // what it would be
    const X = (i: number): number => then + GAP + (i / 40) * (w - then - GAP - END),
      x0 = X(20);
    g.fillStyle = tint('t3', 0.42);
    for (const [i, s, al] of [
      [0, '−20%', 'left'],
      [10, '−10%', 'center'],
      [20, 'as now', 'center'],
      [30, '+10%', 'center'],
      [40, '+20%', 'right'],
    ] as const) {
      g.textAlign = al;
      g.fillText(s, X(i), h - 8);
    }
    g.fillRect(X(0), mid, X(40) - X(0), 1 / k);
    if (far < 1.5) {
      g.textAlign = 'left';
      g.fillStyle = tint('t3', 0.58);
      g.fillText('Dollars stand still, whatever prices do.', X(0), mid - 12);
      g.fillText('Buy a coin, and you see here what a move would make.', X(0), mid + 22);
      return;
    }
    if (leans) {
      g.save();
      g.setLineDash([1.5, 4]);
      g.lineCap = 'round';
      g.strokeStyle = tint('t2', 0.55);
      g.lineWidth = 1.2;
      g.beginPath();
      path(flat.map((v, i) => [X(i), YR(v.change)] as const));
      g.stroke();
      g.restore();
    }
    for (const side of [0, 1] as const) {
      const part = moves.map((v, i) => [X(i), YR(v.change)] as const).filter((_, i) => (side ? i >= 20 : i <= 20)),
        col = side ? UP : DOWN;
      const f = g.createLinearGradient(0, side ? TOP : bottom, 0, mid);
      f.addColorStop(0, `${col}${side ? '3a' : '1a'}`);
      f.addColorStop(1, `${col}00`);
      g.beginPath();
      path(part);
      g.lineTo(part.at(-1)![0], mid);
      g.lineTo(part[0]![0], mid);
      g.closePath();
      g.fillStyle = f;
      g.fill();
      g.beginPath();
      path(part);
      g.strokeStyle = col;
      g.lineWidth = 1.6;
      g.stroke();
    }
    g.fillStyle = DOWN;
    g.textAlign = 'left';
    g.fillText(dollars(moves[0]!.change, 0, true), X(0) + 50, Math.min(bottom - 2, YR(moves[0]!.change) + 4));
    g.fillStyle = UP;
    g.textAlign = 'right';
    g.fillText(dollars(moves[40]!.change, 0, true), X(40), YR(moves[40]!.change) - 8);
    // where something happens by itself
    for (const p of n.positions.values())
      for (const [e, col] of [
        [p.stop, DOWN],
        [p.target, UP],
      ] as const)
        if (e) {
          const v = Number(e.trigger) / toPixel(p.mark) - 1;
          if (Math.abs(v) <= REACH) {
            g.beginPath();
            g.arc(X(((v + REACH) / (2 * REACH)) * 40), mid, 2.6, 0, 7);
            g.fillStyle = col;
            g.fill();
          }
        }
    void x0;
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- on another screen the same size has other dots, so it is drawn again
  }, [w, h, total, past, plug, devicePixelRatio, inked, flat, turn, l]);
  const x = xOf(m),
    whole = useAt((t) => String(Math.round(t.whole() ?? 0))),
    i = m.is === 'if' ? curve.current[Math.round(((m.move + REACH) / (2 * REACH)) * 40)] : null;
  const mid = (TOP + bottom) / 2,
    dotY =
      m.is === 'then' && whole
        ? y.current(Number(whole))
        : m.is === 'if' && i
          ? mid - (i.change / Math.max(...curve.current.map((q) => Math.abs(q.change)), 1)) * ((bottom - TOP) / 2 - 4)
          : total === null
            ? 0
            : y.current(total);
  const say = m.is === 'if' && i ? ends(plug, i, m.move) : '';
  const put = (e: React.PointerEvent, held?: boolean): void => {
      const r = box.current!.getBoundingClientRect(),
        z = r.width / (w || 1);
      times.put(momentAt((e.clientX - r.left) / z), held);
    },
    drag = useRef(false);
  useEffect(() => {
    const up = (): void => {
      drag.current = false;
    };
    addEventListener('pointerup', up);
    return () => removeEventListener('pointerup', up);
  }, []);
  return (
    <div
      className="line"
      ref={box}
      data-is={m.is}
      data-row="line"
      tabIndex={0}
      role="slider"
      aria-label="The time, or a move of every price"
      aria-valuetext={times.word() || 'Now'}
      aria-valuenow={0}
      onPointerDown={(e) => {
        drag.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
        put(e, true);
      }}
      onPointerMove={(e) => {
        setHot(true);
        if (drag.current || !times.line.held) put(e, drag.current || undefined);
      }}
      onPointerLeave={() => {
        setHot(false);
        if (!times.line.held) times.line.now();
      }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault();
          e.stopPropagation();
          times.step(e.key === 'ArrowLeft' ? -1 : 1, e.shiftKey);
        }
      }}
    >
      <canvas ref={ink} />
      {w && total !== null && past.length < 2 ? (
        <div className="line-why" style={{ width: then - 20 }}>
          <Why what="What it was worth" of={[worth]} none="Your line begins today." />
        </div>
      ) : null}
      {w && total !== null ? (
        <>
          <span className="line-word" style={{ left: then + GAP }}>
            If every price moves
          </span>
          <i className={`line-rule${hot || m.is !== 'now' ? ' on' : ''}`} style={{ transform: `translateX(${x}px)`, height: bottom }} />
          <i className="line-dot" style={{ transform: `translate(${x}px,${dotY}px)` }} />
          {say ? (
            <em className="line-say" style={m.is === 'if' && m.move > 0.06 ? { right: Math.max(8, w - x + 12) } : { left: x + 12 }}>
              {say}
            </em>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
function ends(plug: ReturnType<typeof usePlug>, i: If, move: number): string {
  const n = readNow(plug),
    base = (id: string): string => n.markets.get(id)?.base ?? id,
    of = (e: string): string[] => i.ends.filter((q) => q.ends === e).map((q) => base(q.market)),
    list = (l: string[]): string => (l.length > 1 ? `${l.slice(0, -1).join(', ')} and ${l.at(-1)}` : (l[0] ?? ''));
  const stops = of('stop'),
    targets = of('target'),
    gone = of('liquidation'),
    bare = [...n.positions.values()]
      .filter((q) => !q.stop && q.guardsRead === 'known' && (q.side === 'long') === move < 0)
      .map((q) => base(q.market));
  if (Math.abs(move) < 0.0005) return '';
  return [
    gone.length ? `${list(gone)} closed by force` : '',
    stops.length ? `Stops: ${list(stops)}` : '',
    targets.length ? `Targets: ${list(targets)}` : '',
    bare.length ? `${list(bare)} has no stop` : '',
  ]
    .filter(Boolean)
    .join('\n');
}
