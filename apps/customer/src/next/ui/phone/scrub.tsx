/**
 * The total, and the line under it that the thumb drags. Left of now it is a time: what everything was worth then. Right of now it is a move
 * of every price at once: what your money becomes if all of it falls or rises, with every stop, target and liquidation on the way. It lies
 * straight on the liquid, from one edge of the phone to the other, with no pane around it: it is what this page is about. Everything under it
 * follows the thumb: each trade slides to where it stood, or to where it would end.
 */
import { useCopiedAt } from '../first/reading.tsx';
import { isWithout } from '../../base/fired.ts';
import { useBlank } from '../../base/blank.ts';
import { SOME, Unread, useCounted, useGap, useHad, useLeftOut, useNoLine, usePartOnly, useUnread, useWhy } from '../columns/state.tsx';
import { useContext, useEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore, type JSX } from 'react';
import { add, cmp, toPixel } from '../../base/dec.ts';
import { usePart } from '../../base/use-live.ts';
import { hasApart, isPartTotal, totalOf } from '../../base/total.ts';
import type { Dec, Point } from '../../plug.ts';
import { HouseIs, seenOf, useKnown, usePlug } from '../columns/kit.tsx';
import { cash, pct, rough, tone } from '../columns/figure.ts';
import { nameOf, PriceTotal, useScenario } from '../first/scenario.tsx';
import { ShutWallet, useShut } from '../columns/shut.tsx';
import { useAt } from '../columns/times.tsx';
import { known } from '../columns/trail.ts';
import { Lens } from '../glass/parts.tsx';
import { dollars, gained } from '../sheet/figures.ts';
import { REACH, moveWord, rangeOf, spanOf, stamp, type Moment, type Span } from '../sheet/moment.ts';
import { ifAll, ifEach, readNow, useAhead, type If } from '../sheet/rows.ts';
import { gainsIn } from '../glass/gains.ts';
import { useLean } from '../glass/lean.ts';
import { fits, useGain, useSpans } from '../glass/reach.ts';
import { DOWN, UP, tint, useLook } from '../glass/tone.ts';
import { useWould } from '../glass/would-is.ts';
import { cameWords } from './came.ts';
import { onOpen } from './opens.ts';
import { Roll } from './roll.tsx';
import { EDGE, SWIPES, tick } from './touch.ts';
import { useKept, useOn } from '../columns/kept.ts';
import { BehindSheet } from './pool.tsx';
import { useAdded, useOutside } from '../columns/outside.ts';

const PAST = 0.58,
  ROOM = 36,
  /** So near its dot the thumb is on now. */ NOW = 8,
  END = 16,
  LEAST = 118,
  HIGH = 132,
  LOW = 76,
  TOP = 22,
  FOOT = 26;
/** So long a finger rests before it reads the line, in ms: a thumb that is about to scroll is never still that long. */
const REST = 220;
/** One step for each percent. */
const MOVES = Array.from({ length: 41 }, (_, i) => -REACH + (i / 40) * 2 * REACH);
const SPANS: readonly (readonly [Span, string])[] = [
  ['day', 'Day'],
  ['week', 'Week'],
  ['month', 'Month'],
  ['year', 'Year'],
];

/** What an eye can see of a change: the line and its dot move by such steps, so four prices a second don't draw them four times. */
const seeing = (total: number): number => 10 ** Math.floor(Math.log10(Math.max(total * 0.012, 1) / 40));
/** Where the wallet couldn’t be read, the figure is that of trading alone, and the line above it says so. */
const labelOf = (m: Moment, span: Span, soon: boolean, part: boolean, copied: boolean): string =>
  soon
    ? 'You would have'
    : m.is === 'now'
      ? part
        ? 'In your trading account'
        : copied
          ? 'Value of your copy'
          : 'Everything you have'
      : m.is === 'then'
        ? stamp(m.t, span)
        : moveWord(m.move, m.only && nameOf(m.only));

export function Scrub(): JSX.Element {
  const plug = usePlug(),
    copied = useCopiedAt() !== null,
    times = useContext(HouseIs).times!,
    line = times.line,
    stood = useRef<Dec | null>(null),
    read = usePart(seenOf(plug).account, (a) => {
      const v = totalOf(a),
        s = stood.current;
      if (v === null) return null;
      return s !== null && Math.abs(Number(v) - Number(s)) < seeing(Number(v)) ? s : (stood.current = v);
    }),
    only = usePartOnly(),
    all = only ? null : known(read),
    isPart = known(usePart(seenOf(plug).account, isPartTotal)) === true,
    span = useSyncExternalStore(line.watch, () => line.span),
    m = useSyncExternalStore(line.watch, () => line.moment),
    scenario = useScenario(),
    one = scenario?.only;
  const points = useKnown(plug.worth(rangeOf(span), 'everything')),
    ms = useMemo(() => fits(points, spanOf(span).ms), [points, span]),
    spans = useSpans(SPANS),
    noLine = useNoLine('Your line begins here');
  // Who has only dollars has nothing that a price could move: the line takes the whole width, and less of the page.
  const coins = known(usePart(seenOf(plug).holdings, (h) => h.some((x) => !x.aside && x.asset !== 'USDC' && cmp(x.amount, '0') > 0))),
    trades = known(usePart(plug.positions, (p) => p.length > 0)),
    asked = useWould((t) => t.total) !== null,
    some = coins !== false || trades !== false || asked,
    // The right side is a sum of everything, so it waits until everything is there. The page keeps its height meanwhile, and while it can't be read.
    counted = useCounted(),
    moves_ = some && counted === 'all',
    H = some ? HIGH : LOW;
  const box = useRef<HTMLDivElement>(null),
    ink = useRef<HTMLCanvasElement>(null),
    [w, setW] = useState(0),
    bend = useRef<(v: number) => number>(() => H / 2);
  // While a sentence is typed below, the total and the right side say what it would make of them.
  const { lean, turn } = useLean(useWould((t) => t.bend)),
    was_ = useAt((t) => {
      const v = t.whole();
      return v === null ? '' : String(v);
    }),
    was = was_ ? Number(was_) : null;
  const total = all === null ? null : Number(all);
  // What is worth what at each move of every price, as it was drawn last.
  const curve = useRef<If[]>([]);
  // Whatever opens works with the figures of now, so the line lets go.
  useEffect(() => onOpen(() => line.now()), [line]);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const o = new ResizeObserver(() => setW(el.clientWidth));
    o.observe(el);
    return () => o.disconnect();
  }, []);
  const then = moves_ ? Math.round(Math.min(w * PAST, w - ROOM - END - LEAST)) : w - ROOM - 2,
    ahead = moves_ ? w - then - ROOM - END : 0,
    // Where now stands: the line of the past runs into its dot, so its last hour lies right before it.
    here = then + ROOM / 2;
  const xOf = (mm: Moment): number =>
    mm.is === 'now'
      ? here
      : mm.is === 'then'
        ? Math.max(0, here - ((Date.now() - mm.t) / ms) * here)
        : then + ROOM + ((mm.move + REACH) / (2 * REACH)) * ahead;
  const momentAt = (x: number): Moment => {
    if (x < here - NOW) return { is: 'then', t: Date.now() - ms * (1 - Math.max(0, x) / here) };
    if (x < then + ROOM || !ahead) return { is: 'now' };
    return { is: 'if', move: Math.max(-REACH, Math.min(REACH, Math.round((((x - then - ROOM) / ahead) * 2 * REACH - REACH) * 200) / 200)) };
  };
  const came = useOutside();
  const pts = useMemo<readonly Point[]>(() => {
      const from = Date.now() - ms;
      // the last of them is now, and while a place is missing that one may lack it too
      return (points ?? []).filter((p, i, all) => p.t >= from && p.v > 0 && !(isPart && i === all.length - 1));
    }, [points, ms, isPart]),
    // While a place is missing in the total, the line and its scale end at the last point that counted everything.
    open = total !== null && isPart && pts.length > 1,
    end = open ? pts.at(-1)!.v : total;
  // ---- the picture
  // The past has its own scale, so that a quiet week still shows its shape. The line and the dot on its end read it from the same place, and both move when the total moved by what an eye can see.
  const see = end ? seeing(end) : 1,
    near = end === null ? null : Math.round(end / see);
  const past = useKept([pts, see, near, H], () => {
    const now = end ?? 0,
      all_ = pts.map((p) => p.v).concat(now),
      least = Math.max(now * 0.012, 1);
    let lo = Math.min(...all_),
      hi = Math.max(...all_);
    if (hi - lo < least) {
      const mid = (hi + lo) / 2;
      lo = mid - least / 2;
      hi = mid + least / 2;
    }
    const y = (v: number): number => TOP + (1 - (v - lo) / (hi - lo)) * (H - FOOT - TOP);
    return { now, lo, hi, y, end: y(now) };
  });
  const away = m.is !== 'now', // the words under the thumb stand where the lowest figure stood
    /** On the side where the thumb is, the figure over the line says it, and the rule would run through the one at its end. */
    under = m.is === 'if' ? Math.sign(m.move) : 0;
  const l = useLook(),
    [inked, ready] = useState(false);
  useEffect(() => {
    void document.fonts?.load('500 11px Glass').then(() => ready(true));
  }, []);
  const blank = useBlank(ink),
    covered = useContext(BehindSheet),
    right = useAhead(
      { plug, only: one, on: ahead > 0 && total !== null, now: m.is === 'if', quiet: covered },
      [w, past, pts, came, inked, turn, away, under, l, noLine, blank],
      (n) => ({ n, flat: ifEach(plug, n, MOVES, one) }),
    ),
    [, settle] = useReducer((n: number) => n + 1, 0);
  useOn([w, then, ahead, past, pts, open, plug, came, inked, turn, away, under, l, noLine, blank, covered, one, right], () => {
    const cv = ink.current;
    if (covered || !cv || !w || end === null) return;
    const s = devicePixelRatio || 1;
    cv.width = Math.round(w * s);
    cv.height = Math.round(H * s);
    const g = cv.getContext('2d')!;
    g.setTransform(s, 0, 0, s, 0, 0);
    g.clearRect(0, 0, w, H);
    const bottom = H - FOOT,
      { lo, hi, y } = past,
      mid = (TOP + bottom) / 2;
    const path = (list: readonly (readonly [number, number])[]): void => {
      list.forEach(([X, V], i) => (i ? g.lineTo(X, V) : g.moveTo(X, V)));
    };
    g.font = '500 11px Glass, sans-serif';
    g.fontKerning = 'none';
    g.textBaseline = 'alphabetic';
    g.lineJoin = 'round';
    g.lineCap = 'round';
    const L = pts
      .map((p) => [Math.max(0, here - ((Date.now() - p.t) / ms) * here), y(p.v)] as const)
      .concat(open ? [] : [[here, past.end]]);
    if (pts.length > 1) {
      const first = [-4, L[0]![1]] as const,
        all_ = [first, ...L],
        fill = g.createLinearGradient(0, TOP, 0, H);
      fill.addColorStop(0, tint('t3', 0.24));
      fill.addColorStop(1, tint('t3', 0));
      g.beginPath();
      path(all_);
      g.lineTo(L.at(-1)![0], H);
      g.lineTo(-4, H);
      g.closePath();
      g.fillStyle = fill;
      g.fill();
      const line = g.createLinearGradient(0, 0, here, 0);
      line.addColorStop(0, tint('t3', 0.42));
      line.addColorStop(1, '#fff');
      g.beginPath();
      path(all_);
      g.strokeStyle = line;
      g.lineWidth = 1.6;
      g.stroke();
      const taken: [number, number][] = [];
      // Money that came in is not a win: it is written where it happened.
      if (!away) {
        const marks = came.flatMap((e) =>
          !e.out && e.at >= Date.now() - ms ? [{ x: here - ((Date.now() - e.at) / ms) * here, amount: e.amount }] : [],
        );
        g.save();
        g.setLineDash([2, 3]);
        g.strokeStyle = tint('t3', 0.34);
        g.lineWidth = 1;
        for (const { x: X } of marks) {
          g.beginPath();
          g.moveTo(X, TOP);
          g.lineTo(X, H - 14);
          g.stroke();
        }
        g.restore();
        g.textAlign = 'left';
        g.fillStyle = tint('t3', 0.55);
        for (const { said, from, to } of cameWords(marks, then, (words) => g.measureText(words).width)) {
          g.fillText(said, from, H - 3);
          taken.push([from, to]);
        }
      }
      const top = pts.reduce((x, p) => (p.v > x.v ? p : x)),
        low = pts.reduce((x, p) => (p.v < x.v ? p : x));
      g.fillStyle = tint('t2', 0.62);
      // A height that is the figure above, or a line that never moved, needs no second word.
      const flat = top.v - low.v < end * 0.0005;
      for (const [p, up] of [
        [top, true],
        [low, false],
      ] as const) {
        if (flat || (away && !up) || (!open && Math.abs(p.v - end) < (hi - lo) * 0.05)) continue;
        const X = Math.max(0, here - ((Date.now() - p.t) / ms) * here);
        const said = dollars(p.v, 0),
          half = g.measureText(said).width / 2,
          mid_ = Math.max(20 + half, X);
        g.textAlign = 'center';
        const clash = !up && taken.some(([a, z]) => mid_ + half + 6 > a && mid_ - half - 6 < z);
        g.fillText(said, Math.min(then - half, mid_), Math.min(H - 1, y(p.v) + (up || clash ? -8 : 16)));
      }
    } else if (points) {
      g.fillStyle = tint('t3', 0.42);
      g.textAlign = 'left';
      g.fillText(noLine, 16, mid - 10);
      g.fillRect(16, mid, here - 16, 1 / s);
    }
    // No right side: nothing there could move, or not everything is counted yet, and then no figure of it stands.
    if (!right) {
      curve.current = [];
      return;
    }
    const { n } = right,
      flat = right.flat.map((x) => x.change),
      moves = right.flat.map((x, i): If => ({ ...x, change: x.change + lean(i) })),
      first = curve.current.length === 0;
    const leans = moves.some((x, i) => Math.abs(x.change - flat[i]!) > 0.5);
    curve.current = moves;
    // What would be has a scale of its own: from the largest loss to the largest win.
    const far = Math.max(...moves.map((x) => Math.abs(x.change)), ...flat.map(Math.abs), 1),
      yr = (v: number): number => mid - (v / far) * ((bottom - TOP) / 2);
    bend.current = yr;
    // Whoever points before it stood has the dot on it at once.
    if (first && m.is === 'if') settle();
    const X = (i: number): number => then + ROOM + (i / 40) * ahead;
    g.fillStyle = tint('t3', 0.26);
    g.fillRect(X(0), mid, ahead, 1 / s); // What the two ends would bring, in the same words as when the thumb stands there.
    if (far > 1)
      for (const [i, right] of [
        [40, true],
        [0, false],
      ] as const) {
        if (under === (right ? 1 : -1)) continue;
        const v = moves[i]!.change;
        g.fillStyle = v < 0 ? DOWN : UP;
        g.textAlign = right ? 'right' : 'left';
        g.fillText(dollars(v, 0, true), X(i), v < 0 ? Math.min(H - 6, yr(v) + 16) : yr(v) - 8);
      }
    if (leans) {
      g.save();
      g.setLineDash([1.5, 4]);
      g.strokeStyle = tint('t2', 0.55);
      g.lineWidth = 1.2;
      g.beginPath();
      path(flat.map((v, i) => [X(i), yr(v)] as const));
      g.stroke();
      g.restore();
    }
    if (far > 1)
      for (const { up, part } of gainsIn(moves)) {
        const col = up === null ? tint('t2', 0.55) : up ? UP : DOWN,
          at = part.map((q) => [X(((q.move + REACH) / (2 * REACH)) * 40), yr(q.change)] as const);
        if (up !== null) {
          const f = g.createLinearGradient(0, up ? TOP : bottom, 0, mid);
          f.addColorStop(0, `${col}4a`);
          f.addColorStop(1, `${col}00`);
          g.beginPath();
          path(at);
          g.lineTo(at.at(-1)![0], mid);
          g.lineTo(at[0]![0], mid);
          g.closePath();
          g.fillStyle = f;
          g.fill();
        }
        g.beginPath();
        path(at);
        g.strokeStyle = col;
        g.lineWidth = 1.6;
        g.stroke();
      }
    // where something happens by itself
    for (const p of n.positions.values())
      for (const [e, col] of [
        [p.stop, DOWN],
        [p.target, UP],
      ] as const)
        if (e) {
          const v = toPixel(e.trigger) / toPixel(p.mark) - 1;
          if (Math.abs(v) <= REACH) {
            g.beginPath();
            g.arc(X(((v + REACH) / (2 * REACH)) * 40), mid, 2, 0, 7);
            g.fillStyle = col;
            g.fill();
          }
        }
  });
  // ---- the thumb. The whole page follows it, so a scroll that only begins here must not: it counts once it goes sideways, or rests a moment.
  const latest = useRef({ momentAt, times });
  latest.current = { momentAt, times };
  useEffect(() => {
    const el = box.current!;
    let on = false,
      rested = false,
      // Two fingers enlarge the page, and one from the edge goes back: until the next touch the line stays out of it.
      notMine = false,
      x0 = 0,
      y0 = 0,
      at = 0,
      run = 0,
      wait: ReturnType<typeof setTimeout> | undefined,
      was = '';
    const put = (): void => {
      run = 0;
      const { momentAt: of, times: t } = latest.current,
        m_ = of(at - el.getBoundingClientRect().left),
        key = m_.is === 'if' ? `if${curve.current[Math.round(((m_.move + REACH) / (2 * REACH)) * 40)]?.ends.length ?? 0}` : m_.is;
      if (was && was !== key) tick(key === 'now' ? 9 : 5);
      was = key;
      t.put(m_, true);
    };
    const go = (x: number): void => {
        at = x;
        run ||= requestAnimationFrame(put);
      },
      begin = (): void => {
        clearTimeout(wait);
        if (!on) {
          on = true;
          go(at);
        }
      },
      end = (): void => {
        clearTimeout(wait);
        on = rested = false;
        was = '';
      },
      // The browser took the finger for itself, to go back or to scroll: what it touched on its way was never meant.
      cancel = (): void => {
        cancelAnimationFrame(run);
        run = 0;
        if (on) latest.current.times.line.now();
        end();
      };
    const ts = (e: TouchEvent): void => {
      const t = e.touches[0]!;
      notMine = e.touches.length > 1 || (SWIPES && t.clientX < EDGE);
      if (notMine) return cancel();
      x0 = at = t.clientX;
      y0 = t.clientY;
      wait = setTimeout(() => {
        rested = true;
        begin();
      }, REST);
    };
    const tm = (e: TouchEvent): void => {
      if (notMine) return;
      const t = e.touches[0]!,
        dx = Math.abs(t.clientX - x0),
        dy = Math.abs(t.clientY - y0);
      at = t.clientX;
      if (!on) {
        if (dy > 7 && dy > dx) {
          clearTimeout(wait);
          return;
        }
        if (dx < 4 || dx < dy) return;
        begin();
      } else if (rested && dy > 7 && dy > dx * 1.5) {
        // It only rested before it began to scroll.
        cancel();
        return;
      }
      if (dx > 7) rested = false;
      // Held back from the first pixel on, the page could never scroll with this finger any more.
      if (e.cancelable && !rested) e.preventDefault();
      go(t.clientX);
    };
    const pd = (e: PointerEvent): void => {
        if (e.pointerType !== 'mouse') return;
        el.setPointerCapture(e.pointerId);
        at = e.clientX;
        begin();
      },
      pm = (e: PointerEvent): void => {
        if (e.pointerType === 'mouse' && on) go(e.clientX);
      },
      pu = (e: PointerEvent): void => {
        if (e.pointerType === 'mouse') end();
      };
    el.addEventListener('touchstart', ts, { passive: true });
    el.addEventListener('touchmove', tm, { passive: false });
    el.addEventListener('touchend', end);
    el.addEventListener('touchcancel', cancel);
    el.addEventListener('pointerdown', pd);
    el.addEventListener('pointermove', pm);
    el.addEventListener('pointerup', pu);
    return () => {
      end();
      cancelAnimationFrame(run);
      el.removeEventListener('touchstart', ts);
      el.removeEventListener('touchmove', tm);
      el.removeEventListener('touchend', end);
      el.removeEventListener('touchcancel', cancel);
      el.removeEventListener('pointerdown', pd);
      el.removeEventListener('pointermove', pm);
      el.removeEventListener('pointerup', pu);
    };
  }, []);
  const x = xOf(m);
  const cur = m.is === 'if' && moves_ && total !== null ? ifAll(plug, readNow(plug), m.move, m.only) : null;
  /** The height of the drawn line there, also between two of its points. */
  const onLine = (move: number): number => {
    const at = ((move + REACH) / (2 * REACH)) * 40,
      a = curve.current[Math.floor(at)]?.change ?? 0,
      b = curve.current[Math.ceil(at)]?.change ?? a;
    return a + (b - a) * (at % 1);
  };
  const dotY =
    m.is === 'if'
      ? bend.current(scenario?.result ? Number(scenario.result.answer.change) : onLine(m.move))
      : m.is === 'then'
        ? was === null
          ? H / 2
          : past.y(was)
        : past.end;
  /** So wide the words under the thumb may be: further right stands what the end of the line would bring. */
  const beside = then + ROOM - 28;
  const ends = cur ? endsOf(plug, cur, m.is === 'if' ? m.move : 0) : '';
  return (
    <div className="total">
      {scenario ? <PriceTotal phone /> : <Words m={m} span={span} line leave={() => line.now()} />}
      <div
        className="scrub nodrag"
        style={{ height: H }}
        ref={box}
        data-is={m.is}
        role="slider"
        aria-label="The time, or a move of every price"
        aria-valuetext={labelOf(m, span, asked && m.is === 'now', false, copied)}
        aria-valuenow={0}
      >
        <canvas ref={ink} style={{ width: '100%', height: H }} />
        {w && total !== null && (ahead || m.is !== 'if') ? (
          <>
            <i className="s-rule" style={{ transform: `translateX(${x}px)` }} />
            {open && m.is === 'now' ? null : <i className="s-dot" style={{ transform: `translate(${x}px,${dotY}px)` }} />}
          </>
        ) : null}
        {!scenario && m.is === 'if' && ends ? (
          <em className={/without a stop|force/.test(ends) ? 'warn' : ''} style={{ maxWidth: beside }}>
            {ends}
          </em>
        ) : m.is === 'then' ? (
          <em style={{ maxWidth: beside }}>What you have now, at the prices of then</em>
        ) : null}
      </div>
      <div className="s-foot">
        {/* Measured again once the letters are there: Safari has them after the first picture. */}
        <Lens<Span>
          key={inked ? 1 : 0}
          of={spans}
          on={span}
          set={(s) => {
            line.now();
            line.reach(s);
          }}
          label="How far back"
        />
        {ahead && total !== null ? (
          <span style={{ width: Math.max(0, ahead), marginRight: END - 16 }}>
            <small>−20%</small>
            <small>{one ? `only ${one.symbol}` : 'all prices'}</small>
            <small>+20%</small>
          </span>
        ) : null}
      </div>
    </div>
  );
}
const NOW_ONLY: Moment = { is: 'now' };
/** The same figure without its line, for somebody who has no past yet. */
export const TotalAlone = (): JSX.Element => (
  <div className="total">
    <Words m={NOW_ONLY} span="day" leave={() => {}} />
  </div>
);
/** What stands over the line. It alone is drawn again with every price, and of the figure only the digits that changed. */
function Words({
  m,
  span,
  line = false,
  leave,
}: {
  m: Moment;
  span: Span;
  /** The line stands under it. */ line?: boolean;
  leave(): void;
}): JSX.Element {
  const plug = usePlug(),
    copied = useCopiedAt() !== null,
    read = usePart(seenOf(plug).account, totalOf),
    only = usePartOnly(),
    /** What a move makes is worked out for the open wallet alone. */ apart = known(usePart(seenOf(plug).account, hasApart)) === true,
    lost = read.is === 'unknown',
    all = only ? null : known(read),
    part = known(usePart(seenOf(plug).account, (a) => a.everything === undefined)) === true && !only,
    why = useWhy('Your account', plug.account),
    left = useLeftOut(),
    unread = useUnread(),
    /** The line over it already says that it is trading alone. */ out = part ? null : left,
    had = useHad(),
    gap = useGap(plug.account),
    shutNext = useShut(plug),
    shut = m.is === 'now' ? shutNext : null,
    total = all === null ? null : Number(all),
    would = useWould((t) => t.total),
    soon = would !== null && all !== null && m.is === 'now',
    bent = useWould((t) => t.bend),
    lately = useAdded(line ? { range: rangeOf(span), least: 2 } : undefined);
  // Worked out from the prices of this very moment, as the answer under a typed "what if" is: one sum, and the two never differ.
  useKnown(m.is === 'if' ? plug.account : undefined);
  const counted = useCounted();
  const change =
    m.is === 'if' && counted === 'all' && total !== null ? ifAll(plug, readNow(plug), m.move, m.only).change + (bent?.(m.move) ?? 0) : null;
  const [was = null, made = null, added = null] =
    useAt((t) => {
      const v = t.whole(),
        x = t.since();
      return `${v ?? ''}|${x?.made ?? ''}|${x?.added ?? ''}`;
    })
      ?.split('|')
      .map((x) => (x === '' ? null : Number(x))) ?? [];
  const figure = soon
      ? cash(add(all, would))
      : m.is === 'now'
        ? all === null
          ? lost
            ? 'Not known'
            : gap
          : cash(all)
        : m.is === 'then'
          ? was === null
            ? 'Not known'
            : dollars(was, 0)
          : total === null || change === null
            ? counted === 'unread'
              ? 'Not known'
              : gap
            : apart
              ? gained(change)
              : dollars(total + change, 0),
    up = (v: number): string => (v >= 0 ? 'up' : 'down'),
    /** A sentence stands under the figure and not what it made. */ says = !soon && m.is === 'now' && !!(shut || had || (why ?? out)),
    came = !soon && m.is === 'now' && !says ? lately : null;
  const more = soon ? (
    <span>now {cash(all)}</span>
  ) : m.is === 'now' ? (
    shut ? (
      <ShutWallet next={shut} />
    ) : says ? (
      why === null && unread.length > 1 && out ? (
        <Unread all={unread} />
      ) : (
        <span>{why ?? out}</span>
      )
    ) : (
      <>
        <Gains span={span} />
        {came ? <span className="t-came">{came}</span> : null}
      </>
    )
  ) : m.is === 'then' ? (
    was === null || total === null ? (
      'Nothing was recorded then'
    ) : (
      <>
        <span className={up(made ?? total - was)}>{gained(made ?? total - was)}</span>
        <span>since then{added && added > 1 ? `, and ${dollars(added, added >= 100 ? 0 : 2)} added` : ''}</span>
      </>
    )
  ) : change !== null && total !== null ? (
    <>
      {apart ? null : <span className={up(change)}>{gained(change)}</span>}
      {total && !apart ? (
        <span className={up(change)}>
          {change > 0 ? '+' : ''}
          {((change / total) * 100).toFixed(1).replace('-', '−')}%
        </span>
      ) : null}
      <span>{apart ? 'before fees · open wallet only' : 'before fees'}</span>
    </>
  ) : (
    ''
  );
  return (
    <>
      <div className="t-head">
        <h1>{(had ?? out) && m.is === 'now' && !soon ? (had ?? SOME) : labelOf(m, span, soon, part, copied)}</h1>
        {m.is !== 'now' ? (
          <button type="button" className="t-now" onClick={leave}>
            Back to now
          </button>
        ) : null}
      </div>
      <strong className="t-fig">{/\d/.test(figure) ? <Roll text={figure} /> : figure}</strong>
      <p className={`t-more${says ? ' says' : came ? ' came' : ''}`}>{more}</p>
    </>
  );
}
/** The last 24 hours stand there always; what the longer span brought comes after it, and steps back whole when there is no room for it. */
function Gains({ span }: { span: Span }): JSX.Element {
  const today = useGain('day'),
    of = useGain(span),
    long = span === 'day' ? null : of;
  const more = !today.late && long?.did && Number(long.did) !== 0 && long.did !== today.did ? long.did : null,
    t = today.did;
  if (today.checking) return <span className="t-gain">Checking… –</span>;
  if (today.late && !t) return <span className="t-gain">– {today.word}</span>;
  if (!t || (!Number(t) && !more && !today.late)) return <> </>;
  return (
    <>
      <span className="t-gain">
        <b className={tone(t)}>{cash(t, true)}</b>
        {today.share && Number(t) ? <b className={tone(today.share, 4)}>{pct(today.share)}</b> : null}
        {today.word}
      </span>
      {more ? (
        <span className="t-gain more">
          <b>{rough(more)}</b>
          {of.word}
        </span>
      ) : null}
    </>
  );
}
function endsOf(plug: ReturnType<typeof usePlug>, i: If, move: number): string {
  const n = readNow(plug),
    base = (id: string): string => n.markets.get(id)?.base ?? id,
    of = (e: string): string[] =>
      [...i.ends, ...i.opened].filter((q) => q.ends === e || q.met?.some((x) => x.what === e)).map((q) => base(q.market));
  const met = (what: 'stop' | 'sell' | 'buy'): string[] => i.own.flatMap((c) => c.met.flatMap((x) => (x.what === what ? [c.asset] : [])));
  const stops = [...of('stop'), ...met('stop'), ...i.stopped.map((x) => x.coin)],
    targets = [...of('target'), ...met('sell')],
    buys = met('buy'),
    opens = i.opened.filter((q) => q.met.length > 0),
    unsaid = i.opened.filter((q) => q.profit === null).map((q) => base(q.market)),
    gone = of('liquidation'),
    bare = [...n.positions.values()].filter((q) => isWithout(q) && (q.side === 'long') === move < 0).map((q) => base(q.market));
  const list = (l: string[]): string => (l.length > 1 ? `${l.slice(0, -1).join(', ')} and ${l.at(-1)}` : (l[0] ?? ''));
  if (Math.abs(move) < 0.0005) return 'Nothing changes';
  const count = (k: number, w: string): string => `${k} ${w}${k > 1 ? 's' : ''}`;

  const guard = 'stop loss';
  if (!gone.length && !i.unsure && !stops.length && !targets.length && !buys.length && !opens.length && !unsaid.length && !bare.length)
    return `No ${guard} or take profit hit`;
  return [
    gone.length ? `${list(gone)} would be liquidated` : '',
    i.unsure ? 'liquidation can’t be ruled out' : '',
    stops.length ? `${stops.length} ${guard}${stops.length === 1 ? '' : 'es'} hit` : '',
    targets.length ? `${count(targets.length, 'take profit')} hit` : '',
    buys.length ? `${count(buys.length, 'buy')} filled` : '',
    opens.length ? `${list(opens.map((q) => `${base(q.market)} ${q.met[0]!.what}`))} filled` : '',
    unsaid.length ? `the waiting order in ${list(unsaid)} isn’t counted` : '',
    bare.length ? `${list(bare)} without a ${guard}` : '',
  ]
    .filter(Boolean)
    .join(', ');
}
