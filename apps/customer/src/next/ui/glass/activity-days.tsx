/** The month as a calendar of glass. The tint of a day is what it made; the blocks in it are its trades, each as large as what it brought: up is won, down is lost. */
import { madeInCents } from '../../base/total.ts';
import { dateWords } from '../columns/locale.ts';
import { memo, useEffect, useEffectEvent, useMemo, useRef, useState, type ComponentProps, type CSSProperties, type JSX } from 'react';
import { useBlank } from '../../base/blank.ts';
import { cutTo, largestFirst } from '../../base/all-of-it.ts';
import { abs, cmp, mul, round } from '../../base/dec.ts';
import type { Dec, Trade } from '../../plug.ts';
import { closedParts } from '../../base/ended.ts';
import type { Day, Drawn } from '../../plug/money.ts';
import { Face, useKnown, useOpen, usePlug, useSize } from '../columns/kit.tsx';
import { cash, tone } from '../columns/figure.ts';
import { baseOf, coinOf } from '../columns/trail.ts';
import { APART, AROUND, FACE, block, clockHolds, coinsOn, markedAt, onClock, scaleOf, type Mark, type Spot } from './activity-clock.ts';
import { stampOf, useDots, whenCoinsCome, type Dots } from './activity-ink.ts';
import { ENDED, daySpan, keyDay, longDay, plusDays, useLamp, useRoom, type Lit } from './activity-look.ts';
import { Fits } from './parts.tsx';
import { Pane } from './pool.tsx';
import { look as shades } from './tone.ts';
import { useKept, useOnLayout } from '../columns/kept.ts';

type Tint = readonly [number, number, number, number];
const tints = new Map<string, Tint>(),
  NONE: Tint = [0, 0, 0, 0];
/** The same strength gives the same tint, so that the glass isn't laid anew at every price. */
function tintOf(v: number, most: number): Tint {
  if (!v || !most) return NONE;
  const s = Math.round(Math.sqrt(Math.min(1, Math.abs(v) / most)) * 12),
    k = `${v > 0}${s}`;
  let t = tints.get(k);
  if (!t) {
    t = v > 0 ? [0.1, 0.56, 0.38, 0.015 + s * 0.0165] : [0.66, 0.16, 0.32, 0.02 + s * 0.0165];
    tints.set(k, t);
  }
  return t;
}
export const said = (t: Trade, base: string): string => `${base} ${t.side} ${cash(t.result, true)}, ${ENDED[t.ended]}`;

/** Those of a day's trades that shine, or null. */
const shining =
  (of: readonly Trade[]) =>
  (lit: Lit | null): ReadonlySet<string> | null =>
    lit && of.some((t) => lit.ids.has(t.id)) ? lit.ids : null;
/** The days. While something shines in one of them, everything else in all of them steps back. */
function Shade({ children, ...rest }: ComponentProps<'div'>): JSX.Element {
  const lit = useLamp((x) => x !== null);
  return (
    <div className={`a-days${lit ? ' lit' : ''}`} {...rest}>
      {children}
    </div>
  );
}

interface Placed {
  of: readonly Trade[];
  k: number;
  base(m: string): string;
  /** On a wide day: where each of them stands by its time, in the same order. Else they stand side by side. */ marks?: readonly Mark[];
}
/** From this many trades on, where the clock has no room for them, they stand side by side without a gap, and are drawn: as parts of the page, thousands of them were laid out anew at every look. */
const CROWD = 40,
  /** The same as in the styles of a day that isn't crowded. */ STEPS_BACK = 0.18,
  SHINES = 1.14,
  TURNS_MS = 200;
/** Which trade the hand means: that of the coin it is on, else the foremost mark there, else the nearest a few px away. -1: none. */
function meant(marks: readonly Mark[], coins: ReadonlyMap<number, Spot>, x: number, y: number, line: number): number {
  for (const [i, c] of coins) if (x >= c.x && x < c.x + FACE && y >= c.y && y < c.y + FACE) return i;
  let best = -1,
    far = 4;
  marks.forEach((m, i) => {
    const aside = Math.max(0, m.left - x, x - m.left - m.width),
      up = m.won ? line - y : y - line,
      // beyond its end or across the line it is still meant, but only where no other one stands
      off = aside + (up < 0 ? 2 : up > m.height ? 1 : 0);
    if (off < far || (off === far && m.front > (marks[best]?.front ?? -1))) {
      far = off;
      best = i;
    }
  });
  return best;
}
const calm = (): boolean => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
/** What one trade looks like while another one shines, or nothing does. */
interface Glow {
  seen: number;
  bright: number;
}
/** All blocks of a crowded day in one picture. `zero`: how far down the line lies on which nothing was won and nothing lost, 0 to 1. */
const Crowd = memo(function Crowd({ of, k, base, zero, marks }: Placed & { zero: number }): JSX.Element {
  const ink = useRef<HTMLCanvasElement>(null),
    lit = useLamp(shining(of)),
    dim = useLamp((x) => x !== null),
    blank = useBlank(ink),
    size = useRef<Dots>({ w: 0, h: 0, W: 0, H: 0 }),
    drawn = useRef<{ of: readonly Trade[]; glow: readonly Glow[] } | null>(null),
    frame = useRef(0);
  const { bars, order, wide, up, down } = useMemo(() => {
    let wide = 0,
      up = 0,
      down = 0;
    const bars = of.map((t, i) => {
      const v = Number(t.result),
        m = marks?.[i],
        { width, height } = m ?? block(v, k),
        from = m ? m.left : wide;
      wide = Math.max(wide, from + width);
      if (v >= 0) up = Math.max(up, height);
      else down = Math.max(down, height);
      return { won: v >= 0, from, to: from + width, height };
    });
    // By the clock they may lie on one another: the smaller one in front, so that none is hidden behind a larger one.
    const order = bars.map((_, i) => i);
    if (marks) order.sort((a, b) => marks[a]!.front - marks[b]!.front);
    return { bars, order, wide, up, down };
  }, [of, k, marks]);
  /** Px on the page for one px of a block: they all get thinner together until they fit. */
  const thin = (): number => Math.min(1, size.current.w / wide);
  const paint = (glow: readonly Glow[]): void => {
    drawn.current = { of, glow };
    const { w, h, W, H } = size.current,
      g = W && H ? ink.current?.getContext('2d') : null;
    if (!g) return;
    const x = (W / w) * thin(),
      y = H / h,
      line = Math.min(Math.max(zero * h, up), h - down),
      { '--u': won, '--d': lost } = shades.read().css,
      rgb = [lost!, won!].map((c) => c.split(',').map(Number));
    g.clearRect(0, 0, W, H);
    // what shines stands in front of all
    const last = marks && lit ? [...order].sort((a, b) => Number(lit.has(of[a]!.id)) - Number(lit.has(of[b]!.id))) : order;
    for (const i of last) {
      const b = bars[i]!,
        { seen, bright } = glow[i]!,
        left = Math.round(b.from * x),
        right = Math.round(b.to * x),
        top = Math.round((b.won ? line - b.height : line) * y),
        foot = Math.round((b.won ? line : line + b.height) * y),
        // none is ever too thin to be seen: it has a dot of the screen to itself, or shares one
        across = Math.max(1, right - left);
      const fill = g.createLinearGradient(0, top, 0, foot),
        color = rgb[Number(b.won)]!.map((c) => Math.min(255, c * bright)).join();
      fill.addColorStop(0, `rgba(${color},${(b.won ? 0.88 : 0.7) * seen})`);
      fill.addColorStop(1, `rgba(${color},${(b.won ? 0.66 : 0.88) * seen})`);
      const from = Math.min(left, W - across);
      if (marks) {
        // a hair of the day itself parts it from the one behind
        g.globalCompositeOperation = 'destination-out';
        g.fillStyle = '#000';
        g.beginPath();
        g.roundRect(from - 1, top - Number(b.won), across + 2, foot - top + 1, 2.5 * y);
        g.fill();
        g.globalCompositeOperation = 'source-over';
      }
      g.fillStyle = fill;
      g.beginPath();
      g.roundRect(from, top, across, foot - top, 2.5 * y);
      g.fill();
    }
  };
  useOnLayout([bars, zero, dim, lit, blank], () => {
    const to = of.map((t): Glow =>
        !dim ? { seen: 1, bright: 1 } : lit?.has(t.id) ? { seen: 1, bright: SHINES } : { seen: STEPS_BACK, bright: 1 },
      ),
      was = drawn.current,
      began = performance.now();
    cancelAnimationFrame(frame.current);
    if (was?.of !== of || calm()) return paint(to);
    const from = was.glow;
    if (to.every((t, i) => t.seen === from[i]!.seen && t.bright === from[i]!.bright)) return paint(to);
    const turn = (): void => {
      const left = (1 - Math.min(1, (performance.now() - began) / TURNS_MS)) ** 3,
        between = (a: number, b: number): number => b + (a - b) * left;
      paint(to.map((t, i) => ({ seen: between(from[i]!.seen, t.seen), bright: between(from[i]!.bright, t.bright) })));
      if (left) frame.current = requestAnimationFrame(turn);
    };
    frame.current = requestAnimationFrame(turn);
  });
  useDots(ink, (is) => {
    size.current = is;
    if (drawn.current) paint(drawn.current.glow);
  });
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  // On a small window the tallest are taller than their place, and reach out of it as every other block does.
  const over = `max(0px, ${up}px - var(--zero))`,
    under = `max(0px, ${down}px - (100% - var(--zero)))`;
  return (
    <canvas
      ref={ink}
      // Its place may begin within a dot of the screen: its own dots stay sharp there.
      style={{
        position: 'absolute',
        imageRendering: 'pixelated',
        left: 0,
        top: `calc(-1 * ${over})`,
        width: '100%',
        height: `calc(100% + ${over} + ${under})`,
      }}
      onPointerMove={(e) => {
        // on a clock the whole day answers
        if (marks) return;
        const at = e.nativeEvent.offsetX / thin(),
          t = of[bars.findIndex((b) => at >= b.from && at < b.to)],
          says = t ? said(t, base(t.market)) : '';
        if (e.currentTarget.title !== says) e.currentTarget.title = says;
      }}
    />
  );
});

const Blocks = memo(function Blocks({ of, k, base, marks }: Placed): JSX.Element {
  const lit = useLamp(shining(of));
  const blocks = of.map((t, i) => {
    const v = Number(t.result),
      m = marks?.[i],
      s = m ?? block(v, k);
    return (
      <i
        key={t.id}
        className={`${v >= 0 ? 'up' : 'down'}${lit?.has(t.id) ? ' on' : ''}`}
        title={m ? undefined : said(t, base(t.market))}
        style={m ? { left: m.left, width: m.width, zIndex: lit?.has(t.id) ? of.length : m.front } : { width: s.width }}
      >
        <b style={{ height: s.height }} />
      </i>
    );
  });
  return marks ? (
    <>{blocks}</>
  ) : (
    <span className="a-blocks" style={of.length > 16 ? { gap: 1 } : undefined}>
      {blocks}
    </span>
  );
});

const HourMarks = (): JSX.Element => (
  <>
    {[6, 12, 18].map((h) => (
      <u key={h} style={{ left: `${(h / 24) * 100}%` }}>
        <small>{h}:00</small>
      </u>
    ))}
  </>
);
/** A wide day is a clock from midnight to midnight: every trade stands at the hour it ended, with the coin it was. It is for days that `clockHolds`. */
const Hours = memo(function Hours({
  of,
  k,
  base,
  at,
  w,
}: {
  of: readonly Trade[];
  k: number;
  base(m: string): string;
  at: number;
  w: number;
}): JSX.Element {
  const lit = useLamp(shining(of));
  const set = [...of]
    .sort((a, b) => a.closedAt - b.closedAt)
    .map((t) => {
      const s = block(Number(t.result), k),
        room = onClock(t, k);
      return { t, s, room, x: ((t.closedAt - at) / 864e5) * w - room / 2 };
    });
  let edge = 0;
  for (const p of set) {
    p.x = Math.max(edge, p.x);
    edge = p.x + p.room + APART;
  }
  edge = w;
  for (const p of [...set].reverse()) {
    p.x = Math.max(0, Math.min(p.x, edge - p.room));
    edge = p.x - APART;
  }
  return (
    <span className="a-blocks hours">
      <HourMarks />
      {set.map(({ t, s, room, x }) => {
        const v = Number(t.result);
        return (
          <i
            key={t.id}
            className={`${v >= 0 ? 'up' : 'down'}${lit?.has(t.id) ? ' on' : ''}`}
            title={said(t, base(t.market))}
            style={{ left: x, width: room }}
          >
            <b style={{ height: s.height, left: (room - s.width) / 2, right: (room - s.width) / 2 }} />
            <Face of={base(t.market)} share={t.market.includes(':')} />
          </i>
        );
      })}
    </span>
  );
});

/** The same clock on a day with more trades than have room side by side: each stands at its own time, and as many coins as fit stand at theirs. */
const Dense = memo(function Dense({
  of,
  k,
  base,
  w,
  h,
  zero,
  low,
}: Placed & { w: number; h: number; zero: number; low: boolean }): JSX.Element {
  const marks = useMemo(() => markedAt(of, k, w), [of, k, w]),
    room = useMemo(() => ({ w, h, line: zero * h }), [w, h, zero]),
    coins = useMemo(() => coinsOn(marks, room), [marks, room]);
  return (
    <span
      className={`a-blocks dense${of.length > CROWD ? ' crowd' : ''}${low ? ' low' : ''}`}
      onPointerMove={(e) => {
        const box = e.currentTarget.getBoundingClientRect(),
          t = of[meant(marks, coins, e.clientX - box.left, e.clientY - box.top, room.line)],
          says = t ? said(t, base(t.market)) : '';
        if (e.currentTarget.title !== says) e.currentTarget.title = says;
      }}
    >
      <HourMarks />
      {of.length > CROWD ? (
        <Crowd of={of} k={k} base={base} zero={zero} marks={marks} />
      ) : (
        <Blocks of={of} k={k} base={base} marks={marks} />
      )}
      <Coins of={of} base={base} at={coins} />
      <Shining of={of} base={base} marks={marks} room={room} stand={coins} />
    </span>
  );
});
/** The coins of a dense day in one picture: as parts of the page they were a quarter more work for the whole room. */
const Coins = memo(function Coins({
  of,
  base,
  at,
}: {
  of: readonly Trade[];
  base(m: string): string;
  at: ReadonlyMap<number, Spot>;
}): JSX.Element {
  const ink = useRef<HTMLCanvasElement>(null),
    size = useRef<Dots>({ w: 0, h: 0, W: 0, H: 0 }),
    blank = useBlank(ink);
  const paint = useEffectEvent((): void => {
    const { w, W, H } = size.current,
      el = ink.current,
      g = el && W && H ? el.getContext('2d') : null;
    if (!g) return;
    const px = W / w,
      style = getComputedStyle(el!);
    g.clearRect(0, 0, W, H);
    for (const [i, { x, y }] of at) {
      const { market } = of[i]!;
      g.drawImage(stampOf(base(market), market.includes(':'), Math.round(FACE * px), style), Math.round(x * px), Math.round(y * px));
    }
  });
  useDots(ink, (is) => {
    size.current = is;
    paint();
  });
  useOnLayout([of, at, blank], () => paint());
  useEffect(() => whenCoinsCome(() => paint()), []);
  return <canvas ref={ink} className="coins" aria-hidden />;
});
/** The coins of the trades that shine. One alone always has its own, also where there was no room for it among the others. */
function Shining({
  of,
  base,
  marks,
  room,
  stand,
}: {
  of: readonly Trade[];
  base(m: string): string;
  marks: readonly Mark[];
  room: { w: number; h: number; line: number };
  stand: ReadonlyMap<number, Spot>;
}): JSX.Element | null {
  const lit = useLamp(shining(of)),
    spots = useMemo(() => lit && coinsOn(marks, room, { shine: (i) => lit.has(of[i]!.id), stand }), [of, marks, room, stand, lit]);
  if (!spots) return null;
  return (
    <span className="shining">
      {[...spots].map(([i, { x, y }]) => {
        const { id, market } = of[i]!;
        return (
          <span key={id} style={{ left: x, top: y }}>
            <Face of={base(market)} share={market.includes(':')} />
          </span>
        );
      })}
    </span>
  );
}

/** In whole dollars, and it says when that is only near the amount. */
export function nearly(of: Dec): string {
  const [whole, cents] = cash(round(of, 0, 'half-up'), true).split('.');
  // six digits and more are read in thousands: beside "Today" there is no room for all of them
  if (whole!.replace(/\D/g, '').length > 5) return `≈${cash(round(mul(of, '0.001', 'half-up'), 0, 'half-up'), true).split('.')[0]}k`;
  return cash(of, true) === `${whole}.${cents}` ? whole! : `≈${whole}`;
}
/** An amount in a room of so many letters: to the cent, else in whole dollars, else in thousands. It never breaks or runs into the next one. */
export function inRoom(of: Dec, letters: number): string {
  const full = cash(of, true),
    whole = nearly(of);
  if (full.length <= letters) return full;
  if (whole.length <= letters || cmp(abs(of), '1000') < 0 || whole.endsWith('k')) return whole;
  const [tenth, none] = [1, 0].map((places) => `≈${cash(round(mul(of, '0.001', 'half-up'), places, 'half-up'), true, places)}k`);
  return tenth!.length <= letters ? tenth! : none!;
}
/** To the cent as long as that has room, and always for whoever comes to it. */
const Amount = ({ of }: { of: Dec }): JSX.Element => <Fits of={cash(of, true)} short={nearly(of)} least={inRoom(of, 7)} />;
const NONE_ENDED: readonly Trade[] = [];
export interface Shown {
  from: number;
  rows: number;
  days: ReadonlyMap<string, Day>;
  trades: ReadonlyMap<string, readonly Trade[]>;
  weeks: ReadonlyMap<string, Day>;
  /** Nothing was traded yet: the weeks run on into the days to come. */ ahead: boolean;
}
export function Days({
  s,
  left,
  checking,
  turn,
  why,
}: {
  s: Shown;
  left: Drawn['untold'];
  checking: boolean;
  /** Why no day has a figure, when that is so. */ why: JSX.Element | null;
  /** To earlier and later weeks, when there are any. */ turn: JSX.Element | null;
}): JSX.Element {
  const plug = usePlug(),
    { look, put } = useRoom(),
    [box, { w, h }] = useSize<HTMLDivElement>(),
    today = keyDay(Date.now()),
    base = useMemo(
      () =>
        (m: string): string =>
          baseOf(plug, m),
      [plug],
    );
  const all = [...s.days.values()],
    tall = (h - 7 * (s.rows - 1)) / s.rows,
    wide = (w - 7 * 7) / 7.86,
    /** A tall day has room to say in words how many it won. */ counts = tall > 150,
    most = Math.max(1, ...all.map((d) => (d.missingFees ? 0 : Math.abs(Number(d.booked))))),
    vs = [...s.trades.values()].flat().map((t) => Number(t.result)),
    won = Math.sqrt(Math.max(1, ...vs)),
    lost = Math.sqrt(Math.max(1, ...vs.map((v) => -v)));
  /** Such a day is a clock from midnight to midnight. */
  const clock = wide > 330 && counts,
    { k, zero } = scaleOf([...s.trades.values()], { wide, tall, words: counts ? 66 : 42, won, lost, clock });
  const missing = useMemo(() => new Set(left.map((t) => keyDay(t.at))), [left]);
  const tally = (d: Day, incomplete: boolean, ended: number): string =>
    ended
      ? `${d.won} of ${ended} ${d.ideas === undefined ? '' : 'own '}won${incomplete ? ' (partial)' : ''}`
      : incomplete
        ? 'trades missing'
        : checking
          ? 'checking…'
          : d.ideas === undefined
            ? 'no closed trades'
            : closedParts(d)
              ? 'no own closed trades'
              : 'by ideas and copies';
  const cells: JSX.Element[] = [];
  for (let r = 0; r < s.rows; r++) {
    const mon = plusDays(s.from, r * 7),
      week = s.weeks.get(keyDay(mon));
    let ahead = 0,
      closed = 0,
      incomplete = false;
    for (let c = 0; c < 7; c++) {
      const at = plusDays(mon, c),
        key = keyDay(at),
        d = s.days.get(key),
        partial = missing.has(key),
        of = s.trades.get(key) ?? NONE_ENDED,
        ended = of.length,
        date = new Date(at).getDate(),
        month = date === 1 || (!r && !c) ? ` ${dateWords(at, { month: 'short' })}` : '',
        late = { animationDelay: `${0.05 + (r * 7 + c) * 0.011}s` };
      if (at > Date.now()) {
        if (s.ahead) {
          cells.push(
            <div key={key} className="a-well">
              {date}
              {month}
            </div>,
          );
          continue;
        }
        ahead = 7 - c;
        break;
      }
      closed += ended;
      if (partial) incomplete = true;
      if (!d) {
        cells.push(
          <div key={key} className="a-well">
            {date}
            {month}
          </div>,
        );
        continue;
      }
      const on = look.span?.from === at && look.span.to === plusDays(at, 1),
        v = d.missingFees ? 0 : Number(d.booked);
      cells.push(
        <Pane
          key={key}
          as="div"
          r={8}
          edge={12}
          lift={9}
          dark={v < 0 ? 0.6 : 0.34}
          tint={tintOf(v, most)}
          className={`a-day${key === today ? ' today' : ''}${on ? ' on' : ''}`}
          style={late}
        >
          <button
            type="button"
            data-day={at}
            aria-pressed={on}
            aria-label={`${longDay(at)}, ${d.missingFees ? 'Fee unknown' : cash(d.cents, true)}, ${tally(d, partial, ended)}`}
            onClick={() => put(on ? { span: null, open: null } : { span: daySpan(at), open: null })}
          >
            <span className="a-top">
              <span className="a-date">
                <span>{key === today && wide > 118 ? 'Today' : date}</span>
                {month && !(key === today && wide > 118) ? <span>{month.trim()}</span> : null}
              </span>
              <span className={`a-fig ${d.missingFees ? '' : tone(d.cents)}`}>
                {d.missingFees ? 'Unknown' : v ? <Amount of={d.cents} /> : '–'}
              </span>
            </span>
            {clock && clockHolds(of, k, wide - 24) ? (
              <Hours of={of} k={k} base={base} at={at} w={wide - 24} />
            ) : clock ? (
              <Dense
                of={of}
                k={k}
                base={base}
                w={wide - 24}
                h={tall - AROUND}
                zero={zero}
                // so long that it would run into "6:00" beside it
                low={tally(d, partial, ended).length * 6 > (wide - 24) / 4 - 16}
              />
            ) : ended > CROWD ? (
              <span className="a-blocks crowd">
                <Crowd of={of} k={k} base={base} zero={zero} />
              </span>
            ) : (
              <Blocks of={of} k={k} base={base} />
            )}
            {counts && (partial || ended) ? <span className="a-won">{tally(d, partial, ended)}</span> : null}
          </button>
        </Pane>,
      );
    }
    if (ahead) cells.push(<Ahead key={`a${mon}`} days={ahead} k={k} wide={wide} up={(tall - 58) * zero} down={(tall - 58) * (1 - zero)} />);
    const to = plusDays(mon, 7),
      on = look.span?.from === mon && look.span.to === to;
    cells.push(
      <button
        key={`w${mon}`}
        type="button"
        className={`a-week${on ? ' on' : ''}`}
        disabled={!week}
        aria-pressed={on}
        onClick={() =>
          put(
            on
              ? { span: null, open: null }
              : { span: { from: mon, to, name: `The week from ${dateWords(mon, { day: 'numeric', month: 'long' })}` }, open: null },
          )
        }
      >
        {week ? (
          <>
            <strong className={week.missingFees ? '' : tone(week.cents)}>
              {week.missingFees ? 'Unknown' : <Amount of={week.cents} />}
            </strong>
            <small>{tally(week, incomplete, closed)}</small>
          </>
        ) : (
          <small>–</small>
        )}
      </button>,
    );
  }
  return (
    <section className="a-cal" aria-label="Day by day">
      <div className="a-names">
        {['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'].map((d) => (
          <span key={d}>{d}</span>
        ))}
        <span>{turn ?? 'The week'}</span>
      </div>
      <Shade
        ref={box}
        style={{ gridTemplateRows: `repeat(${s.rows},minmax(0,1fr))`, '--zero': `${(zero * 100).toFixed(1)}%` } as CSSProperties}
        onKeyDown={(e) => {
          const n = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key],
            at = Number((e.target as HTMLElement).dataset['day']);
          if (!n || !at) return;
          const to = e.currentTarget.querySelector<HTMLElement>(`[data-day="${plusDays(at, n)}"]`);
          if (to) {
            e.preventDefault();
            e.stopPropagation();
            to.focus();
          }
        }}
      >
        {cells}
      </Shade>
      {why ? <div className="a-why">{why}</div> : null}
    </section>
  );
}
/** Trades side by side, each as large as what it brought and with the amount under it. */
export interface Brought {
  key: string;
  /** Null for those that have no room of their own: `name` says how many they are, and the amount is all of them together. */
  market: string | null;
  name?: string;
  made: Dec;
  /** The whole of it in words. */ says: string;
  press(): void;
}
export function Few({
  of,
  k,
  w,
  low = false,
}: {
  of: readonly Brought[];
  k: number;
  /** The room of one, in px. */ w: number;
  /** There is no room above the line for the words of the others: they stand under it, and their amount is said on hover. */ low?: boolean;
}): JSX.Element {
  const plug = usePlug();
  return (
    <>
      {of.map((p) => {
        const v = Number(p.made),
          s = block(v, k);
        return (
          <button key={p.key} type="button" title={p.says} aria-label={p.says} onClick={p.press}>
            <i className={v >= 0 ? 'up' : 'down'}>
              {p.market === null ? low ? null : <em>{p.name}</em> : <b style={{ width: s.width, height: s.height }} />}
            </i>
            <span>
              {p.market === null ? null : <Face of={baseOf(plug, p.market)} share={p.market.includes(':')} />}
              {p.market === null && low ? <small>{p.name}</small> : <small className={tone(p.made)}>{inRoom(p.made, (w - 24) / 6)}</small>}
            </span>
          </button>
        );
      })}
    </>
  );
}
/** The days that haven't come hold what isn't counted yet: the trades that are still open, on the scale of the days as long as they fit. `up`, `down`: the room above and below the line. */
function Ahead({ days, k: scale, wide, up, down }: { days: number; k: number; wide: number; up: number; down: number }): JSX.Element {
  const plug = usePlug(),
    open = useOpen(),
    all = useKnown(plug.positions) ?? [],
    sum = useKnown(plug.account)?.openProfit,
    room = days * (wide + 7) - 24,
    fits = Math.max(1, Math.floor(room / 64)),
    /** Which of them stand first. The one place for the others turns to the next ones. */
    [turned, turn] = useState(0),
    list = useKept([all], () => largestFirst(all, (p) => p.profit)),
    first = list.length ? turned % list.length : 0,
    cut = cutTo([...list.slice(first), ...list.slice(0, first)], fits, madeInCents),
    rest = cut.others.length,
    k = Math.min(
      scale,
      ...list.map((p) => {
        const v = Number(p.profit);
        return (Math.max(4, v < 0 ? down : up) / 1.25) ** 2 / Math.max(0.01, Math.abs(v));
      }),
    );
  if (!list.length || days < 2) return <div className="a-well" style={{ gridColumn: `span ${days}` }} />;
  return (
    <Pane
      as="div"
      r={8}
      edge={12}
      lift={9}
      className="a-ahead"
      style={{ gridColumn: `span ${days}`, animationDelay: '.46s' }}
      label="Still open"
    >
      <header>
        <span>{days > 2 ? 'Still open, counts on the day it ends' : 'Still open'}</span>
        <span className={`a-fig ${tone(sum)}`}>{cash(sum, true)}</span>
      </header>
      <div className="a-few">
        <Few
          k={k}
          w={room / Math.min(list.length, fits)}
          low={up < 18}
          of={[
            ...cut.shown.map((p) => ({
              key: p.market,
              market: p.market,
              made: madeInCents(p),
              says: `${baseOf(plug, p.market)} ${p.side}, ${cash(madeInCents(p), true)} so far`,
              press: () => open('', coinOf(plug, p.market)),
            })),
            ...(rest
              ? [
                  {
                    key: 'others',
                    market: null,
                    name: `${rest}${cut.shown.length ? ' more' : ''}`,
                    made: cut.made!,
                    says: `${cut.others.map((p) => baseOf(plug, p.market)).join(', ')}: ${cash(cut.made, true)} so far. Show them`,
                    press: () => turn(first + Math.max(1, cut.shown.length)),
                  },
                ]
              : []),
          ]}
        />
      </div>
    </Pane>
  );
}
